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
    const validTypes = ['popular', 'trending', 'newest', 'recently-updated', 'mobile'];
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

module.exports = { listApps, getAppDetail, getCollection, getAppPick };
