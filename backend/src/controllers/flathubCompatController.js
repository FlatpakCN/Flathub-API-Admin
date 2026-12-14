/**
 * Flathub 官方 API v2 兼容层控制器
 *
 * 挂载于 /api/v2/flathub，响应结构与 https://flathub.org/api/v2/openapi.json 对齐：
 * - 不使用站内 { code, message, data } 包裹，直接返回官方 JSON 结构
 * - 分页参数使用官方命名 page / per_page / hits_per_page
 * - locale 遵循官方语义（zh* 返回中文，其余返回英文）
 *
 * 数据来源为本项目已同步的 MySQL 表；官方接口中依赖 flatpak summary 的字段
 * （verification、runtime 详细信息、arches 等）没有同步时返回空值/最小合法值。
 */
const pool = require('../config/database');
const { parseJson } = require('../utils/json');
const { buildAppDetail } = require('../services/appService');
const { getPickSelections } = require('../services/appPickService');

const LEGACY_BUILD_APP = "JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder'";
const VISIBLE_APP = `o.source = 'flathub' AND o.source_available = true AND (l.is_hidden IS NULL OR l.is_hidden = false) AND NOT (${LEGACY_BUILD_APP})`;
const FROM_APPS = 'FROM apps_original o LEFT JOIN apps_localized l ON l.app_id = o.app_id';
const APP_COLUMNS = `
  o.app_id, o.name_en, o.summary_en, o.description_en, o.developer_name,
  o.project_license, o.type, o.categories, o.keywords, o.metadata,
  o.is_free_license, o.is_mobile_friendly, o.is_eol, o.synced_at,
  l.name_zh, l.summary_zh, l.description_zh, l.categories_zh
`;

const DEFAULT_PER_PAGE = 21;
const MAX_PER_PAGE = 100;

function toPositiveInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function pageParams(query = {}, perPageKey = 'per_page') {
  const page = toPositiveInt(query.page, 1);
  const perPage = Math.min(toPositiveInt(query[perPageKey], DEFAULT_PER_PAGE), MAX_PER_PAGE);
  return { page, perPage, offset: (page - 1) * perPage };
}

function isZh(locale) {
  return /^zh/i.test(String(locale || ''));
}

