/**
 * 同步管理控制器
 * 手动触发同步、查日志、配置 cron 周期
 * 支持并发线程数调节和中止
 */
const pool = require('../config/database');
const { fullSync, incrementalSync, abortSync, isAborted, getSyncStatus } = require('../services/syncService');
const { success, paginate, fail } = require('../utils/response');
const config = require('../config');

// 保存调度器引用，由 app.js 注入
let scheduleRef = null;

/**
 * 设置调度器引用（由 app.js 启动时调用）
 */
function setScheduleRef(ref) {
  scheduleRef = ref;
}

/**
 * POST /api/admin/sync/trigger
 * 手动触发全量同步（后台异步执行，日志通过 WebSocket 实时推送）
 * Body: { concurrency?: number } 指定并发线程数
 */
async function triggerSync(req, res) {
  const concurrency = parseInt(req.body.concurrency, 10) || undefined;
  const dataFilter = req.body.dataFilter || 'all';
  const contentRange = req.body.contentRange || null;

  // 立即返回：同步在后台执行，日志通过 socket.io 推送
  success(res, { syncId: Date.now().toString(36) }, '全量同步任务已启动，请查看实时日志');

  // 后台异步执行（不阻塞响应）
  process.nextTick(async () => {
    try {
      await fullSync(concurrency, dataFilter, contentRange);
      console.log('[Sync] triggerSync 后台全量同步完成');
    } catch (err) {
      console.error('[Sync] triggerSync 后台全量同步失败:', err.message);
    } finally {
      // 确保异常时也清理状态
      const { getSyncStatus } = require('../services/syncService');
      if (getSyncStatus().syncing) {
        const { abortSync } = require('../services/syncService');
        abortSync();
      }
    }
  });
}

/**
 * POST /api/admin/sync/trigger-incremental
 * 手动触发增量同步（只同步新应用）
 * Body: { concurrency?: number } 指定并发线程数
 */
async function triggerIncrementalSync(req, res) {
  const concurrency = parseInt(req.body.concurrency, 10) || undefined;
  const dataFilter = req.body.dataFilter || 'all';
  const contentRange = req.body.contentRange || null;

  success(res, { syncId: Date.now().toString(36) }, '增量同步任务已启动，请查看实时日志');

  process.nextTick(async () => {
    try {
      await incrementalSync(concurrency, dataFilter, contentRange);
      console.log('[Sync] triggerIncrementalSync 后台增量同步完成');
    } catch (err) {
      console.error('[Sync] triggerIncrementalSync 后台增量同步失败:', err.message);
    } finally {
      const { getSyncStatus } = require('../services/syncService');
      if (getSyncStatus().syncing) {
        const { abortSync } = require('../services/syncService');
        abortSync();
      }
    }
  });
}

/**
 * POST /api/admin/sync/abort
 * 中止正在执行的同步任务
 */
async function abortSyncHandler(req, res) {
  if (isAborted()) {
    return success(res, null, '同步已处于中止状态');
  }
  abortSync();
  return success(res, null, '已发送中止信号，等待 Worker 停止...');
}

/**
 * GET /api/admin/sync/logs
 * 同步日志分页查询
 */
async function getSyncLogs(req, res) {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const pageSize = parseInt(req.query.pageSize, 10) || 20;
    const offset = (page - 1) * pageSize;

    const countResult = await pool.query('SELECT COUNT(*) AS total FROM sync_logs');
    const total = parseInt(countResult.rows[0].total, 10);

    const listResult = await pool.query(
      'SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT $1 OFFSET $2',
      [pageSize, offset]
    );

    return paginate(res, listResult.rows, total, page, pageSize);
  } catch (err) {
    console.error('[Sync] getSyncLogs error:', err.message);
    return fail(res, '获取同步日志失败');
  }
}

/**
 * GET /api/admin/sync/config
 * 获取同步配置（含并发数）
 */
async function getSyncConfig(req, res) {
  try {
    const result = await pool.query("SELECT * FROM system_config WHERE key LIKE 'sync_%'");
    const configs = {};
    result.rows.forEach(r => {
      configs[r.key] = { value: r.value, remark: r.remark };
    });

    // 计算下次运行时间：从当前时间按 cron 表达式推算
    let nextRun = null;
    if (scheduleRef) {
      try {
        const { CronExpressionParser } = require('cron-parser');
        const interval = CronExpressionParser.parse(
          configs.sync_cron?.value || config.SYNC_CRON
        );
        nextRun = interval.next().toISOString();
      } catch (_) {
        // 解析失败时返回 null
      }
    }

    return success(res, {
      cron: configs.sync_cron?.value || config.SYNC_CRON,
      enabled: configs.sync_enabled?.value === 'true' || config.SYNC_ENABLED,
      concurrency: parseInt(configs.sync_concurrency?.value, 10) || config.SYNC_CONCURRENCY || 3,
      nextRun,
    });
  } catch (err) {
    console.error('[Sync] getSyncConfig error:', err.message);
    return fail(res, '获取同步配置失败');
  }
}

/**
 * PUT /api/admin/sync/config
 * 更新同步配置（含并发数）
 */
async function updateSyncConfig(req, res) {
  try {
    const { cron, enabled, concurrency } = req.body;

    if (cron) {
      await pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('sync_cron', $1, '同步周期 Cron 表达式')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [cron]
      );
    }
    if (enabled !== undefined) {
      await pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('sync_enabled', $1, '同步开关 true/false')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [enabled ? 'true' : 'false']
      );
    }
    if (concurrency !== undefined) {
      const raw = parseInt(concurrency, 10);
      const num = !isNaN(raw) ? Math.max(1, Math.min(20, raw)) : 3;
      await pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('sync_concurrency', $1, '并发同步线程数 1-20')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [String(num)]
      );
    }

    return success(res, null, '同步配置已更新');
  } catch (err) {
    console.error('[Sync] updateSyncConfig error:', err.message);
    return fail(res, '更新同步配置失败');
  }
}

/**
 * GET /api/admin/sync/status
 * 获取后端同步运行状态（前端刷新后恢复用）
 */
async function getSyncRunningStatus(req, res) {
  try {
    const status = getSyncStatus();
    return success(res, status);
  } catch (err) {
    console.error('[Sync] getSyncRunningStatus error:', err.message);
    return fail(res, '获取同步状态失败');
  }
}

module.exports = { setScheduleRef, triggerSync, triggerIncrementalSync, abortSyncHandler, getSyncLogs, getSyncConfig, updateSyncConfig, getSyncRunningStatus };