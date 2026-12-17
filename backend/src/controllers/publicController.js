/**
 * 对外公共 API 控制器
 * 镜像加速 Flathub 原生接口，优先返回本地化数据
 * 兼容 Flathub OpenAPI 规范
 */
const pool = require('../config/database');
const { buildAppDetail, recordAppView, getRankedAppSummaries } = require('../services/appService');
const { appSourceFields } = require('../services/appSources');
const { success, fail } = require('../utils/response');
const { parseJson } = require('../utils/json');
const { getPickSelections, getPickApplications, isPickVisible } = require('../services/appPickService');

const LEGACY_BUILD_APP = "JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder'";

/**
 * 安全解析数组字段
 */
function parseArray(val) {
  if (!val) return null;
  if (typeof val === 'string') return JSON.parse(val);
  return Array.isArray(val) ? val : null;
}

/**
 * 构建最终截图数组：优先本地截图，过滤隐藏，追加自定义
 */
function buildFinalScreenshots(localScreenshots, screenshotsZh) {
  let baseScreenshots = [];
  if (localScreenshots && localScreenshots.length > 0 && localScreenshots[0] && Array.isArray(localScreenshots[0].sizes)) {
    baseScreenshots = localScreenshots;
  }
  let finalScreenshots = baseScreenshots;
  if (screenshotsZh && typeof screenshotsZh === 'object' && !Array.isArray(screenshotsZh)) {
    const official = Array.isArray(screenshotsZh.official) ? screenshotsZh.official : [];
    const hiddenIndices = new Set();
    official.forEach((item, idx) => { if (item && item.hidden) hiddenIndices.add(idx); });
    const filtered = baseScreenshots.filter((_, i) => !hiddenIndices.has(i));
    const custom = Array.isArray(screenshotsZh.custom) ? screenshotsZh.custom : [];
    finalScreenshots = [
      ...filtered,
      ...custom.map(c => ({
        sizes: [{
          src: c.url,
          scale: '1x',
          width: '1280',
          height: '720',
        }],
        caption: c.caption || '',
        default: false,
      })),
    ];
  }
  return finalScreenshots;
}

/**
 * 安全解析页码参数（防止 NaN）
 */
function safePage(val, defaultVal = 1) {
  const n = parseInt(val, 10);
  return isNaN(n) || n < 1 ? defaultVal : n;
}

/**
 * 安全解析每页大小参数（防止 NaN）
 */
function safePageSize(val, defaultVal = 20, maxVal = 500) {
  const n = parseInt(val, 10);
  return isNaN(n) || n < 1 ? defaultVal : Math.min(n, maxVal);
}

/**
 * GET /api/v2/appstream
 * 获取应用 ID 列表（分页），兼容 Flathub 原生格式
 * 参数: filter, sort, page, pageSize
 */
