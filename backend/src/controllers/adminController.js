/**
 * 管理员后台 API 控制器
 * 应用管理：分页列表、编辑本地化、重置、搜索筛选
 */
const pool = require('../config/database');
const { getAppList, buildAppDetail, getDashboardStats } = require('../services/appService');
const { success, paginate, fail } = require('../utils/response');
const { parseJson } = require('../utils/json');
const cosHelper = require('../utils/cosHelper');
const fs = require('fs');
const path = require('path');

/**
 * 后台翻译任务队列（内存存储）
 * jobId -> { status, total, processed, successCount, errorCount, errors, pending, cancelled }
 */
const translationJobs = {};
let jobIdCounter = 0;

/**
 * 后台处理单个应用的翻译并保存
 */
async function translateSingleApp(appId) {
  const { translateAppData } = require('../services/aiService');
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
 * 延时工具函数
 */
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 后台轮询处理下一批（5条，批量查询并统一发送给AI翻译）
 */
async function processNextBatch(jobId) {
  const job = translationJobs[jobId];
  if (!job || job.cancelled) return;

  const batch = job.pending.splice(0, 5);
  if (batch.length === 0) {
    job.status = 'completed';
    job.finishedAt = new Date().toISOString();
    console.log(`[TranslateJob ${jobId}] 全部完成: ${job.successCount}/${job.total} 成功`);
    return;
  }

  job.status = 'running';
  job.currentBatch = batch;
  console.log(`[TranslateJob ${jobId}] 开始批次 ${job.processed + 1}-${Math.min(job.processed + batch.length, job.total)} (${batch.length}条)`);

  try {
    // 一次性查询所有应用数据
    const { rows } = await pool.query(
      'SELECT app_id, name_en, summary_en, description_en FROM apps_original WHERE app_id = ANY($1)',
      [batch]
    );

    // 调用批量翻译接口（所有记录一次性发送给AI）
    const { translateBatchAppData } = require('../services/aiService');
    const translatedList = await translateBatchAppData(rows);

    // 逐条保存翻译结果，失败则跳过
    for (const translated of translatedList) {
      try {
        await pool.query(`
          INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
          VALUES ($1, $2, $3, NOW())
          ON CONFLICT (app_id) DO UPDATE SET
            summary_zh = EXCLUDED.summary_zh,
            description_zh = EXCLUDED.description_zh,
            updated_at = NOW()
        `, [translated.app_id, translated.summary_zh || null, translated.description_zh || null]);
        job.successCount++;
      } catch (e) {
        console.error(`[TranslateJob ${jobId}] ${translated.app_id} 保存失败已跳过: ${e.message}`);
      }
    }
  } catch (e) {
    console.error(`[TranslateJob ${jobId}] 批次处理失败已跳过: ${e.message}`);
  }

  job.processed += batch.length;

  // 当前批次完成，立即处理下一批
  setImmediate(() => processNextBatch(jobId));
}

/**
 * GET /api/admin/dashboard/stats
 * 仪表盘统计数据
 */
async function dashboardStats(req, res) {
  try {
    const stats = await getDashboardStats();
    return success(res, stats);
  } catch (err) {
    console.error('[Admin] dashboardStats error:', err.message);
    return fail(res, '获取统计数据失败');
  }
}

/**
 * GET /api/admin/apps
 * 应用分页列表（支持搜索、筛选、排序）
 */
async function listApps(req, res) {
  try {
    const { page = 1, pageSize = 20, keyword, localized, nameLocalized, recommended, hidden, sortField, sortOrder, dataFilter, hasLogo, screenshotStatus } = req.query;
    const result = await getAppList({
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10),
      keyword,
      localized,
      nameLocalized,
      recommended,
      hidden,
      sortField,
      sortOrder,
      dataFilter,
      hasLogo,
      screenshotStatus,
    });

    // 解析 JSONB 字段
    const list = (result.list || []).map((row) => {
      const metadata = parseJson(row.metadata) || {};
      // 从 metadata 中提取图标（仅本地，不涉及 Flathub 远程图标）
      const localLogo = metadata._localLogo || null;
      const customLogo = metadata._customLogo || null;
      const icon = customLogo || localLogo;
      // 取第一张截图（仅本地截图，不涉及 Flathub 远程）
      const localScreenshots = Array.isArray(metadata._localScreenshots) ? metadata._localScreenshots : [];
      let screenshotThumb = localScreenshots.length > 0 ? localScreenshots[0] : null;
      return {
        app_id: row.app_id,
        name_en: row.name_en,
        summary_en: row.summary_en,
        developer_name: row.developer_name,
        type: row.type,
        name_zh: row.name_zh,
        summary_zh: row.summary_zh,
        is_recommended: row.is_recommended,
        is_hidden: row.is_hidden,
        synced_at: row.synced_at,
        // 新增字段
        icon,
        screenshotThumb,
      };
    });

    return paginate(res, list, result.total, parseInt(page, 10), parseInt(pageSize, 10));
  } catch (err) {
    console.error('[Admin] listApps error:', err.message);
    return fail(res, '获取应用列表失败');
  }
}

/**
 * GET /api/admin/app/:app_id
 * 获取单个应用详情（含本地化数据）
 */
