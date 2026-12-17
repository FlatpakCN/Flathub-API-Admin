/**
 * 应用数据服务
 * 处理对外 API 的数据合并逻辑：本地化字段 > 原始英文字段
 */
const { createHmac } = require('node:crypto');
const pool = require('../config/database');
const { appSourceFields } = require('./appSources');
const config = require('../config');
const { getPickSelections, getPickApplications, isPickVisible } = require('./appPickService');

/**
 * 构建对外响应的应用详情
 * 合并 apps_original 和 apps_localized，本地化优先，完美兼容 Flathub 原生格式
 * @param {string} appId - 应用 ID
 * @param {object} [options]
 * @param {string} [options.locale] - 官方兼容层传入的语言；不传时保持原行为（中文优先）
 * @returns {object|null} 合并后的应用详情
 */
async function buildAppDetail(appId, options = {}) {
  const locale = options.locale;
  // locale 未传时沿用站内行为（中文优先）；显式传入时按官方语义，仅 zh* 使用中文
  const useZh = locale === undefined ? true : /^zh/i.test(String(locale));
  const result = await pool.query(`
    SELECT
      o.app_id, o.source, o.source_available,
      ${options.source ? '' : 'COALESCE(d.download_count, 0) AS download_count,'}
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
      l.screenshots_zh,
      l.updated_at AS localized_updated_at
    FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    ${options.source ? '' : 'LEFT JOIN app_download_total d ON o.app_id = d.app_id'}
    WHERE o.app_id = $1 ${options.source ? 'AND o.source = $2 AND o.source_available = true' : ''}
  `, options.source ? [appId, options.source] : [appId]);

  if (result.rows.length === 0) return null;
  const row = result.rows[0];

  // 隐藏应用不对外展示；自建应用（builder）已从站点彻底下线，详情直链同样 404
  if (row.is_hidden) return null;
  if (row.metadata && (typeof row.metadata === 'object')
    && row.metadata._origin === 'builder') return null;
  if (typeof row.metadata === 'string' && row.metadata.includes('"_origin":"builder"')) return null;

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

  // 解析截图管理数据：{ official: { hidden: boolean }[], custom: { url, caption }[] }
  const screenshotsZh = row.screenshots_zh
    ? (typeof row.screenshots_zh === 'string'
      ? JSON.parse(row.screenshots_zh) : row.screenshots_zh)
    : null;

  // 本地化图片：仅返回本地资源，无则 null/[]，不暴露原始 Flathub 图片
  const localLogo = metadata._localLogo || null;

  // 本地截图（完整结构，含所有尺寸的本地相对路径），优先于原始 Flathub 截图
  const localScreenshots = (metadata._localScreenshots && Array.isArray(metadata._localScreenshots))
    ? metadata._localScreenshots
    : null;

  // 构建截图数组：仅使用本地截图（无本地截图则返回空数组），不暴露原始 Flathub CDN
  let baseScreenshots = [];
  if (localScreenshots && localScreenshots.length > 0 && localScreenshots[0] && Array.isArray(localScreenshots[0].sizes)) {
    baseScreenshots = localScreenshots;
  }
  let finalScreenshots = [];
  if (screenshotsZh && typeof screenshotsZh === 'object' && !Array.isArray(screenshotsZh)) {
    // 有截图管理数据：过滤隐藏的原始截图，追加自定义上传
    // 前端格式：official = [{ hidden: boolean }, ...] → 计算隐藏索引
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
  } else {
    // 无截图管理数据，返回原始/本地截图（全部显示）
    finalScreenshots = baseScreenshots;
  }

  // 构建兼容 Flathub 原生格式的响应
  // 规则：本地化字段（name_zh / summary_zh / description_zh）> 原始英文
  //       图片：本地 LOGO 相对路径，无则 null
  //       截图：本地截图（含所有尺寸）> 原始截图，均需隐藏过滤 + 自定义上传
  const detail = {
    type: row.type || 'desktop-application',
    id: row.app_id,
    ...(!options.source && {
      ...appSourceFields(row, metadata),
      download_count: Number(row.download_count),
    }),
    name: useZh ? (row.name_zh || row.name_en) : (row.name_en || row.name_zh),
    summary: useZh ? (row.summary_zh || row.summary_en) : (row.summary_en || row.summary_zh),
    description: useZh ? (row.description_zh || row.description_en) : (row.description_en || row.description_zh),
    developer_name: row.developer_name,
    project_license: row.project_license,
    icon: localLogo, // 相对路径，无绝对 URL
    icons: localLogo
      ? [{ url: localLogo, width: 128, height: 128, scale: 1, type: 'remote' }]
      : [],
    screenshots: finalScreenshots,
    releases: releases,
    urls: urls,
    categories: useZh ? (categoriesZh || categories) : categories,
    keywords: keywords,
    is_free_license: row.is_free_license || false,
    is_mobile_friendly: row.is_mobile_friendly || false,
    isMobileFriendly: row.is_mobile_friendly || false, // 已废弃别名，保留兼容
    is_eol: row.is_eol || false,
    is_recommended: !!row.is_recommended,
  };

  return detail;
}