function likePattern(text) {
  return `%${String(text).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

function meiliResponse(hits, query, page, perPage, totalHits) {
  return {
    hits,
    query,
    processingTimeMs: 0,
    hitsPerPage: perPage,
    page,
    totalPages: Math.ceil(totalHits / perPage),
    totalHits,
    facetDistribution: null,
    facetStats: null,
  };
}

function serverError(res, err, tag) {
  console.error(`[FlathubCompat] ${tag} error:`, err.message);
  if (!res.headersSent) return res.status(500).json({ detail: 'Internal server error' });
  return undefined;
}

function toTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  const seconds = Math.floor(date.getTime() / 1000);
  return Number.isFinite(seconds) ? seconds : 0;
}

/**
 * 官方 AppType 过滤值 → 数据库 type 值。
 * 数据库里只存原始类型，这里补齐官方别名（desktop / addons）。
 */
function normalizeTypeFilter(filter) {
  const value = String(filter || 'apps');
  if (value === 'apps') return ['desktop-application', 'console-application', 'desktop'];
  if (value === 'desktop') return ['desktop-application', 'desktop'];
  if (value === 'addons') return ['addon'];
  return [value];
}

async function loadAppRows(ids) {
  const map = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 500) {
    const batch = unique.slice(i, i + 500);
    const { rows } = await pool.query(
      `SELECT ${APP_COLUMNS} ${FROM_APPS} WHERE o.app_id IN ($1) AND ${VISIBLE_APP}`,
      [batch]
    );
    rows.forEach((row) => map.set(row.app_id, row));
  }
  return map;
}

/**
 * 数据库行 → 官方 AppsIndex 条目（补齐官方必填字段）
 * base 为同步时保存的官方原始条目，用于保留 verification / runtime 等本站未入库的字段。
 */
function buildHit(row, locale, base = {}) {
  const zh = isZh(locale);
  const metadata = parseJson(row.metadata) || {};
  const categories = parseJson(row.categories) || [];
  const categoriesZh = parseJson(row.categories_zh);
  const keywords = parseJson(row.keywords);
  const localizedCategories = zh && Array.isArray(categoriesZh) && categoriesZh.length
    ? categoriesZh
    : categories;

  return {
    ...base,
    name: (zh ? (row.name_zh || row.name_en) : (row.name_en || row.name_zh)) || '',
    summary: (zh ? (row.summary_zh || row.summary_en) : (row.summary_en || row.summary_zh)) || '',
    description: (zh ? (row.description_zh || row.description_en) : (row.description_en || row.description_zh)) || '',
    id: row.app_id,
    type: row.type || base.type || 'desktop-application',
    project_license: row.project_license || base.project_license || '',
    is_free_license: !!row.is_free_license,
    app_id: row.app_id,
    icon: metadata._localLogo || metadata._icon || base.icon || null,
    main_categories: localizedCategories.length ? localizedCategories : (base.main_categories ?? ''),
    developer_name: row.developer_name || base.developer_name || '',
    verification_verified: base.verification_verified ?? false,
    verification_method: base.verification_method ?? '',
    verification_login_name: base.verification_login_name ?? '',
    verification_login_provider: base.verification_login_provider ?? '',
    verification_login_is_organization: base.verification_login_is_organization ?? false,
    verification_website: base.verification_website ?? null,
    verification_timestamp: base.verification_timestamp ?? null,
    runtime: metadata.runtime ?? base.runtime ?? null,
    updated_at: toTimestamp(row.synced_at),
    arches: Array.isArray(metadata.arches) ? metadata.arches : (base.arches ?? null),
    isMobileFriendly: !!row.is_mobile_friendly,
    keywords: Array.isArray(keywords) ? keywords : (base.keywords ?? null),
    sub_categories: base.sub_categories ?? null,
  };
}

async function appExists(appId) {
  const { rows } = await pool.query(
    `SELECT 1 AS ok ${FROM_APPS} WHERE o.app_id = $1 AND ${VISIBLE_APP} LIMIT 1`,
    [appId]
  );
  return rows.length > 0;
}

/**
 * GET /api/v2/flathub/appstream
 * 官方：filter（AppType）、sort（alphabetical / created-at / last-updated-at），返回 string[]
 */
async function listAppstream(req, res) {
  try {
    const types = normalizeTypeFilter(req.query.filter);
    const sort = String(req.query.sort || 'alphabetical');
    let order = 'o.app_id ASC';
    if (sort === 'created-at') order = 'o.created_at DESC';
    else if (sort === 'last-updated-at') order = 'o.synced_at DESC';

    const { rows } = await pool.query(
      `SELECT o.app_id ${FROM_APPS} WHERE ${VISIBLE_APP} AND o.type IN ($1) ORDER BY ${order}`,
      [types]
    );
    return res.json(rows.map((row) => row.app_id));
  } catch (err) {
    return serverError(res, err, 'listAppstream');
  }
}

/**
 * GET /api/v2/flathub/appstream/:app_id?locale=
 */
async function getAppstream(req, res) {
  const { app_id: appId } = req.params;
  const locale = req.query.locale || 'en';
  try {
    const detail = await buildAppDetail(appId, { locale, source: 'flathub' });
    if (!detail) return res.status(404).end();

    const { rows } = await pool.query(
      'SELECT metadata FROM apps_original WHERE app_id = $1 LIMIT 1',
      [appId]
    );
    const metadata = parseJson(rows[0]?.metadata) || {};
    return res.json({
      ...detail,
      bundle: {
        value: appId,
        type: 'flatpak',
        runtime: metadata.runtime ?? null,
        sdk: metadata.sdk ?? null,
      },
    });
  } catch (err) {
    return serverError(res, err, 'getAppstream');
  }
}

function pushSearchFilter(conditions, values, index, filter) {
  const filterType = String(filter?.filterType || '').toLowerCase();
  const value = filter?.value;
  if (value === undefined || value === null || value === '') return index;
  const truthy = /^(true|1)$/i.test(String(value));
  let idx = index;

  switch (filterType) {
    case 'category':
    case 'main_category':
    case 'main_categories':
    case 'sub_category':
    case 'sub_categories':
      conditions.push(`(JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($${idx})) IS NOT NULL)`);
      values.push(likePattern(value));
      idx += 1;
      break;
    case 'keyword':
    case 'keywords':
      conditions.push(`(JSON_TYPE(o.keywords) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.keywords AS CHAR)), 'one', LOWER($${idx})) IS NOT NULL)`);
      values.push(likePattern(value));
      idx += 1;
      break;
    case 'developer':
    case 'developer_name':
      conditions.push(`LOWER(o.developer_name) LIKE LOWER($${idx})`);
      values.push(likePattern(value));
      idx += 1;
      break;
    case 'license':
    case 'project_license':
      conditions.push(`LOWER(o.project_license) LIKE LOWER($${idx})`);
      values.push(likePattern(value));
      idx += 1;
      break;
    case 'type':
    case 'app_type':
      conditions.push(`o.type IN ($${idx})`);
      values.push(normalizeTypeFilter(value));
      idx += 1;
      break;
    case 'mobile':
    case 'is_mobile_friendly':
      conditions.push(`o.is_mobile_friendly = ${truthy ? 'TRUE' : 'FALSE'}`);
      break;
    case 'free':
    case 'is_free_license':
      conditions.push(`o.is_free_license = ${truthy ? 'TRUE' : 'FALSE'}`);
      break;
    case 'eol':
    case 'is_eol':
      conditions.push(`o.is_eol = ${truthy ? 'TRUE' : 'FALSE'}`);
      break;
    default:
      // 未知 filterType 直接忽略，避免官方新增筛选条件导致 500
      break;
  }
  return idx;
}

/**
 * POST /api/v2/flathub/search?locale=
 * 官方请求体：{ query, filters?: [{ filterType, value }], hits_per_page, page }
 */
async function search(req, res) {
  const body = req.body || {};
  if (typeof body.query !== 'string') {
    return res.status(400).json({ detail: 'Invalid search query' });
  }

  const locale = req.query.locale || 'en';
  const page = toPositiveInt(body.page, 1);
  const perPage = Math.min(toPositiveInt(body.hits_per_page, DEFAULT_PER_PAGE), MAX_PER_PAGE);
  const offset = (page - 1) * perPage;

  try {
    const conditions = [VISIBLE_APP];
    const values = [];
    let idx = 1;

    if (body.query) {
      conditions.push(`(LOWER(o.name_en) LIKE LOWER($${idx})
        OR LOWER(o.summary_en) LIKE LOWER($${idx})
        OR LOWER(o.description_en) LIKE LOWER($${idx})
        OR LOWER(l.name_zh) LIKE LOWER($${idx})
        OR LOWER(l.summary_zh) LIKE LOWER($${idx})
        OR LOWER(l.description_zh) LIKE LOWER($${idx}))`);
      values.push(likePattern(body.query));
      idx += 1;
    }

    for (const filter of Array.isArray(body.filters) ? body.filters : []) {
      idx = pushSearchFilter(conditions, values, idx, filter);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total ${FROM_APPS} ${whereClause}`,
      values
    );
    const totalHits = parseInt(countResult.rows[0].total, 10);

    const { rows } = await pool.query(
      `SELECT ${APP_COLUMNS} ${FROM_APPS} ${whereClause}
       ORDER BY LOWER(COALESCE(l.name_zh, o.name_en)) ASC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...values, perPage, offset]
    );

    const hits = rows.map((row) => buildHit(row, locale));
    return res.json(meiliResponse(hits, body.query, page, perPage, totalHits));
  } catch (err) {
    return serverError(res, err, 'search');
  }
}

/**
 * GET /api/v2/flathub/summary/:app_id?branch=
 */
async function getSummary(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT o.metadata, o.releases ${FROM_APPS} WHERE o.app_id = $1 AND ${VISIBLE_APP} LIMIT 1`,
      [req.params.app_id]
    );
    if (!rows.length) return res.status(404).end();

    const metadata = parseJson(rows[0].metadata) || {};
    const releases = parseJson(rows[0].releases) || [];
    const latestRelease = Array.isArray(releases) ? releases[0] : null;

    return res.json({
      arches: Array.isArray(metadata.arches) ? metadata.arches : [],
      branch: typeof metadata.branch === 'string' ? metadata.branch : null,
      timestamp: Number.isFinite(latestRelease?.timestamp) ? latestRelease.timestamp : null,
      download_size: Number.isFinite(metadata.download_size) ? metadata.download_size : null,
      installed_size: Number.isFinite(metadata.installed_size) ? metadata.installed_size : null,
      metadata: null,
    });
  } catch (err) {
    return serverError(res, err, 'getSummary');
  }
}

