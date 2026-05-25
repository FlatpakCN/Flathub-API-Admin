/**
 * 管理员后台 API 控制器
 * 应用管理：分页列表、编辑本地化、重置、搜索筛选
 */
const pool = require('../config/database');
const { getAppList, buildAppDetail, getDashboardStats } = require('../services/appService');
const { success, paginate, fail } = require('../utils/response');
const fs = require('fs');
const path = require('path');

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
    const { page = 1, pageSize = 20, keyword, localized, recommended, hidden, sortField, sortOrder, dataFilter } = req.query;
    const result = await getAppList({
      page: parseInt(page, 10),
      pageSize: parseInt(pageSize, 10),
      keyword,
      localized,
      recommended,
      hidden,
      sortField,
      sortOrder,
      dataFilter,
    });

    // 解析 JSONB 字段
    const parseJson = (val) => {
      if (!val) return null;
      if (typeof val === 'string') return JSON.parse(val);
      return val;
    };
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
    const parseJson = (val) => {
      if (!val) return null;
      if (typeof val === 'string') return JSON.parse(val);
      return val;
    };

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
    // screenshots_zh 存储截图管理数据：{ officialHidden: number[], custom: { url, caption }[] }
    if (row.screenshots_zh && typeof row.screenshots_zh === 'object' && !Array.isArray(row.screenshots_zh)) {
      // 保留原格式兼容
    } else if (!row.screenshots_zh) {
      row.screenshots_zh = { officialHidden: [], custom: [] };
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
        name_zh = COALESCE(EXCLUDED.name_zh, apps_localized.name_zh),
        summary_zh = COALESCE(EXCLUDED.summary_zh, apps_localized.summary_zh),
        description_zh = COALESCE(EXCLUDED.description_zh, apps_localized.description_zh),
        categories_zh = COALESCE(EXCLUDED.categories_zh, apps_localized.categories_zh),
        custom_tags = COALESCE(EXCLUDED.custom_tags, apps_localized.custom_tags),
        is_recommended = COALESCE(EXCLUDED.is_recommended, apps_localized.is_recommended),
        is_hidden = COALESCE(EXCLUDED.is_hidden, apps_localized.is_hidden),
        admin_note = COALESCE(EXCLUDED.admin_note, apps_localized.admin_note),
        screenshots_zh = COALESCE(EXCLUDED.screenshots_zh, apps_localized.screenshots_zh),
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
    const knownTypes = ['popular', 'trending', 'recently-added', 'recently-updated', 'mobile'];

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

    // 补充缓存中不存在的已知类型（首次运行时）
    const existingTypes = new Set(result.map(r => r.collection_type));
    for (const type of knownTypes) {
      if (!existingTypes.has(type)) {
        const loc = localizedMap[type] || {};
        result.push({
          collection_type: type,
          name_zh: loc.name_zh || '',
          description_zh: loc.description_zh || '',
          app_ids: loc.app_ids || null,
          apps: [],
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
    const { data } = req.body;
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
    const { data } = req.body;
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

// ========== 图片上传 / 删除 ==========

async function uploadLogo(req, res) {
  try {
    const { app_id } = req.params;
    if (!req.file) return fail(res, '请选择上传的文件', 400, 400);
    const relPath = `/uploads/apps/${app_id}/logo/${req.file.filename}`;

    // 更新 metadata._customLogo（自定义上传，区别于同步的 _localLogo）
    await pool.query(`
      UPDATE apps_original SET
        metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{_customLogo}', to_jsonb($1::text), true)
      WHERE app_id = $2
    `, [relPath, app_id]);

    return success(res, { url: relPath }, 'LOGO 上传成功');
  } catch (err) {
    console.error('[Admin] uploadLogo error:', err.message);
    return fail(res, 'LOGO 上传失败');
  }
}

async function uploadScreenshot(req, res) {
  try {
    const { app_id } = req.params;
    if (!req.file) return fail(res, '请选择上传的文件', 400, 400);
    const relPath = `/uploads/apps/${app_id}/custom/${req.file.filename}`;

    // 读取当前 screenshots_zh，追加自定义截图
    const cur = await pool.query(
      `SELECT screenshots_zh FROM apps_localized WHERE app_id = $1`, [app_id]
    );
    let zh = { officialHidden: [], custom: [] };
    if (cur.rows.length > 0 && cur.rows[0].screenshots_zh) {
      try {
        const parsed = typeof cur.rows[0].screenshots_zh === 'string'
          ? JSON.parse(cur.rows[0].screenshots_zh) : cur.rows[0].screenshots_zh;
        if (parsed && typeof parsed === 'object') zh = parsed;
      } catch { /* ignore */ }
    }

    zh.custom = zh.custom || [];
    zh.custom.push({ url: relPath });
    zh.custom = zh.custom.filter(c => c.url); // 去空

    await pool.query(`
      INSERT INTO apps_localized (app_id, screenshots_zh, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    return success(res, { url: relPath }, '截图上传成功');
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
    let zh = { officialHidden: [], custom: [] };
    if (cur.rows.length > 0 && cur.rows[0].screenshots_zh) {
      try {
        const parsed = typeof cur.rows[0].screenshots_zh === 'string'
          ? JSON.parse(cur.rows[0].screenshots_zh) : cur.rows[0].screenshots_zh;
        if (parsed && typeof parsed === 'object') zh = parsed;
      } catch { /* ignore */ }
    }
    zh.custom = (zh.custom || []).filter(c => c.url !== url);
    zh.custom = zh.custom.filter(c => c.url);

    await pool.query(`
      INSERT INTO apps_localized (app_id, screenshots_zh, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (app_id) DO UPDATE SET
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    // 删除文件
    try {
      const filePath = path.resolve(__dirname, '../../', url.replace(/^\//, ''));
      fs.unlinkSync(filePath);
    } catch { /* 文件不存在也视为成功 */ }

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
};
