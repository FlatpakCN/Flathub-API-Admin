/**
 * 通知控制器（复用跨站会话 Cookie / Bearer 鉴权）
 * GET  /api/v2/notifications              - 通知列表（分页，含未读数；游客返回空列表）
 * GET  /api/v2/notifications/unread-count - 未读数（游客返回 0）
 * POST /api/v2/notifications/read         - 标记已读（body: { ids?: number[], all?: boolean }）
 */
const pool = require('../config/database');
const { success, fail } = require('../utils/response');

/** GET /api/v2/notifications */
async function list(req, res) {
  try {
    if (!req.user) {
      return success(res, { list: [], total: 0, page: 1, pageSize: 10, totalPages: 0, unreadCount: 0 });
    }
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize, 10) || 10));
    const offset = (page - 1) * pageSize;

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE is_read = false) AS unread
       FROM notifications WHERE user_id = $1`,
      [req.user.id]
    );
    const total = parseInt(countResult.rows[0].total, 10);
    const unreadCount = parseInt(countResult.rows[0].unread, 10);

    const { rows } = await pool.query(
      `SELECT n.id, n.type, n.comment_id, n.target_type, n.target_key, n.excerpt,
              n.is_read, n.created_at,
              a.username AS actor_username, a.display_name AS actor_display_name,
              a.avatar AS actor_avatar
       FROM notifications n
       LEFT JOIN users a ON a.id = n.actor_id
       WHERE n.user_id = $1
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $2 OFFSET $3`,
      [req.user.id, pageSize, offset]
    );

    const list = rows.map((row) => ({
      id: row.id,
      type: row.type,
      commentId: row.comment_id,
      targetType: row.target_type,
      targetKey: row.target_key,
      excerpt: row.excerpt,
      isRead: row.is_read,
      createdAt: row.created_at,
      actor: row.actor_username
        ? {
            username: row.actor_username,
            displayName: row.actor_display_name || row.actor_username,
            avatar: row.actor_avatar || null,
          }
        : null,
    }));

    return success(res, {
      list,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      unreadCount,
    });
  } catch (err) {
    console.error('[Notification] list error:', err.message);
    return fail(res, '获取通知列表失败');
  }
}

/** GET /api/v2/notifications/unread-count */
async function unreadCount(req, res) {
  try {
    if (!req.user) {
      return success(res, { unreadCount: 0 });
    }
    const { rows } = await pool.query(
      `SELECT COUNT(*) AS unread FROM notifications WHERE user_id = $1 AND is_read = false`,
      [req.user.id]
    );
    return success(res, { unreadCount: parseInt(rows[0].unread, 10) });
  } catch (err) {
    console.error('[Notification] unreadCount error:', err.message);
    return fail(res, '获取未读数失败');
  }
}

/** POST /api/v2/notifications/read - body: { ids?: number[], all?: boolean } */
async function markRead(req, res) {
  try {
    if (!req.user) {
      return fail(res, '请先登录后再进行此操作', 401, 401);
    }
    const body = req.body || {};
    if (body.all) {
      await pool.query(
        `UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false`,
        [req.user.id]
      );
    } else {
      const ids = Array.isArray(body.ids)
        ? [...new Set(body.ids.map((v) => parseInt(v, 10)).filter((v) => Number.isInteger(v) && v > 0))]
        : [];
      if (ids.length === 0) {
        return fail(res, '参数无效', 400, 400);
      }
      await pool.query(
        `UPDATE notifications SET is_read = true WHERE user_id = $1 AND id = ANY($2::int[])`,
        [req.user.id, ids]
      );
    }
    return success(res, { ok: true }, '已标记为已读');
  } catch (err) {
    console.error('[Notification] markRead error:', err.message);
    return fail(res, '标记已读失败');
  }
}

module.exports = { list, unreadCount, markRead };