/** Count one app view per visitor and UTC day across all instances. */
async function recordAppView(appId, ip = '') {
  if (!appId) return;
  try {
    await pool.transaction(async (db) => {
      if (ip) {
        const visitor = createHmac('sha256', config.JWT_SECRET).update(ip).digest('hex');
        const { rowCount } = await db.query(`
          INSERT INTO daily_view_visitors (target_type, target_id, view_date, visitor)
          VALUES ('app', $1, CURRENT_DATE, $2)
          ON DUPLICATE KEY UPDATE visitor = visitor
        `, [appId, visitor]);
        if (!rowCount) return;
      }
      await db.query(`
        INSERT INTO app_view_daily (app_id, view_date, count)
        VALUES ($1, CURRENT_DATE, 1)
        ON DUPLICATE KEY UPDATE count = count + 1
      `, [appId]);
      // 热门排行读这张预聚合表，避免每次都全表汇总按日明细
      await db.query(`
        INSERT INTO app_view_total (app_id, views) VALUES ($1, 1)
        ON DUPLICATE KEY UPDATE views = views + 1
      `, [appId]);
    });
  } catch (error) {
    console.error('[AppService] 记录访问计数失败:', error.message);
  }
}

/**
 * 查询应用访问排行（排除隐藏应用）
 * @param {object} options
 * @param {number} [options.days]    统计窗口天数；不传 = 全时段（热门）
 * @param {number} [options.limit=10] 返回条数
 * @returns {Array} [{ app_id, app_name, views }]
 */
async function getAppViewRanking({ days = null, limit = 10 } = {}) {
  // 全时段热门直接读预聚合表（详情访问时同步累加），近 N 天飙升仍看按日明细
  const { rows } = days
    ? await pool.query(`
        SELECT v.app_id,
               SUM(v.count) AS views,
               COALESCE(l.name_zh, o.name_en, v.app_id) AS app_name
        FROM app_view_daily v
        LEFT JOIN apps_original o ON o.app_id = v.app_id
        LEFT JOIN apps_localized l ON l.app_id = v.app_id
        WHERE COALESCE(l.is_hidden, false) = false
          AND COALESCE(o.source_available, true) = true
          AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null'), '') <> 'builder'
          AND v.view_date >= DATE_SUB(CURRENT_DATE, INTERVAL ($2 - 1) DAY)
        GROUP BY v.app_id, o.name_en, l.name_zh
        ORDER BY views DESC
        LIMIT $1
      `, [limit, days])
    : await pool.query(`
        SELECT t.app_id,
               t.views AS views,
               COALESCE(l.name_zh, o.name_en, t.app_id) AS app_name
        FROM app_view_total t
        LEFT JOIN apps_original o ON o.app_id = t.app_id
        LEFT JOIN apps_localized l ON l.app_id = t.app_id
        WHERE COALESCE(l.is_hidden, false) = false
          AND COALESCE(o.source_available, true) = true
          AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null'), '') <> 'builder'
        ORDER BY t.views DESC
        LIMIT $1
      `, [limit]);
  return rows.map(r => ({ app_id: r.app_id, app_name: r.app_name, views: parseInt(r.views, 10) }));
}