async function getApp(req, res) {
  try {
    const { app_id } = req.params;
    const result = await pool.query(`
      SELECT
        o.*,
        l.name_zh, l.summary_zh, l.description_zh,
        l.categories_zh, l.custom_tags, l.is_recommended, l.is_hidden,
        l.admin_note, l.screenshots_zh, l.updated_at AS localized_updated_at
      FROM apps_original o
      LEFT JOIN apps_localized l ON o.app_id = l.app_id
      WHERE o.app_id = $1
    `, [app_id]);

    if (result.rows.length === 0) {
      return fail(res, '应用不存在', 404, 404);
    }

    // 解析 JSONB 字段
    const row = result.rows[0];

    row.categories = parseJson(row.categories);
    row.screenshots = parseJson(row.screenshots);
    row.releases = parseJson(row.releases);
    row.metadata = parseJson(row.metadata);
    row.categories_zh = parseJson(row.categories_zh);
    row.custom_tags = parseJson(row.custom_tags);
    row.screenshots_zh = parseJson(row.screenshots_zh);

    // 从 metadata 中提取图标和本地资源（仅本地，不涉及 Flathub 远程）
    const metadata = row.metadata || {};
    row.icon = metadata._customLogo || metadata._localLogo || null;
    row.icons = [];
    row.syncedLogo = metadata._localLogo || null;      // 本地同步的官方LOGO
    row.customLogo = metadata._customLogo || null;      // 自定义上传LOGO
    row.localScreenshots = Array.isArray(metadata._localScreenshots) ? metadata._localScreenshots : [];
    // screenshots_zh 存储截图管理数据：{ official: { hidden: boolean }[], custom: { url, caption }[] }
    if (row.screenshots_zh && typeof row.screenshots_zh === 'object' && !Array.isArray(row.screenshots_zh)) {
      // 保留原格式兼容
    } else if (!row.screenshots_zh) {
      row.screenshots_zh = { official: [], custom: [] };
    }

    return success(res, row);
  } catch (err) {
    console.error('[Admin] getApp error:', err.message);
    return fail(res, '获取应用详情失败');
  }
}

/**
 * PUT /api/admin/app/:app_id/localize
 * 编辑应用的本地化数据
 */
async function localizeApp(req, res) {
  try {
    const { app_id } = req.params;
    const { name_zh, summary_zh, description_zh, categories_zh, custom_tags, is_recommended, is_hidden, admin_note, screenshots_zh } = req.body;

    // 检查应用是否存在
    const exist = await pool.query('SELECT app_id FROM apps_original WHERE app_id = $1', [app_id]);
    if (exist.rows.length === 0) {
      return fail(res, '应用不存在', 404, 404);
    }

    await pool.query(`
      INSERT INTO apps_localized (app_id, name_zh, summary_zh, description_zh, categories_zh, custom_tags, is_recommended, is_hidden, admin_note, screenshots_zh, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        name_zh = EXCLUDED.name_zh,
        summary_zh = EXCLUDED.summary_zh,
        description_zh = EXCLUDED.description_zh,
        categories_zh = EXCLUDED.categories_zh,
        custom_tags = EXCLUDED.custom_tags,
        is_recommended = EXCLUDED.is_recommended,
        is_hidden = EXCLUDED.is_hidden,
        admin_note = EXCLUDED.admin_note,
        screenshots_zh = EXCLUDED.screenshots_zh,
        updated_at = NOW()
    `, [
      app_id,
      name_zh || null,
      summary_zh || null,
      description_zh || null,
      categories_zh ? JSON.stringify(categories_zh) : null,
      custom_tags ? JSON.stringify(custom_tags) : null,
      is_recommended !== undefined ? is_recommended : false,
      is_hidden !== undefined ? is_hidden : false,
      admin_note || null,
      screenshots_zh ? JSON.stringify(screenshots_zh) : null,
    ]);

    return success(res, null, '本地化数据保存成功');
  } catch (err) {
    console.error('[Admin] localizeApp error:', err.message);
    return fail(res, '保存本地化数据失败');
  }
}

/**
 * POST /api/admin/app/:app_id/reset
 * 一键重置本地化数据，恢复官方原始数据
 */
async function resetApp(req, res) {
  try {
    const { app_id } = req.params;

    const exist = await pool.query('SELECT app_id FROM apps_original WHERE app_id = $1', [app_id]);
    if (exist.rows.length === 0) {
      return fail(res, '应用不存在', 404, 404);
    }

    // 清空本地化字段，保留 app_id 引用
    await pool.query(`
      UPDATE apps_localized SET
        name_zh = NULL,
        summary_zh = NULL,
        description_zh = NULL,
        categories_zh = NULL,
        custom_tags = NULL,
        screenshots_zh = NULL,
        is_recommended = false,
        is_hidden = false,
        admin_note = NULL,
        updated_at = NOW()
      WHERE app_id = $1
    `, [app_id]);

    // 清除 metadata 中的本地图片引用（保留原始 Flathub 图标引用不变）
    await pool.query(`
      UPDATE apps_original SET
        metadata = metadata - '_localLogo' - '_localScreenshots' - '_customLogo'
      WHERE app_id = $1
    `, [app_id]);

    // 删除本地媒体文件（后台异步，不影响主流程）
    const { removeAppMedia } = require('../utils/mediaHelper');
    removeAppMedia(app_id);

    return success(res, null, '已重置为官方原始数据');
  } catch (err) {
    console.error('[Admin] resetApp error:', err.message);
    return fail(res, '重置本地化数据失败');
  }
}

/**
 * POST /api/admin/apps/batch-reset
 * 批量重置本地化数据
 */
async function batchResetApps(req, res) {
  try {
    const { app_ids } = req.body;
    if (!Array.isArray(app_ids) || app_ids.length === 0) {
      return fail(res, '请提供有效应用 ID 列表', 400);
    }

    const placeholders = app_ids.map((_, i) => `$${i + 1}`).join(',');
    await pool.query(`
      UPDATE apps_localized SET
        name_zh = NULL,
        summary_zh = NULL,
        description_zh = NULL,
        categories_zh = NULL,
        custom_tags = NULL,
        screenshots_zh = NULL,
        is_recommended = false,
        is_hidden = false,
        admin_note = NULL,
        updated_at = NOW()
      WHERE app_id IN (${placeholders})
    `, app_ids);

    return success(res, null, `已重置 ${app_ids.length} 个应用`);
  } catch (err) {
    console.error('[Admin] batchResetApps error:', err.message);
    return fail(res, '批量重置失败');
  }
}

/**
 * POST /api/admin/apps/batch-toggle-hidden
 * 批量隐藏/显示应用
 */
async function batchToggleHidden(req, res) {
  try {
    const { app_ids, hidden } = req.body;
    if (!Array.isArray(app_ids) || app_ids.length === 0) {
      return fail(res, '请提供有效应用 ID 列表', 400);
    }
    if (typeof hidden !== 'boolean') {
      return fail(res, '请提供 hidden 参数 (true/false)', 400);
    }

    const placeholders = app_ids.map((_, i) => `$${i + 1}`).join(',');
    await pool.query(`
      UPDATE apps_localized SET
        is_hidden = $${app_ids.length + 1},
        updated_at = NOW()
      WHERE app_id IN (${placeholders})
    `, [...app_ids, hidden]);

    return success(res, null, hidden ? `已隐藏 ${app_ids.length} 个应用` : `已显示 ${app_ids.length} 个应用`);
  } catch (err) {
    console.error('[Admin] batchToggleHidden error:', err.message);
    return fail(res, '批量操作失败');
  }
}

