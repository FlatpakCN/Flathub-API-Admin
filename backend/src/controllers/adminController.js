/**
 * 管理员后台 API 控制器
 * 应用管理：分页列表、编辑本地化、重置、搜索筛选
 */
const pool = require('../config/database');
const { getAppList, buildAppDetail, getDashboardStats } = require('../services/appService');
const { success, paginate, fail } = require('../utils/response');
const { parseJson } = require('../utils/json');
const cosHelper = require('../utils/cosHelper');
const { prepareUpload, readUpload, finishUpload } = require('../utils/cosUploads');
const { AppError } = require('../utils/errorHandler');
const translateTaskService = require('../services/translateTaskService');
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
 * 编辑应用的本地化数据（部分更新语义）
 *
 * 仅更新请求体中显式传入（!== undefined）的字段，未传的字段保持原值，
 * 避免列表页"隐藏/推荐"等单字段操作意外清空汉化内容（summary_zh 等）。
 */
async function localizeApp(req, res) {
  try {
    const { app_id } = req.params;
    const body = req.body || {};

    // 检查应用是否存在
    const exist = await pool.query('SELECT app_id FROM apps_original WHERE app_id = $1', [app_id]);
    if (exist.rows.length === 0) {
      return fail(res, '应用不存在', 404, 404);
    }

    // 字段白名单及入库转换；null / 空串统一落 NULL（表示清空该字段）
    const fieldTransforms = {
      name_zh: (v) => (v && String(v).trim() ? String(v).trim() : null),
      summary_zh: (v) => (v && String(v).trim() ? String(v).trim() : null),
      description_zh: (v) => (v ? String(v) : null),
      categories_zh: (v) => (Array.isArray(v) && v.length > 0 ? JSON.stringify(v) : null),
      custom_tags: (v) => (Array.isArray(v) && v.length > 0 ? JSON.stringify(v) : null),
      is_recommended: (v) => !!v,
      is_hidden: (v) => !!v,
      admin_note: (v) => (v && String(v).trim() ? String(v).trim() : null),
      screenshots_zh: (v) => (v ? JSON.stringify(v) : null),
    };

    const insertCols = ['app_id'];
    const insertVals = ['$1'];
    const setClauses = [];
    const params = [app_id];
    let idx = 2;

    for (const [field, transform] of Object.entries(fieldTransforms)) {
      if (body[field] === undefined) continue;
      params.push(transform(body[field]));
      insertCols.push(field);
      insertVals.push(`$${idx}`);
      setClauses.push(`${field} = $${idx}`);
      idx++;
    }

    // 至少更新 updated_at，保证首条记录也能建立
    insertCols.push('updated_at');
    insertVals.push('NOW()');
    setClauses.push('updated_at = NOW()');

    await pool.query(`
      INSERT INTO apps_localized (${insertCols.join(', ')})
      VALUES (${insertVals.join(', ')})
      ON DUPLICATE KEY UPDATE ${setClauses.join(', ')}
    `, params);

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
        metadata = JSON_REMOVE(metadata, '$._localLogo', '$._localScreenshots', '$._customLogo')
      WHERE app_id = $1
    `, [app_id]);

    // 删除本地媒体文件（后台异步，不影响主流程）
    const { removeAppMedia } = require('../utils/mediaHelper');
    await removeAppMedia(app_id);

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
 * 使用 INSERT ... ON DUPLICATE KEY UPDATE：未汉化应用可能没有 apps_localized 行，
 * 纯 UPDATE 会匹配不到而静默失效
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

    await pool.query(`
      INSERT INTO apps_localized (app_id, is_hidden, updated_at)
      SELECT app_id, $2, NOW() FROM apps_original WHERE app_id IN ($1)
      ON DUPLICATE KEY UPDATE
        is_hidden = VALUES(is_hidden),
        updated_at = NOW()
    `, [app_ids, hidden]);

    return success(res, null, hidden ? `已隐藏 ${app_ids.length} 个应用` : `已显示 ${app_ids.length} 个应用`);
  } catch (err) {
    console.error('[Admin] batchToggleHidden error:', err.message);
    return fail(res, '批量操作失败');
  }
}

/**
 * POST /api/admin/apps/batch-toggle-recommended
 * 批量设置/取消推荐应用（同样用 UPSERT 保证未汉化应用可被设置）
 */
async function batchToggleRecommended(req, res) {
  try {
    const { app_ids, recommended } = req.body;
    if (!Array.isArray(app_ids) || app_ids.length === 0) {
      return fail(res, '请提供有效应用 ID 列表', 400);
    }
    if (typeof recommended !== 'boolean') {
      return fail(res, '请提供 recommended 参数 (true/false)', 400);
    }

    await pool.query(`
      INSERT INTO apps_localized (app_id, is_recommended, updated_at)
      SELECT app_id, $2, NOW() FROM apps_original WHERE app_id IN ($1)
      ON DUPLICATE KEY UPDATE
        is_recommended = VALUES(is_recommended),
        updated_at = NOW()
    `, [app_ids, recommended]);

    return success(res, null, recommended ? `已推荐 ${app_ids.length} 个应用` : `已取消推荐 ${app_ids.length} 个应用`);
  } catch (err) {
    console.error('[Admin] batchToggleRecommended error:', err.message);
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
        WHERE o.app_id IN ($1)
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
        ON DUPLICATE KEY UPDATE
          name_zh = VALUES(name_zh),
          description_zh = VALUES(description_zh),
          app_ids = VALUES(app_ids),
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
          WHERE o.app_id IN ($1)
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
      ON DUPLICATE KEY UPDATE
        title_zh = VALUES(title_zh),
        subtitle_zh = VALUES(subtitle_zh),
        description_zh = VALUES(description_zh),
        app_ids = VALUES(app_ids),
        updated_at = NOW()
    `, [pick_type, title_zh || null, subtitle_zh || null, description_zh || null, appIdsJson]);

    return success(res, null, '精选应用本地化数据保存成功');
  } catch (err) {
    console.error('[Admin] updateAppPicksLocalized error:', err.message);
    return fail(res, '保存精选应用本地化数据失败');
  }
}

