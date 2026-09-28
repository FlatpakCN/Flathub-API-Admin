/**
 * AI 翻译任务服务
 *
 * 统一管理后台/流水线的批量翻译任务：
 * - 任务进度持久化到 translation_jobs 表（前端"翻译日志"页面轮询展示，
 *   流水线容器中运行的任务也能在后台看到进度）
 * - 内存 activeJobs 保存待处理队列（pending 列表不落库，进程重启即任务结束）
 * - 批量翻译（TRANSLATE_BATCH_SIZE 条/批）+ 失败自动单条重试兜底
 *
 * 任务来源 source：
 *   admin-batch  后台应用列表勾选批量翻译
 *   admin-all    后台"翻译全部未汉化"
 *   pipeline     CNB 流水线（scripts/translateNow.js，同步完成后自动翻译）
 */
const pool = require('../config/database');

// 每批处理的应用数量
const TRANSLATE_BATCH_SIZE = 5;
// 批量翻译失败后，单条回退重试的最大次数
const TRANSLATE_SINGLE_MAX_ATTEMPTS = 2;
// errors 明细落库上限（防止 JSONB 无限膨胀）
const MAX_STORED_ERRORS = 200;
// 运行中任务超过该时长无进度更新，视为进程已死亡（服务重启/容器销毁），查询时自动回收
const STALE_RUNNING_MS = 2 * 60 * 60 * 1000;

// 内存中的活动任务：jobId -> { pending, cancelled, ...运行态 }
const activeJobs = new Map();

/**
 * 延时工具函数
 */
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 判断翻译结果是否有效（至少有一个非空字段）
 * AI 批量翻译可能漏译个别应用，返回空对象，这种结果不能计为成功
 */
function hasTranslatedContent(translated) {
  const summary = (translated.summary_zh || '').trim();
  const description = (translated.description_zh || '').trim();
  return summary.length > 0 || description.length > 0;
}

/**
 * 回收"僵尸"任务（幂等）：
 * - 超时回收：pending/running 超过 STALE_RUNNING_MS 无进度更新的任务（任何来源）
 * - 立即回收（immediateAdmin=true，仅限本服务进程启动时调用）：
 *   admin-* 任务只存在于本进程内存，服务重启即失效，直接标记失败。
 *   流水线容器（translateNow.js）与列表查询必须传 false，
 *   避免误杀后端进程里正在运行、尚未写入第一批进度的后台任务
 */
async function recoverStaleJobs(immediateAdmin = false) {
  try {
    await pool.query(`
      UPDATE translation_jobs SET
        status = 'failed',
        message = '任务中断（服务重启或执行进程退出），失败项可重新发起翻译',
        finished_at = NOW(),
        updated_at = NOW()
      WHERE status IN ('pending', 'running')
        AND (
          updated_at < NOW() - make_interval(secs => $1)
          OR ($2 AND source LIKE 'admin%')
        )
    `, [STALE_RUNNING_MS / 1000, immediateAdmin]);
  } catch (e) {
    console.error('[TranslateTask] 回收僵尸任务失败:', e.message);
  }
}

/**
 * 检查是否有正在运行的翻译任务（内存或数据库）
 * @returns {object|null} 运行中的任务（含 job_id / source）
 */
async function findRunningJob() {
  for (const [jobId, job] of activeJobs.entries()) {
    if (!job.cancelled && (job.status === 'pending' || job.status === 'running')) {
      return { job_id: jobId, source: job.source };
    }
  }
  const { rows } = await pool.query(`
    SELECT job_id, source FROM translation_jobs
    WHERE status IN ('pending', 'running')
    ORDER BY created_at DESC LIMIT 1
  `);
  return rows[0] || null;
}

/**
 * 查询所有未汉化的应用 ID（有英文数据但没有中文摘要）
 */
async function getUnlocalizedAppIds() {
  const { rows } = await pool.query(`
    SELECT o.app_id FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    WHERE (l.summary_zh IS NULL OR l.summary_zh = '')
      AND (o.name_en IS NOT NULL AND o.name_en != '')
    ORDER BY o.app_id
  `);
  return rows.map(r => r.app_id);
}

/**
 * 后台处理单个应用的翻译并保存
 */
async function translateSingleApp(appId) {
  const { translateAppData } = require('./aiService');
  const { rows } = await pool.query(
    'SELECT app_id, name_en, summary_en, description_en FROM apps_original WHERE app_id = $1',
    [appId]
  );
  if (rows.length === 0) return { status: 'skipped' };

  const translated = await translateAppData(rows[0]);
  await pool.query(`
    INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
    VALUES ($1, $2, $3, NOW())
    ON CONFLICT (app_id) DO UPDATE SET
      summary_zh = EXCLUDED.summary_zh,
      description_zh = EXCLUDED.description_zh,
      updated_at = NOW()
  `, [appId, translated.summary_zh || null, translated.description_zh || null]);
  return { status: 'success' };
}

/**
 * 保存翻译结果到数据库
 */