/**
 * GET /api/admin/collection/localized
 * 获取所有收藏集的本地化数据（含自定义 app 列表及当前有效 app 详情）
 */
async function getCollectionLocalized(req, res) {
  try {
    // 获取本地化数据
    const locResult = await pool.query('SELECT * FROM collection_localized ORDER BY collection_type');
    const localizedMap = {};
    for (const row of locResult.rows) {
      localizedMap[row.collection_type] = row;
    }

    // 获取缓存数据
    const cacheResult = await pool.query('SELECT * FROM collection_cache ORDER BY collection_type');

    // 如果缓存为空，返回已知类型的默认数据
    const knownTypes = ['popular', 'trending', 'recently-added', 'recently-updated', 'mobile', 'domestic', 'recommended'];

    // 从 raw_data 解析 app_ids
    function parseCacheAppIds(rawData) {
      if (Array.isArray(rawData)) {
        return rawData.map(item => item.app_id || item.id).filter(Boolean);
      } else if (rawData && Array.isArray(rawData.hits)) {
        return rawData.hits.map(item => item.app_id || item.id).filter(Boolean);
      } else if (rawData && Array.isArray(rawData.apps)) {
        return rawData.apps.map(item => item.app_id || item.id).filter(Boolean);
      }
      return [];
    }

    // 从 raw_data 构建 app_id → { name, summary } 回退表
    function buildCacheFallbackMap(rawData) {
      const map = {};
      const items = Array.isArray(rawData) ? rawData
        : (rawData && Array.isArray(rawData.hits)) ? rawData.hits
        : (rawData && Array.isArray(rawData.apps)) ? rawData.apps
        : [];
      for (const item of items) {
        const id = item.app_id || item.id;
        if (id && (item.name || item.summary)) {
          map[id] = { name: item.name, summary: item.summary };
        }
      }
      return map;
    }

    // 批量获取 app 详情（保持 appIds 顺序），无本地化时回退到原数据，
    // fallbackMap 来自缓存 raw_data，用于数据库查不到的 app
    async function resolveApps(appIds, fallbackMap = {}) {
      if (!appIds || appIds.length === 0) return [];
      const appResult = await pool.query(`
        SELECT o.app_id, o.name_en, o.summary_en,
               l.name_zh, l.summary_zh
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE o.app_id = ANY($1)
      `, [appIds]);
      const appMap = {};
      for (const a of appResult.rows) {
        appMap[a.app_id] = {
          app_id: a.app_id,
          name_en: a.name_en,
          summary_en: a.summary_en,
          name_zh: a.name_zh || a.name_en,
          summary_zh: a.summary_zh || a.summary_en,
        };
      }
      return appIds.map(id => {
        if (appMap[id]) return appMap[id];
        // 数据库查不到时，从缓存 raw_data 取原始 name/summary 作为回退
        const fb = fallbackMap[id];
        if (fb) return { app_id: id, name_en: fb.name, summary_en: fb.summary };
        return { app_id: id };
      }).filter(Boolean);
    }

    // 合并结果：对每个收藏集类型，返回本地化 + 有效 app 列表 + 原始缓存 app 列表
    const result = [];
    for (const cache of cacheResult.rows) {
      const loc = localizedMap[cache.collection_type] || {};

      // 从缓存原始数据构建回退表（name/summary 来源）
      const fallbackMap = buildCacheFallbackMap(cache.raw_data);

      // 原始缓存 app_ids
      const cacheAppIds = parseCacheAppIds(cache.raw_data);

      // 有效的 app_ids: 优先使用本地化中的 app_ids，否则从缓存解析
      const effectiveAppIds = (loc.app_ids && Array.isArray(loc.app_ids) && loc.app_ids.length > 0)
        ? loc.app_ids
        : cacheAppIds;

      const [apps, cacheApps] = await Promise.all([
        resolveApps(effectiveAppIds, fallbackMap),
        resolveApps(cacheAppIds, fallbackMap),
      ]);

      result.push({
        collection_type: cache.collection_type,
        name_zh: loc.name_zh || '',
        description_zh: loc.description_zh || '',
        app_ids: loc.app_ids || null,
        apps,
        cache_apps: cacheApps,
        synced_at: cache.synced_at,
      });
    }

    // 补充缓存中不存在的已知类型（首次运行时 / 无缓存但可能有本地化数据时）
    const existingTypes = new Set(result.map(r => r.collection_type));
    for (const type of knownTypes) {
      if (!existingTypes.has(type)) {
        const loc = localizedMap[type] || {};
        let savedAppIds = (loc.app_ids && Array.isArray(loc.app_ids) && loc.app_ids.length > 0)
          ? loc.app_ids : null;

        // recommended：后台还没保存过列表时，用管理员逐个标记的「推荐」应用预填
        // （前端保存列表后即以列表为准）
        if (!savedAppIds && type === 'recommended') {
          const rec = await pool.query(`
            SELECT app_id FROM apps_localized
            WHERE is_recommended = true AND (is_hidden IS NULL OR is_hidden = false)
          `);
          savedAppIds = rec.rows.map((r) => r.app_id);
        }

        // 有 app_ids 时，解析 app 详情供前端展示
        const apps = savedAppIds ? await resolveApps(savedAppIds, {}) : [];
        result.push({
          collection_type: type,
          name_zh: loc.name_zh || '',
          description_zh: loc.description_zh || '',
          app_ids: savedAppIds,
          apps,
          cache_apps: [],
          synced_at: null,
        });
      }
    }

    return success(res, result);
  } catch (err) {
    console.error('[Admin] getCollectionLocalized error:', err.message);
    return fail(res, '获取收藏集本地化数据失败');
  }
}

/**
 * PUT /api/admin/collection/localized
 * 批量更新收藏集本地化数据（含 app_ids）
 */