async function listApps(req, res) {
  try {
    const { filter: appType, sort, detail, source, page = 1, pageSize = 100 } = req.query;
    let conditions = [];
    let values = [];
    let idx = 1;

    conditions.push('(l.is_hidden IS NULL OR l.is_hidden = false)');
    // 自建应用（builder，历史构建产物）不进入公开目录列表
    conditions.push(`NOT (${LEGACY_BUILD_APP})`);
    conditions.push('o.source_available = true');

    if (source === 'flathub' || source === 'flatpark') {
      conditions.push(`o.source = $${idx}`);
      values.push(source);
      idx++;
    }

    if (appType && appType !== 'apps') {
      conditions.push(`o.type = $${idx}`);
      values.push(appType);
      idx++;
    }

    const whereClause = 'WHERE ' + conditions.join(' AND ');

    let orderClause = 'ORDER BY o.app_id ASC';
    if (sort === 'created-at') {
      orderClause = 'ORDER BY o.created_at DESC';
    } else if (sort === 'last-updated-at') {
      orderClause = 'ORDER BY o.synced_at DESC';
    }

    // 总数
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id ${whereClause}`,
      values
    );
    const total = parseInt(countResult.rows[0].total);

    // 分页参数（上限 500，防拉爆）
    const limit = safePageSize(pageSize, 100, 500);
    const offset = (safePage(page) - 1) * limit;

    const isDetail = detail === 'true' || detail === '1';

    let dataResult;
    if (isDetail) {
      // detail 模式：查询全部字段，构建完整详情
      dataResult = await pool.query(`
        SELECT
          o.app_id, o.source, o.source_available, o.name_en, o.summary_en, o.description_en,
          COALESCE(d.download_count, 0) AS download_count,
          o.developer_name, o.project_license, o.type,
          o.categories, o.screenshots, o.releases, o.metadata,
          o.keywords, o.urls, o.is_free_license, o.is_mobile_friendly, o.is_eol,
          l.name_zh, l.summary_zh, l.description_zh,
          l.categories_zh, l.custom_tags, l.is_recommended,
          l.is_hidden, l.admin_note, l.screenshots_zh,
          l.updated_at AS localized_updated_at
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        LEFT JOIN app_download_total d ON o.app_id = d.app_id
        ${whereClause}
        ${orderClause}
        LIMIT $${idx} OFFSET $${idx + 1}
      `, [...values, limit, offset]);

      const list = dataResult.rows.map(row => {
        // 解析 JSONB 字段
        const categories = parseJson(row.categories) || [];
        const keywords = parseJson(row.keywords) || [];
        const urls = parseJson(row.urls) || {};
        const screenshotsRaw = parseJson(row.screenshots) || [];
        const releases = parseJson(row.releases) || [];
        const metadata = parseJson(row.metadata) || {};
        const categoriesZh = parseJson(row.categories_zh);
        const screenshotsZh = parseJson(row.screenshots_zh);

        // 本地图片
        const localLogo = metadata._localLogo || null;

        // 本地截图
        const localScreenshots = (metadata._localScreenshots && Array.isArray(metadata._localScreenshots))
          ? metadata._localScreenshots
          : null;

        // 构建最终截图
        const finalScreenshots = buildFinalScreenshots(
          localScreenshots,
          screenshotsZh
        );

        return {
          type: row.type || 'desktop-application',
          id: row.app_id,
          ...appSourceFields(row, metadata),
          download_count: Number(row.download_count),
          name: row.name_zh || row.name_en,
          summary: row.summary_zh || row.summary_en,
          description: row.description_zh || row.description_en,
          developer_name: row.developer_name,
          project_license: row.project_license,
          icon: localLogo,
          icons: localLogo
            ? [{ url: localLogo, width: 128, height: 128, scale: 1, type: 'remote' }]
            : [],
          screenshots: finalScreenshots,
          releases,
          urls,
          categories: categoriesZh || categories,
          keywords,
          is_free_license: row.is_free_license || false,
          is_mobile_friendly: row.is_mobile_friendly || false,
          isMobileFriendly: row.is_mobile_friendly || false, // 已废弃别名，保留兼容
          is_eol: row.is_eol || false,
          is_recommended: !!row.is_recommended,
        };
      });

      return success(res, { list, total, page: safePage(page), pageSize: limit });
    }

    // 非 detail 模式：仅返回 app_id 列表
    dataResult = await pool.query(
      `SELECT o.app_id FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id ${whereClause} ${orderClause} LIMIT $${idx} OFFSET $${idx + 1}`,
      [...values, limit, offset]
    );

    const list = dataResult.rows.map(r => r.app_id);

    return success(res, { list, total, page: safePage(page), pageSize: limit });
  } catch (err) {
    console.error('[Public] listApps error:', err.message);
    return fail(res, '获取应用列表失败', 500);
  }
}

/**
 * GET /api/v2/appstream/:app_id
 * 获取应用详情，优先返回本地化字段，兜底原始英文
 */
async function getAppDetail(req, res) {
  try {
    const { app_id } = req.params;
    const detail = await buildAppDetail(app_id);

    if (!detail) {
      return fail(res, '应用不存在', 404, 404);
    }

    // 访问计数（fire-and-forget，失败不影响响应；热门/趋势应用统计的数据来源）。
    // 程序性批量拉取（如客户端管理页刷新已安装应用详情）传 ?countView=0 跳过，
    // 保证计数只反映真实的详情页访问
    const countView = !['0', 'false'].includes(String(req.query.countView));
    if (countView) {
      await recordAppView(app_id, req.ip || '');
    }

    return success(res, detail);
  } catch (err) {
    console.error('[Public] getAppDetail error:', err.message);
    return fail(res, '获取应用详情失败', 500);
  }
}

/** POST /api/v2/appstream/:app_id/downloads */
async function recordAppDownload(req, res) {
  const { app_id: appId } = req.params;
  const action = req.body?.action;
  if (!req.is('application/json') || !/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,254}$/.test(appId) ||
      appId.endsWith('.') || !['install', 'copy_command'].includes(action)) {
    return fail(res, '无效的下载事件', 400, 400);
  }

  try {
    const occurredAt = new Date();
    const total = await pool.transaction(async (db) => {
      const { rowCount } = await db.query(`
        INSERT INTO app_download_total (app_id, download_count)
        SELECT o.app_id, 1
        FROM apps_original o
        LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE o.app_id = $1 AND o.source_available = true
          AND COALESCE(l.is_hidden, false) = false AND NOT (${LEGACY_BUILD_APP})
        ON DUPLICATE KEY UPDATE download_count = download_count + 1
      `, [appId]);
      if (!rowCount) return null;

      await db.query(`
        INSERT INTO app_download_daily (download_date, app_id, install_clicks, command_copies)
        VALUES (DATE(DATE_ADD($4, INTERVAL 8 HOUR)), $1, $2, $3)
        ON DUPLICATE KEY UPDATE
          install_clicks = install_clicks + VALUES(install_clicks),
          command_copies = command_copies + VALUES(command_copies)
      `, [appId, Number(action === 'install'), Number(action === 'copy_command'), occurredAt]);
      await db.query('INSERT INTO app_download_events (app_id, action, occurred_at) VALUES ($1, $2, $3)',
        [appId, action, occurredAt]);

      const { rows: [row] } = await db.query(
        'SELECT download_count FROM app_download_total WHERE app_id = $1', [appId]
      );
      return Number(row.download_count);
    });

    if (total === null) return fail(res, '应用不存在或不可安装', 404, 404);
    return success(res, { download_count: total });
  } catch (err) {
    console.error('[Public] recordAppDownload error:', err.message);
    return fail(res, '记录下载量失败');
  }
}

/** GET /api/v2/appstream/batch/summary?id=app.one&id=app.two */
async function getAppSummaries(req, res) {
  const ids = Array.isArray(req.query.id) ? req.query.id : [req.query.id];
  if (!ids.length || ids.length > 25 || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 255)) {
    return fail(res, '请提供 1–25 个有效的应用 ID', 400, 400);
  }

  try {
    const uniqueIds = [...new Set(ids)];
    const { rows } = await pool.query(`
      SELECT o.app_id, o.source, o.source_available, o.metadata, o.name_en, o.summary_en, l.name_zh, l.summary_zh,
             NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS icon
      FROM apps_original o
      LEFT JOIN apps_localized l ON l.app_id = o.app_id
      WHERE o.app_id IN ($1)
        AND (l.is_hidden IS NULL OR l.is_hidden = false)
        AND NOT (${LEGACY_BUILD_APP})
    `, [uniqueIds]);
    const items = new Map(rows.map(row => [row.app_id, {
      id: row.app_id,
      ...appSourceFields(row, parseJson(row.metadata) || {}),
      name: row.name_zh || row.name_en,
      summary: row.summary_zh || row.summary_en,
      icon: row.icon || null,
    }]));
    return success(res, uniqueIds.map(id => items.get(id)).filter(Boolean));
  } catch (err) {
    console.error('[Public] getAppSummaries error:', err.message);
    return fail(res, '获取应用摘要失败');
  }
}

/**
 * GET /api/v2/collection/:type
 * 获取缓存的 Flathub 收藏集数据（已本地化）
 */
async function getCollection(req, res) {
  try {
    const { type } = req.params;
    const validTypes = [
      'popular', 'trending', 'recently-added', 'recently-updated', 'mobile',
      'domestic', 'recommended',
    ];
    if (!validTypes.includes(type)) {
      return fail(res, `无效的收藏集类型: ${type}`, 400, 400);
    }

    const isCustomType = type === 'domestic' || type === 'recommended';
    const [localized, cache] = await Promise.all([
      pool.query('SELECT app_ids FROM collection_localized WHERE collection_type = $1', [type]),
      isCustomType ? { rows: [] } : pool.query(
        'SELECT raw_data FROM collection_cache WHERE collection_type = $1', [type]
      ),
    ]);
    const savedIds = localized.rows[0]?.app_ids;
    const raw = cache.rows[0]?.raw_data;
    const originalItems = Array.isArray(raw) ? raw : (raw?.hits || raw?.apps || []);

    if (type === 'recommended' && !Array.isArray(savedIds)) {
      const recommendations = await pool.query(`
        SELECT o.app_id, o.name_en, o.summary_en, o.description_en,
               NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS local_logo,
               l.name_zh, l.summary_zh, l.description_zh
        FROM apps_localized l
        JOIN apps_original o ON o.app_id = l.app_id
        WHERE l.is_recommended = true
          AND o.source_available = true
          AND (l.is_hidden IS NULL OR l.is_hidden = false)
          AND NOT (${LEGACY_BUILD_APP})
        ORDER BY l.updated_at DESC, o.app_id ASC
      `);
      return success(res, recommendations.rows.map((row) => ({
        app_id: row.app_id,
        name: row.name_zh || row.name_en || row.app_id,
        summary: row.summary_zh || row.summary_en || '',
        description: row.description_zh || row.description_en || '',
        ...(row.local_logo ? { icon: row.local_logo } : {}),
        _localized: true,
      })));
    }

    if (raw == null && !Array.isArray(savedIds)) {
      return fail(res, '收藏集数据尚未同步', 404, 404);
    }

    let collectionData = originalItems;
    if (Array.isArray(savedIds)) {
      const originalById = new Map(originalItems.map(item => [item.app_id || item.id, item]));
      const appsById = new Map();
      for (let offset = 0; offset < savedIds.length; offset += 500) {
        const batch = savedIds.slice(offset, offset + 500);
        const { rows } = await pool.query(`
          SELECT o.app_id, o.name_en, o.summary_en, o.description_en,
                 (NOT o.source_available OR COALESCE(l.is_hidden, false) OR (${LEGACY_BUILD_APP})) AS unavailable
          FROM apps_original o
          LEFT JOIN apps_localized l ON o.app_id = l.app_id
          WHERE o.app_id IN ($1)
        `, [batch]);
        for (const row of rows) appsById.set(row.app_id, row);
      }
      collectionData = savedIds.flatMap(id => {
        const app = appsById.get(id);
        if (app?.unavailable) return [];
        if (originalById.has(id)) return [originalById.get(id)];
        if (!app) return [];
        return [{
          app_id: id, name: app.name_en || id, summary: app.summary_en || '', description: app.description_en || '',
        }];
      });
    }

    // 在分页前过滤下架应用与未入库应用，使列表与详情的可见性保持一致。
    // Flathub 收藏集更新快于应用详情同步，未入库的条目点进去只会 404，先不展示。
    const allCollectionIds = Array.isArray(savedIds) ? [] : [...new Set(collectionData
      .map(item => item.app_id || item.id)
      .filter(Boolean))];
    const listedSet = new Set();
    const hiddenSet = new Set();
    for (let i = 0; i < allCollectionIds.length; i += 500) {
      const batch = allCollectionIds.slice(i, i + 500);
      const hiddenResult = await pool.query(
        `SELECT o.app_id,
                (NOT o.source_available OR COALESCE(l.is_hidden, false) OR (${LEGACY_BUILD_APP})) AS unavailable
         FROM apps_original o
         LEFT JOIN apps_localized l ON l.app_id = o.app_id
         WHERE o.app_id IN ($1)`,
        [batch]
      );
      for (const row of hiddenResult.rows) {
        listedSet.add(row.app_id);
        if (row.unavailable) hiddenSet.add(row.app_id);
      }
    }
    // savedIds 分支在构建 collectionData 时已跳过库中不存在的应用
    const visibleData = Array.isArray(savedIds)
      ? collectionData
      : collectionData.filter(item => {
        const id = item.app_id || item.id;
        return listedSet.has(id) && !hiddenSet.has(id);
      });

    // ===== 分页参数 =====
    const page = safePage(req.query.page);
    const pageSize = safePageSize(req.query.pageSize, 20, 500);
    const offset = (page - 1) * pageSize;
    const pageItems = visibleData.slice(offset, offset + pageSize);

    // 提取当前页的 app_id，批量查询本地化数据
    const appIds = pageItems
      .map(item => item.app_id || item.id)
      .filter(Boolean);

    let localizedMap = {};
    let metadataMap = {};
    if (appIds.length > 0) {
      // 用 IN 查询，分批避免 SQL 参数超限
      const batchSize = 500;
      // 查询本地化文本数据（apps_localized）
      for (let i = 0; i < appIds.length; i += batchSize) {
        const batch = appIds.slice(i, i + batchSize);
        const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(',');
        const locResult = await pool.query(
          `SELECT app_id, name_zh, summary_zh, description_zh, categories_zh, screenshots_zh
           FROM apps_localized
           WHERE app_id IN (${placeholders})`,
          batch
        );
        for (const row of locResult.rows) {
          localizedMap[row.app_id] = row;
        }
      }
      // 查询本地图片路径（apps_original.metadata）
      for (let i = 0; i < appIds.length; i += batchSize) {
        const batch = appIds.slice(i, i + batchSize);
        const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(',');
        const metaResult = await pool.query(
          `SELECT app_id, NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') AS local_logo
           FROM apps_original
           WHERE app_id IN (${placeholders})`,
          batch
        );
        for (const row of metaResult.rows) {
          metadataMap[row.app_id] = { local_logo: row.local_logo };
        }
      }
    }

    // 注入本地化数据（仅当前页）
    const localizedData = pageItems.map(item => {
      const appId = item.app_id || item.id;
      const loc = localizedMap[appId];
      const meta = metadataMap[appId];

      const categoriesZh = loc ? parseArray(loc.categories_zh) : null;
      const screenshotsZh = loc ? parseArray(loc.screenshots_zh) : null;

      const result = {
        ...item,
        name: loc?.name_zh || item.name,
        summary: loc?.summary_zh || item.summary,
        description: loc?.description_zh || item.description,
        ...(categoriesZh ? { main_categories: categoriesZh } : {}),
        ...(screenshotsZh ? { screenshots: screenshotsZh } : {}),
        ...(loc?.is_recommended ? { is_recommended: true } : {}),
      };

      // 注入本地图片路径（替换远程图标）
      if (meta?.local_logo) {
        result.icon = meta.local_logo;
      }

      result._localized = true;
      return result;
    });

    // 如果是 { hits: [...] } 格式，需要保持结构
    let responseData;
    if (Array.isArray(raw)) {
      responseData = localizedData;
    } else if (raw?.hits) {
      responseData = { ...raw, hits: localizedData };
    } else if (raw?.apps) {
      responseData = { ...raw, apps: localizedData };
    } else {
      responseData = localizedData;
    }

    return success(res, responseData);
  } catch (err) {
    console.error('[Public] getCollection error:', err.message);
    return fail(res, '获取收藏集数据失败', 500);
  }
}

/**
 * GET /api/v2/app-picks/app-of-the-day
 * 返回每日精选，兼容 Flathub 原生格式，优先本地化
 */
async function getAppOfDay(req, res) {
  try {
    const { day } = await getPickSelections();
    if (!day.hasCache && !day.customIds) {
      return fail(res, 'App Pick 数据尚未同步', 404, 404);
    }

    const { app_id: appId } = day.entries[0] || {};
    const app = (await getPickApplications(appId ? [appId] : [])).get(appId);
    if (!isPickVisible(app, day.customIds)) return fail(res, '应用不存在', 404, 404);

    const info = day.customIds ? { app_id: appId } : day.dateInfo;
    const metadata = app?.metadata || {};
    const screenshots = buildFinalScreenshots(
      metadata._localScreenshots || (day.customIds ? app?.screenshots : null),
      parseJson(app?.screenshots_zh),
    );
    const responseData = {
      ...info,
      ...(appId ? { app_id: appId } : {}),
      ...(app ? {
        name: app.name_zh || app.name_en || info.name,
        summary: app.summary_zh || app.summary_en || info.summary,
        description: app.description_zh || (day.customIds ? app.description_en : info.description),
        icon: metadata._localLogo || info.icon,
        screenshots,
      } : {}),
      _localized: true,
    };

    return success(res, responseData);
  } catch (err) {
    console.error('[Public] getAppOfDay error:', err.message);
    return fail(res, '获取 App Pick 失败', 500);
  }
}

/**
 * GET /api/v2/app-picks/apps-of-the-week
 * 返回每周精选，兼容 Flathub 原生格式，优先本地化
 */
async function getAppsOfWeek(req, res) {
  try {
    const { week } = await getPickSelections();
    if (!week.hasCache && !week.customIds) {
      return fail(res, 'App Pick 数据尚未同步', 404, 404);
    }

    const loc = week.settings;
    const apps = await getPickApplications(week.entries.map(app => app.app_id));
    const appsLocalized = week.entries
      .filter(entry => isPickVisible(apps.get(entry.app_id), week.customIds))
      .map(entry => {
        const app = apps.get(entry.app_id);
        if (!app) return entry;
        const metadata = app.metadata || {};
        return {
          ...entry,
          name: app.name_zh || app.name_en,
          summary: app.summary_zh || app.summary_en,
          icon: metadata._localLogo,
          screenshots: buildFinalScreenshots(metadata._localScreenshots, parseJson(app.screenshots_zh)),
        };
      });

    const responseData = { apps: appsLocalized, _localized: true };

    // 如果管理员设置了本地化标题等，也注入
    if (loc.title_zh) responseData.title = loc.title_zh;
    if (loc.subtitle_zh) responseData.subtitle = loc.subtitle_zh;
    if (loc.description_zh) responseData.description = loc.description_zh;

    return success(res, responseData);
  } catch (err) {
    console.error('[Public] getAppsOfWeek error:', err.message);
    return fail(res, '获取 App Pick 失败', 500);
  }
}

/**
 * GET /api/v2/collection/category
 * 返回分类列表，兼容 Flathub 原生格式
 */
async function getCategoryList(req, res) {
  try {
    const result = await pool.query(
      "SELECT raw_data FROM api_cache WHERE cache_key = 'categories'"
    );

    if (result.rows.length === 0) {
      return fail(res, '分类数据尚未同步', 404, 404);
    }

    const raw = result.rows[0].raw_data;
    // Flathub 原生返回的是字符串数组 ["audiovideo","development",...]
    let categories = [];
    if (Array.isArray(raw)) {
      categories = raw;
    } else if (raw && Array.isArray(raw.categories)) {
      categories = raw.categories;
    }

    return success(res, categories);
  } catch (err) {
    console.error('[Public] getCategoryList error:', err.message);
    return fail(res, '获取分类列表失败', 500);
  }
}

/**
 * GET /api/v2/collection/category/:category
 * 按分类查询应用列表，兼容 Flathub { hits, totalHits, ... } 格式
 * 支持分页参数: page, hitsPerPage
 */
async function getCategoryApps(req, res) {
  try {
    const { category } = req.params;
    const page = safePage(req.query.page);
    const hitsPerPage = safePageSize(req.query.hitsPerPage, 25, 500);
    const offset = (page - 1) * hitsPerPage;

    // 排除隐藏应用 + 按分类匹配
    // jsonb_typeof 防御：个别行 categories 非 jsonb 数组（历史脏数据）时按无分类处理，
    // 避免 jsonb_array_elements_text 展开标量报错拖垮全部分类页
    const baseCondition = `
      (l.is_hidden IS NULL OR l.is_hidden = false)
      AND NOT (${LEGACY_BUILD_APP})
      AND o.source_available = true
      AND (JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($1)) IS NOT NULL)
    `;

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id WHERE ${baseCondition}`,
      [likePattern(category)]
    );
    const totalHits = parseInt(countResult.rows[0].total);

    const dataResult = await pool.query(`
      SELECT
        o.app_id, o.source, o.source_available, o.name_en, o.summary_en, o.description_en,
        o.developer_name, o.project_license, o.type,
        o.categories, o.keywords, o.metadata,
        o.is_free_license, o.is_mobile_friendly,
        l.name_zh, l.summary_zh, l.description_zh, l.categories_zh, l.is_recommended
      FROM apps_original o
      LEFT JOIN apps_localized l ON o.app_id = l.app_id
      WHERE ${baseCondition}
      ORDER BY o.name_en ASC
      LIMIT $2 OFFSET $3
    `, [likePattern(category), hitsPerPage, offset]);

    const hits = dataResult.rows.map(row => {
      const categories = parseJson(row.categories) || [];
      const keywords = parseJson(row.keywords) || [];
      const metadata = parseJson(row.metadata) || {};
      const categoriesZh = parseJson(row.categories_zh);

      // main_categories: 取第一个分类的 slug 形式
      const mainCategory = (categoriesZh || categories)[0] || category;

      return {
        name: row.name_zh || row.name_en,
        keywords: keywords,
        summary: row.summary_zh || row.summary_en,
        description: row.description_zh || row.description_en,
        id: row.app_id,
        type: row.type || 'desktop-application',
        project_license: row.project_license,
        is_free_license: row.is_free_license || false,
        app_id: row.app_id,
        ...appSourceFields(row, metadata),
        icon: metadata._localLogo || metadata._icon || null,
        main_categories: mainCategory,
        developer_name: row.developer_name,
        is_mobile_friendly: row.is_mobile_friendly || false,
        isMobileFriendly: row.is_mobile_friendly || false, // 已废弃别名，保留兼容
        is_recommended: !!row.is_recommended,
        _localized: true,
      };
    });

    const totalPages = Math.ceil(totalHits / hitsPerPage);

    return success(res, {
      hits,
      query: category,
      processingTimeMs: 0,
      hitsPerPage,
      page,
      totalPages,
      totalHits,
    });
  } catch (err) {
    console.error('[Public] getCategoryApps error:', err.message);
    return fail(res, '获取分类应用失败', 500);
  }
}