/**
 * GET /api/v2/flathub/runtimes
 */
async function getRuntimes(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$.runtime')) AS runtime, COUNT(*) AS total
       ${FROM_APPS}
       WHERE ${VISIBLE_APP} AND JSON_TYPE(JSON_EXTRACT(o.metadata, '$.runtime')) = 'STRING'
       GROUP BY runtime`
    );
    const result = {};
    rows.forEach((row) => {
      if (row.runtime) result[row.runtime] = Number(row.total);
    });
    return res.json(result);
  } catch (err) {
    return serverError(res, err, 'getRuntimes');
  }
}

/**
 * GET /api/v2/flathub/platforms
 * 平台配置来自 Flathub 后端自身配置，本站未同步，返回空映射（官方结构允许）。
 */
async function getPlatforms(_req, res) {
  return res.json({});
}

/**
 * GET /api/v2/flathub/addon/:app_id
 * 附加组件关系未同步，返回空数组（官方结构允许）。
 */
async function getAddons(_req, res) {
  return res.json([]);
}

/**
 * GET /api/v2/flathub/is-fullscreen-app/:app_id
 */
async function getIsFullscreen(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT o.metadata ${FROM_APPS} WHERE o.app_id = $1 AND ${VISIBLE_APP} LIMIT 1`,
      [req.params.app_id]
    );
    const metadata = parseJson(rows[0]?.metadata) || {};
    return res.json(Boolean(metadata.is_fullscreen || metadata.isFullscreen));
  } catch (err) {
    return serverError(res, err, 'getIsFullscreen');
  }
}