async function updateCollectionLocalized(req, res) {
  try {
    const data = req.body;
    if (!Array.isArray(data) || data.length === 0) {
      return fail(res, '请提供有效的本地化数据', 400);
    }

    for (const item of data) {
      const { collection_type, name_zh, description_zh, app_ids } = item;
      const appIdsJson = app_ids && Array.isArray(app_ids) && app_ids.length > 0
        ? JSON.stringify(app_ids) : null;
      await pool.query(`
        INSERT INTO collection_localized (collection_type, name_zh, description_zh, app_ids, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (collection_type) DO UPDATE SET
          name_zh = EXCLUDED.name_zh,
          description_zh = EXCLUDED.description_zh,
          app_ids = EXCLUDED.app_ids,
          updated_at = NOW()
      `, [collection_type, name_zh || null, description_zh || null, appIdsJson]);
    }

    return success(res, null, '收藏集本地化数据保存成功');
  } catch (err) {
    console.error('[Admin] updateCollectionLocalized error:', err.message);
    return fail(res, '保存收藏集本地化数据失败');
  }
}

/**
 * GET /api/admin/app-picks/localized
 * 获取精选应用的本地化数据（含自定义 app 列表及当前有效 app 详情）
 */
async function getAppPicksLocalized(req, res) {
  try {
    // 获取本地化数据
    const locResult = await pool.query('SELECT * FROM app_picks_localized ORDER BY pick_type');
    const localizedMap = {};
    for (const row of locResult.rows) {
      localizedMap[row.pick_type] = row;
    }

    // 获取缓存数据
    const cacheResult = await pool.query('SELECT * FROM app_picks ORDER BY pick_type');

    const knownTypes = ['day', 'week'];
    const result = [];

    for (const cache of cacheResult.rows) {
      const loc = localizedMap[cache.pick_type] || {};

      // 计算有效的 app_ids: 优先使用本地化中的，否则从缓存中取
      let appIds = loc.app_ids;
      if (!appIds || !Array.isArray(appIds) || appIds.length === 0) {
        // 从 cache.app_id (day) 或 date_info.apps (week) 解析
        if (cache.app_id) {
          appIds = [cache.app_id];
        }
        // week picks: date_info 中存有完整 apps 数组
        if (cache.date_info && Array.isArray(cache.date_info.apps)) {
          appIds = cache.date_info.apps.map(a => a.app_id).filter(Boolean);
        }
        if (!appIds || appIds.length === 0) {
          appIds = [];
        }
      }

      // 获取 app 详情
      let apps = [];
      if (appIds.length > 0) {
        const appResult = await pool.query(`
          SELECT o.app_id, o.name_en, o.summary_en,
                 l.name_zh, l.summary_zh
          FROM apps_original o
          LEFT JOIN apps_localized l ON o.app_id = l.app_id
          WHERE o.app_id = ANY($1)
        `, [appIds]);
        const appMap = {};
        for (const a of appResult.rows) {
          appMap[a.app_id] = {
            app_id: a.app_id,
            name_en: a.name_en,
            summary_en: a.summary_en,
            name_zh: a.name_zh || a.name_en,
            summary_zh: a.summary_zh || a.summary_en,
          };
        }
        apps = appIds.map(id => appMap[id] || { app_id: id }).filter(Boolean);
      }

      result.push({
        pick_type: cache.pick_type,
        title_zh: loc.title_zh || '',
        subtitle_zh: loc.subtitle_zh || '',
        description_zh: loc.description_zh || '',
        app_ids: loc.app_ids || null,
        apps,
        synced_at: cache.synced_at,
      });
    }

    // 补充缓存中不存在的精选类型（首次运行时）
    const existingTypes = new Set(result.map(r => r.pick_type));
    for (const type of knownTypes) {
      if (!existingTypes.has(type)) {
        const loc = localizedMap[type] || {};
        result.push({
          pick_type: type,
          title_zh: loc.title_zh || '',
          subtitle_zh: loc.subtitle_zh || '',
          description_zh: loc.description_zh || '',
          app_ids: loc.app_ids || null,
          apps: [],
          synced_at: null,
        });
      }
    }

    return success(res, result);
  } catch (err) {
    console.error('[Admin] getAppPicksLocalized error:', err.message);
    return fail(res, '获取精选应用本地化数据失败');
  }
}

/**
 * PUT /api/admin/app-picks/localized
 * 更新精选应用本地化数据（含 app_ids）
 */
async function updateAppPicksLocalized(req, res) {
  try {
    const data = req.body;
    if (!data || !data.pick_type) {
      return fail(res, '请提供有效的本地化数据', 400);
    }

    const { pick_type, title_zh, subtitle_zh, description_zh, app_ids } = data;
    const appIdsJson = app_ids && Array.isArray(app_ids) && app_ids.length > 0
      ? JSON.stringify(app_ids) : null;

    await pool.query(`
      INSERT INTO app_picks_localized (pick_type, title_zh, subtitle_zh, description_zh, app_ids, updated_at)
      VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (pick_type) DO UPDATE SET
        title_zh = EXCLUDED.title_zh,
        subtitle_zh = EXCLUDED.subtitle_zh,
        description_zh = EXCLUDED.description_zh,
        app_ids = EXCLUDED.app_ids,
        updated_at = NOW()
    `, [pick_type, title_zh || null, subtitle_zh || null, description_zh || null, appIdsJson]);

    return success(res, null, '精选应用本地化数据保存成功');
  } catch (err) {
    console.error('[Admin] updateAppPicksLocalized error:', err.message);
    return fail(res, '保存精选应用本地化数据失败');
  }
}

// ========== 图片上传 / 删除（COS 版） ==========

async function uploadLogo(req, res) {
  try {
    const { app_id } = req.params;
    if (!req.file) return fail(res, '请选择上传的文件', 400, 400);

    const ext = path.extname(req.file.originalname) || '.png';
    const cosKey = `apps/${app_id}/logo/custom_${Date.now()}${ext}`;
    const cosUrl = await cosHelper.uploadBuffer(cosKey, req.file.buffer, {
      ContentType: req.file.mimetype,
    });

    // 更新 metadata._customLogo（自定义上传，区别于同步的 _localLogo）
    await pool.query(`
      UPDATE apps_original SET
        metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{_customLogo}', to_jsonb($1::text), true)
      WHERE app_id = $2
    `, [cosUrl, app_id]);

    return success(res, { url: cosUrl }, 'LOGO 上传成功');
  } catch (err) {
    console.error('[Admin] uploadLogo error:', err.message);
    return fail(res, 'LOGO 上传失败');
  }
}