async function saveTranslation(appId, translated) {
  await pool.query(`
    INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
    VALUES ($1, $2, $3, NOW())
    ON CONFLICT (app_id) DO UPDATE SET
      summary_zh = EXCLUDED.summary_zh,
      description_zh = EXCLUDED.description_zh,
      updated_at = NOW()
  `, [appId, translated.summary_zh || null, translated.description_zh || null]);
}

/**
 * 将任务进度刷写到数据库（每批处理完成后调用）
 */
async function flushJobToDb(job) {
  try {
    await pool.query(`
      UPDATE translation_jobs SET
        status = $2,
        processed = $3,
        success_count = $4,
        error_count = $5,
        errors = $6,
        message = $7,
        updated_at = NOW(),
        finished_at = $8
      WHERE job_id = $1
    `, [
      job.jobId,
      job.status,
      job.processed,
      job.successCount,
      job.errorCount,
      JSON.stringify(job.errors.slice(0, MAX_STORED_ERRORS)),
      job.message || null,
      job.finishedAt || null,
    ]);
  } catch (e) {
    console.error(`[TranslateTask ${job.jobId}] 进度落库失败: ${e.message}`);
  }
}

/**
 * 单条翻译兜底：批量翻译失败或漏译的应用，逐条重试（有限次数）
 */
async function retrySingleTranslate(job, appId) {
  let lastError = null;
  for (let attempt = 1; attempt <= TRANSLATE_SINGLE_MAX_ATTEMPTS; attempt++) {
    if (job.cancelled) return;
    try {
      const r = await translateSingleApp(appId);
      if (r.status === 'skipped') return; // 应用不存在，不计数
      job.successCount++;
      return;
    } catch (e) {
      lastError = e;
      if (attempt < TRANSLATE_SINGLE_MAX_ATTEMPTS) {
        await delay(1500 + Math.random() * 1000);
      }
    }
  }
  job.errorCount++;
  job.errors.push({ app_id: appId, message: lastError ? lastError.message : '未知错误' });
  console.error(`[TranslateTask ${job.jobId}] ${appId} 单条重试仍失败: ${lastError ? lastError.message : '未知'}`);
}

/**
 * 后台轮询处理下一批（带顶层异常兜底：任何未预见异常都会把任务标记为
 * failed 并结束，避免任务永久卡在 running / 流水线脚本挂死等待）
 */
async function processNextBatch(jobId) {
  const job = activeJobs.get(jobId);
  if (!job || job.cancelled) return;

  try {
    await processNextBatchInner(jobId, job);
  } catch (e) {
    console.error(`[TranslateTask ${jobId}] 任务异常终止: ${e.message}`);
    job.status = 'failed';
    job.finishedAt = new Date().toISOString();
    job.message = `任务异常终止: ${e.message}；已完成 ${job.processed}/${job.total}`;
    await flushJobToDb(job);
    activeJobs.delete(jobId);
    if (job.onFinish) job.onFinish();
  }
}

async function processNextBatchInner(jobId, job) {
  const batch = job.pending.splice(0, TRANSLATE_BATCH_SIZE);
  if (batch.length === 0) {
    job.status = 'completed';
    job.finishedAt = new Date().toISOString();
    job.message = `翻译完成：成功 ${job.successCount}/${job.total}，失败 ${job.errorCount}`;
    console.log(`[TranslateTask ${jobId}] 全部完成: 成功 ${job.successCount}/${job.total}，失败 ${job.errorCount}`);
    await flushJobToDb(job);
    activeJobs.delete(jobId);
    if (job.onFinish) job.onFinish();
    return;
  }

  job.status = 'running';
  console.log(`[TranslateTask ${jobId}] 批次 ${job.processed + 1}-${Math.min(job.processed + batch.length, job.total)} (${batch.length}条)`);

  let failedIds = []; // 需要单条回退重试的应用

  try {
    const { translateBatchAppData } = require('./aiService');
    const { rows } = await pool.query(
      'SELECT app_id, name_en, summary_en, description_en FROM apps_original WHERE app_id = ANY($1)',
      [batch]
    );

    // 数据库查不到的应用（同步中被删除）按 skipped 处理，不重试
    const foundIds = new Set(rows.map(r => r.app_id));
    const missingIds = batch.filter(id => !foundIds.has(id));

    const translatedList = await translateBatchAppData(rows);

    for (const translated of translatedList) {
      try {
        if (!hasTranslatedContent(translated)) {
          console.warn(`[TranslateTask ${jobId}] ${translated.app_id} AI 批量翻译结果为空，转入单条重试`);
          failedIds.push(translated.app_id);
          continue;
        }
        await saveTranslation(translated.app_id, translated);
        job.successCount++;
      } catch (e) {
        console.error(`[TranslateTask ${jobId}] ${translated.app_id} 保存失败，转入单条重试: ${e.message}`);
        failedIds.push(translated.app_id);
      }
    }

    for (const id of missingIds) {
      console.warn(`[TranslateTask ${jobId}] ${id} 在 apps_original 中不存在，跳过`);
    }
  } catch (e) {
    // 整批失败（AI 接口异常 / 返回被截断等）：全部转入单条重试兜底
    console.error(`[TranslateTask ${jobId}] 批次处理失败，${batch.length} 条转入单条重试: ${e.message}`);
    failedIds.push(...batch);
  }

  // 单条兜底重试（同步执行完再进入下一批，保证 processed 计数准确）
  for (const appId of failedIds) {
    if (job.cancelled) break;
    await retrySingleTranslate(job, appId);
  }

  job.processed += batch.length;
  await flushJobToDb(job); // 每批落库一次进度

  // 取消请求在批次处理完后生效
  if (job.cancelled) {
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    job.message = `已取消：完成 ${job.processed}/${job.total}，成功 ${job.successCount}，失败 ${job.errorCount}`;
    await flushJobToDb(job);
    activeJobs.delete(jobId);
    if (job.onFinish) job.onFinish();
    return;
  }

  setImmediate(() => processNextBatch(jobId));
}