/**
 * GET /api/v2/flathub/eol/rebase
 */
async function getEolRebaseAll(_req, res) {
  return res.json({});
}

/**
 * GET /api/v2/flathub/eol/rebase/:app_id
 */
async function getEolRebase(req, res) {
  try {
    if (!(await appExists(req.params.app_id))) return res.status(404).end();
    return res.json(null);
  } catch (err) {
    return serverError(res, err, 'getEolRebase');
  }
}

/**
 * GET /api/v2/flathub/eol/message
 */
async function getEolMessageAll(_req, res) {
  return res.json({});
}

/**
 * GET /api/v2/flathub/eol/message/:app_id
 */
async function getEolMessage(req, res) {
  try {
    if (!(await appExists(req.params.app_id))) return res.status(404).end();
    return res.json(null);
  } catch (err) {
    return serverError(res, err, 'getEolMessage');
  }
}

/**
 * GET /api/v2/flathub/collection/category
 */
async function getCategories(req, res) {
  try {
    const { rows } = await pool.query(
      "SELECT raw_data FROM api_cache WHERE cache_key = 'categories' LIMIT 1"
    );
    const raw = parseJson(rows[0]?.raw_data);
    if (Array.isArray(raw)) return res.json(raw);
    if (raw && Array.isArray(raw.categories)) return res.json(raw.categories);
    return res.json([]);
  } catch (err) {
    return serverError(res, err, 'getCategories');
  }
}

/**
 * GET /api/v2/flathub/collection/category/:category
 * GET /api/v2/flathub/collection/category/:category/subcategories
 */
async function getCategoryApps(req, res) {
  const category = String(req.params.category || '');
  if (!category) return res.status(400).json({ detail: 'Invalid category' });

  const locale = req.query.locale || 'en';
  const { page, perPage, offset } = pageParams(req.query);

  try {
    const conditions = [
      VISIBLE_APP,
      `(JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($1)) IS NOT NULL)`,
    ];
    const values = [likePattern(category)];
    let idx = 2;

    const rawSubcategories = req.query.subcategory;
    const subcategories = (Array.isArray(rawSubcategories) ? rawSubcategories : [rawSubcategories])
      .filter((item) => typeof item === 'string' && item.trim());
    for (const subcategory of subcategories) {
      conditions.push(`(JSON_TYPE(o.categories) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.categories AS CHAR)), 'one', LOWER($${idx})) IS NOT NULL)`);
      values.push(likePattern(subcategory));
      idx += 1;
    }

    let order = 'LOWER(COALESCE(l.name_zh, o.name_en)) ASC';
    const sortBy = String(req.query.sort_by || '').toLowerCase();
    if (sortBy === 'last-updated-at' || sortBy === 'updated_at') order = 'o.synced_at DESC';
    else if (sortBy === 'created-at') order = 'o.created_at DESC';

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total ${FROM_APPS} ${whereClause}`,
      values
    );
    const totalHits = parseInt(countResult.rows[0].total, 10);

    const { rows } = await pool.query(
      `SELECT ${APP_COLUMNS} ${FROM_APPS} ${whereClause}
       ORDER BY ${order}
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...values, perPage, offset]
    );
    const hits = rows.map((row) => buildHit(row, locale));
    return res.json(meiliResponse(hits, category, page, perPage, totalHits));
  } catch (err) {
    return serverError(res, err, 'getCategoryApps');
  }
}