async function uploadScreenshot(req, res) {
  try {
    const { app_id } = req.params;
    if (!req.file) return fail(res, '请选择上传的文件', 400, 400);

    const ext = path.extname(req.file.originalname) || '.png';
    const fileName = `custom_${Date.now()}${ext}`;
    const cosKey = `apps/${app_id}/custom/${fileName}`;
    const cosUrl = await cosHelper.uploadBuffer(cosKey, req.file.buffer, {
      ContentType: req.file.mimetype,
    });

    // 读取当前 screenshots_zh，追加自定义截图
    const cur = await pool.query(
      `SELECT screenshots_zh FROM apps_localized WHERE app_id = $1`, [app_id]
    );
    let zh = { official: [], custom: [] };
    if (cur.rows.length > 0 && cur.rows[0].screenshots_zh) {
      try {
        const parsed = typeof cur.rows[0].screenshots_zh === 'string'
          ? JSON.parse(cur.rows[0].screenshots_zh) : cur.rows[0].screenshots_zh;
        if (parsed && typeof parsed === 'object') zh = parsed;
      } catch { /* ignore */ }
    }
    // 确保 official 存在（首次保存或旧格式兼容）
    if (!Array.isArray(zh.official)) zh.official = [];

    zh.custom = zh.custom || [];
    zh.custom.push({ url: cosUrl });
    zh.custom = zh.custom.filter(c => c.url); // 去空

    await pool.query(`
      INSERT INTO apps_localized (app_id, screenshots_zh, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    return success(res, { url: cosUrl }, '截图上传成功');
  } catch (err) {
    console.error('[Admin] uploadScreenshot error:', err.message);
    return fail(res, '截图上传失败');
  }
}

async function deleteCustomScreenshot(req, res) {
  try {
    const { app_id } = req.params;
    const { url } = req.body;
    if (!url) return fail(res, '缺少 url 参数', 400, 400);

    // 更新 screenshots_zh，移除该自定义截图
    const cur = await pool.query(
      `SELECT screenshots_zh FROM apps_localized WHERE app_id = $1`, [app_id]
    );
    let zh = { official: [], custom: [] };
    if (cur.rows.length > 0 && cur.rows[0].screenshots_zh) {
      try {
        const parsed = typeof cur.rows[0].screenshots_zh === 'string'
          ? JSON.parse(cur.rows[0].screenshots_zh) : cur.rows[0].screenshots_zh;
        if (parsed && typeof parsed === 'object') zh = parsed;
      } catch { /* ignore */ }
    }
    // 确保 official 存在
    if (!Array.isArray(zh.official)) zh.official = [];
    zh.custom = (zh.custom || []).filter(c => c.url !== url);
    zh.custom = zh.custom.filter(c => c.url);

    await pool.query(`
      INSERT INTO apps_localized (app_id, screenshots_zh, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    // 删除 COS 文件
    const cosKey = cosHelper.urlToKey(url);
    if (cosKey) {
      cosHelper.deleteObject(cosKey).catch(() => {});
    }

    return success(res, null, '自定义截图已删除');
  } catch (err) {
    console.error('[Admin] deleteCustomScreenshot error:', err.message);
    return fail(res, '删除截图失败');
  }
}

/**
 * GET /api/admin/cache/:key
 * 获取 api_cache 中的缓存数据（categories/keywords/developers）
 */
async function getApiCache(req, res) {
  try {
    const { key } = req.params;
    const validKeys = ['categories', 'keywords', 'developers'];
    if (!validKeys.includes(key)) {
      return fail(res, '无效的缓存键', 400);
    }
    const result = await pool.query(
      'SELECT raw_data, synced_at FROM api_cache WHERE cache_key = $1',
      [key]
    );
    if (result.rows.length === 0) {
      return success(res, { data: [], total: 0, syncedAt: null });
    }
    const raw = result.rows[0].raw_data;
    // keywords/developers 返回 { xxx: [...], total: N }，categories 可能是数组
    let items = [];
    let total = 0;
    if (Array.isArray(raw)) {
      items = raw;
      total = raw.length;
    } else if (raw && typeof raw === 'object') {
      const listKey = key === 'categories' ? 'categories' : key === 'keywords' ? 'keywords' : 'developers';
      items = raw[listKey] || [];
      total = raw.total || items.length;
    }

    // 查询本地化数据并合并
    const locResult = await pool.query(
      'SELECT key, name_zh FROM meta_localized WHERE type = $1',
      [key]
    );
    const locMap = {};
    for (const row of locResult.rows) {
      locMap[row.key] = row.name_zh;
    }

    if (key === 'categories') {
      items = items.map(name => ({ name, name_zh: locMap[name] || null }));
    } else if (key === 'keywords') {
      items = items.map(item => ({
        ...(typeof item === 'object' ? item : { keyword: item }),
        name_zh: locMap[item.keyword || item] || null,
      }));
    } else if (key === 'developers') {
      items = items.map(name => ({ name, name_zh: locMap[name] || null }));
    }

    return success(res, { data: items, total, syncedAt: result.rows[0].synced_at });
  } catch (err) {
    console.error('[Admin] getApiCache error:', err.message);
    return fail(res, '获取缓存数据失败');
  }
}

/**
 * PUT /api/admin/meta/localized
 * 更新元数据本地化（单个）
 */
async function updateMetaLocalized(req, res) {
  try {
    const { type, key, name_zh } = req.body;
    const validTypes = ['categories', 'keywords', 'developers'];
    if (!validTypes.includes(type)) {
      return fail(res, '无效的 type 参数', 400);
    }
    if (!key) {
      return fail(res, '缺少 key 参数', 400);
    }
    if (name_zh && name_zh.trim()) {
      await pool.query(`
        INSERT INTO meta_localized (type, key, name_zh, updated_at)
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (type, key) DO UPDATE SET
          name_zh = EXCLUDED.name_zh,
          updated_at = NOW()
      `, [type, key, name_zh.trim()]);
    } else {
      // 清空中文名称时删除记录
      await pool.query('DELETE FROM meta_localized WHERE type = $1 AND key = $2', [type, key]);
    }
    return success(res, null, '本地化数据保存成功');
  } catch (err) {
    console.error('[Admin] updateMetaLocalized error:', err.message);
    return fail(res, '保存本地化数据失败');
  }
}

/**
 * DELETE /api/admin/meta/localized
 * 删除元数据本地化（单个）
 */
async function deleteMetaLocalized(req, res) {
  try {
    const { type, key } = req.body;
    await pool.query('DELETE FROM meta_localized WHERE type = $1 AND key = $2', [type, key]);
    return success(res, null, '本地化数据已删除');
  } catch (err) {
    console.error('[Admin] deleteMetaLocalized error:', err.message);
    return fail(res, '删除本地化数据失败');
  }
}

/**
 * GET /api/admin/meta/associated-apps?type=categories|keywords|developers&key=...&page=1&pageSize=20
 * 查询分类/关键词/开发者关联的应用列表
 */
async function getMetaAssociatedApps(req, res) {
  try {
    const { type, key, page = 1, pageSize = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(pageSize);

    if (!key) {
      return fail(res, '缺少 key 参数', 400);
    }

    let countQuery, dataQuery, params;

    if (type === 'categories') {
      // api_cache 分类用小写 slug (如 "game")，apps_original.categories 用 FreeDesktop 名称 (如 "Game")
      // 使用 jsonb_array_elements_text + ILIKE 进行大小写不敏感匹配
      countQuery = `
        SELECT COUNT(*) FROM apps_original o
        WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(o.categories) AS cat
          WHERE cat ILIKE $1
        )
      `;
      dataQuery = `
        SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
               l.name_zh, l.summary_zh, l.is_recommended, l.is_hidden
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(o.categories) AS cat
          WHERE cat ILIKE $1
        )
        ORDER BY o.name_en
        LIMIT $2 OFFSET $3
      `;
      params = [key, parseInt(pageSize), offset];
    } else if (type === 'keywords') {
      // apps_original.keywords 存储 JSONB 数组，使用 ILIKE 进行大小写不敏感匹配
      countQuery = `
        SELECT COUNT(*) FROM apps_original o
        WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(o.keywords) AS kw
          WHERE kw ILIKE $1
        )
      `;
      dataQuery = `
        SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
               l.name_zh, l.summary_zh, l.is_recommended, l.is_hidden
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(o.keywords) AS kw
          WHERE kw ILIKE $1
        )
        ORDER BY o.name_en
        LIMIT $2 OFFSET $3
      `;
      params = [key, parseInt(pageSize), offset];
    } else if (type === 'developers') {
      countQuery = `SELECT COUNT(*) FROM apps_original WHERE developer_name = $1`;
      dataQuery = `
        SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
               l.name_zh, l.summary_zh, l.is_recommended, l.is_hidden
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE o.developer_name = $1
        ORDER BY o.name_en
        LIMIT $2 OFFSET $3
      `;
      params = [key, parseInt(pageSize), offset];
    } else {
      return fail(res, '无效的 type 参数', 400);
    }

    const [countResult, dataResult] = await Promise.all([
      pool.query(countQuery, [params[0]]),
      pool.query(dataQuery, params),
    ]);
    const total = parseInt(countResult.rows[0].count);
    return paginate(res, dataResult.rows, total, parseInt(page), parseInt(pageSize));
  } catch (err) {
    console.error('[Admin] getMetaAssociatedApps error:', err.message);
    return fail(res, '获取关联应用失败');
  }
}

/**
 * GET /api/admin/system/config
 * 获取系统配置（sync_* 和 deepseek_* 等所有配置项）
 */
async function getSystemConfig(req, res) {
  try {
    const result = await pool.query('SELECT key, value FROM system_config');
    const config = {};
    for (const row of result.rows) {
      config[row.key] = row.value;
    }
    return success(res, config);
  } catch (err) {
    console.error('[Admin] getSystemConfig error:', err.message);
    return fail(res, '获取系统配置失败');
  }
}

/**
 * PUT /api/admin/system/config
 * 更新系统配置（DeepSeek AI 配置等）
 */
async function updateSystemConfig(req, res) {
  try {
    const {
      deepseek_api_key, deepseek_api_base, deepseek_model,
      cos_secret_id, cos_secret_key, cos_bucket, cos_region, cos_url,
    } = req.body;

    // 输入验证：确保每个字段都是合法的字符串
    const validateString = (v, name) => {
      if (v !== undefined && v !== null) {
        if (typeof v !== 'string') {
          console.error(`[Admin] updateSystemConfig: 字段 ${name} 类型错误 (${typeof v})，已忽略`);
          return undefined;
        }
        if (v.length > 4096) {
          console.error(`[Admin] updateSystemConfig: 字段 ${name} 长度超限 (${v.length})，已忽略`);
          return undefined;
        }
      }
      return v;
    };

    const vDeepseekApiKey = validateString(deepseek_api_key, 'deepseek_api_key');
    const vDeepseekApiBase = validateString(deepseek_api_base, 'deepseek_api_base');
    const vDeepseekModel = validateString(deepseek_model, 'deepseek_model');
    const vCosSecretId = validateString(cos_secret_id, 'cos_secret_id');
    const vCosSecretKey = validateString(cos_secret_key, 'cos_secret_key');
    const vCosBucket = validateString(cos_bucket, 'cos_bucket');
    const vCosRegion = validateString(cos_region, 'cos_region');
    const vCosUrl = validateString(cos_url, 'cos_url');

    // 调试日志：记录收到的请求体（生产环境可移除）
    console.log('[Admin] updateSystemConfig req.body keys:', Object.keys(req.body));

    const updates = [];

    if (vDeepseekApiKey !== undefined) {
      updates.push(pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('deepseek_api_key', $1, 'DeepSeek API Key')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [vDeepseekApiKey]
      ));
    }
    if (vDeepseekApiBase !== undefined) {
      updates.push(pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('deepseek_api_base', $1, 'DeepSeek API Base URL')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [vDeepseekApiBase]
      ));
    }
    if (vDeepseekModel !== undefined) {
      updates.push(pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('deepseek_model', $1, 'DeepSeek 模型名称')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [vDeepseekModel]
      ));
    }

    // COS 对象存储配置：同时保存为独立键（供 getSystemConfig 读取）和合并的 JSON（供 cosHelper 读取）
    if (vCosSecretId !== undefined || vCosSecretKey !== undefined ||
        vCosBucket !== undefined || vCosRegion !== undefined || vCosUrl !== undefined) {
      // 保存各个独立键
      if (vCosSecretId !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (key, value, remark) VALUES ('cos_secret_id', $1, '腾讯云 COS SecretId')
           ON CONFLICT (key) DO UPDATE SET value = $1`,
          [vCosSecretId]
        ));
      }
      if (vCosSecretKey !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (key, value, remark) VALUES ('cos_secret_key', $1, '腾讯云 COS SecretKey')
           ON CONFLICT (key) DO UPDATE SET value = $1`,
          [vCosSecretKey]
        ));
      }
      if (vCosBucket !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (key, value, remark) VALUES ('cos_bucket', $1, '腾讯云 COS 存储桶名称')
           ON CONFLICT (key) DO UPDATE SET value = $1`,
          [vCosBucket]
        ));
      }
      if (vCosRegion !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (key, value, remark) VALUES ('cos_region', $1, '腾讯云 COS 地域')
           ON CONFLICT (key) DO UPDATE SET value = $1`,
          [vCosRegion]
        ));
      }
      if (vCosUrl !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (key, value, remark) VALUES ('cos_url', $1, 'COS 自定义访问域名/URL')
           ON CONFLICT (key) DO UPDATE SET value = $1`,
          [vCosUrl]
        ));
      }

      // 同时将 COS 配置合并写入 cos_config JSON，供 cosHelper.js 读取
      // 先读取当前已有的 COS 配置（含本次未提交的字段）
      const currentCosResult = await pool.query(
        `SELECT key, value FROM system_config WHERE key IN ('cos_secret_id', 'cos_secret_key', 'cos_bucket', 'cos_region', 'cos_url')`
      );
      const currentCos = {};
      for (const row of currentCosResult.rows) {
        currentCos[row.key] = row.value;
      }
      // 用本次提交的值覆盖
      const mergedCos = {
        secret_id: vCosSecretId !== undefined ? vCosSecretId : (currentCos.cos_secret_id || ''),
        secret_key: vCosSecretKey !== undefined ? vCosSecretKey : (currentCos.cos_secret_key || ''),
        bucket: vCosBucket !== undefined ? vCosBucket : (currentCos.cos_bucket || ''),
        region: vCosRegion !== undefined ? vCosRegion : (currentCos.cos_region || ''),
        cos_url: vCosUrl !== undefined ? vCosUrl : (currentCos.cos_url || ''),
      };
      updates.push(pool.query(
        `INSERT INTO system_config (key, value, remark) VALUES ('cos_config', $1, 'COS 合并配置(JSON)')
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [JSON.stringify(mergedCos)]
      ));
    }

    await Promise.all(updates);

    // 保存成功后重新读取完整配置返回
    const configResult = await pool.query('SELECT key, value FROM system_config');
    const config = {};
    for (const row of configResult.rows) {
      config[row.key] = row.value;
    }
    return success(res, config, '系统配置保存成功');
  } catch (err) {
    console.error('[Admin] updateSystemConfig error:', err.message);
    return fail(res, '保存系统配置失败');
  }
}