/**
 * 启动翻译任务
 * @param {object} options
 * @param {string[]} options.appIds - 待翻译应用 ID 列表
 * @param {string} options.source - 任务来源 admin-batch / admin-all / pipeline
 * @param {boolean} [options.skipRunningCheck=false] - 跳过"已有任务运行中"检查（内部使用）
 * @param {function} [options.onFinish] - 任务结束（完成/取消）回调，前台等待模式用
 * @returns {object} 任务信息 { jobId, total, status }
 */
async function startTranslateJob({ appIds, source = 'admin-batch', skipRunningCheck = false, onFinish = null }) {
  if (!Array.isArray(appIds) || appIds.length === 0) {
    const err = new Error('没有需要翻译的应用');
    err.code = 'NOTHING_TO_TRANSLATE';
    throw err;
  }

  // 全局互斥：避免并发任务重复翻译同一应用（重复计费 + 相互覆盖）
  if (!skipRunningCheck) {
    const running = await findRunningJob();
    if (running) {
      const sourceLabel = { 'admin-batch': '后台批量翻译', 'admin-all': '后台翻译全部', pipeline: '流水线翻译' }[running.source] || running.source;
      const err = new Error(`已有正在运行的翻译任务（${sourceLabel} ${running.job_id}），请等待完成后再试，可在"翻译日志"页面查看进度`);
      err.code = 'JOB_ALREADY_RUNNING';
      throw err;
    }
  }

  const jobId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  // 任务落库（翻译日志页面的数据来源）
  await pool.query(`
    INSERT INTO translation_jobs (job_id, source, status, total, processed, success_count, error_count, errors, message, created_at, updated_at)
    VALUES ($1, $2, 'pending', $3, 0, 0, 0, '[]'::jsonb, $4, NOW(), NOW())
  `, [jobId, source, appIds.length, `共 ${appIds.length} 个应用待翻译`]);

  const job = {
    jobId,
    source,
    status: 'pending',
    total: appIds.length,
    processed: 0,
    successCount: 0,
    errorCount: 0,
    errors: [],
    message: `共 ${appIds.length} 个应用待翻译`,
    pending: [...appIds],
    cancelled: false,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    onFinish,
  };
  activeJobs.set(jobId, job);

  // 立即启动后台处理
  setImmediate(() => processNextBatch(jobId));

  return { jobId, total: appIds.length, status: 'pending' };
}

/**
 * 取消翻译任务
 */
async function cancelTranslateJob(jobId) {
  const job = activeJobs.get(jobId);
  if (job) {
    job.cancelled = true;
    return true;
  }
  // 内存中没有（可能是本进程重启前遗留，或流水线进程中的任务）：直接更新数据库
  const { rowCount } = await pool.query(`
    UPDATE translation_jobs SET
      status = 'cancelled',
      message = '已取消',
      finished_at = NOW(),
      updated_at = NOW()
    WHERE job_id = $1 AND status IN ('pending', 'running')
  `, [jobId]);
  return rowCount > 0;
}

/**
 * 查询单个任务状态（优先内存实时数据，回退数据库）
 */
async function getTranslateJobStatus(jobId) {
  const job = activeJobs.get(jobId);
  if (job) {
    return {
      jobId,
      source: job.source,
      status: job.status,
      total: job.total,
      processed: job.processed,
      successCount: job.successCount,
      errorCount: job.errorCount,
      errors: job.errors.slice(0, 50),
      cancelled: job.cancelled,
      message: job.message || null,
      createdAt: job.createdAt || null,
      finishedAt: job.finishedAt || null,
      percent: job.total > 0 ? Math.round((job.processed / job.total) * 100) : 0,
    };
  }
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
 * 分页查询翻译任务列表（附带僵尸任务回收）
 */
async function listTranslateJobs({ page = 1, pageSize = 20 } = {}) {
  await recoverStaleJobs();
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
  startTranslateJob,
  cancelTranslateJob,
  getTranslateJobStatus,
  listTranslateJobs,
  getTranslateJobDetail,
  getUnlocalizedAppIds,
  findRunningJob,
  recoverStaleJobs,
  activeJobs,
  TRANSLATE_BATCH_SIZE,
};
