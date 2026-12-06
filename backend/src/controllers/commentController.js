/**
 * 评论控制器
 * 公开接口（游客只读 / 登录用户发表）+ 管理端接口（列表 / 隐藏 / 恢复 / 删除 / 置顶）
 *
 * 评论对象（target_type + target_key）：
 *   distro     → target_key = 发行版名（小写，取自 URL）
 *   docs       → target_key = 文档 ID（如 01-introduction）
 *   app        → target_key = 应用包名（如 org.gnome.Gedit）
 *   collection → target_key = 应用集 UUID（user_collections.id）
 *
 * 仅支持一级回复（回复的 parent 必须是顶层评论）。
 */
const pool = require('../config/database');
const { insertAndRead, updateAndRead } = require('../config/dbWrites');
const { success, paginate, fail } = require('../utils/response');
const sensitiveWordService = require('../services/sensitiveWordService');
const notificationService = require('../services/notificationService');

const TARGET_TYPES = ['distro', 'docs', 'app', 'collection'];
const MAX_CONTENT_LENGTH = 2000;

/** 校验评论对象参数（兼容 camelCase 与 snake_case），非法返回 null */
function parseTarget(query) {
  const targetType = String(query.targetType ?? query.target_type ?? '').toLowerCase();
  const targetKey = String(query.targetKey ?? query.target_key ?? '').trim();
  if (!TARGET_TYPES.includes(targetType) || !targetKey || targetKey.length > 255) {
    return null;
  }
  return { targetType, targetKey };
}

function formatAuthor(row) {
  return {
    id: row.user_id,
    username: row.author_username,
    displayName: row.author_display_name || row.author_username,
    avatar: row.author_avatar || null,
    // 管理员标识：超管或拥有任意后台角色的账号，前端在昵称后显示徽标
    isAdmin: row.author_is_super_admin === true || row.author_role_id != null,
  };
}

// ======================== 公开接口 ========================