/**
 * POST /api/admin/system/test-cos
 * 测试腾讯云 COS 连接
 */
async function testCosConnection(req, res) {
  try {
    const { cos_secret_id, cos_secret_key, cos_bucket, cos_region, cos_url } = req.body;

    if (!cos_secret_id || !cos_secret_key || !cos_bucket || !cos_region) {
      return fail(res, '请填写完整的 COS 配置（SecretId、SecretKey、Bucket、Region）');
    }

    const COS = require('cos-nodejs-sdk-v5');
    const cos = new COS({
      SecretId: cos_secret_id,
      SecretKey: cos_secret_key,
    });

    // 使用 headBucket 验证存储桶是否存在且可访问
    const result = await new Promise((resolve, reject) => {
      cos.headBucket({
        Bucket: cos_bucket,
        Region: cos_region,
      }, (err, data) => {
        if (err) {
          reject(err);
        } else {
          resolve(data);
        }
      });
    });

    return success(res, {
      status: 'success',
      bucketInfo: {
        bucket: cos_bucket,
        region: cos_region,
        requestId: result.RequestId,
      },
    }, 'COS 连接测试成功');
  } catch (err) {
    console.error('[Admin] testCosConnection error:', err.message);

    let message = 'COS 连接测试失败';
    if (err.code === 'NoSuchBucket') {
      message = `存储桶 "${err.bucket}" 不存在，请检查 Bucket 名称`;
    } else if (err.code === 'AccessDenied') {
      message = '访问被拒绝，请检查 SecretId / SecretKey 权限';
    } else if (err.code === 'SignatureDoesNotMatch') {
      message = '签名不匹配，请检查 SecretId / SecretKey 是否正确';
    } else if (err.message) {
      message = `COS 连接失败: ${err.message}`;
    }

    return fail(res, message);
  }
}