/**
 * 应用集卡片形态的访问排行（公共接口用：热门 = 全时段；趋势 = 近 N 天）
 * 返回与收藏集列表一致的摘要结构（本地化名称/摘要/本地图标）
 */
async function getRankedAppSummaries({ days = null, limit = 10 } = {}) {
  const ranking = await getAppViewRanking({ days, limit });
  if (ranking.length === 0) return [];
  const ids = ranking.map(r => r.app_id);
  const batchSize = 500;
  const metaMap = {};
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const placeholders = batch.map((_, idx) => `$${i + idx + 1}`).join(',');
    const metaRes = await pool.query(
      `SELECT o.app_id, o.name_en, o.summary_en, o.developer_name,
              NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS local_logo,
              l.name_zh, l.summary_zh, l.is_recommended
       FROM apps_original o
       LEFT JOIN apps_localized l ON l.app_id = o.app_id
       WHERE o.app_id IN (${placeholders})`,
      batch
    );
    for (const row of metaRes.rows) metaMap[row.app_id] = row;
  }
  return ranking
    .filter(r => metaMap[r.app_id])
    .map(r => {
      const meta = metaMap[r.app_id];
      return {
        app_id: r.app_id,
        name: meta.name_zh || meta.name_en || r.app_name || r.app_id,
        summary: meta.summary_zh || meta.summary_en || '',
        developer_name: meta.developer_name || '',
        ...(meta.local_logo ? { icon: meta.local_logo } : {}),
        ...(meta.is_recommended ? { is_recommended: true } : {}),
        views: r.views,
      };
    });
}


/**
 * 获取应用分页列表（后台管理用）
 * @param {object} params - 查询参数
 * @returns {object} { list, total }
 */