/**
 * 官方收藏集：popular / trending / recently-added / recently-updated / mobile
 * 使用同步时保存的官方原始条目（保留 verification 等字段），并注入站内本地化数据。
 */
function makeCollectionHandler(type) {
  return async (req, res) => {
    const locale = req.query.locale || 'en';
    const { page, perPage, offset } = pageParams(req.query);
    try {
      // 官方 verified / favorites 依赖本站未同步的数据，返回空结果（结构合法）
      if (type === 'verified' || type === 'favorites') {
        return res.json(meiliResponse([], '', page, perPage, 0));
      }

      const [localized, cache] = await Promise.all([
        pool.query('SELECT app_ids FROM collection_localized WHERE collection_type = $1 LIMIT 1', [type]),
        pool.query('SELECT raw_data FROM collection_cache WHERE collection_type = $1 LIMIT 1', [type]),
      ]);

      const raw = parseJson(cache.rows[0]?.raw_data);
      const rawItems = Array.isArray(raw)
        ? raw
        : (Array.isArray(raw?.hits) ? raw.hits : (Array.isArray(raw?.apps) ? raw.apps : []));
      const baseById = new Map();
      rawItems.forEach((item) => {
        const id = item?.app_id || item?.id;
        if (id) baseById.set(id, item);
      });

      const savedIds = parseJson(localized.rows[0]?.app_ids);
      const orderedIds = Array.isArray(savedIds) && savedIds.length
        ? savedIds
        : [...baseById.keys()];
      const ids = [...new Set(orderedIds.filter(Boolean))];

      if (!ids.length) return res.json(meiliResponse([], '', page, perPage, 0));

      const rows = await loadAppRows(ids);
      const hits = ids
        .map((id) => {
          const row = rows.get(id);
          return row ? buildHit(row, locale, baseById.get(id) || {}) : null;
        })
        .filter(Boolean);

      const totalHits = hits.length;
      return res.json(meiliResponse(hits.slice(offset, offset + perPage), '', page, perPage, totalHits));
    } catch (err) {
      return serverError(res, err, `collection(${type})`);
    }
  };
}

/**
 * GET /api/v2/flathub/collection/developer
 */
async function getDevelopers(req, res) {
  const { page, perPage, offset } = pageParams(req.query);
  try {
    const { rows } = await pool.query(
      `SELECT o.developer_name AS developer
       ${FROM_APPS}
       WHERE ${VISIBLE_APP} AND o.developer_name IS NOT NULL AND o.developer_name <> ''
       GROUP BY o.developer_name
       ORDER BY o.developer_name ASC`
    );
    const developers = rows.map((row) => row.developer);
    return res.json({
      developers: developers.slice(offset, offset + perPage),
      total: developers.length,
      page,
      per_page: perPage,
    });
  } catch (err) {
    return serverError(res, err, 'getDevelopers');
  }
}

/**
 * GET /api/v2/flathub/collection/developer/:developer
 */