/** GET /api/v2/comments - 评论列表（含一级回复），游客可读 */
async function listPublic(req, res) {
  try {
    const target = parseTarget(req.query);
    if (!target) {
      return fail(res, '评论对象参数无效', 400, 400);
    }
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize, 10) || 10));

    // 顶层评论分页：置顶优先，其余按时间倒序
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM comments
       WHERE target_type = $1 AND target_key = $2 AND parent_id IS NULL AND status = 'visible'`,
      [target.targetType, target.targetKey]
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const offset = (page - 1) * pageSize;
    const { rows: topRows } = await pool.query(
      `SELECT c.id, c.user_id, c.content, c.is_pinned, c.created_at,
              u.username AS author_username, u.display_name AS author_display_name, u.avatar AS author_avatar,
              u.is_super_admin AS author_is_super_admin, u.role_id AS author_role_id
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.target_type = $1 AND c.target_key = $2 AND c.parent_id IS NULL AND c.status = 'visible'
       ORDER BY c.is_pinned DESC, c.created_at DESC
       LIMIT $3 OFFSET $4`,
      [target.targetType, target.targetKey, pageSize, offset]
    );

    // 一级回复（按时间正序）
    let list = topRows.map((row) => ({
      id: row.id,
      content: row.content,
      isPinned: row.is_pinned,
      createdAt: row.created_at,
      author: formatAuthor(row),
      replies: [],
    }));

    if (list.length > 0) {
      const ids = list.map((c) => c.id);
      const { rows: replyRows } = await pool.query(
        `SELECT c.id, c.parent_id, c.user_id, c.content, c.created_at,
                u.username AS author_username, u.display_name AS author_display_name, u.avatar AS author_avatar,
                u.is_super_admin AS author_is_super_admin, u.role_id AS author_role_id
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.parent_id IN ($1) AND c.status = 'visible'
         ORDER BY c.created_at ASC`,
        [ids]
      );
      const byId = new Map(list.map((c) => [c.id, c]));
      for (const row of replyRows) {
        const parent = byId.get(row.parent_id);
        if (parent) {
          parent.replies.push({
            id: row.id,
            content: row.content,
            createdAt: row.created_at,
            author: formatAuthor(row),
          });
        }
      }
    }

    return paginate(res, list, total, page, pageSize);
  } catch (err) {
    console.error('[Comment] listPublic error:', err.message);
    return fail(res, '获取评论列表失败');
  }
}

/** POST /api/v2/comments - 发表评论 / 一级回复（需登录） */
async function createPublic(req, res) {
  try {
    const user = req.user;
    if (!user) {
      return fail(res, '请先登录后再发表评论', 401, 401);
    }

    const target = parseTarget(req.body || {});
    if (!target) {
      return fail(res, '评论对象参数无效', 400, 400);
    }
    const content = String((req.body || {}).content || '').trim();
    if (!content) {
      return fail(res, '评论内容不能为空', 400, 400);
    }
    if (content.length > MAX_CONTENT_LENGTH) {
      return fail(res, `评论内容不能超过 ${MAX_CONTENT_LENGTH} 字`, 400, 400);
    }

    // 敏感词校验（DFA 匹配；服务异常时放行不阻塞评论）
    let sensitive;
    try {
      await sensitiveWordService.ensureLoaded();
      sensitive = sensitiveWordService.checkText(content);
    } catch (err) {
      console.error('[Comment] 敏感词校验异常（放行）:', err.message);
      sensitive = { hit: false };
    }
    if (sensitive.hit) {
      return fail(res, '评论包含敏感内容，请修改后再发表', 422, 422);
    }

    let parentId = null;
    if ((req.body || {}).parentId != null) {
      parentId = parseInt(req.body.parentId, 10);
      if (!Number.isInteger(parentId) || parentId <= 0) {
        return fail(res, '回复目标无效', 400, 400);
      }
      // 回复必须是同对象下的顶层可见评论（不支持二级回复）
      const { rows: parentRows } = await pool.query(
        `SELECT id FROM comments
         WHERE id = $1 AND parent_id IS NULL AND status = 'visible'
           AND target_type = $2 AND target_key = $3`,
        [parentId, target.targetType, target.targetKey]
      );
      if (parentRows.length === 0) {
        return fail(res, '回复的评论不存在或已隐藏', 404, 404);
      }
    }

    const { rows } = await insertAndRead('comments', 'id, target_type, target_key, user_id, parent_id, content, status, is_pinned, created_at',
      `INSERT INTO comments (target_type, target_key, user_id, parent_id, content)
       VALUES ($1, $2, $3, $4, $5)`,
      [target.targetType, target.targetKey, user.id, parentId, content]
    );
    const row = rows[0];

    // 将通知写入放在响应前，函数回收后通知仍然可见。
    await notificationService.createNotifications({
      commentId: row.id,
      actorId: user.id,
      targetType: row.target_type,
      targetKey: row.target_key,
      content,
      parentId: row.parent_id,
    }).catch(() => {});

    return success(res, {
      id: row.id,
      targetType: row.target_type,
      targetKey: row.target_key,
      parentId: row.parent_id,
      content: row.content,
      createdAt: row.created_at,
      author: { id: user.id, username: user.username, displayName: user.display_name || user.username, avatar: user.avatar || null },
    }, parentId ? '回复已发表' : '评论已发表');
  } catch (err) {
    console.error('[Comment] createPublic error:', err.message);
    return fail(res, '发表评论失败');
  }
}

// ======================== 管理端接口 ========================

/** GET /api/admin/comments - 评论列表（扁平，含隐藏） */
async function adminList(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const targetType = req.query.targetType || '';
    const targetKey = req.query.targetKey || '';
    const status = req.query.status || '';
    const keyword = req.query.keyword || '';

    const conditions = [];
    const params = [];
    let idx = 1;

    if (targetType) {
      conditions.push(`c.target_type = $${idx++}`);
      params.push(targetType);
    }
    if (targetKey) {
      conditions.push(`c.target_key = $${idx++}`);
      params.push(targetKey);
    }
    if (status) {
      conditions.push(`c.status = $${idx++}`);
      params.push(status);
    }
    if (keyword) {
      conditions.push(`(LOWER(c.content) LIKE LOWER($${idx}) OR LOWER(u.username) LIKE LOWER($${idx}) OR LOWER(u.display_name) LIKE LOWER($${idx}) OR LOWER(u.email) LIKE LOWER($${idx}))`);
      params.push(`%${keyword}%`);
      idx++;
    }

    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM comments c JOIN users u ON u.id = c.user_id ${where}`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const offset = (page - 1) * pageSize;
    params.push(pageSize);
    params.push(offset);
    const { rows } = await pool.query(
      `SELECT c.id, c.target_type, c.target_key, c.user_id, c.parent_id, c.content,
              c.status, c.is_pinned, c.created_at,
              u.username AS author_username, u.display_name AS author_display_name, u.email AS author_email
       FROM comments c
       JOIN users u ON u.id = c.user_id
       ${where}
       ORDER BY c.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    const list = rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetKey: row.target_key,
      userId: row.user_id,
      parentId: row.parent_id,
      content: row.content,
      status: row.status,
      isPinned: row.is_pinned,
      createdAt: row.created_at,
      author: {
        id: row.user_id,
        username: row.author_username,
        displayName: row.author_display_name,
        email: row.author_email,
      },
    }));

    return paginate(res, list, total, page, pageSize);
  } catch (err) {
    console.error('[Comment] adminList error:', err.message);
    return fail(res, '获取评论列表失败');
  }
}

/** PUT /api/admin/comments/:id/status - 隐藏 / 恢复 */
async function adminSetStatus(req, res) {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!['visible', 'hidden'].includes(status)) {
      return fail(res, '状态无效（仅支持 visible / hidden）', 400, 400);
    }
    const { rows } = await updateAndRead('comments', 'id, status', id,
      `UPDATE comments SET status = $1, updated_at = NOW() WHERE id = $2`,
      [status, id]
    );
    if (rows.length === 0) {
      return fail(res, '评论不存在', 404, 404);
    }
    return success(res, rows[0], status === 'hidden' ? '评论已隐藏' : '评论已恢复显示');
  } catch (err) {
    console.error('[Comment] adminSetStatus error:', err.message);
    return fail(res, '更新评论状态失败');
  }
}

/** PUT /api/admin/comments/:id/pin - 置顶 / 取消置顶（仅顶层评论） */
async function adminSetPin(req, res) {
  try {
    const { id } = req.params;
    const { pinned } = req.body || {};
    if (typeof pinned !== 'boolean') {
      return fail(res, 'pinned 参数无效', 400, 400);
    }
    const check = await pool.query('SELECT parent_id FROM comments WHERE id = $1', [id]);
    if (check.rows.length === 0) {
      return fail(res, '评论不存在', 404, 404);
    }
    if (check.rows[0].parent_id != null) {
      return fail(res, '仅顶层评论支持置顶', 400, 400);
    }
    const { rows } = await updateAndRead('comments', 'id, is_pinned', id,
      `UPDATE comments SET is_pinned = $1, updated_at = NOW() WHERE id = $2`,
      [pinned, id]
    );
    return success(res, rows[0], pinned ? '已置顶' : '已取消置顶');
  } catch (err) {
    console.error('[Comment] adminSetPin error:', err.message);
    return fail(res, '更新置顶状态失败');
  }
}

/** DELETE /api/admin/comments/:id - 删除（一级回复随父级级联删除） */
async function adminDelete(req, res) {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM comments WHERE id = $1', [id]);
    if (result.rowCount === 0) {
      return fail(res, '评论不存在', 404, 404);
    }
    return success(res, null, '评论已删除');
  } catch (err) {
    console.error('[Comment] adminDelete error:', err.message);
    return fail(res, '删除评论失败');
  }
}

/** GET /api/v2/user/comments —— 我的评论列表（分页；附目标类型/名称供跳转展示） */
async function listMine(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize, 10) || 10));
    const offset = (page - 1) * pageSize;

    const countResult = await pool.query(
      'SELECT COUNT(*) FROM comments WHERE user_id = $1',
      [req.user.id]
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const { rows } = await pool.query(
      `SELECT c.id, c.target_type, c.target_key, c.parent_id, c.content, c.status, c.created_at,
              p.content AS parent_excerpt,
              COALESCE(l.name_zh, o.name_en) AS app_name,
              uc.name AS collection_name
       FROM comments c
       LEFT JOIN comments p ON p.id = c.parent_id
       LEFT JOIN apps_original o ON c.target_type = 'app' AND o.app_id = c.target_key
       LEFT JOIN apps_localized l ON c.target_type = 'app' AND l.app_id = c.target_key
       LEFT JOIN user_collections uc ON c.target_type = 'collection' AND uc.id = c.target_key
       WHERE c.user_id = $1
       ORDER BY c.created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user.id, pageSize, offset]
    );

    const list = rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetKey: row.target_key,
      parentId: row.parent_id,
      content: row.content,
      status: row.status,
      createdAt: row.created_at,
      // 是回复时附原评论摘要；目标名称（应用中文名 / 应用集名，目标已删则为 null）
      parentExcerpt: row.parent_excerpt || null,
      targetName: row.app_name || row.collection_name || null,
    }));
    return paginate(res, list, total, page, pageSize);
  } catch (err) {
    console.error('[Comment] listMine error:', err.message);
    return fail(res, '获取我的评论失败', 500, 500);
  }
}

module.exports = {
  listPublic,
  createPublic,
  listMine,
  adminList,
  adminSetStatus,
  adminSetPin,
  adminDelete,
};