async function getAppList(params) {
  const { page = 1, pageSize = 20, keyword, localized, nameLocalized, recommended, hidden, sortField, sortOrder, dataFilter, hasLogo, screenshotStatus, source } = params;
  const offset = (page - 1) * pageSize;

  let where = [];
  let values = [];
  let idx = 1;

  if (keyword) {
    where.push(`(LOWER(o.app_id) LIKE LOWER($${idx}) OR LOWER(o.name_en) LIKE LOWER($${idx}) OR LOWER(l.name_zh) LIKE LOWER($${idx}))`);
    values.push(`%${keyword}%`);
    idx++;
  }
  const localizedExpression = `(COALESCE(l.name_zh, '') <> '' OR COALESCE(l.summary_zh, '') <> '' OR COALESCE(l.description_zh, '') <> '')`;
  if (localized === 'yes') where.push(localizedExpression);
  else if (localized === 'no') where.push(`NOT ${localizedExpression}`);
  if (nameLocalized === 'yes') {
    where.push(`l.name_zh IS NOT NULL AND l.name_zh != ''`);
  } else if (nameLocalized === 'no') {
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
  if (source === 'flatpark' || source === 'flathub') {
    where.push(`o.source = $${idx} AND NOT (JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder')`);
    values.push(source);
    idx++;
  }
  if (dataFilter === 'public') {
    where.push(`o.source_available = true AND COALESCE(l.is_hidden, false) = false AND NOT (JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder')`);
  } else if (dataFilter === 'logo') {
    where.push(`NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') IS NOT NULL AND NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') != ''`);
  } else if (dataFilter === 'screenshot') {
    where.push(`JSON_TYPE(JSON_EXTRACT(o.metadata, '$._localScreenshots')) = 'ARRAY' AND JSON_LENGTH(JSON_EXTRACT(o.metadata, '$._localScreenshots')) > 0`);
  }
  // 新增 logo / 截图独立筛选（与 dataFilter 互不影响，可叠加使用）
  if (hasLogo === 'yes') {
    where.push(`NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') IS NOT NULL AND NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') != ''`);
  } else if (hasLogo === 'no') {
    where.push(`(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') IS NULL OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') = '')`);
  }
  if (screenshotStatus === 'has') {
    where.push(`JSON_TYPE(JSON_EXTRACT(o.metadata, '$._localScreenshots')) = 'ARRAY' AND JSON_LENGTH(JSON_EXTRACT(o.metadata, '$._localScreenshots')) > 0`);
  } else if (screenshotStatus === 'incomplete') {
    // 原始截图存在但本地截图缺失或数量不足
    where.push(`o.screenshots IS NOT NULL AND JSON_LENGTH(o.screenshots) > 0`);
    where.push(`(
      NOT (JSON_TYPE(JSON_EXTRACT(o.metadata, '$._localScreenshots')) <=> 'ARRAY')
      OR JSON_LENGTH(JSON_EXTRACT(o.metadata, '$._localScreenshots')) = 0
      OR JSON_LENGTH(JSON_EXTRACT(o.metadata, '$._localScreenshots')) < JSON_LENGTH(o.screenshots)
    )`);
  }

  const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

  // 排序
  let orderClause = 'ORDER BY o.synced_at DESC';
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
      o.source, o.source_available,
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
      ${localizedExpression} AS is_localized,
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
    `SELECT COUNT(*) AS count FROM apps_localized WHERE (name_zh IS NOT NULL AND name_zh != '') OR (summary_zh IS NOT NULL AND summary_zh != '') OR (description_zh IS NOT NULL AND description_zh != '')`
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

  const { day, week } = await getPickSelections();
  const pickIds = [...new Set([...day.entries, ...week.entries].map(app => app.app_id))];
  const pickApps = await getPickApplications(pickIds);
  const summarizePicks = (pick) => pick.entries.flatMap(entry => {
    const app = pickApps.get(entry.app_id);
    if (!isPickVisible(app, pick.customIds)) return [];
    return [{
      app_id: entry.app_id,
      app_name: app?.name_zh || app?.name_en || entry.name || entry.app_id,
    }];
  });
  const todayPick = summarizePicks(day)[0] || null;
  const weekPicks = summarizePicks(week);

  // 评论统计（总数 / 可见 / 已隐藏 / 置顶 / 今日新增）
  const commentStats = await pool.query(`
    SELECT COUNT(*) AS total,
           COUNT(CASE WHEN status = 'visible' THEN 1 END) AS visible,
           COUNT(CASE WHEN status = 'hidden' THEN 1 END) AS hidden,
           COUNT(CASE WHEN is_pinned THEN 1 END) AS pinned,
           COUNT(CASE WHEN created_at >= CURRENT_DATE THEN 1 END) AS today
    FROM comments
  `);

  // 用户统计（评论登录用户通过 Jumbotron 身份关联）
  const userStats = await pool.query(`
    SELECT COUNT(*) AS total,
           COUNT(j.user_id) AS comment_users,
           COUNT(CASE WHEN u.last_login_at >= NOW() - INTERVAL 30 DAY THEN 1 END) AS active_30d
    FROM users u LEFT JOIN jumbotron_identities j ON j.user_id = u.id
  `);

  // API 访问统计：热门应用（全时段）与趋势应用（近 7 天），排除隐藏应用
  const [popularApps, trendingApps] = await Promise.all([
    getAppViewRanking({ days: null, limit: 10 }),
    getAppViewRanking({ days: 7, limit: 10 }),
  ]);

  return {
    totalApps: parseInt(totalApps.rows[0].count, 10),
    localizedApps: parseInt(localizedApps.rows[0].count, 10),
    recommendedApps: parseInt(recommendedApps.rows[0].count, 10),
    lastSync: lastSync.rows[0] || null,
    collections: collectionCounts,
    todayPick,
    weekPicks,
    comments: {
      total: parseInt(commentStats.rows[0].total, 10),
      visible: parseInt(commentStats.rows[0].visible, 10),
      hidden: parseInt(commentStats.rows[0].hidden, 10),
      pinned: parseInt(commentStats.rows[0].pinned, 10),
      today: parseInt(commentStats.rows[0].today, 10),
    },
    users: {
      total: parseInt(userStats.rows[0].total, 10),
      commentUsers: parseInt(userStats.rows[0].comment_users, 10),
      active30d: parseInt(userStats.rows[0].active_30d, 10),
    },
    popularApps,
    trendingApps,
  };
}

module.exports = { buildAppDetail, getAppList, getDashboardStats, recordAppView, getAppViewRanking, getRankedAppSummaries };