// ========== 图片上传 / 删除（COS 版） ==========

async function uploadAppImage(req, kind) {
  const { app_id: appId } = req.params;
  if (!/^[A-Za-z0-9_.-]+$/.test(appId) || appId === '.' || appId === '..') {
    throw new AppError('应用 ID 无效', 400, 400);
  }
  const scope = `app:${kind}:${appId}`;
  const direct = req.query.prepare === '1' || req.body?.uploadTicket;
  if (!direct && !req.file) throw new AppError('请选择上传的文件', 400, 400);

  if (req.query.prepare === '1') {
    const { name, size, contentType } = req.body;
    if (typeof name !== 'string' ||
        !['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(path.extname(name).toLowerCase()) ||
        !/^image\/[a-z0-9.+-]+$/i.test(contentType || '')) {
      throw new AppError('只允许上传图片文件', 400, 400);
    }
    return { response: await prepareUpload(await cosHelper.getCos(), {
      userId: req.user.id, scope, name, size, contentType, limit: 20 * 1024 * 1024,
    }) };
  }
  const storage = direct ? await cosHelper.getCos() : null;
  const staged = direct ? await readUpload(storage, req, scope) : null;
  const extension = path.extname(staged?.name || req.file.originalname) || '.png';
  const filename = `custom_${Date.now()}_${require('node:crypto').randomUUID()}${extension}`;
  const objectKey = `apps/${appId}/${kind}/${filename}`;
  const url = staged ? await finishUpload(storage, staged, objectKey) :
    await cosHelper.uploadBuffer(objectKey, req.file.buffer, { ContentType: req.file.mimetype });
  return { url };
}

async function uploadLogo(req, res) {
  try {
    const { app_id } = req.params;
    const { url: cosUrl, response } = await uploadAppImage(req, 'logo');
    if (response) return success(res, response);

    // 更新 metadata._customLogo（自定义上传，区别于同步的 _localLogo）
    await pool.query(`
      UPDATE apps_original SET
        metadata = JSON_SET(COALESCE(metadata, JSON_OBJECT()), '$._customLogo', $1)
      WHERE app_id = $2
    `, [cosUrl, app_id]);

    return success(res, { url: cosUrl }, 'LOGO 上传成功');
  } catch (err) {
    console.error('[Admin] uploadLogo error:', err.message);
    if (err instanceof AppError) return fail(res, err.message, err.status, err.code);
    return fail(res, 'LOGO 上传失败');
  }
}

async function uploadScreenshot(req, res) {
  try {
    const { app_id } = req.params;
    const { url: cosUrl, response } = await uploadAppImage(req, 'custom');
    if (response) return success(res, response);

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
      ON DUPLICATE KEY UPDATE
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    return success(res, { url: cosUrl }, '截图上传成功');
  } catch (err) {
    console.error('[Admin] uploadScreenshot error:', err.message);
    if (err instanceof AppError) return fail(res, err.message, err.status, err.code);
    return fail(res, '截图上传失败');
  }
}

async function deleteCustomScreenshot(req, res) {
  try {
    const { app_id } = req.params;
    const { url } = req.body;
    if (!url) return fail(res, '缺少 url 参数', 400, 400);

    // 安全校验：仅允许删除本站 COS（myqcloud 域名或自定义 CDN 域名）上 apps/ 前缀的对象，
    // 防止通过构造任意 URL 删除桶内其他文件
    let cosKey = null;
    try {
      const u = new URL(url);
      let hostAllowed = u.hostname.endsWith('.myqcloud.com');
      if (!hostAllowed) {
        // 自定义域名（cos_url 配置）也放行
        const cfg = await cosHelper.loadCosConfig();
        const customHost = cfg && cfg.cos_url ? new URL(cfg.cos_url).hostname : null;
        hostAllowed = !!customHost && u.hostname === customHost;
      }
      const key = decodeURIComponent(u.pathname.replace(/^\//, ''));
      if (!hostAllowed || !key.startsWith('apps/')) {
        throw new Error('unauthorized target');
      }
      cosKey = key;
    } catch (e) {
      if (e.message === 'unauthorized target') {
        return fail(res, '无效的截图地址：仅允许删除本站存储的应用截图', 400, 400);
      }
      return fail(res, '截图地址格式无效', 400, 400);
    }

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
      ON DUPLICATE KEY UPDATE
        screenshots_zh = $2, updated_at = NOW()
    `, [app_id, JSON.stringify(zh)]);

    // 删除 COS 文件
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
      'SELECT `key`, name_zh FROM meta_localized WHERE type = $1',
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
        INSERT INTO meta_localized (type, \`key\`, name_zh, updated_at)
        VALUES ($1, $2, $3, NOW())
        ON DUPLICATE KEY UPDATE
          name_zh = VALUES(name_zh),
          updated_at = NOW()
      `, [type, key, name_zh.trim()]);
    } else {
      // 清空中文名称时删除记录
      await pool.query('DELETE FROM meta_localized WHERE type = $1 AND `key` = $2', [type, key]);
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
    await pool.query('DELETE FROM meta_localized WHERE type = $1 AND `key` = $2', [type, key]);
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
      // 使用 JSON_SEARCH 匹配规范化大小写的分类值
      countQuery = `
        SELECT COUNT(*) FROM apps_original o
        WHERE (JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($1)) IS NOT NULL)
      `;
      dataQuery = `
        SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
               l.name_zh, l.summary_zh, l.is_recommended, l.is_hidden
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE (JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($1)) IS NOT NULL)
        ORDER BY o.name_en
        LIMIT $2 OFFSET $3
      `;
      params = [key, parseInt(pageSize), offset];
    } else if (type === 'keywords') {
      // apps_original.keywords 存储 JSON 数组，搜索时忽略大小写
      countQuery = `
        SELECT COUNT(*) FROM apps_original o
        WHERE (JSON_TYPE(o.keywords) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.keywords AS CHAR)), 'one', LOWER($1)) IS NOT NULL)
      `;
      dataQuery = `
        SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
               l.name_zh, l.summary_zh, l.is_recommended, l.is_hidden
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE (JSON_TYPE(o.keywords) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.keywords AS CHAR)), 'one', LOWER($1)) IS NOT NULL)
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

async function readSystemConfig() {
  const { rows } = await pool.query(
    "SELECT `key`, value FROM system_config WHERE `key` <> 'builder_config'"
  );
  return Object.fromEntries(rows.map(({ key, value }) => [key, value]));
}

/** GET /api/admin/system/config */
async function getSystemConfig(req, res) {
  try {
    return success(res, await readSystemConfig());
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
        `INSERT INTO system_config (\`key\`, value, remark) VALUES ('deepseek_api_key', $1, 'DeepSeek API Key')
         ON DUPLICATE KEY UPDATE value = $1`,
        [vDeepseekApiKey]
      ));
    }
    if (vDeepseekApiBase !== undefined) {
      updates.push(pool.query(
        `INSERT INTO system_config (\`key\`, value, remark) VALUES ('deepseek_api_base', $1, 'DeepSeek API Base URL')
         ON DUPLICATE KEY UPDATE value = $1`,
        [vDeepseekApiBase]
      ));
    }
    if (vDeepseekModel !== undefined) {
      updates.push(pool.query(
        `INSERT INTO system_config (\`key\`, value, remark) VALUES ('deepseek_model', $1, 'DeepSeek 模型名称')
         ON DUPLICATE KEY UPDATE value = $1`,
        [vDeepseekModel]
      ));
    }

    // COS 对象存储配置：同时保存为独立键（供 getSystemConfig 读取）和合并的 JSON（供 cosHelper 读取）
    if (vCosSecretId !== undefined || vCosSecretKey !== undefined ||
        vCosBucket !== undefined || vCosRegion !== undefined || vCosUrl !== undefined) {
      // 保存各个独立键
      if (vCosSecretId !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_secret_id', $1, '腾讯云 COS SecretId')
           ON DUPLICATE KEY UPDATE value = $1`,
          [vCosSecretId]
        ));
      }
      if (vCosSecretKey !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_secret_key', $1, '腾讯云 COS SecretKey')
           ON DUPLICATE KEY UPDATE value = $1`,
          [vCosSecretKey]
        ));
      }
      if (vCosBucket !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_bucket', $1, '腾讯云 COS 存储桶名称')
           ON DUPLICATE KEY UPDATE value = $1`,
          [vCosBucket]
        ));
      }
      if (vCosRegion !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_region', $1, '腾讯云 COS 地域')
           ON DUPLICATE KEY UPDATE value = $1`,
          [vCosRegion]
        ));
      }
      if (vCosUrl !== undefined) {
        updates.push(pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_url', $1, 'COS 自定义访问域名/URL')
           ON DUPLICATE KEY UPDATE value = $1`,
          [vCosUrl]
        ));
      }

      // 同时将 COS 配置合并写入 cos_config JSON，供 cosHelper.js 读取
      // 先读取当前已有的 COS 配置（含本次未提交的字段）
      const currentCosResult = await pool.query(
        `SELECT \`key\`, value FROM system_config WHERE \`key\` IN ('cos_secret_id', 'cos_secret_key', 'cos_bucket', 'cos_region', 'cos_url')`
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
        `INSERT INTO system_config (\`key\`, value, remark) VALUES ('cos_config', $1, 'COS 合并配置(JSON)')
         ON DUPLICATE KEY UPDATE value = $1`,
        [JSON.stringify(mergedCos)]
      ));
    }

    await Promise.all(updates);

    return success(res, await readSystemConfig(), '系统配置保存成功');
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
      ON DUPLICATE KEY UPDATE
        summary_zh = VALUES(summary_zh),
        description_zh = VALUES(description_zh),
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
 * 提交批量 AI 翻译后台任务（立即返回 jobId，进度在"翻译日志"页面查看）
 */
