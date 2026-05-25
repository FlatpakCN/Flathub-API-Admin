/**
 * 对外公共 API 控制器
 * 镜像加速 Flathub 原生接口，优先返回本地化数据
 * 兼容 Flathub OpenAPI 规范
 */
const pool = require('../config/database');
const { buildAppDetail } = require('../services/appService');
const { success, fail } = require('../utils/response');

/**
 * GET /api/v2/appstream
 * 获取应用 ID 列表，兼容 Flathub 原生格式
 */
async function listApps(req, res) {
  try {
    const { filter: appType, sort } = req.query;
    let sql = 'SELECT o.app_id FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id';
    let values = [];
    let conditions = [];

    conditions.push('(l.is_hidden IS NULL OR l.is_hidden = false)');

    if (appType && appType !== 'apps') {
      conditions.push(`o.type = $1`);
      values.push(appType);
    }

    sql += ' WHERE ' + conditions.join(' AND ');

    if (sort === 'created-at') {
      sql += ' ORDER BY created_at DESC';
    } else if (sort === 'last-updated-at') {
      sql += ' ORDER BY synced_at DESC';
    } else {
      sql += ' ORDER BY app_id ASC';
    }

    const result = await pool.query(sql, values);
    const appIds = result.rows.map(r => r.app_id);
    return success(res, appIds);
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

    return success(res, detail);
  } catch (err) {
    console.error('[Public] getAppDetail error:', err.message);
    return fail(res, '获取应用详情失败', 500);
  }
}

/**
 * GET /api/v2/collection/:type
 * 获取缓存的 Flathub 收藏集数据
 */
async function getCollection(req, res) {
  try {
    const { type } = req.params;
    const validTypes = ['popular', 'trending', 'recently-added', 'recently-updated', 'mobile'];
    if (!validTypes.includes(type)) {
      return fail(res, `无效的收藏集类型: ${type}`, 400, 400);
    }

    const result = await pool.query(
      'SELECT raw_data, synced_at FROM collection_cache WHERE collection_type = $1',
      [type]
    );

    if (result.rows.length === 0) {
      return fail(res, '收藏集数据尚未同步', 404, 404);
    }

    return success(res, {
      collection_type: type,
      data: result.rows[0].raw_data,
      synced_at: result.rows[0].synced_at,
    });
  } catch (err) {
    console.error('[Public] getCollection error:', err.message);
    return fail(res, '获取收藏集数据失败', 500);
  }
}

/**
 * GET /api/v2/app-picks/:type
 * 获取缓存的 App Picks（day / week）
 */
async function getAppPick(req, res) {
  try {
    const { type } = req.params;
    if (!['day', 'week'].includes(type)) {
      return fail(res, `无效的 picks 类型: ${type}`, 400, 400);
    }

    const result = await pool.query(
      'SELECT app_id, date_info, synced_at FROM app_picks WHERE pick_type = $1',
      [type]
    );

    if (result.rows.length === 0) {
      return fail(res, 'App Pick 数据尚未同步', 404, 404);
    }

    return success(res, {
      pick_type: type,
      app_id: result.rows[0].app_id,
      date_info: result.rows[0].date_info,
      synced_at: result.rows[0].synced_at,
    });
  } catch (err) {
    console.error('[Public] getAppPick error:', err.message);
    return fail(res, '获取 App Pick 失败', 500);
  }
}

/**
 * GET /api/v2/search
 * 搜索应用列表（支持多条件筛选，返回本地化后的应用摘要列表）
 */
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
      page = 1,
      pageSize = 20,
      sort = 'name',
    } = req.query;

    const offset = (parseInt(page) - 1) * parseInt(pageSize);
    let conditions = [];
    let values = [];
    let idx = 1;

    // 排除隐藏应用
    conditions.push('(l.is_hidden IS NULL OR l.is_hidden = false)');

    // 关键词搜索（名称/摘要）
    if (keyword) {
      conditions.push(`(o.name_en ILIKE $${idx} OR o.summary_en ILIKE $${idx} OR l.name_zh ILIKE $${idx} OR l.summary_zh ILIKE $${idx})`);
      values.push(`%${keyword}%`);
      idx++;
    }

    // 分类筛选
    if (category) {
      conditions.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(o.categories) AS cat WHERE cat ILIKE $${idx})`);
      values.push(`%${category}%`);
      idx++;
    }

    // 关键词标签筛选
    if (keyword_tag) {
      conditions.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(o.keywords) AS kw WHERE kw ILIKE $${idx})`);
      values.push(`%${keyword_tag}%`);
      idx++;
    }

    // 开发者筛选
    if (developer) {
      conditions.push(`o.developer_name ILIKE $${idx}`);
      values.push(`%${developer}%`);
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
      conditions.push(`o.project_license ILIKE $${idx}`);
      values.push(`%${license}%`);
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
      orderClause = 'ORDER BY o.created_at DESC NULLS LAST';
    } else if (sort === 'updated') {
      orderClause = 'ORDER BY o.synced_at DESC NULLS LAST';
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id ${whereClause}`,
      values
    );
    const total = parseInt(countResult.rows[0].total);

    const dataResult = await pool.query(`
      SELECT
        o.app_id, o.name_en, o.summary_en, o.developer_name,
        o.type, o.project_license, o.categories, o.keywords,
        o.is_free_license, o.is_mobile_friendly, o.is_eol,
        l.name_zh, l.summary_zh, l.is_recommended
      FROM apps_original o
      LEFT JOIN apps_localized l ON o.app_id = l.app_id
      ${whereClause}
      ${orderClause}
      LIMIT $${idx} OFFSET $${idx + 1}
    `, [...values, parseInt(pageSize), offset]);

    const parseJson = (val) => {
      if (!val) return null;
      if (typeof val === 'string') return JSON.parse(val);
      return val;
    };

    const list = dataResult.rows.map(row => ({
      id: row.app_id,
      name: row.name_zh || row.name_en,
      summary: row.summary_zh || row.summary_en,
      developer_name: row.developer_name,
      type: row.type,
      project_license: row.project_license,
      categories: parseJson(row.categories) || [],
      keywords: parseJson(row.keywords) || [],
      is_free_license: row.is_free_license || false,
      isMobileFriendly: row.is_mobile_friendly || false,
      is_eol: row.is_eol || false,
      is_recommended: row.is_recommended || false,
    }));

    return success(res, { list, total, page: parseInt(page), pageSize: parseInt(pageSize) });
  } catch (err) {
    console.error('[Public] searchApps error:', err.message);
    return fail(res, '搜索应用失败', 500);
  }
}

module.exports = { listApps, getAppDetail, getCollection, getAppPick, searchApps };