/**
 * GET /api/v2/app-collections/hot|trending —— 热门/飙升应用排行（本站访问统计）
 */
async function getRankedApps(req, res, kind) {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const days = kind === 'trending' ? 7 : null;
    const list = await getRankedAppSummaries({ days, limit });
    return success(res, { list, total: list.length, kind });
  } catch (err) {
    console.error('[Public] getRankedApps error:', err.message);
    return fail(res, '获取排行应用失败', 500);
  }
}

/**
 * 搜索应用列表（支持多条件筛选，返回本地化后的应用摘要列表）
 */
// ILIKE 模糊匹配模板：转义 % _ \ 通配符（否则 keyword="%%" 变全表扫、含 \ 的词语义错乱）
function likePattern(text) {
  return `%${String(text).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

async function searchApps(req, res) {
  try {
    const {
      keyword,     // 名称/摘要关键词
      category,    // 分类
      keyword_tag, // 关键词标签（避免与 query keyword 冲突）
      developer,   // 开发者
      type,        // 类型 (desktop-application, console-application, addon, ...)
      license,     // 许可证关键词
      mobile,      // 移动端适配 (true/false)
      free,        // 自由许可 (true/false)
      eol,         // 停止维护 (true/false)
      source,
      page = 1,
      pageSize = 20,
      sort = 'name',
    } = req.query;

    const offset = (safePage(page) - 1) * safePageSize(pageSize);
    const limit = safePageSize(pageSize);
    let conditions = [];
    let values = [];
    let idx = 1;

    // 排除隐藏应用；自建应用（builder）不参与公开搜索
    conditions.push('(l.is_hidden IS NULL OR l.is_hidden = false)');
    conditions.push(`NOT (${LEGACY_BUILD_APP})`);
    conditions.push('o.source_available = true');

    if (source === 'flathub' || source === 'flatpark') {
      conditions.push(`o.source = $${idx}`);
      values.push(source);
      idx++;
    }

    // 关键词搜索（名称/摘要）
    if (keyword) {
      conditions.push(`(LOWER(o.name_en) LIKE LOWER($${idx}) OR LOWER(o.summary_en) LIKE LOWER($${idx}) OR LOWER(l.name_zh) LIKE LOWER($${idx}) OR LOWER(l.summary_zh) LIKE LOWER($${idx}))`);
      values.push(likePattern(keyword));
      idx++;
    }

    // 分类筛选（jsonb_typeof 防御脏数据，同 getCategoryApps）
    if (category) {
      conditions.push(`(JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($${idx})) IS NOT NULL)`);
      values.push(likePattern(category));
      idx++;
    }

    // 关键词标签筛选（jsonb_typeof 防御脏数据：keywords 历史迁移存在非数组值，会令整个搜索 500）
    if (keyword_tag) {
      conditions.push(`(JSON_TYPE(o.keywords) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.keywords AS CHAR)), 'one', LOWER($${idx})) IS NOT NULL)`);
      values.push(likePattern(keyword_tag));
      idx++;
    }

    // 开发者筛选
    if (developer) {
      conditions.push(`LOWER(o.developer_name) LIKE LOWER($${idx})`);
      values.push(likePattern(developer));
      idx++;
    }

    // 类型筛选
    if (type) {
      conditions.push(`o.type = $${idx}`);
      values.push(type);
      idx++;
    }

    // 许可证筛选
    if (license) {
      conditions.push(`LOWER(o.project_license) LIKE LOWER($${idx})`);
      values.push(likePattern(license));
      idx++;
    }

    // 移动端适配
    if (mobile === 'true') {
      conditions.push(`o.is_mobile_friendly = true`);
    } else if (mobile === 'false') {
      conditions.push(`(o.is_mobile_friendly IS NULL OR o.is_mobile_friendly = false)`);
    }

    // 自由许可
    if (free === 'true') {
      conditions.push(`o.is_free_license = true`);
    } else if (free === 'false') {
      conditions.push(`(o.is_free_license IS NULL OR o.is_free_license = false)`);
    }

    // 停止维护
    if (eol === 'true') {
      conditions.push(`o.is_eol = true`);
    } else if (eol === 'false') {
      conditions.push(`(o.is_eol IS NULL OR o.is_eol = false)`);
    }

    const whereClause = 'WHERE ' + conditions.join(' AND ');

    // 排序
    let orderClause = 'ORDER BY o.name_en ASC';
    if (sort === 'created') {
      orderClause = 'ORDER BY o.created_at DESC';
    } else if (sort === 'updated') {
      orderClause = 'ORDER BY o.synced_at DESC';
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id ${whereClause}`,
      values
    );
    const total = parseInt(countResult.rows[0].total);

    const dataResult = await pool.query(`
      SELECT
        o.app_id, o.source, o.source_available, o.name_en, o.summary_en, o.developer_name,
        o.type, o.project_license, o.categories, o.keywords,
        o.is_free_license, o.is_mobile_friendly, o.is_eol,
        o.metadata,
        l.name_zh, l.summary_zh, l.is_recommended
      FROM apps_original o
      LEFT JOIN apps_localized l ON o.app_id = l.app_id
      ${whereClause}
      ${orderClause}
      LIMIT $${idx} OFFSET $${idx + 1}
    `, [...values, limit, offset]);

    const list = dataResult.rows.map(row => {
      const metadata = parseJson(row.metadata) || {};
      return {
        id: row.app_id,
        ...appSourceFields(row, metadata),
        name: row.name_zh || row.name_en,
        summary: row.summary_zh || row.summary_en,
        icon: metadata._localLogo || null,
        developer_name: row.developer_name,
        type: row.type,
        project_license: row.project_license,
        categories: parseJson(row.categories) || [],
        keywords: parseJson(row.keywords) || [],
        app_id: row.app_id,
        is_free_license: row.is_free_license || false,
        is_mobile_friendly: row.is_mobile_friendly || false,
        isMobileFriendly: row.is_mobile_friendly || false, // 已废弃别名，保留兼容
        is_eol: row.is_eol || false,
        is_recommended: row.is_recommended || false,
      };
    });
    return success(res, { list, total, page: safePage(page), pageSize: limit });
  } catch (err) {
    console.error('[Public] searchApps error:', err.message);
    return fail(res, '搜索应用失败', 500);
  }
}

module.exports = { listApps, getAppDetail, recordAppDownload, getAppSummaries, getCollection, getAppOfDay, getAppsOfWeek, getCategoryList, getCategoryApps, searchApps, getRankedApps };
