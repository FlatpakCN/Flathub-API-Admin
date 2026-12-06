/**
 * 账户收藏控制器（收藏应用 / 收藏别人的应用集）
 *
 * 统一存 user_favorites：target_type = 'app' | 'collection'，
 * target_id 分别为 app_id / 应用集 UUID。
 * 列表按 JOIN 结果注入展示信息并过滤已删除 / 已隐藏的目标。
 */
const pool = require('../config/database');
const { success, fail } = require('../utils/response');
const { attachCollectionIcons } = require('./userCollectionController');

const TYPES = ['app', 'collection'];

function parseType(value) {
  const type = String(value ?? '').toLowerCase();
  return TYPES.includes(type) ? type : null;
}

/** GET /api/v2/user/favorites?type=app|collection —— 我的收藏列表（含展示信息） */
async function list(req, res) {
  try {
    const type = parseType(req.query.type);
    if (!type) {
      return fail(res, 'type 参数无效（app / collection）', 400, 400);
    }

    if (type === 'app') {
      const { rows } = await pool.query(
        `SELECT f.target_id AS app_id, f.created_at AS favorited_at,
                COALESCE(l.name_zh, o.name_en, f.target_id) AS name,
                COALESCE(l.summary_zh, o.summary_en, '') AS summary,
                o.developer_name,
                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS local_logo,
                l.is_recommended,
                o.app_id IS NOT NULL AS target_exists,
                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null') AS origin,
                COALESCE(l.is_hidden, false) AS is_hidden
         FROM user_favorites f
         LEFT JOIN apps_original o ON o.app_id = f.target_id
         LEFT JOIN apps_localized l ON l.app_id = f.target_id
         WHERE f.user_id = $1 AND f.target_type = 'app'
         ORDER BY f.created_at DESC`,
        [req.user.id]
      );
      // 目标已被删除 / 隐藏 / 自建应用下线时直接跳过（与公共目录口径一致）
      const list = rows
        .filter((row) => row.target_exists && !row.is_hidden && row.origin !== 'builder')
        .map((row) => ({
          app_id: row.app_id,
          name: row.name,
          summary: row.summary,
          developer_name: row.developer_name || '',
          ...(row.local_logo ? { icon: row.local_logo } : {}),
          ...(row.is_recommended ? { is_recommended: true } : {}),
          favoritedAt: row.favorited_at,
        }));
      return success(res, { list, total: list.length });
    }

    // 收藏的应用集（含作者信息、成员数与封面图标数组）
    const { rows } = await pool.query(
      `SELECT f.target_id, f.created_at AS favorited_at,
              c.id, c.name, c.user_id AS owner_id,
              u.username AS owner_username,
              u.display_name AS owner_display_name,
              u.avatar AS owner_avatar,
              (SELECT COUNT(*) FROM user_collection_apps a WHERE a.collection_id = c.id) AS app_count
       FROM user_favorites f
       JOIN user_collections c ON c.id = f.target_id
       JOIN users u ON u.id = c.user_id
       WHERE f.user_id = $1 AND f.target_type = 'collection'
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    await attachCollectionIcons(rows);
    const list = rows.map((row) => ({
      id: row.id,
      name: row.name,
      appCount: row.app_count,
      icons: row.icons || [],
      owner: {
        username: row.owner_username,
        displayName: row.owner_display_name || row.owner_username,
        avatar: row.owner_avatar || null,
      },
      favoritedAt: row.favorited_at,
    }));
    return success(res, { list, total: list.length });
  } catch (err) {
    console.error('[UserFavorite] list error:', err.message);
    return fail(res, '获取收藏列表失败', 500, 500);
  }
}

/** POST /api/v2/user/favorites —— 收藏（body: { type, id }，重复收藏幂等） */
async function add(req, res) {
  try {
    const type = parseType(req.body?.type);
    const id = String(req.body?.id ?? '').trim();
    if (!type || !id || id.length > 255) {
      return fail(res, '参数无效', 400, 400);
    }

    if (type === 'app') {
      // 应用需存在且未隐藏（自建应用已下线同样不可收藏），避免收藏垃圾 ID 后点进去 404
      const exists = await pool.query(
        `SELECT 1 FROM apps_original o
         LEFT JOIN apps_localized l ON l.app_id = o.app_id
         WHERE o.app_id = $1 AND COALESCE(l.is_hidden, false) = false
           AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null'), '') <> 'builder'`,
        [id]
      );
      if (exists.rows.length === 0) {
        return fail(res, '应用不存在或已下架', 404, 404);
      }
    } else {
      const exists = await pool.query('SELECT 1 FROM user_collections WHERE id = $1', [id]);
      if (exists.rows.length === 0) {
        return fail(res, '应用集不存在', 404, 404);
      }
    }

    const inserted = await pool.query(
      `INSERT INTO user_favorites (user_id, target_type, target_id)
       VALUES ($1, $2, $3)
       ON DUPLICATE KEY UPDATE user_id = user_id`,
      [req.user.id, type, id]
    );
    return success(res, { favorited: true, added: inserted.rowCount > 0, type, id });
  } catch (err) {
    console.error('[UserFavorite] add error:', err.message);
    return fail(res, '收藏失败', 500, 500);
  }
}

/** DELETE /api/v2/user/favorites/:type/:id —— 取消收藏 */
async function remove(req, res) {
  try {
    const type = parseType(req.params.type);
    const id = String(req.params.id || '').trim();
    if (!type || !id) {
      return fail(res, '参数无效', 400, 400);
    }
    const { rowCount } = await pool.query(
      'DELETE FROM user_favorites WHERE user_id = $1 AND target_type = $2 AND target_id = $3',
      [req.user.id, type, id]
    );
    return success(res, { favorited: false, removed: rowCount > 0, type, id });
  } catch (err) {
    console.error('[UserFavorite] remove error:', err.message);
    return fail(res, '取消收藏失败', 500, 500);
  }
}

module.exports = { list, add, remove };