async function batchAiTranslate(req, res) {
  try {
    const { app_ids } = req.body;
    if (!app_ids || !Array.isArray(app_ids) || app_ids.length === 0) {
      return fail(res, '请提供应用 ID 列表', 400);
    }

    const job = await translateTaskService.startTranslateJob({ appIds: app_ids, source: 'admin-batch' });

    return success(res, {
      jobId: job.jobId,
      total: job.total,
      message: `翻译任务已提交（${job.total} 个应用），后台执行中，可到"翻译日志"页面查看进度`,
    });
  } catch (err) {
    if (err.code === 'JOB_ALREADY_RUNNING') {
      return fail(res, err.message);
    }
    console.error('[Admin] batchAiTranslate error:', err.message);
    return fail(res, err.message || '提交批量翻译任务失败');
  }
}

/**
 * POST /api/admin/apps/ai-translate-all
 * 提交"翻译全部未汉化应用"后台任务（立即返回 jobId，进度在"翻译日志"页面查看）
 */
async function startAllAiTranslate(req, res) {
  try {
    const appIds = await translateTaskService.getUnlocalizedAppIds();
    if (appIds.length === 0) {
      return success(res, { message: '没有需要翻译的应用' });
    }

    const job = await translateTaskService.startTranslateJob({ appIds, source: 'admin-all' });

    return success(res, {
      jobId: job.jobId,
      total: job.total,
      message: `翻译任务已提交（共 ${job.total} 个应用，${translateTaskService.TRANSLATE_BATCH_SIZE}条/批，失败自动单条重试），后台执行中，可到"翻译日志"页面查看进度`,
    });
  } catch (err) {
    if (err.code === 'JOB_ALREADY_RUNNING') {
      return fail(res, err.message);
    }
    console.error('[Admin] startAllAiTranslate error:', err.message);
    return fail(res, err.message || '启动翻译任务失败');
  }
}