/**
 * POST /api/admin/app/:appId/ai-translate
 * 使用 AI 对应用元数据进行汉化
 */
async function aiTranslate(req, res) {
  try {
    const { appId } = req.params;
    const { translateAppData } = require('../services/aiService');

    // 从 apps_original 获取原始英文数据
    const { rows } = await pool.query(
      `SELECT app_id, name_en, summary_en, description_en FROM apps_original WHERE app_id = $1`,
      [appId]
    );
    if (rows.length === 0) {
      return fail(res, '应用不存在', 404);
    }

    const appData = rows[0];
    const result = await translateAppData(appData);

    // 自动保存到 apps_localized
    await pool.query(`
      INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        summary_zh = EXCLUDED.summary_zh,
        description_zh = EXCLUDED.description_zh,
        updated_at = NOW()
    `, [appId, result.summary_zh || null, result.description_zh || null]);

    return success(res, result);
  } catch (err) {
    console.error('[Admin] aiTranslate error:', err.message);
    return fail(res, err.message || 'AI 翻译失败');
  }
}

/**
 * POST /api/admin/apps/batch-ai-translate
 * 批量 AI 翻译并自动保存
 */
async function batchAiTranslate(req, res) {
  try {
    const { app_ids } = req.body;
    if (!app_ids || !Array.isArray(app_ids) || app_ids.length === 0) {
      return fail(res, '请提供应用 ID 列表', 400);
    }

    const { translateAppData } = require('../services/aiService');
    const results = [];

    for (let i = 0; i < app_ids.length; i++) {
      const appId = app_ids[i];
      try {
        const { rows } = await pool.query(
          'SELECT app_id, name_en, summary_en, description_en FROM apps_original WHERE app_id = $1',
          [appId]
        );
        if (rows.length === 0) {
          results.push({ app_id: appId, status: 'skipped', message: '应用不存在' });
          continue;
        }

        const appData = rows[0];
        const translated = await translateAppData(appData);

        // 直接自动保存到 apps_localized
        await pool.query(`
          INSERT INTO apps_localized (app_id, summary_zh, description_zh, updated_at)
          VALUES ($1, $2, $3, NOW())
          ON CONFLICT (app_id) DO UPDATE SET
            summary_zh = EXCLUDED.summary_zh,
            description_zh = EXCLUDED.description_zh,
            updated_at = NOW()
        `, [
          appId,
          translated.summary_zh || null,
          translated.description_zh || null,
        ]);

        results.push({ app_id: appId, status: 'success' });
      } catch (e) {
        results.push({ app_id: appId, status: 'error', message: e.message });
      }

      // 每条之间延时 0.8-1.2 秒，避免触发限流
      if (i < app_ids.length - 1) {
        await delay(800 + Math.random() * 400);
      }
    }

    const successCount = results.filter(r => r.status === 'success').length;
    return success(res, { results, successCount, totalCount: app_ids.length });
  } catch (err) {
    console.error('[Admin] batchAiTranslate error:', err.message);
    return fail(res, err.message || '批量 AI 翻译失败');
  }
}

