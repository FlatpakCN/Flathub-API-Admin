const { randomUUID } = require('node:crypto');
const pool = require('../config/database');
const { translateAppData, translateBatchAppData } = require('./aiService');

const TRANSLATE_BATCH_SIZE = 5;
const MAX_STORED_ERRORS = 200;

async function findRunningJob() {
  const { rows } = await pool.query(
    "SELECT job_id, source FROM translation_jobs WHERE active_slot = 1"
  );
  return rows[0] || null;
}

async function getUnlocalizedAppIds() {
  const { rows } = await pool.query(`
    SELECT o.app_id FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    WHERE (l.summary_zh IS NULL OR l.summary_zh = '')
      AND (o.name_en IS NOT NULL AND o.name_en != '')
      AND o.source_available = true
    ORDER BY o.app_id
  `);
  return rows.map((row) => row.app_id);
}

async function startTranslateJob({ appIds, source = 'admin-batch' }) {
  if (!Array.isArray(appIds) || !appIds.length || appIds.some((id) => typeof id !== 'string' || !id || id.length > 255)) {
    throw new Error('请提供有效的应用 ID 列表');
  }
  const jobId = `t_${randomUUID()}`;
  try {
    await pool.transaction(async (db) => {
      await db.query(`
        INSERT INTO translation_jobs (job_id, source, status, total, errors, message)
        VALUES ($1, $2, 'pending', $3, '[]', $4)
      `, [jobId, source, appIds.length, `共 ${appIds.length} 个应用待翻译`]);
      for (let offset = 0; offset < appIds.length; offset += 500) {
        const params = [jobId];
        const tuples = appIds.slice(offset, offset + 500).map((appId, index) => {
          params.push(appId, offset + index);
          return `($1, $${index * 2 + 2}, $${index * 2 + 3})`;
        });
        await db.query(`
          INSERT INTO translation_job_items (job_id, app_id, position) VALUES ${tuples.join(', ')}
        `, params);
      }
    });
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const job = await findRunningJob();
    if (!job) throw error;
    const conflict = new Error(`已有正在运行的翻译任务（${job.source} ${job.job_id}），请等待完成后再试，可在“翻译日志”页面查看进度`);
    conflict.code = 'JOB_ALREADY_RUNNING';
    throw conflict;
  }
  return { jobId, total: appIds.length, status: 'pending' };
}

async function cancelTranslateJob(jobId) {
  return pool.transaction(async (db) => {
    const { rowCount } = await db.query(`
      UPDATE translation_jobs
      SET status = 'cancelled', message = '已取消', finished_at = NOW(), updated_at = NOW(),
          lease_token = NULL, lease_until = NULL
      WHERE job_id = $1 AND active_slot = 1
    `, [jobId]);
    if (rowCount) await db.query('DELETE FROM translation_job_items WHERE job_id = $1', [jobId]);
    return rowCount > 0;
  });
}

function hasTranslation(value) {
  return ['summary_zh', 'description_zh'].some((key) => typeof value?.[key] === 'string' && value[key].trim());
}

async function translateBatch(apps) {
  const translations = new Map();
  if (!apps.length) return translations;
  try {
    const result = await translateBatchAppData(apps);
    for (const value of result) {
      if (hasTranslation(value)) translations.set(value.app_id, { value });
    }
  } catch (error) {
    console.warn('[Translate] 批量翻译转为单条处理:', error.message);
  }
  await Promise.all(apps.filter((app) => !translations.has(app.app_id)).map(async (app) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const value = await translateAppData(app);
        if (!hasTranslation(value)) throw new Error('AI 翻译结果为空');
        translations.set(app.app_id, { value });
        return;
      } catch (error) {
        translations.set(app.app_id, { error: error.message.slice(0, 1000) });
      }
    }
  }));
  return translations;
}