async function getDeveloperApps(req, res) {
  const developer = String(req.params.developer || '');
  const locale = req.query.locale || 'en';
  const { page, perPage, offset } = pageParams(req.query);
  if (!developer) return res.status(400).json({ detail: 'Invalid developer' });

  try {
    const whereClause = `WHERE ${VISIBLE_APP} AND LOWER(o.developer_name) = LOWER($1)`;
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total ${FROM_APPS} ${whereClause}`,
      [developer]
    );
    const totalHits = parseInt(countResult.rows[0].total, 10);
    const { rows } = await pool.query(
      `SELECT ${APP_COLUMNS} ${FROM_APPS} ${whereClause}
       ORDER BY LOWER(COALESCE(l.name_zh, o.name_en)) ASC
       LIMIT $2 OFFSET $3`,
      [developer, perPage, offset]
    );
    const hits = rows.map((row) => buildHit(row, locale));
    return res.json(meiliResponse(hits, developer, page, perPage, totalHits));
  } catch (err) {
    return serverError(res, err, 'getDeveloperApps');
  }
}

/**
 * GET /api/v2/flathub/collection/keywords
 */
async function getKeywords(req, res) {
  const { page, perPage, offset } = pageParams(req.query);
  try {
    const { rows } = await pool.query(
      "SELECT raw_data FROM api_cache WHERE cache_key = 'keywords' LIMIT 1"
    );
    const raw = parseJson(rows[0]?.raw_data);
    const rawKeywords = Array.isArray(raw?.keywords) ? raw.keywords : [];
    const keywords = rawKeywords
      .map((item) => {
        if (typeof item === 'string') return { keyword: item, count: 0 };
        if (item && typeof item.keyword === 'string') {
          const count = Number(item.count);
          return { keyword: item.keyword, count: Number.isFinite(count) ? count : 0 };
        }
        return null;
      })
      .filter(Boolean);

    return res.json({
      keywords: keywords.slice(offset, offset + perPage),
      total: keywords.length,
      page,
      per_page: perPage,
    });
  } catch (err) {
    return serverError(res, err, 'getKeywords');
  }
}

/**
 * GET /api/v2/flathub/collection/keyword?keyword=
 */
async function getKeywordApps(req, res) {
  const keyword = String(req.query.keyword || '');
  const locale = req.query.locale || 'en';
  const { page, perPage, offset } = pageParams(req.query);
  if (!keyword) return res.status(400).json({ detail: 'Invalid keyword' });

  try {
    const whereClause = `WHERE ${VISIBLE_APP} AND (JSON_TYPE(o.keywords) = 'ARRAY' AND JSON_SEARCH(LOWER(CAST(o.keywords AS CHAR)), 'one', LOWER($1)) IS NOT NULL)`;
    const countResult = await pool.query(
      `SELECT COUNT(*) AS total ${FROM_APPS} ${whereClause}`,
      [likePattern(keyword)]
    );
    const totalHits = parseInt(countResult.rows[0].total, 10);
    const { rows } = await pool.query(
      `SELECT ${APP_COLUMNS} ${FROM_APPS} ${whereClause}
       ORDER BY LOWER(COALESCE(l.name_zh, o.name_en)) ASC
       LIMIT $2 OFFSET $3`,
      [likePattern(keyword), perPage, offset]
    );
    const hits = rows.map((row) => buildHit(row, locale));
    return res.json(meiliResponse(hits, keyword, page, perPage, totalHits));
  } catch (err) {
    return serverError(res, err, 'getKeywordApps');
  }
}

/**
 * GET /api/v2/flathub/app-picks/app-of-the-day[/:date]
 */
async function getAppOfDay(req, res) {
  try {
    const { day } = await getPickSelections();
    if (!day.hasCache && !day.customIds) return res.status(404).end();

    const dateInfo = day.customIds ? {} : (day.dateInfo || {});
    const appId = day.customIds
      ? day.entries[0]?.app_id
      : (dateInfo.app_id || day.entries[0]?.app_id);
    const dayDate = dateInfo.day
      || (day.syncedAt ? new Date(day.syncedAt).toISOString().slice(0, 10) : null)
      || new Date().toISOString().slice(0, 10);

    if (req.params.date && req.params.date !== dayDate) return res.status(404).end();
    if (!appId || (day.customIds && !(await appExists(appId)))) return res.status(404).end();

    return res.json({ app_id: appId, day: dayDate });
  } catch (err) {
    return serverError(res, err, 'getAppOfDay');
  }
}

/**
 * GET /api/v2/flathub/app-picks/apps-of-the-week[/:date]
 */
async function getAppsOfWeek(req, res) {
  try {
    const { week } = await getPickSelections();
    if (!week.hasCache && !week.customIds) return res.status(404).end();

    if (req.params.date && week.syncedAt) {
      const syncedDate = new Date(week.syncedAt).toISOString().slice(0, 10);
      if (req.params.date !== syncedDate) return res.status(404).end();
    }

    const visible = week.customIds ? await loadAppRows(week.customIds) : null;
    const entries = visible ? week.entries.filter(entry => visible.has(entry.app_id)) : week.entries;
    const apps = entries.map((entry, index) => ({
      app_id: entry.app_id,
      position: visible || !Number.isFinite(entry.position) ? index + 1 : entry.position,
      isFullscreen: Boolean(entry.isFullscreen),
    }));

    return res.json({ apps });
  } catch (err) {
    return serverError(res, err, 'getAppsOfWeek');
  }
}

module.exports = {
  listAppstream,
  getAppstream,
  search,
  getSummary,
  getRuntimes,
  getPlatforms,
  getAddons,
  getIsFullscreen,
  getEolRebaseAll,
  getEolRebase,
  getEolMessageAll,
  getEolMessage,
  getCategories,
  getCategoryApps,
  getDevelopers,
  getDeveloperApps,
  getKeywords,
  getKeywordApps,
  makeCollectionHandler,
  getAppOfDay,
  getAppsOfWeek,
};
