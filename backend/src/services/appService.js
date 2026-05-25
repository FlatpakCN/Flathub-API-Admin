/**
 * 应用数据服务
 * 处理对外 API 的数据合并逻辑：本地化字段 > 原始英文字段
 */
const pool = require('../config/database');

/**
 * 构建对外响应的应用详情
 * 合并 apps_original 和 apps_localized，本地化优先，完美兼容 Flathub 原生格式
 * @param {string} appId - 应用 ID
 * @returns {object|null} 合并后的应用详情
 */
async function buildAppDetail(appId) {
  const result = await pool.query(`
    SELECT
      o.app_id,
      o.name_en,
      o.summary_en,
      o.description_en,
      o.developer_name,
      o.project_license,
      o.type,
      o.categories,
      o.screenshots,
      o.releases,
      o.metadata,
      o.keywords,
      o.urls,
      o.is_free_license,
      o.is_mobile_friendly,
      o.is_eol,
      l.name_zh,
      l.summary_zh,
      l.description_zh,
      l.categories_zh,
      l.custom_tags,
      l.is_recommended,
      l.is_hidden,
      l.admin_note,
      l.updated_at AS localized_updated_at
    FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    WHERE o.app_id = $1
  `, [appId]);

  if (result.rows.length === 0) return null;
  const row = result.rows[0];

  // 隐藏应用不对外展示
  if (row.is_hidden) return null;

  // 解析 JSONB 字段
  const categories = typeof row.categories === 'string'
    ? JSON.parse(row.categories) : (row.categories || []);
  const keywords = typeof row.keywords === 'string'
    ? JSON.parse(row.keywords) : (row.keywords || []);
  const urls = typeof row.urls === 'string'
    ? JSON.parse(row.urls) : (row.urls || {});
  const screenshots = typeof row.screenshots === 'string'
    ? JSON.parse(row.screenshots) : (row.screenshots || []);
  const releases = typeof row.releases === 'string'
    ? JSON.parse(row.releases) : (row.releases || []);
  const metadata = typeof row.metadata === 'string'
    ? JSON.parse(row.metadata) : (row.metadata || {});
  const categoriesZh = row.categories_zh
    ? (typeof row.categories_zh === 'string'
      ? JSON.parse(row.categories_zh) : row.categories_zh)
    : null;

  // 本地化图片
  const localLogo = metadata._localLogo || null;
  const localScreenshots = Array.isArray(metadata._localScreenshots) ? metadata._localScreenshots : [];

  // 构建兼容 Flathub 原生格式的响应
  // 规则：本地化字段（name_zh / summary_zh / description_zh）> 原始英文
  const detail = {
    type: row.type || 'desktop-application',
    id: row.app_id,
    name: row.name_zh || row.name_en,
    summary: row.summary_zh || row.summary_en,
    description: row.description_zh || row.description_en,
    developer_name: row.developer_name,
    project_license: row.project_license,
    icon: localLogo || null,            // 仅返回本地 LOGO，无本地资源则为空
    icons: [],                          // 不暴露远程图标
    screenshots: localScreenshots.length > 0
      ? localScreenshots.map((url, i) => ({
          sizes: [{
            src: url,
            scale: '1x',
            width: '1280',
            height: '720',
          }],
          caption: screenshots[i]?.caption || '',
          default: screenshots[i]?.default || false,
        }))
      : [],                             // 无本地截图时返回空数组
    releases: releases,
    urls: urls,
    categories: categoriesZh || categories,
    keywords: keywords,
    is_free_license: row.is_free_license || false,
    isMobileFriendly: row.is_mobile_friendly || false,
    is_eol: row.is_eol || false,
    // 本地化图片信息，方便前端直接使用
    _local: {
      logo: localLogo,
      screenshots: localScreenshots,
    },
    // 附加原始元数据，方便对比调试
    _raw: {
      name_en: row.name_en,
      summary_en: row.summary_en,
      description_en: row.description_en,
      categories_en: categories,
    },
  };

  return detail;
}

/**
 * 获取应用分页列表（后台管理用）
 * @param {object} params - 查询参数
 * @returns {object} { list, total }
 */