/**
 * GET /api/admin/apps/ai-translate-status/:jobId
 * 查询单个翻译任务进度
 */
async function getAiTranslateStatus(req, res) {
  try {
    const { jobId } = req.params;
    const job = await translateTaskService.getTranslateJobStatus(jobId);
    if (!job) {
      return fail(res, '任务不存在', 404);
    }
    return success(res, job);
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
    if (!jobId) {
      return fail(res, '缺少 jobId 参数', 400);
    }
    const ok = await translateTaskService.cancelTranslateJob(jobId);
    if (!ok) {
      return fail(res, '任务不存在或已结束', 404);
    }
    return success(res, null, '翻译任务已取消');
  } catch (err) {
    console.error('[Admin] cancelAiTranslate error:', err.message);
    return fail(res, err.message || '取消任务失败');
  }
}

/**
 * GET /api/admin/apps/translate-jobs
 * 翻译任务列表（分页，翻译日志页面数据来源）
 */
async function listTranslateJobs(req, res) {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const pageSize = Math.min(parseInt(req.query.pageSize, 10) || 20, 100);
    const result = await translateTaskService.listTranslateJobs({ page, pageSize });
    return paginate(res, result.list, result.total, page, pageSize);
  } catch (err) {
    console.error('[Admin] listTranslateJobs error:', err.message);
    return fail(res, '获取翻译任务列表失败');
  }
}

/**
 * GET /api/admin/apps/translate-jobs/:jobId
 * 翻译任务详情（含完整错误明细）
 */
async function getTranslateJobDetail(req, res) {
  try {
    const { jobId } = req.params;
    const detail = await translateTaskService.getTranslateJobDetail(jobId);
    if (!detail) {
      return fail(res, '任务不存在', 404, 404);
    }
    return success(res, detail);
  } catch (err) {
    console.error('[Admin] getTranslateJobDetail error:', err.message);
    return fail(res, '获取翻译任务详情失败');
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
  batchToggleRecommended,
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
  listTranslateJobs,
  getTranslateJobDetail,
  getSyncLogs,
};
