/**
 * 数据同步服务
 * 定时从 Flathub 官方 API 拉取数据，写入 apps_original 表
 * 同步永不修改 apps_localized 表
 * 支持并发池同步（多线程），用户可调并发数
 */
const pool = require('../config/database');
const config = require('../config');
const { AppError } = require('../utils/errorHandler');
const syncEmitter = require('./syncEmitter');
const { downloadLogo, downloadScreenshots } = require('../utils/mediaHelper');

const FLATHUB_API = config.FLATHUB_API_BASE;
const FLATHUB_API_KEY = config.FLATHUB_API_KEY;
const DEFAULT_CONCURRENCY = config.SYNC_CONCURRENCY;

// 中止信号（全局，每次 fullSync 开始时设置）
let abortController = null;

/**
 * 获取当前是否被中止
 */
function isAborted() {
  return abortController?.signal.aborted ?? false;
}

/**
 * 中止当前正在执行的同步
 */
function abortSync() {
  if (abortController) {
    abortController.abort();
  }
}

/**
 * 获取后端同步状态（前端刷新后恢复状态用）
 */
function getSyncStatus() {
  return {
    syncing: abortController !== null && !isAborted(),
  };
}

/**
 * 通用 HTTP GET 请求（支持 abort signal）
 */
async function httpGet(url, signal, extraHeaders = {}) {
  const timeout = AbortSignal.timeout(30000);

  const headers = {
    'Accept': 'application/json',
    ...extraHeaders,
  };
  if (FLATHUB_API_KEY) {
    headers['Authorization'] = `Bearer ${FLATHUB_API_KEY}`;
  }

  const response = await fetch(url, {
    headers,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response.json();
}

/**
 * 清洗关键词数组：去掉 Flathub 上游数据中混入的首尾引号/空白/制表符，
 * 过滤空串并按原顺序去重
 * 例如 '"game' / '"USB' / '\tadventure"' → 'game' / 'USB' / 'adventure'
 * 上游条目为 { keyword, count } 对象（保留 count），兼容历史纯字符串形态
 */
function sanitizeKeywords(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const isObject = raw !== null && typeof raw === 'object';
    const value = isObject ? raw.keyword : raw;
    const k = String(value ?? '')
      .replace(/^[\s"'\u201c\u201d\u2018\u2019]+/, '')
      .replace(/[\s"'\u201c\u201d\u2018\u2019]+$/, '')
      .trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(isObject ? { ...raw, keyword: k } : k);
  }
  return out;
}

/**
 * 将 Flathub 应用详情 UPSERT 到 apps_original（仅文本元数据，不涉及媒体下载）
 * metadata 合并时保留本地资源引用（_localLogo / _localScreenshots / _customLogo），
 * 并确保 apps_localized 存在空记录
 * 供全量同步 / 增量同步 / 元数据更新模式共用
 */
async function upsertAppOriginal(appId, detail) {
  // Set metadata last so all guards use the original source marker.
  const keepBuilder = "JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder'";
  await pool.query(`
    INSERT INTO apps_original (
      app_id, name_en, summary_en, description_en,
      developer_name, project_license, type,
      categories, screenshots, releases, metadata, keywords,
      urls, is_free_license, is_mobile_friendly, is_eol, synced_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW())
    ON DUPLICATE KEY UPDATE
      name_en = IF(${keepBuilder}, name_en, VALUES(name_en)),
      summary_en = IF(${keepBuilder}, summary_en, VALUES(summary_en)),
      description_en = IF(${keepBuilder}, description_en, VALUES(description_en)),
      developer_name = IF(${keepBuilder}, developer_name, VALUES(developer_name)),
      project_license = IF(${keepBuilder}, project_license, VALUES(project_license)),
      type = IF(${keepBuilder}, type, VALUES(type)),
      categories = IF(${keepBuilder}, categories, VALUES(categories)),
      screenshots = IF(${keepBuilder}, screenshots, VALUES(screenshots)),
      releases = IF(${keepBuilder}, releases, VALUES(releases)),
      keywords = IF(${keepBuilder}, keywords, VALUES(keywords)),
      urls = IF(${keepBuilder}, urls, VALUES(urls)),
      is_free_license = IF(${keepBuilder}, is_free_license, VALUES(is_free_license)),
      is_mobile_friendly = IF(${keepBuilder}, is_mobile_friendly, VALUES(is_mobile_friendly)),
      is_eol = IF(${keepBuilder}, is_eol, VALUES(is_eol)),
      synced_at = IF(${keepBuilder}, synced_at, NOW()),
      metadata = IF(${keepBuilder}, metadata, JSON_MERGE_PATCH(
        VALUES(metadata),
        JSON_OBJECT(
          '_localLogo', JSON_EXTRACT(metadata, '$._localLogo'),
          '_localScreenshots', JSON_EXTRACT(metadata, '$._localScreenshots'),
          '_customLogo', JSON_EXTRACT(metadata, '$._customLogo')
        )
      ))
  `, [
    appId,
    detail.name || '',
    detail.summary || '',
    detail.description || '',
    detail.developer_name || '',
    detail.project_license || '',
    detail.type || 'desktop-application',
    JSON.stringify(detail.categories || []),
    JSON.stringify(detail.screenshots || []),
    JSON.stringify(detail.releases || []),
    JSON.stringify({
      ...(detail.metadata || {}),
      _icon: detail.icon || null,
      _icons: detail.icons || [],
    }),
    JSON.stringify(sanitizeKeywords(detail.keywords)),
    JSON.stringify(detail.urls || {}),
    detail.is_free_license || false,
    detail.isMobileFriendly || false,
    detail.is_eol || false,
  ]);

  await pool.query(`
    INSERT INTO apps_localized (app_id, updated_at)
    VALUES ($1, NOW())
    ON DUPLICATE KEY UPDATE app_id = app_id
  `, [appId]);
}

/**
 * 并发池全量同步
 * @param {number} [concurrency] - 并发线程数（默认从 config 读取）
 * @param {string} [dataFilter] - 数据过滤：all / logo / screenshot
 * @param {object} [contentRange] - 同步范围（collections / picks / other / skipApps）
 * @param {object} [options] - 扩展选项
 * @param {boolean} [options.skipMedia] - true 时跳过 LOGO/截图下载（仅同步文本元数据）
 * @returns {object} { success, failed, total, duration }
 */
async function fullSync(concurrency, dataFilter, contentRange, options = {}) {
  // 创建新的 abort controller
  abortController = new AbortController();
  const signal = abortController.signal;
  const poolSize = concurrency || DEFAULT_CONCURRENCY;
  const skipMedia = options.skipMedia === true;

  const startTime = Date.now();
  let successCount = 0;
  let failedCount = 0;

  function emit(type, message) {
    const line = type === 'progress' ? message : `[${new Date().toLocaleTimeString()}] ${message}`;
    console.log(`[Sync] ${message}`);
    syncEmitter.emit('sync:log', { type, message: line, ts: Date.now() });
  }

  emit('info', '╔══════════════════════════════════════════════╗');
  if (contentRange?.skipApps) {
    emit('info', '║  Flathub 同步开始（仅 Meta 数据）           ║');
  } else {
    emit('info', '║        Flathub 全量同步开始                  ║');
  }
  emit('info', `║        并发线程数: ${String(poolSize).padEnd(21)}║`);
  emit('info', '╚══════════════════════════════════════════════╝');

  // 1. 获取应用 ID 列表（skipApps 时跳过）
  let appIds;
  if (contentRange?.skipApps) {
    emit('info', '◉ 已跳过应用同步，仅同步 Meta 数据');
    appIds = [];
  } else {
    try {
    if (dataFilter && dataFilter !== 'all') {
      if (dataFilter === 'logo') {
        emit('info', `◉ 数据过滤: 仅同步缺少 LOGO 的应用`);
        const result = await pool.query(
          `SELECT app_id FROM apps_original WHERE (NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') IS NULL OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') = '' OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') LIKE '/uploads/%') AND NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder')`
        );
        appIds = result.rows.map(r => r.app_id);
        emit('info', `✔ DB 查询完成，共 ${appIds.length} 个应用缺少 LOGO`);
      } else if (dataFilter === 'screenshot') {
        emit('info', `◉ 数据过滤: 仅同步缺少截图的的应用`);
        const result = await pool.query(
          `SELECT app_id FROM apps_original WHERE (NOT (JSON_TYPE(JSON_EXTRACT(metadata, '$._localScreenshots')) <=> 'ARRAY') OR JSON_LENGTH(JSON_EXTRACT(metadata, '$._localScreenshots')) = 0 OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localScreenshots')), 'null') LIKE '%/uploads/%') AND NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder')`
        );
        appIds = result.rows.map(r => r.app_id);
        emit('info', `✔ DB 查询完成，共 ${appIds.length} 个应用缺少截图`);
      } else {
        emit('info', '◉ 正在获取 Flathub 官方应用列表...');
        appIds = await httpGet(`${FLATHUB_API}/appstream`, signal);
        emit('success', `✔ 获取成功，共 ${appIds.length} 个应用`);
      }
    } else {
      emit('info', '◉ 正在获取 Flathub 官方应用列表...');
      appIds = await httpGet(`${FLATHUB_API}/appstream`, signal);
      emit('success', `✔ 获取成功，共 ${appIds.length} 个应用`);
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      emit('warn', '⚠ 同步已被用户中止');
      return { success: 0, failed: 0, total: 0, duration: 0, aborted: true };
    }
    emit('error', `✘ 获取应用列表失败: ${err.message}`);
    throw new AppError(`获取应用列表失败: ${err.message}`, 502);
  }
  } // end of else (not skipApps)

  if (!contentRange?.skipApps && (!appIds || appIds.length === 0)) {
    emit('warn', '⚠ 应用列表为空，无需同步');
    const duration = Math.round((Date.now() - startTime) / 1000);
    abortController = null;
    return { success: 0, failed: 0, total: 0, duration };
  }

  // skipApps 时直接跳到 Meta 同步
  if (contentRange?.skipApps) {
    const meta = await syncMetaCaches(signal, emit, contentRange, { skipMedia });
    const duration = Math.round((Date.now() - startTime) / 1000);

    emit('info', '');
    emit('info', '╔══════════════════════════════════════════════╗');
    emit('info', '║  Meta 数据同步完成！                        ║');
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', '╚══════════════════════════════════════════════╝');
    emit('done', '');
    cleanupSyncLogs().catch(err => console.error('[Sync] 清理日志失败:', err.message));
    abortController = null;
    return { success: 0, failed: 0, total: 0, duration, aborted: signal.aborted, skipped: true, meta };
  }

  emit('info', `◉ 启动 ${poolSize} 个并发 Worker 拉取应用详情（共 ${appIds.length} 个）`);
  emit('info', '');
  emit('progress', JSON.stringify({ current: 0, total: appIds.length }));

  // ===== 并发池核心逻辑 =====
  let currentIndex = 0; // 下一个要处理的队列位置（原子操作安全）
  const total = appIds.length;
  let emittedProgress = 0;

  /**
   * 单个应用同步任务
   */
  async function syncOneApp(index, appId) {
    // 获取详情
    const detail = await httpGet(
      `${FLATHUB_API}/appstream/${encodeURIComponent(appId)}`,
      signal
    );

    // 写入 apps_original（UPSERT，文本元数据；本地媒体引用保留）
    await upsertAppOriginal(appId, detail);

    // 下载 LOGO 和截图到本地（异步非阻塞，失败不影响同步）
    // skipMedia 时跳过：流水线场景下未配置 COS 时本地文件会随容器销毁
    if (!skipMedia) {
    try {
      const ssList = Array.isArray(detail.screenshots) ? detail.screenshots : [];
      if (detail.icon || ssList.length > 0) {
        const [logoResult, ssResults] = await Promise.all([
          detail.icon ? downloadLogo(appId, detail.icon) : Promise.resolve({ localUrl: null }),
          ssList.length > 0 ? downloadScreenshots(appId, ssList) : Promise.resolve([]),
        ]);
        const localLogo = logoResult.localUrl;
        if (localLogo || (Array.isArray(ssResults) && ssResults.length > 0)) {
          await pool.query(`
            UPDATE apps_original SET
              metadata = JSON_MERGE_PATCH(COALESCE(metadata, JSON_OBJECT()), CAST($1 AS JSON))
            WHERE app_id = $2
              AND NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder')
          `, [JSON.stringify({
                ...(localLogo ? { _localLogo: localLogo } : {}),
                ...(ssResults?.length ? { _localScreenshots: ssResults } : {}),
              }), appId]);
        }
      }
    } catch (err) {
      // 图片下载失败不影响同步结果，但记录日志便于排查
      console.warn(`[Sync] 媒体下载失败 ${appId}: ${err.message}`);
    }
    }

    return detail;
  }

  /**
   * Worker 函数：不断从队列取任务执行
   */
  async function worker() {
    let idx;
    while ((idx = currentIndex++) < total) {
      if (isAborted()) break;

      const appId = appIds[idx];
      try {
        const detail = await syncOneApp(idx, appId);
        successCount++;
        emit('item-ok', `  ✔ [${idx + 1}/${total}] ${appId} — ${detail.name || 'N/A'}`);
      } catch (err) {
        if (err.name === 'AbortError') break;
        failedCount++;
        emit('item-fail', `  ✘ [${idx + 1}/${total}] ${appId} — ${err.message.slice(0, 80)}`);
      }

      // 每完成 5 个或最后一个时推送进度
      const done = successCount + failedCount;
      if (done - emittedProgress >= 5 || done === total) {
        emittedProgress = done;
        emit('progress', JSON.stringify({ current: done, total }));
      }
    }
  }

  // 启动所有 Worker
  const workers = [];
  for (let i = 0; i < poolSize; i++) {
    workers.push(worker());
  }
  await Promise.allSettled(workers);

  const aborted = isAborted();
  const duration = Math.round((Date.now() - startTime) / 1000);

  // 推进最终进度
  emit('progress', JSON.stringify({ current: successCount + failedCount, total }));

  // 记录同步日志
  if (!aborted) {
    const syncStatus = failedCount ? (successCount ? 'partial' : 'failed') : 'success';
    await pool.query(`
      INSERT INTO sync_logs (task_name, status, message, duration, created_at)
      VALUES ($1, $2, $3, $4, NOW())
    `, [
      'full_sync',
      syncStatus,
      `成功: ${successCount}, 失败: ${failedCount}, 总计: ${total}`,
      duration,
    ]);
  }

  emit('info', '');
  if (aborted) {
    emit('warn', '╔══════════════════════════════════════════════╗');
    emit('warn', '║  同步已被用户手动中止                        ║');
    emit('warn', `║  已处理: ${String(successCount + failedCount).padEnd(30)}║`);
    emit('warn', '╚══════════════════════════════════════════════╝');
  } else {
    emit('info', '╔══════════════════════════════════════════════╗');
    emit('info', `║  全量同步完成！成功: ${String(successCount).padEnd(5)}失败: ${String(failedCount).padEnd(5)}║`);
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', '╚══════════════════════════════════════════════╝');
  }
  emit('done', '');

  // 同步收藏集和精选数据
  const meta = aborted ? null : await syncMetaCaches(signal, emit, contentRange, { skipMedia });

  // 清理过期日志（保留最近 1000 条）
  cleanupSyncLogs().catch(err => console.error('[Sync] 清理日志失败:', err.message));

  abortController = null;
  return { success: successCount, failed: failedCount, total, duration, aborted: signal.aborted, meta };
}

/**
 * 清理同步日志，保留最近 1000 条
 */
async function cleanupSyncLogs() {
  try {
    const result = await pool.query('SELECT COUNT(*) AS count FROM sync_logs');
    const count = parseInt(result.rows[0].count, 10);
    if (count > 1000) {
      await pool.query(`
        DELETE FROM sync_logs ORDER BY created_at ASC, id ASC LIMIT $1
      `, [count - 1000]);
      console.log(`[Sync] 日志清理完成: ${count} → 1000 条`);
    }
  } catch (err) {
    console.error('[Sync] 日志清理失败:', err.message);
  }
}

/**
 * 增量同步：仅同步新应用（apps_original 中不存在的 app_id）
 * 流程：获取 Flathub 官方列表 → 对比 DB 已有 ID → 只拉取新增的
 * @param {number} [concurrency] - 并发线程数（默认从 config 读取）
 * @param {string} [dataFilter] - 数据过滤：all / logo / screenshot
 * @param {object} [contentRange] - 同步范围（collections / picks / other / skipApps）
 * @param {object} [options] - 扩展选项
 * @param {boolean} [options.skipMedia] - true 时跳过 LOGO/截图下载（仅同步文本元数据）
 * @returns {object} { success, failed, total, duration }
 */
async function incrementalSync(concurrency, dataFilter, contentRange, options = {}) {
  abortController = new AbortController();
  const signal = abortController.signal;
  const poolSize = concurrency || DEFAULT_CONCURRENCY;
  const skipMedia = options.skipMedia === true;

  const startTime = Date.now();
  let successCount = 0;
  let failedCount = 0;

  function emit(type, message) {
    const line = type === 'progress' ? message : `[${new Date().toLocaleTimeString()}] ${message}`;
    console.log(`[Sync-Incr] ${message}`);
    syncEmitter.emit('sync:log', { type, message: line, ts: Date.now() });
  }

  emit('info', '╔══════════════════════════════════════════════╗');
  if (contentRange?.skipApps) {
    emit('info', '║  Flathub 增量同步开始（仅 Meta 数据）       ║');
  } else {
    emit('info', '║        Flathub 增量同步开始                  ║');
  }
  emit('info', `║        并发线程数: ${String(poolSize).padEnd(21)}║`);
  emit('info', '╚══════════════════════════════════════════════╝');

  // 1. 获取应用 ID 列表（skipApps 时跳过）
  let appIds;
  if (contentRange?.skipApps) {
    emit('info', '◉ 已跳过应用同步，仅同步 Meta 数据');
    appIds = [];
  } else {
    try {
      if (dataFilter && dataFilter !== 'all') {
      if (dataFilter === 'logo') {
        emit('info', `◉ 数据过滤: 仅同步缺少 LOGO 的应用`);
        const result = await pool.query(
          `SELECT app_id FROM apps_original WHERE (NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') IS NULL OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') = '' OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') LIKE '/uploads/%') AND NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder')`
        );
        appIds = result.rows.map(r => r.app_id);
        emit('info', `✔ DB 查询完成，共 ${appIds.length} 个应用缺少 LOGO`);
      } else if (dataFilter === 'screenshot') {
        emit('info', `◉ 数据过滤: 仅同步缺少截图的的应用`);
        const result = await pool.query(
          `SELECT app_id FROM apps_original WHERE (NOT (JSON_TYPE(JSON_EXTRACT(metadata, '$._localScreenshots')) <=> 'ARRAY') OR JSON_LENGTH(JSON_EXTRACT(metadata, '$._localScreenshots')) = 0 OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localScreenshots')), 'null') LIKE '%/uploads/%') AND NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder')`
        );
        appIds = result.rows.map(r => r.app_id);
        emit('info', `✔ DB 查询完成，共 ${appIds.length} 个应用缺少截图`);
      }
    } else {
      emit('info', '◉ 正在获取 Flathub 官方应用列表...');
      appIds = await httpGet(`${FLATHUB_API}/appstream`, signal);
      emit('success', `✔ 获取成功，共 ${appIds.length} 个应用`);
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      emit('warn', '⚠ 增量同步已被用户中止');
      return { success: 0, failed: 0, total: 0, duration: 0, aborted: true };
    }
    emit('error', `✘ 获取应用列表失败: ${err.message}`);
    throw new AppError(`获取应用列表失败: ${err.message}`, 502);
  }
  } // end of else (not skipApps)

  // skipApps 时直接跳到 Meta 同步
  if (contentRange?.skipApps) {
    const meta = await syncMetaCaches(signal, emit, contentRange, { skipMedia });
    const duration = Math.round((Date.now() - startTime) / 1000);

    emit('info', '');
    emit('info', '╔══════════════════════════════════════════════╗');
    emit('info', '║  Meta 数据同步完成！                        ║');
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', '╚══════════════════════════════════════════════╝');
    emit('done', '');
    cleanupSyncLogs().catch(err => console.error('[Sync] 清理日志失败:', err.message));
    abortController = null;
    return { success: 0, failed: 0, total: 0, duration, aborted: signal.aborted, skipped: true, meta };
  }

  // For dataFilter mode, use filtered appIds directly (already in DB)
  // For normal mode, compute diff with existing DB records for incremental sync
  let newAppIds;
  let totalNew;
  let totalExisting = 0;

  if (dataFilter && dataFilter !== 'all') {
    newAppIds = appIds;
    totalNew = newAppIds.length;
    emit('info', `◉ 数据过滤同步: 将同步 ${totalNew} 个应用`);
    emit('info', '');
  } else {
    // 2. 查询 DB 中已有的 app_id
    let existingIds;
    try {
      const result = await pool.query('SELECT app_id FROM apps_original');
      existingIds = new Set(result.rows.map(r => r.app_id));
    } catch (_) {
      existingIds = new Set();
    }

    // 3. 计算差异：只处理新应用
    newAppIds = appIds.filter(id => !existingIds.has(id));
    totalNew = newAppIds.length;
    totalExisting = appIds.length - totalNew;

    emit('info', `◉ 已有应用: ${totalExisting} 个，新增应用: ${totalNew} 个`);
    emit('info', '');
  }

  if (totalNew === 0) {
    emit('success', '✔ 没有发现新应用，无需同步');
    const duration = Math.round((Date.now() - startTime) / 1000);
    // 记录同步日志
    await pool.query(`
      INSERT INTO sync_logs (task_name, status, message, duration, created_at)
      VALUES ($1, $2, $3, $4, NOW())
    `, ['incremental_sync', 'success', '无需同步，没有新应用', duration]);

    // 即使没有新应用，也刷新缓存数据（收藏集、精选、分类等）
    emit('info', '');
    emit('info', '◉ ──── 刷新 Meta 缓存数据 ────');
    const meta = await syncMetaCaches(signal, emit, contentRange, { skipMedia });

    emit('info', '');
    emit('info', '╔══════════════════════════════════════════════╗');
    emit('info', '║  增量同步完成，无新应用                      ║');
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', '╚══════════════════════════════════════════════╝');
    emit('done', '');
    abortController = null;
    return { success: 0, failed: 0, total: 0, duration, aborted: signal.aborted, meta };
  }

  emit('progress', JSON.stringify({ current: 0, total: totalNew }));

  // ===== 并发池核心逻辑（同 fullSync，但只处理 newAppIds） =====
  let currentIndex = 0;
  let emittedProgress = 0;

  // syncOneApp 复用闭包中的 signal

  async function worker() {
    let idx;
    while ((idx = currentIndex++) < totalNew) {
      if (isAborted()) break;

      const appId = newAppIds[idx];
      try {
        const detail = await httpGet(
          `${FLATHUB_API}/appstream/${encodeURIComponent(appId)}`,
          signal
        );

        await upsertAppOriginal(appId, detail);

        // 下载 LOGO 和截图到本地（skipMedia 时跳过）
        if (!skipMedia) {
        try {
          const ssList = Array.isArray(detail.screenshots) ? detail.screenshots : [];
          if (detail.icon || ssList.length > 0) {
            const [logoResult, ssResults] = await Promise.all([
              detail.icon ? downloadLogo(appId, detail.icon) : Promise.resolve({ localUrl: null }),
              ssList.length > 0 ? downloadScreenshots(appId, ssList) : Promise.resolve([]),
            ]);
            const localLogo = logoResult.localUrl;
            if (localLogo || (Array.isArray(ssResults) && ssResults.length > 0)) {
              await pool.query(`
                UPDATE apps_original SET
                  metadata = JSON_MERGE_PATCH(COALESCE(metadata, JSON_OBJECT()), CAST($1 AS JSON))
                WHERE app_id = $2
              `, [JSON.stringify({
                ...(localLogo ? { _localLogo: localLogo } : {}),
                ...(ssResults?.length ? { _localScreenshots: ssResults } : {}),
              }), appId]);
            }
          }
        } catch (err) {
          // 图片下载失败不影响同步结果，但记录日志便于排查
          console.warn(`[Sync] 增量媒体下载失败 ${appId}: ${err.message}`);
        }
        }

        successCount++;
        emit('item-ok', `  ✔ [${idx + 1}/${totalNew}] ${appId} — ${detail.name || 'N/A'}`);
      } catch (err) {
        if (err.name === 'AbortError') break;
        failedCount++;
        emit('item-fail', `  ✘ [${idx + 1}/${totalNew}] ${appId} — ${err.message.slice(0, 80)}`);
      }

      const done = successCount + failedCount;
      if (done - emittedProgress >= 5 || done === totalNew) {
        emittedProgress = done;
        emit('progress', JSON.stringify({ current: done, total: totalNew }));
      }
    }
  }

  const workers = [];
  for (let i = 0; i < poolSize; i++) {
    workers.push(worker());
  }
  await Promise.allSettled(workers);

  const aborted = isAborted();
  const duration = Math.round((Date.now() - startTime) / 1000);

  emit('progress', JSON.stringify({ current: successCount + failedCount, total: totalNew }));

  // 记录同步日志
  if (!aborted) {
    const syncStatus = failedCount ? (successCount ? 'partial' : 'failed') : 'success';
    const allCount = totalExisting + successCount + failedCount;
    await pool.query(`
      INSERT INTO sync_logs (task_name, status, message, duration, created_at)
      VALUES ($1, $2, $3, $4, NOW())
    `, [
      'incremental_sync',
      syncStatus,
      `新增: ${successCount}, 失败: ${failedCount}, 已有: ${totalExisting}, 总计: ${allCount}`,
      duration,
    ]);
  }

  emit('info', '');
  if (aborted) {
    emit('warn', '╔══════════════════════════════════════════════╗');
    emit('warn', '║  增量同步已被用户中止                        ║');
    emit('warn', `║  已处理: ${String(successCount + failedCount).padEnd(22)}/ ${totalNew}║`);
    emit('warn', '╚══════════════════════════════════════════════╝');
  } else {
    emit('info', '╔══════════════════════════════════════════════╗');
    emit('info', `║  增量同步完成！新增: ${String(successCount).padEnd(5)}失败: ${String(failedCount).padEnd(5)}║`);
    emit('info', `║  已有: ${String(totalExisting).padEnd(30)}║`);
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', '╚══════════════════════════════════════════════╝');
  }
  emit('done', '');

  // 同步收藏集和精选数据（增量同步也刷新缓存）
  const meta = aborted ? null : await syncMetaCaches(signal, emit, contentRange, { skipMedia });

  // 清理过期日志（保留最近 1000 条）
  cleanupSyncLogs().catch(err => console.error('[Sync] 清理日志失败:', err.message));

  abortController = null;
  return { success: successCount, failed: failedCount, total: totalNew, totalExisting, duration, aborted: signal.aborted, meta };
}


/**
 * 更新现有应用元数据（含版本历史 / releases）
 * 只刷新已入库应用（apps_original 现有 app_id）的文本元数据：
 *   - 不下载媒体（LOGO/截图完全不动）
 *   - 不刷新收藏集 / 分类 / 关键词等 Meta 缓存
 * 适用于：定时刷新版本历史、手动"更新应用元数据"按钮
 * @param {number} [concurrency] - 并发线程数（默认从 config 读取）
 * @returns {object} { success, failed, total, duration, aborted }
 */
async function updateExistingAppsSync(concurrency) {
  abortController = new AbortController();
  const signal = abortController.signal;
  const poolSize = concurrency || DEFAULT_CONCURRENCY;

  const startTime = Date.now();
  let successCount = 0;
  let failedCount = 0;

  function emit(type, message) {
    const line = type === 'progress' ? message : `[${new Date().toLocaleTimeString()}] ${message}`;
    console.log(`[Sync] ${message}`);
    syncEmitter.emit('sync:log', { type, message: line, ts: Date.now() });
  }

  emit('info', '╔══════════════════════════════════════════════╗');
  emit('info', '║  更新应用元数据开始（含版本历史，不含媒体）  ║');
  emit('info', `║        并发线程数: ${String(poolSize).padEnd(21)}║`);
  emit('info', '╚══════════════════════════════════════════════╝');

  // 1. 取已入库应用（不拉 Flathub 全量列表，不引入新应用）；
  //    排除自建应用（_origin='builder'）：它们不在 Flathub 官方源，遍历只会产生 404 失败噪音
  let appIds;
  try {
    const { rows } = await pool.query(
      `SELECT app_id FROM apps_original WHERE NOT (JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder') ORDER BY app_id`
    );
    appIds = rows.map(r => r.app_id);
  } catch (err) {
    emit('error', `✘ 查询已入库应用失败: ${err.message}`);
    abortController = null;
    throw new AppError(`查询已入库应用失败: ${err.message}`, 500);
  }

  if (appIds.length === 0) {
    emit('warn', '⚠ 数据库中没有应用，无需更新');
    abortController = null;
    return { success: 0, failed: 0, total: 0, duration: 0 };
  }
  emit('success', `✔ 待更新 ${appIds.length} 个应用（版本历史 / 摘要 / 描述等文本元数据）`);
  emit('progress', JSON.stringify({ current: 0, total: appIds.length }));

  // 2. 并发池逐个拉取 Flathub 详情并 UPSERT（不碰媒体）
  let currentIndex = 0;
  const total = appIds.length;
  let emittedProgress = 0;

  async function worker() {
    let idx;
    while ((idx = currentIndex++) < total) {
      if (isAborted()) break;

      const appId = appIds[idx];
      try {
        const detail = await httpGet(
          `${FLATHUB_API}/appstream/${encodeURIComponent(appId)}`,
          signal
        );
        await upsertAppOriginal(appId, detail);
        successCount++;
        emit('item-ok', `  ✔ [${idx + 1}/${total}] ${appId} — ${(detail.releases || [])[0]?.version || 'N/A'}`);
      } catch (err) {
        if (err.name === 'AbortError') break;
        failedCount++;
        emit('item-fail', `  ✘ [${idx + 1}/${total}] ${appId} — ${err.message.slice(0, 80)}`);
      }

      // 每完成 5 个或最后一个时推送进度
      const done = successCount + failedCount;
      if (done - emittedProgress >= 5 || done === total) {
        emittedProgress = done;
        emit('progress', JSON.stringify({ current: done, total }));
      }
    }
  }

  const workers = [];
  for (let i = 0; i < poolSize; i++) {
    workers.push(worker());
  }
  await Promise.allSettled(workers);

  const aborted = isAborted();
  const duration = Math.round((Date.now() - startTime) / 1000);

  emit('progress', JSON.stringify({ current: successCount + failedCount, total }));

  // 3. 记录同步日志
  if (!aborted) {
    const syncStatus = failedCount ? (successCount ? 'partial' : 'failed') : 'success';
    await pool.query(`
      INSERT INTO sync_logs (task_name, status, message, duration, created_at)
      VALUES ($1, $2, $3, $4, NOW())
    `, [
      'update_meta',
      syncStatus,
      `成功: ${successCount}, 失败: ${failedCount}, 总计: ${total}`,
      duration,
    ]);
  }

  emit('info', '');
  if (aborted) {
    emit('warn', `⚠ 元数据更新已被中止（已处理 ${successCount + failedCount}/${total}）`);
  } else {
    emit('info', `╔══════════════════════════════════════════════╗`);
    emit('info', `║  元数据更新完成！成功: ${String(successCount).padEnd(5)}失败: ${String(failedCount).padEnd(5)}║`);
    emit('info', `║  耗时: ${duration}s                               ║`);
    emit('info', `╚══════════════════════════════════════════════╝`);
  }
  emit('done', '');

  cleanupSyncLogs().catch(err => console.error('[Sync] 清理日志失败:', err.message));

  abortController = null;
  return { success: successCount, failed: failedCount, total, duration, aborted };
}

function parseJsonColumn(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

/**
 * 收藏集 / 精选引用但 apps_original 中缺失的应用补齐
 *
 * Flathub 的 /appstream 全量列表更新滞后于收藏集接口，新应用会先出现在
 * popular / recently-added 等收藏集里，增量同步的差集发现不了它们，
 * 导致前端能看到卡片、点进详情却 404。这里按已同步的收藏集引用做一次兜底。
 */
async function backfillCollectionApps(signal, emit, skipMedia) {
  const ids = new Set();

  const collections = await pool.query(
    "SELECT raw_data FROM collection_cache WHERE collection_type IN ($1)",
    [['popular', 'trending', 'recently-added', 'recently-updated', 'mobile']]
  );
  for (const row of collections.rows) {
    const raw = parseJsonColumn(row.raw_data);
    const list = Array.isArray(raw) ? raw : (raw?.hits ?? raw?.apps);
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const id = item?.app_id || item?.id;
      if (id) ids.add(id);
    }
  }

  const picks = await pool.query('SELECT app_id, date_info FROM app_picks');
  for (const row of picks.rows) {
    if (row.app_id) ids.add(row.app_id);
    const info = parseJsonColumn(row.date_info);
    if (Array.isArray(info?.apps)) {
      for (const item of info.apps) {
        if (item?.app_id) ids.add(item.app_id);
      }
    }
  }

  if (ids.size === 0) return { total: 0, success: 0, failed: 0 };

  const allIds = [...ids];
  const existing = new Set();
  for (let i = 0; i < allIds.length; i += 500) {
    const batch = allIds.slice(i, i + 500);
    const { rows } = await pool.query('SELECT app_id FROM apps_original WHERE app_id IN ($1)', [batch]);
    for (const row of rows) existing.add(row.app_id);
  }

  const missing = allIds.filter((id) => !existing.has(id));
  if (missing.length === 0) {
    emit('info', '  ✔ 收藏集引用的应用均已入库');
    return { total: 0, success: 0, failed: 0 };
  }

  emit('info', `◉ 收藏集引用了 ${missing.length} 个未入库应用，开始补齐...`);
  let success = 0;
  let failed = 0;
  let index = 0;

  async function worker() {
    while (index < missing.length) {
      const i = index++;
      if (isAborted()) break;
      const appId = missing[i];
      try {
        const detail = await httpGet(`${FLATHUB_API}/appstream/${encodeURIComponent(appId)}`, signal);
        await upsertAppOriginal(appId, detail);

        if (!skipMedia) {
          try {
            const screenshots = Array.isArray(detail.screenshots) ? detail.screenshots : [];
            if (detail.icon || screenshots.length > 0) {
              const [logoResult, ssResults] = await Promise.all([
                detail.icon ? downloadLogo(appId, detail.icon) : Promise.resolve({ localUrl: null }),
                screenshots.length > 0 ? downloadScreenshots(appId, screenshots) : Promise.resolve([]),
              ]);
              const localLogo = logoResult.localUrl;
              if (localLogo || (Array.isArray(ssResults) && ssResults.length > 0)) {
                await pool.query(`
                  UPDATE apps_original SET
                    metadata = JSON_MERGE_PATCH(COALESCE(metadata, JSON_OBJECT()), CAST($1 AS JSON))
                  WHERE app_id = $2
                `, [JSON.stringify({
                  ...(localLogo ? { _localLogo: localLogo } : {}),
                  ...(ssResults?.length ? { _localScreenshots: ssResults } : {}),
                }), appId]);
              }
            }
          } catch (err) {
            console.warn(`[Sync] 补齐媒体失败 ${appId}: ${err.message}`);
          }
        }

        success++;
        emit('item-ok', `  ✔ 补齐 [${i + 1}/${missing.length}] ${appId} — ${detail.name || 'N/A'}`);
      } catch (err) {
        if (err.name === 'AbortError') break;
        failed++;
        emit('item-fail', `  ✘ 补齐 [${i + 1}/${missing.length}] ${appId} — ${err.message.slice(0, 80)}`);
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(DEFAULT_CONCURRENCY, missing.length); i++) workers.push(worker());
  await Promise.allSettled(workers);

  emit(failed ? 'warn' : 'success', `  收藏集应用补齐完成：成功 ${success}，失败 ${failed}`);
  return { total: missing.length, success, failed };
}

async function syncMetaCaches(signal, emit, contentRange, { skipMedia = false } = {}) {
  const started = Date.now();
  const results = [];
  const record = (name, ok) => results.push({ name, ok });
  emit('info', '◉ ──── 同步 Meta 数据 ────');
  await syncCollectionCache(signal, emit, contentRange?.collections, record);
  await syncCategoriesCache(signal, emit, contentRange?.other?.includes('categories'), record);
  await syncKeywordsCache(signal, emit, contentRange?.other?.includes('keywords'), record);
  await syncDevelopersCache(signal, emit, contentRange?.other?.includes('developers'), record);
  await syncAppPicksCache(signal, emit, contentRange?.picks, record);

  // 收藏集更新比 /appstream 全量列表快，补齐其中尚未入库的应用，避免详情页 404
  try {
    await backfillCollectionApps(signal, emit, skipMedia);
    record('收藏集应用补齐', true);
  } catch (err) {
    record('收藏集应用补齐', false);
    emit('warn', `  ⚠ 收藏集应用补齐失败: ${err.message.slice(0, 80)}`);
  }

  const failures = results.filter(({ ok }) => !ok).map(({ name }) => name);
  const failed = failures.length;
  const success = results.length - failed;
  const status = signal.aborted ? 'cancelled' : failed ? (success ? 'partial' : 'failed') : 'success';
  const message = `元数据成功 ${success} 项，失败 ${failed} 项${failed ? '（' + failures.join('、') + '）' : ''}`;
  await pool.query(`
    INSERT INTO sync_logs (task_name, status, message, duration, created_at)
    VALUES ('meta_sync', $1, $2, $3, NOW())
  `, [status, message, Math.round((Date.now() - started) / 1000)]);
  emit(failed ? 'warn' : 'info', message);
  return { success, failed };
}

/**
 * 同步 Flathub 收藏集缓存（popular / trending / recently-updated / mobile）
 * 按 collection_type 逐条 GET，存入 collection_cache 表（UPSERT）
 */
async function syncCollectionCache(signal, emit, collectionsFilter, record = () => {}) {
  const allTypes = ['popular', 'trending', 'recently-added', 'recently-updated', 'mobile'];
  const types = collectionsFilter ? allTypes.filter(t => collectionsFilter.includes(t)) : allTypes;
  emit('info', '╔══════════════════════════════════════════════╗');
  emit('info', '║  收藏集缓存同步                              ║');
  emit('info', '╚══════════════════════════════════════════════╝');

  for (const type of types) {
    if (isAborted()) break;
    try {
      const data = await httpGet(`${FLATHUB_API}/collection/${type}?locale=en`, signal);
      // 支持 { hits: [...] }, { apps: [...] }, [...] 三种格式
      const apps = Array.isArray(data) ? data : data?.hits ?? data?.apps;
      if (!Array.isArray(apps)) throw new Error('上游收藏集格式无效');
      const count = apps.length;
      await pool.query(`
        INSERT INTO collection_cache (collection_type, raw_data, synced_at)
        VALUES ($1, $2, NOW())
        ON DUPLICATE KEY UPDATE
          raw_data = $2, synced_at = NOW()
      `, [type, JSON.stringify(data)]);
      record(`收藏集/${type}`, true);
      emit('success', `  ✔ 收藏集 [${type}] → ${count} 个应用`);
    } catch (err) {
      if (err.name === 'AbortError') break;
      record(`收藏集/${type}`, false);
      emit('warn', `  ⚠ 收藏集 [${type}] 同步失败: ${err.message.slice(0, 80)}`);
    }
  }

}

/**
 * 同步 Flathub App Picks（每日 / 每周精选）
 */
async function syncAppPicksCache(signal, emit, picksFilter, record = () => {}) {
  const today = new Date().toISOString().split('T')[0];
  const allPicks = [
    { pickType: 'day', url: `${FLATHUB_API}/app-picks/app-of-the-day/${today}` },
    { pickType: 'week', url: `${FLATHUB_API}/app-picks/apps-of-the-week/${today}` },
  ];
  const picks = picksFilter ? allPicks.filter(p => picksFilter.includes(p.pickType)) : allPicks;
  emit('info', '◉ 正在同步 Flathub App Picks...');

  for (const pick of picks) {
    if (isAborted()) break;
    try {
      const data = await httpGet(pick.url, signal);
      if (pick.pickType === 'day') {
        const appId = data.app_id || null;
        if (appId) {
          await pool.query(`
            INSERT INTO app_picks (pick_type, app_id, date_info, synced_at)
            VALUES ($1, $2, $3, NOW())
            ON DUPLICATE KEY UPDATE
              app_id = $2, date_info = $3, synced_at = NOW()
          `, [pick.pickType, appId, JSON.stringify(data)]);
          emit('success', `  ✔ App Pick [app-of-the-day] → ${appId}`);
        } else {
          throw new Error('每日精选缺少应用 ID');
        }
      } else {
        // week: 返回 { apps: [{ app_id, position, isFullscreen }, ...] }
        if (!Array.isArray(data?.apps)) throw new Error('每周精选格式无效');
        const apps = data.apps;
        const appIds = apps.map(a => a.app_id).filter(Boolean);
        // 使用第一个 app_id 作为主标识，完整列表存入 date_info
        const primaryAppId = appIds[0] || null;
        await pool.query(`
          INSERT INTO app_picks (pick_type, app_id, date_info, synced_at)
          VALUES ($1, $2, $3, NOW())
          ON DUPLICATE KEY UPDATE
            app_id = $2, date_info = $3, synced_at = NOW()
        `, [pick.pickType, primaryAppId, JSON.stringify(data)]);
        if (appIds.length > 0) {
          emit('success', `  ✔ App Pick [apps-of-the-week] → ${appIds.join(', ')}`);
        } else {
          emit('warn', `  ⚠ App Pick [apps-of-the-week] 返回空数据`);
        }
      }
      record(`精选/${pick.pickType}`, true);
    } catch (err) {
      if (err.name === 'AbortError') break;
      record(`精选/${pick.pickType}`, false);
      emit('warn', `  ⚠ App Pick [app-of-the-${pick.pickType}] 同步失败: ${err.message.slice(0, 80)}`);
    }
  }

}

/**
 * 同步 Flathub 分类列表缓存 GET /collection/category
 */
async function syncCategoriesCache(signal, emit, enabled = true, record = () => {}) {
  if (!enabled) return;
  emit('info', '◉ 正在同步分类列表...');
  if (isAborted()) return;
  try {
    const data = await httpGet(`${FLATHUB_API}/collection/category`, signal);
    const count = Array.isArray(data) ? data.length : (Array.isArray(data.categories) ? data.categories.length : '?');
    await pool.query(`
      INSERT INTO api_cache (cache_key, raw_data, synced_at)
      VALUES ($1, $2, NOW())
      ON DUPLICATE KEY UPDATE raw_data = $2, synced_at = NOW()
    `, ['categories', JSON.stringify(data)]);
    record('分类', true);
    emit('success', `  ✔ 分类列表 → ${count} 个分类`);
  } catch (err) {
    if (err.name === 'AbortError') return;
    record('分类', false);
    emit('warn', `  ⚠ 分类列表同步失败: ${err.message.slice(0, 80)}`);
  }
}

/**
 * 同步 Flathub 关键词列表缓存 GET /collection/keywords
 */
async function syncKeywordsCache(signal, emit, enabled = true, record = () => {}) {
  if (!enabled) return;
  emit('info', '◉ 正在同步关键词列表...');
  if (isAborted()) return;
  try {
    const data = await httpGet(`${FLATHUB_API}/collection/keywords`, signal);
    // 清洗上游脏字符（首尾引号/空白/制表符），与 apps_original.keywords 的清洗规则一致
    if (Array.isArray(data.keywords)) {
      data.keywords = sanitizeKeywords(data.keywords);
      data.total = data.keywords.length;
    }
    const count = data.total || (Array.isArray(data.keywords) ? data.keywords.length : '?');
    await pool.query(`
      INSERT INTO api_cache (cache_key, raw_data, synced_at)
      VALUES ($1, $2, NOW())
      ON DUPLICATE KEY UPDATE raw_data = $2, synced_at = NOW()
    `, ['keywords', JSON.stringify(data)]);
    record('关键词', true);
    emit('success', `  ✔ 关键词列表 → ${count} 个关键词`);
  } catch (err) {
    if (err.name === 'AbortError') return;
    record('关键词', false);
    emit('warn', `  ⚠ 关键词列表同步失败: ${err.message.slice(0, 80)}`);
  }
}

/**
 * 同步 Flathub 开发者列表缓存 GET /collection/developer
 */
async function syncDevelopersCache(signal, emit, enabled = true, record = () => {}) {
  if (!enabled) return;
  emit('info', '◉ 正在同步开发者列表...');
  if (isAborted()) return;
  try {
    const data = await httpGet(`${FLATHUB_API}/collection/developer`, signal);
    const count = data.total || (Array.isArray(data.developers) ? data.developers.length : '?');
    await pool.query(`
      INSERT INTO api_cache (cache_key, raw_data, synced_at)
      VALUES ($1, $2, NOW())
      ON DUPLICATE KEY UPDATE raw_data = $2, synced_at = NOW()
    `, ['developers', JSON.stringify(data)]);
    record('开发者', true);
    emit('success', `  ✔ 开发者列表 → ${count} 个开发者`);
  } catch (err) {
    if (err.name === 'AbortError') return;
    record('开发者', false);
    emit('warn', `  ⚠ 开发者列表同步失败: ${err.message.slice(0, 80)}`);
  }
}

module.exports = { fullSync, incrementalSync, updateExistingAppsSync, abortSync, isAborted, getSyncStatus, syncCollectionCache, syncAppPicksCache, syncCategoriesCache, syncKeywordsCache, syncDevelopersCache };