async function processTranslateBatch(jobId) {
  const lease = randomUUID();
  const claim = await pool.query(`
    UPDATE translation_jobs
    SET status = 'running', lease_token = $2, lease_until = DATE_ADD(NOW(), INTERVAL 10 MINUTE), updated_at = NOW()
    WHERE job_id = $1 AND active_slot = 1 AND (lease_until IS NULL OR lease_until < NOW())
  `, [jobId, lease]);
  if (!claim.rowCount) return false;

  try {
    const { rows: [job] } = await pool.query('SELECT * FROM translation_jobs WHERE job_id = $1', [jobId]);
    const { rows: items } = await pool.query(`
      SELECT i.app_id, o.app_id AS original_id, o.name_en, o.summary_en, o.description_en,
             l.updated_at AS localized_at, l.summary_zh, l.description_zh
      FROM translation_job_items i
      LEFT JOIN apps_original o ON o.app_id = i.app_id
      LEFT JOIN apps_localized l ON l.app_id = i.app_id
      WHERE i.job_id = $1 AND i.position >= $2 ORDER BY i.position LIMIT $3
    `, [jobId, job.processed, TRANSLATE_BATCH_SIZE]);
    const apps = [...new Map(items.filter((item) => item.original_id &&
      (job.source === 'admin-batch' || !item.summary_zh)).map((item) => [item.app_id, item])).values()];
    const translations = await translateBatch(apps);

    return await pool.transaction(async (db) => {
      const { rows: [current] } = await db.query(`
        SELECT status FROM translation_jobs
        WHERE job_id = $1 AND lease_token = $2 AND lease_until > NOW() FOR UPDATE
      `, [jobId, lease]);
      if (!current || current.status !== 'running') return false;
      const errors = Array.isArray(job.errors) ? job.errors : [];
      let successCount = job.success_count;
      let errorCount = job.error_count;
      for (const app of apps) {
        const result = translations.get(app.app_id);
        if (result.error) {
          errorCount++;
          if (errors.length < MAX_STORED_ERRORS) errors.push({ app_id: app.app_id, message: result.error });
          continue;
        }
        const { rows: [original] } = await db.query(
          'SELECT app_id FROM apps_original WHERE app_id = $1 FOR UPDATE', [app.app_id]
        );
        if (!original) continue;
        const saved = await db.query(`
          INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
          VALUES ($1, $2, $3, NOW(3))
          ON DUPLICATE KEY UPDATE
            summary_zh = IF(updated_at <=> $4, VALUES(summary_zh), summary_zh),
            description_zh = IF(updated_at <=> $4, VALUES(description_zh), description_zh),
            updated_at = IF(updated_at <=> $4, NOW(3), updated_at)
        `, [app.app_id, result.value.summary_zh || null, result.value.description_zh || null, app.localized_at]);
        if (saved.rowCount) successCount++;
      }
      const processed = job.processed + items.length;
      const complete = processed >= job.total;
      const status = complete ? 'completed' : items.length ? 'running' : 'failed';
      const message = status === 'failed' ? '待处理应用列表缺失' :
        complete ? `翻译完成：成功 ${successCount}/${job.total}，失败 ${errorCount}` :
          `已处理 ${processed}/${job.total}`;
      await db.query(`
        UPDATE translation_jobs
        SET processed = $3, success_count = $4, error_count = $5, errors = $6, status = $7,
            message = $8, updated_at = NOW(), finished_at = IF($7 = 'running', NULL, NOW()),
            lease_token = NULL, lease_until = NULL
        WHERE job_id = $1 AND lease_token = $2
      `, [jobId, lease, processed, successCount, errorCount, JSON.stringify(errors), status, message]);
      if (status !== 'running') {
        await db.query('DELETE FROM translation_job_items WHERE job_id = $1', [jobId]);
      }
      return true;
    });
  } catch (error) {
    await pool.query(`
      UPDATE translation_jobs SET lease_token = NULL, lease_until = NULL
      WHERE job_id = $1 AND lease_token = $2
    `, [jobId, lease]);
    throw error;
  }
}

async function getTranslateJobStatus(jobId) {
  const { rows } = await pool.query('SELECT * FROM translation_jobs WHERE job_id = $1', [jobId]);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    jobId: r.job_id,
    source: r.source,
    status: r.status,
    total: r.total,
    processed: r.processed,
    successCount: r.success_count,
    errorCount: r.error_count,
    errors: Array.isArray(r.errors) ? r.errors.slice(0, 50) : [],
    cancelled: r.status === 'cancelled',
    message: r.message,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
    percent: r.total > 0 ? Math.round((r.processed / r.total) * 100) : 0,
  };
}

/**
 * 分页查询翻译任务列表
 */
async function listTranslateJobs({ page = 1, pageSize = 20 } = {}) {
  const offset = (page - 1) * pageSize;

  const countResult = await pool.query('SELECT COUNT(*) AS total FROM translation_jobs');
  const total = parseInt(countResult.rows[0].total, 10);

  const listResult = await pool.query(`
    SELECT job_id, source, status, total, processed, success_count, error_count,
           message, created_at, updated_at, finished_at
    FROM translation_jobs
    ORDER BY created_at DESC
    LIMIT $1 OFFSET $2
  `, [pageSize, offset]);

  return { list: listResult.rows, total };
}

/**
 * 查询任务详情（含完整错误明细）
 */
async function getTranslateJobDetail(jobId) {
  const { rows } = await pool.query('SELECT * FROM translation_jobs WHERE job_id = $1', [jobId]);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    jobId: r.job_id,
    source: r.source,
    status: r.status,
    total: r.total,
    processed: r.processed,
    successCount: r.success_count,
    errorCount: r.error_count,
    errors: Array.isArray(r.errors) ? r.errors : [],
    message: r.message,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
    percent: r.total > 0 ? Math.round((r.processed / r.total) * 100) : 0,
  };
}

module.exports = {
  startTranslateJob, cancelTranslateJob, getTranslateJobStatus, listTranslateJobs,
  getTranslateJobDetail, getUnlocalizedAppIds, findRunningJob, processTranslateBatch, TRANSLATE_BATCH_SIZE,
};