/**
 * POST /api/admin/apps/ai-translate-all
 * 启动后台翻译全部任务（返回 jobId，任务在后台运行）
 */
async function startAllAiTranslate(req, res) {
  try {
    // 检查是否有正在运行的任务
    const runningJob = Object.values(translationJobs).find(j => j.status === 'running' || j.status === 'pending');
    if (runningJob) {
      return fail(res, '已有正在运行的翻译任务，请等待完成后再试');
    }

    // 获取所有未汉化的应用（有英文摘要但没有中文摘要的）
    const { rows } = await pool.query(`
      SELECT o.app_id FROM apps_original o
      LEFT JOIN apps_localized l ON o.app_id = l.app_id
      WHERE (l.summary_zh IS NULL OR l.summary_zh = '')
        AND (o.name_en IS NOT NULL AND o.name_en != '')
      ORDER BY o.app_id
    `);

    if (rows.length === 0) {
      return success(res, { message: '没有需要翻译的应用' });
    }

    const appIds = rows.map(r => r.app_id);
    const jobId = `translate_${++jobIdCounter}_${Date.now()}`;

    translationJobs[jobId] = {
      status: 'pending',
      total: appIds.length,
      processed: 0,
      successCount: 0,
      errorCount: 0,
      errors: [],
      pending: [...appIds],
      cancelled: false,
      createdAt: new Date().toISOString(),
    };

    // 立即启动后台处理
    setImmediate(() => processNextBatch(jobId));

    return success(res, {
      jobId,
      total: appIds.length,
      message: `已启动翻译任务，共 ${appIds.length} 个应用，将分批（10条/批，批量发送给AI统一翻译）后台处理`,
    });
  } catch (err) {
    console.error('[Admin] startAllAiTranslate error:', err.message);
    return fail(res, err.message || '启动翻译任务失败');
  }
}

/**
 * GET /api/admin/apps/ai-translate-status/:jobId
 * 查询翻译任务进度
 */
async function getAiTranslateStatus(req, res) {
  try {
    const { jobId } = req.params;
    const job = translationJobs[jobId];
    if (!job) {
      return fail(res, '任务不存在', 404);
    }
    return success(res, {
      jobId,
      status: job.status,
      total: job.total,
      processed: job.processed,
      successCount: job.successCount,
      errorCount: job.errorCount,
      errors: job.errors.slice(0, 50), // 只返回前50条错误
      cancelled: job.cancelled,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt || null,
      percent: job.total > 0 ? Math.round((job.processed / job.total) * 100) : 0,
    });
  } catch (err) {
    console.error('[Admin] getAiTranslateStatus error:', err.message);
    return fail(res, err.message || '查询翻译状态失败');
  }
}

/**
 * POST /api/admin/apps/ai-translate-cancel
 * 取消正在运行的翻译任务
 */
async function cancelAiTranslate(req, res) {
  try {
    const { jobId } = req.body;
    const job = translationJobs[jobId];
    if (!job) {
      return fail(res, '任务不存在', 404);
    }
    job.cancelled = true;
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    return success(res, null, '翻译任务已取消');
  } catch (err) {
    console.error('[Admin] cancelAiTranslate error:', err.message);
    return fail(res, err.message || '取消任务失败');
  }
}

/**
 * GET /api/admin/sync/logs
 * 同步日志分页查询（日志由 CNB 流水线同步时写入 sync_logs，服务端只读）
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

module.exports = {
  dashboardStats,
  listApps,
  getApp,
  localizeApp,
  resetApp,
  batchResetApps,
  batchToggleHidden,
  getCollectionLocalized,
  updateCollectionLocalized,
  getAppPicksLocalized,
  updateAppPicksLocalized,
  uploadLogo,
  uploadScreenshot,
  deleteCustomScreenshot,
  getApiCache,
  updateMetaLocalized,
  deleteMetaLocalized,
  getMetaAssociatedApps,
  getSystemConfig,
  updateSystemConfig,
  testCosConnection,
  aiTranslate,
  batchAiTranslate,
  startAllAiTranslate,
  getAiTranslateStatus,
  cancelAiTranslate,
  getSyncLogs,
};