async function getAppList(params) {
  const { page = 1, pageSize = 20, keyword, localized, recommended, hidden, sortField, sortOrder, dataFilter } = params;
  const offset = (page - 1) * pageSize;

  let where = [];
  let values = [];
  let idx = 1;

  if (keyword) {
    where.push(`(o.app_id ILIKE $${idx} OR o.name_en ILIKE $${idx} OR l.name_zh ILIKE $${idx})`);
    values.push(`%${keyword}%`);
    idx++;
  }
  if (localized === 'yes') {
    where.push(`l.name_zh IS NOT NULL AND l.name_zh != ''`);
  } else if (localized === 'no') {
    where.push(`(l.name_zh IS NULL OR l.name_zh = '')`);
  }
  if (recommended === 'true') {
    where.push(`l.is_recommended = true`);
  } else if (recommended === 'false') {
    where.push(`(l.is_recommended IS NULL OR l.is_recommended = false)`);
  }
  if (hidden === 'yes') {
    where.push(`l.is_hidden = true`);
  } else if (hidden === 'no') {
    where.push(`(l.is_hidden IS NULL OR l.is_hidden = false)`);
  }
  if (dataFilter === 'logo') {
    where.push(`o.metadata->>'_localLogo' IS NOT NULL AND o.metadata->>'_localLogo' != ''`);
  } else if (dataFilter === 'screenshot') {
    where.push(`o.metadata->'_localScreenshots' IS NOT NULL AND jsonb_array_length(o.metadata->'_localScreenshots') > 0`);
  }

  const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

  // 排序
  let orderClause = 'ORDER BY o.synced_at DESC NULLS LAST';
  if (sortField === 'app_id') {
    orderClause = `ORDER BY o.app_id ${sortOrder === 'ascend' ? 'ASC' : 'DESC'}`;
  } else if (sortField === 'name_en') {
    orderClause = `ORDER BY o.name_en ${sortOrder === 'ascend' ? 'ASC' : 'DESC'}`;
  } else if (sortField === 'synced_at') {
    orderClause = `ORDER BY o.synced_at ${sortOrder === 'ascend' ? 'ASC' : 'DESC'}`;
  }

  const countResult = await pool.query(`
    SELECT COUNT(*) AS total
    FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    ${whereClause}
  `, values);

  const total = parseInt(countResult.rows[0].total, 10);

  const listResult = await pool.query(`
    SELECT
      o.app_id,
      o.name_en,
      o.summary_en,
      o.developer_name,
      o.type,
      o.screenshots,
      o.metadata,
      o.synced_at,
      l.name_zh,
      l.summary_zh,
      l.is_recommended,
      l.is_hidden,
      l.updated_at AS localized_updated_at
    FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    ${whereClause}
    ${orderClause}
    LIMIT $${idx} OFFSET $${idx + 1}
  `, [...values, pageSize, offset]);

  return { list: listResult.rows, total };
}

/**
 * 获取仪表盘统计数据
 * @returns {object} 统计数据
 */
async function getDashboardStats() {
  // 总应用数
  const totalApps = await pool.query('SELECT COUNT(*) AS count FROM apps_original');

  // 已汉化数量
  const localizedApps = await pool.query(
    `SELECT COUNT(*) AS count FROM apps_localized WHERE name_zh IS NOT NULL AND name_zh != ''`
  );

  // 最近同步时间
  const lastSync = await pool.query(
    `SELECT created_at, status, message FROM sync_logs ORDER BY created_at DESC LIMIT 1`
  );

  // 推荐数量
  const recommendedApps = await pool.query(
    `SELECT COUNT(*) AS count FROM apps_localized WHERE is_recommended = true`
  );

  // 收藏集各类型应用数量
  const collections = await pool.query('SELECT collection_type, raw_data, synced_at FROM collection_cache');
  const collectionCounts = {};
  for (const row of collections.rows) {
    const data = row.raw_data;
    let count = 0;
    if (Array.isArray(data)) {
      count = data.length;
    } else if (data && Array.isArray(data.hits)) {
      count = data.hits.length;
    } else if (data && Array.isArray(data.apps)) {
      count = data.apps.length;
    }
    collectionCounts[row.collection_type] = { count, synced_at: row.synced_at };
  }

  // 今日精选应用
  let todayPick = null;
  const pickResult = await pool.query(
    `SELECT p.app_id, p.date_info,
            COALESCE(l.name_zh, o.name_en, p.app_id) AS app_name
     FROM app_picks p
     LEFT JOIN apps_original o ON o.app_id = p.app_id
     LEFT JOIN apps_localized l ON l.app_id = p.app_id
     WHERE p.pick_type = 'day'
     LIMIT 1`
  );
  if (pickResult.rows.length > 0) {
    todayPick = {
      app_id: pickResult.rows[0].app_id,
      app_name: pickResult.rows[0].app_name,
    };
  }

  // 本周精选
  let weekPicks = [];
  const weekResult = await pool.query(
    `SELECT p.app_id, p.date_info
     FROM app_picks p
     WHERE p.pick_type = 'week'
     LIMIT 1`
  );
  if (weekResult.rows.length > 0) {
    const dateInfo = weekResult.rows[0].date_info;
    // date_info 是 { apps: [{ app_id: '...', position: N, isFullscreen: bool }, ...] }
    if (dateInfo && Array.isArray(dateInfo.apps)) {
      for (const app of dateInfo.apps) {
        const nameResult = await pool.query(
          `SELECT COALESCE(l.name_zh, o.name_en, $1) AS app_name
           FROM apps_original o
           LEFT JOIN apps_localized l ON l.app_id = o.app_id
           WHERE o.app_id = $1`,
          [app.app_id]
        );
        weekPicks.push({
          app_id: app.app_id,
          app_name: nameResult.rows.length > 0 ? nameResult.rows[0].app_name : app.app_id,
        });
      }
    }
  }

  return {
    totalApps: parseInt(totalApps.rows[0].count, 10),
    localizedApps: parseInt(localizedApps.rows[0].count, 10),
    recommendedApps: parseInt(recommendedApps.rows[0].count, 10),
    lastSync: lastSync.rows[0] || null,
    collections: collectionCounts,
    todayPick,
    weekPicks,
  };
}

module.exports = { buildAppDetail, getAppList, getDashboardStats };
