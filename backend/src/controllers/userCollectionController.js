/**
 * 用户应用集控制器（"我的"页面）
 *
 * 应用集归登录用户所有：id 全局唯一（UUID），名称允许重复；
 * 应用按 app_id 加入，同一应用集内唯一；删除应用集时成员级联清理。
 *
 * 本地化展示口径与公共应用集一致：
 *   name/summary 取 apps_localized 中文 > apps_original 英文 > app_id 兜底，
 *   图标取 apps_original.metadata._localLogo，已隐藏（is_hidden）应用直接跳过。
 */
const { randomUUID } = require('node:crypto');
const pool = require('../config/database');
const { updateAndRead } = require('../config/dbWrites');
const { success, paginate, fail } = require('../utils/response');

const MAX_NAME_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_COLLECTIONS_PER_USER = 50;
const MAX_APPS_PER_COLLECTION = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 记录一次应用集访问（按日聚合，fire-and-forget，失败不影响响应）
 * 详情页每次访问 +1，为"相关应用集 / 热门应用集"排序提供数据
 */
async function recordCollectionView(collectionId) {
  if (!collectionId) return;
  await pool.query(
    `INSERT INTO collection_view_daily (collection_id, view_date, count)
     VALUES ($1, CURRENT_DATE, 1)
     ON DUPLICATE KEY UPDATE count = collection_view_daily.count + 1`,
    [collectionId]
  ).catch((e) => {
    console.error('[UserCollection] 记录访问计数失败:', e.message);
  });
}

/** Attach up to four icons per collection, in the same order as the collection members. */
async function attachCollectionIcons(collections) {
  if (!collections.length) return;
  const iconsByCollection = new Map(collections.map((row) => [row.id, []]));
  const { rows } = await pool.query(
    `SELECT ca.collection_id, NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS local_logo
     FROM user_collection_apps ca
     JOIN apps_original o ON o.app_id = ca.app_id
     LEFT JOIN apps_localized l ON l.app_id = ca.app_id
     WHERE ca.collection_id IN ($1) AND COALESCE(l.is_hidden, false) = false
       AND JSON_TYPE(JSON_EXTRACT(o.metadata, '$._localLogo')) = 'STRING'
       AND NOT (JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder')
     ORDER BY ca.collection_id, ca.added_at, ca.app_id`,
    [[...iconsByCollection.keys()]]
  );
  for (const row of rows) {
    const icons = iconsByCollection.get(row.collection_id);
    if (icons.length < 4) icons.push(row.local_logo);
  }
  for (const row of collections) row.icons = iconsByCollection.get(row.id);
}

/** 校验应用集名称，非法返回 null */
function parseName(body) {
  const name = String(body?.name ?? '').trim();
  if (!name || name.length > MAX_NAME_LENGTH) return null;
  return name;
}

/** 校验应用集说明（可选）：未填返回空串，超长返回 null 表示非法 */
function parseDescription(body) {
  const desc = String(body?.description ?? '').trim();
  if (!desc) return '';
  if (desc.length > MAX_DESCRIPTION_LENGTH) return null;
  return desc;
}

/** 按 id + 归属查找应用集；不存在或不属于当前用户一律按 404 处理（不泄露存在性） */
async function findOwnCollection(req, res) {
  const { id } = req.params;
  if (!UUID_RE.test(id || '')) {
    fail(res, '应用集不存在', 404, 404);
    return null;
  }
  const { rows } = await pool.query(
    'SELECT id, user_id, name, description, created_at, updated_at FROM user_collections WHERE id = $1 AND user_id = $2',
    [id, req.user.id]
  );
  if (rows.length === 0) {
    fail(res, '应用集不存在', 404, 404);
    return null;
  }
  return rows[0];
}

/** 按 id 查找应用集（详情读取对所有人开放：链接可分享、可收藏别人的应用集） */
async function findCollectionForRead(req, res) {
  const { id } = req.params;
  if (!UUID_RE.test(id || '')) {
    fail(res, '应用集不存在', 404, 404);
    return null;
  }
  const { rows } = await pool.query(
    `SELECT c.id, c.user_id, c.name, c.description, c.created_at, c.updated_at,
            u.username AS owner_username,
            u.display_name AS owner_display_name,
            u.avatar AS owner_avatar
     FROM user_collections c
     JOIN users u ON u.id = c.user_id
     WHERE c.id = $1`,
    [id]
  );
  if (rows.length === 0) {
    fail(res, '应用集不存在', 404, 404);
    return null;
  }
  return rows[0];
}

function formatCollection(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    appCount: parseInt(row.app_count ?? row.appCount, 10) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** GET /api/v2/user/collections —— 我的应用集列表（含成员数）
 *  可选参数 contains=<appId>：附带各应用集是否已包含该应用（详情页"添加到应用集"弹窗用） */
async function listMine(req, res) {
  try {
    const contains = String(req.query.contains ?? '').trim();
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.created_at, c.updated_at,
              COUNT(a.app_id) AS app_count
              ${contains ? ', MAX(a.app_id = $2) AS contains_app' : ''}
       FROM user_collections c
       LEFT JOIN user_collection_apps a ON a.collection_id = c.id
       WHERE c.user_id = $1
       GROUP BY c.id
       ORDER BY c.updated_at DESC`,
      contains ? [req.user.id, contains] : [req.user.id]
    );
    await attachCollectionIcons(rows);
    return success(res, {
      list: rows.map((row) => {
        const item = formatCollection(row);
        item.icons = row.icons || [];
        if (contains) item.containsApp = !!row.contains_app;
        return item;
      }),
    });
  } catch (err) {
    console.error('[UserCollection] list error:', err.message);
    return fail(res, '获取应用集列表失败', 500, 500);
  }
}

/** POST /api/v2/user/collections —— 创建应用集（名称可重复，id 服务端生成；说明可选） */
async function create(req, res) {
  try {
    const name = parseName(req.body);
    if (!name) {
      return fail(res, `应用集名称需为 1-${MAX_NAME_LENGTH} 个字符`, 400, 400);
    }
    const description = parseDescription(req.body);
    if (description === null) {
      return fail(res, `应用集说明不能超过 ${MAX_DESCRIPTION_LENGTH} 字`, 400, 400);
    }
    const id = randomUUID();
    const row = await pool.transaction(async (db) => {
      await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const { rows: [count] } = await db.query(
        'SELECT COUNT(*) AS count FROM user_collections WHERE user_id = $1', [req.user.id]
      );
      if (count.count >= MAX_COLLECTIONS_PER_USER) return null;
      await db.query(
        'INSERT INTO user_collections (id, user_id, name, description) VALUES ($1, $2, $3, $4)',
        [id, req.user.id, name, description]
      );
      const { rows } = await db.query(
        'SELECT id, name, description, created_at, updated_at, 0 AS app_count FROM user_collections WHERE id = $1',
        [id]
      );
      return rows[0];
    });
    if (!row) return fail(res, `最多创建 ${MAX_COLLECTIONS_PER_USER} 个应用集`, 400, 400);
    return success(res, formatCollection(row));
  } catch (err) {
    console.error('[UserCollection] create error:', err.message);
    return fail(res, '创建应用集失败', 500, 500);
  }
}

/** PATCH /api/v2/user/collections/:id —— 更新应用集信息（body: { name?, description? }，至少一项） */
async function update(req, res) {
  try {
    const collection = await findOwnCollection(req, res);
    if (!collection) return;
    const body = req.body || {};
    const hasName = body.name != null;
    const hasDescription = body.description != null;
    if (!hasName && !hasDescription) {
      return fail(res, '没有需要更新的内容', 400, 400);
    }
    let name = collection.name;
    let description = collection.description ?? '';
    if (hasName) {
      name = parseName(body);
      if (!name) {
        return fail(res, `应用集名称需为 1-${MAX_NAME_LENGTH} 个字符`, 400, 400);
      }
    }
    if (hasDescription) {
      description = parseDescription(body);
      if (description === null) {
        return fail(res, `应用集说明不能超过 ${MAX_DESCRIPTION_LENGTH} 字`, 400, 400);
      }
    }
    const { rows } = await updateAndRead('user_collections', 'id, name, description, updated_at', collection.id,
      'UPDATE user_collections SET name = $1, description = $2, updated_at = NOW() WHERE id = $3',
      [name, description, collection.id]
    );
    return success(res, {
      id: rows[0].id,
      name: rows[0].name,
      description: rows[0].description || '',
      updatedAt: rows[0].updated_at,
    });
  } catch (err) {
    console.error('[UserCollection] update error:', err.message);
    return fail(res, '更新应用集失败', 500, 500);
  }
}

/** DELETE /api/v2/user/collections/:id —— 删除应用集（成员级联清理） */
async function remove(req, res) {
  try {
    const collection = await findOwnCollection(req, res);
    if (!collection) return;
    await pool.query('DELETE FROM user_collections WHERE id = $1', [collection.id]);
    return success(res, { deleted: true, id: collection.id });
  } catch (err) {
    console.error('[UserCollection] remove error:', err.message);
    return fail(res, '删除应用集失败', 500, 500);
  }
}

async function listVisibleMembers(collectionId) {
  const { rows } = await pool.query(
    `SELECT a.app_id, a.added_at,
            COALESCE(l.name_zh, o.name_en, a.app_id) AS name,
            COALESCE(l.summary_zh, o.summary_en, '') AS summary,
            o.developer_name,
            NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._localLogo')), 'null') AS local_logo,
            NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null') AS origin,
            COALESCE(l.is_hidden, false) AS is_hidden,
            l.is_recommended
     FROM user_collection_apps a
     LEFT JOIN apps_original o ON o.app_id = a.app_id
     LEFT JOIN apps_localized l ON l.app_id = a.app_id
     WHERE a.collection_id = $1
     ORDER BY a.added_at DESC`,
    [collectionId]
  );
  // 已隐藏应用与自建应用直接跳过：与公共目录"列表不可见"的口径一致
  return rows
    .filter((row) => !row.is_hidden && row.origin !== 'builder')
    .map((row) => ({
      app_id: row.app_id,
      name: row.name,
      summary: row.summary,
      developer_name: row.developer_name || '',
      ...(row.local_logo ? { icon: row.local_logo } : {}),
      ...(row.is_recommended ? { is_recommended: true } : {}),
      addedAt: row.added_at,
    }));
}

/** GET /api/v2/user/collections/:id/apps —— 应用集内应用（开放读取：游客可见，登录用户附带收藏状态） */
async function listApps(req, res) {
  try {
    const collection = await findCollectionForRead(req, res);
    if (!collection) return;

    // 记录访问计数（fire-and-forget）
    await recordCollectionView(collection.id);

    const isOwner = !!req.user && req.user.id === collection.user_id;
    let isFavorited = false;
    if (req.user) {
      const fav = await pool.query(
        `SELECT 1 FROM user_favorites
         WHERE user_id = $1 AND target_type = 'collection' AND target_id = $2`,
        [req.user.id, collection.id]
      );
      isFavorited = fav.rows.length > 0;
    }

    const list = await listVisibleMembers(collection.id);
    return success(res, {
      collection: {
        id: collection.id,
        name: collection.name,
        description: collection.description || '',
        createdAt: collection.created_at,
        isOwner,
        owner: {
          username: collection.owner_username,
          displayName: collection.owner_display_name || collection.owner_username,
          avatar: collection.owner_avatar || null,
        },
      },
      isFavorited,
      list,
      total: list.length,
    });
  } catch (err) {
    console.error('[UserCollection] listApps error:', err.message);
    return fail(res, '获取应用集应用失败', 500, 500);
  }
}

/** POST /api/v2/user/collections/:id/apps —— 添加应用（body: { appId }） */
async function addApp(req, res) {
  try {
    const collection = await findOwnCollection(req, res);
    if (!collection) return;
    const appId = String(req.body?.appId ?? req.body?.app_id ?? '').trim();
    if (!appId || appId.length > 255) {
      return fail(res, '应用 ID 无效', 400, 400);
    }
    // 应用需存在且未隐藏（自建应用同样不可加入应用集），避免收藏垃圾 ID 后列表点进去 404
    const exists = await pool.query(
      `SELECT 1 FROM apps_original o
       LEFT JOIN apps_localized l ON l.app_id = o.app_id
       WHERE o.app_id = $1 AND COALESCE(l.is_hidden, false) = false
         AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null'), '') <> 'builder'`,
      [appId]
    );
    if (exists.rows.length === 0) {
      return fail(res, '应用不存在或已下架', 404, 404);
    }
    const outcome = await pool.transaction(async (db) => {
      const locked = await db.query(
        'SELECT id FROM user_collections WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [collection.id, req.user.id]
      );
      if (!locked.rowCount) return 'missing';
      const { rows: [total] } = await db.query(
        'SELECT COUNT(*) AS count FROM user_collection_apps WHERE collection_id = $1',
        [collection.id]
      );
      if (total.count >= MAX_APPS_PER_COLLECTION) return 'full';
      const inserted = await db.query(
        `INSERT INTO user_collection_apps (collection_id, app_id) VALUES ($1, $2)
         ON DUPLICATE KEY UPDATE collection_id = collection_id`,
        [collection.id, appId]
      );
      if (!inserted.rowCount) return 'existing';
      await db.query('UPDATE user_collections SET updated_at = NOW() WHERE id = $1', [collection.id]);
      return 'added';
    });
    if (outcome === 'missing') return fail(res, '应用集不存在', 404, 404);
    if (outcome === 'full') return fail(res, `每个应用集最多添加 ${MAX_APPS_PER_COLLECTION} 个应用`, 400, 400);
    return success(res, { added: outcome === 'added', appId, collectionId: collection.id });
  } catch (err) {
    console.error('[UserCollection] addApp error:', err.message);
    return fail(res, '添加应用失败', 500, 500);
  }
}

/** DELETE /api/v2/user/collections/:id/apps/:appId —— 从应用集移除应用 */
async function removeApp(req, res) {
  try {
    const collection = await findOwnCollection(req, res);
    if (!collection) return;
    const appId = String(req.params.appId || '').trim();
    const { rowCount } = await pool.query(
      'DELETE FROM user_collection_apps WHERE collection_id = $1 AND app_id = $2',
      [collection.id, appId]
    );
    if (rowCount > 0) {
      await pool.query('UPDATE user_collections SET updated_at = NOW() WHERE id = $1', [collection.id]);
    }
    return success(res, { removed: rowCount > 0, appId, collectionId: collection.id });
  } catch (err) {
    console.error('[UserCollection] removeApp error:', err.message);
    return fail(res, '移除应用失败', 500, 500);
  }
}

/** GET /api/v2/app-collections?keyword=xxx —— 应用集专区（首页；公开，仅收录非空应用集，按更新时间倒序）
 *  传 keyword 时按名称 / 说明模糊过滤（应用集搜索） */
async function listPublic(req, res) {
  try {
    // 应用集列表页支持更多条目（上限 100）；首页专区默认 8 条
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const keyword = String(req.query.keyword ?? '').trim();
    const sort = String(req.query.sort ?? '') === 'hot' ? 'hot' : 'new';
    const params = [limit];
    let keywordCond = '';
    if (keyword) {
      // 搜索时不限量（上限提到 50），关键词转 LIKE 转义 %_\ 
      params.push(`%${keyword.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      keywordCond = `AND (LOWER(c.name) LIKE LOWER($2) OR LOWER(c.description) LIKE LOWER($2))`;
    }
    const maxRows = keyword ? 50 : limit;
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.updated_at,
              u.username AS owner_username,
              u.display_name AS owner_display_name,
              u.avatar AS owner_avatar,
              (SELECT COUNT(*) FROM user_collection_apps a WHERE a.collection_id = c.id) AS app_count,
              COALESCE(v.total_views, 0) AS total_views
       FROM user_collections c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN (
         SELECT collection_id, SUM(count) AS total_views
         FROM collection_view_daily GROUP BY collection_id
       ) v ON v.collection_id = c.id
       WHERE (SELECT COUNT(*) FROM user_collection_apps a WHERE a.collection_id = c.id) > 0
         ${keywordCond}
       ORDER BY ${sort === 'hot' ? 'v.total_views DESC, c.updated_at DESC' : 'c.updated_at DESC'}
       LIMIT $1`,
      keyword ? [maxRows, params[1]] : params
    );
    await attachCollectionIcons(rows);
    const list = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || '',
      appCount: row.app_count,
      // 封面：集内前 4 个可见应用的本地图标（前端 2×2 组合渲染，不足用默认图标补位）
      icons: row.icons || [],
      owner: {
        username: row.owner_username,
        displayName: row.owner_display_name || row.owner_username,
        avatar: row.owner_avatar || null,
      },
      updatedAt: row.updated_at,
    }));
    return success(res, { list, total: list.length });
  } catch (err) {
    console.error('[UserCollection] listPublic error:', err.message);
    return fail(res, '获取应用集列表失败', 500, 500);
  }
}

/** GET /api/v2/app-collections/for-app/:appId —— 包含该应用的应用集（应用详情页"相关应用集"；
 *  公开，仅非空应用集，按累计访问量取前 6，无访问量的按更新时间兜底） */
async function listForApp(req, res) {
  try {
    const appId = String(req.params.appId || '').trim();
    if (!appId || appId.length > 255) {
      return fail(res, '应用 ID 无效', 400, 400);
    }
    const limit = Math.min(6, Math.max(1, parseInt(req.query.limit, 10) || 6));
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.updated_at,
              u.username AS owner_username,
              u.display_name AS owner_display_name,
              u.avatar AS owner_avatar,
              (SELECT COUNT(*) FROM user_collection_apps a WHERE a.collection_id = c.id) AS app_count,
              COALESCE(v.total_views, 0) AS total_views
       FROM user_collections c
       JOIN users u ON u.id = c.user_id
       JOIN user_collection_apps ca ON ca.collection_id = c.id AND ca.app_id = $1
       LEFT JOIN (
         SELECT collection_id, SUM(count) AS total_views
         FROM collection_view_daily GROUP BY collection_id
       ) v ON v.collection_id = c.id
       ORDER BY v.total_views DESC, c.updated_at DESC
       LIMIT $2`,
      [appId, limit]
    );
    await attachCollectionIcons(rows);
    const list = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || '',
      appCount: row.app_count,
      icons: row.icons || [],
      owner: {
        username: row.owner_username,
        displayName: row.owner_display_name || row.owner_username,
        avatar: row.owner_avatar || null,
      },
      updatedAt: row.updated_at,
    }));
    return success(res, { list, total: list.length });
  } catch (err) {
    console.error('[UserCollection] listForApp error:', err.message);
    return fail(res, '获取相关应用集失败', 500, 500);
  }
}

/** GET /api/admin/user-collections —— 管理端：全部用户应用集（分页 + 按名称/作者搜索） */
async function adminList(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const keyword = String(req.query.keyword ?? '').trim();
    const offset = (page - 1) * pageSize;

    const conditions = [];
    const params = [];
    let idx = 1;
    if (keyword) {
      conditions.push(`(LOWER(c.name) LIKE LOWER($${idx}) OR LOWER(c.description) LIKE LOWER($${idx}) OR LOWER(u.username) LIKE LOWER($${idx}) OR LOWER(u.display_name) LIKE LOWER($${idx}))`);
      params.push(`%${keyword}%`);
      idx += 1;
    }
    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM user_collections c JOIN users u ON u.id = c.user_id ${where}`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.created_at, c.updated_at,
              u.id AS owner_id, u.username AS owner_username,
              u.display_name AS owner_display_name,
              (SELECT COUNT(*) FROM user_collection_apps a WHERE a.collection_id = c.id) AS app_count
       FROM user_collections c
       JOIN users u ON u.id = c.user_id
       ${where}
       ORDER BY c.updated_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, pageSize, offset]
    );
    await attachCollectionIcons(rows);
    const list = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || '',
      appCount: row.app_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      owner: {
        id: row.owner_id,
        username: row.owner_username,
        displayName: row.owner_display_name || row.owner_username,
      },
    }));
    return paginate(res, list, total, page, pageSize);
  } catch (err) {
    console.error('[UserCollection] adminList error:', err.message);
    return fail(res, '获取应用集列表失败', 500, 500);
  }
}

async function adminListApps(req, res) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id || '')) return fail(res, '应用集不存在', 404, 404);
    const { rows } = await pool.query('SELECT id FROM user_collections WHERE id = $1', [id]);
    if (!rows.length) return fail(res, '应用集不存在', 404, 404);
    const list = await listVisibleMembers(id);
    return success(res, { list, total: list.length });
  } catch (err) {
    console.error('[UserCollection] adminListApps error:', err.message);
    return fail(res, '获取应用集应用失败', 500, 500);
  }
}

/** DELETE /api/admin/user-collections/:id —— 管理端：删除违规应用集（成员级联清理） */
async function adminDelete(req, res) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id || '')) {
      return fail(res, '应用集不存在', 404, 404);
    }
    const rows = await pool.transaction(async (db) => {
      const { rows } = await db.query('SELECT id, name FROM user_collections WHERE id = $1 FOR UPDATE', [id]);
      if (rows.length) await db.query('DELETE FROM user_collections WHERE id = $1', [id]);
      return rows;
    });
    if (rows.length === 0) {
      return fail(res, '应用集不存在', 404, 404);
    }
    console.log(`[UserCollection] 管理员删除应用集 ${rows[0].name}(${id})，操作人：${req.user?.username || req.user?.id}`);
    return success(res, { deleted: true, id, name: rows[0].name });
  } catch (err) {
    console.error('[UserCollection] adminDelete error:', err.message);
    return fail(res, '删除应用集失败', 500, 500);
  }
}

/** 按用户名、邮箱或用户 ID 解析应用集归属用户（管理端创建/转移时可选） */
async function resolveOwner(value) {
  const owner = String(value ?? '').trim();
  if (!owner) return null;
  // users.id 为自增整数；含 @ 按邮箱；其余按用户名
  const { rows } = /^\d+$/.test(owner)
    ? await pool.query('SELECT id, username, email, display_name FROM users WHERE id = $1', [Number(owner)])
    : owner.includes('@')
      ? await pool.query('SELECT id, username, email, display_name FROM users WHERE email = $1', [owner])
      : await pool.query('SELECT id, username, email, display_name FROM users WHERE username = $1', [owner]);
  return rows[0] || null;
}

/** 校验应用 ID 均存在、未隐藏且非自建应用，返回不存在的 ID 列表 */
async function findInvalidApps(appIds) {
  if (!appIds.length) return [];
  const { rows } = await pool.query(
    `SELECT o.app_id FROM apps_original o
     LEFT JOIN apps_localized l ON l.app_id = o.app_id
     WHERE o.app_id IN ($1) AND COALESCE(l.is_hidden, false) = false
       AND COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')), 'null'), '') <> 'builder'`,
    [appIds]
  );
  const valid = new Set(rows.map((row) => row.app_id));
  return appIds.filter((appId) => !valid.has(appId));
}

/** POST /api/admin/user-collections —— 管理端：直接创建应用集并批量写入应用
 *  body: { owner?, collections: [{ name, description?, apps?: string[] }] }
 *  也兼容单个应用集对象：{ owner?, name, description?, apps? }；owner 缺省为当前管理员 */
async function adminCreate(req, res) {
  try {
    const body = req.body || {};
    const inputs = Array.isArray(body.collections) ? body.collections : [body];
    if (!inputs.length || inputs.length > 20) {
      return fail(res, '一次可创建 1-20 个应用集', 400, 400);
    }

    const parsed = [];
    for (const input of inputs) {
      const name = parseName(input);
      if (!name) {
        return fail(res, `应用集名称需为 1-${MAX_NAME_LENGTH} 个字符`, 400, 400);
      }
      const description = parseDescription(input);
      if (description === null) {
        return fail(res, `应用集说明不能超过 ${MAX_DESCRIPTION_LENGTH} 字`, 400, 400);
      }
      const rawApps = input?.apps == null ? [] : input.apps;
      if (!Array.isArray(rawApps)) {
        return fail(res, 'apps 需为应用 ID 数组', 400, 400);
      }
      const appIds = [...new Set(rawApps.map((appId) => String(appId ?? '').trim()).filter(Boolean))];
      if (appIds.some((appId) => appId.length > 255)) {
        return fail(res, '应用 ID 无效', 400, 400);
      }
      if (appIds.length > MAX_APPS_PER_COLLECTION) {
        return fail(res, `每个应用集最多添加 ${MAX_APPS_PER_COLLECTION} 个应用`, 400, 400);
      }
      parsed.push({ name, description, appIds });
    }

    const owner = await resolveOwner(body.owner ?? req.user.id);
    if (!owner) return fail(res, '应用集归属用户不存在', 400, 400);

    const invalid = await findInvalidApps([...new Set(parsed.flatMap((item) => item.appIds))]);
    if (invalid.length) {
      return fail(res, `以下应用不存在或已下架：${invalid.slice(0, 10).join(', ')}`, 400, 400);
    }

    const created = await pool.transaction(async (db) => {
      await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [owner.id]);
      const { rows: [count] } = await db.query(
        'SELECT COUNT(*) AS count FROM user_collections WHERE user_id = $1', [owner.id]
      );
      if (Number(count.count) + parsed.length > MAX_COLLECTIONS_PER_USER) return null;

      const list = [];
      for (const item of parsed) {
        const id = randomUUID();
        await db.query(
          'INSERT INTO user_collections (id, user_id, name, description) VALUES ($1, $2, $3, $4)',
          [id, owner.id, item.name, item.description]
        );
        for (const appId of item.appIds) {
          await db.query(
            `INSERT INTO user_collection_apps (collection_id, app_id) VALUES ($1, $2)
             ON DUPLICATE KEY UPDATE collection_id = collection_id`,
            [id, appId]
          );
        }
        list.push({
          id,
          name: item.name,
          description: item.description,
          appCount: item.appIds.length,
          apps: item.appIds,
        });
      }
      return list;
    });
    if (!created) {
      return fail(res, `最多创建 ${MAX_COLLECTIONS_PER_USER} 个应用集`, 400, 400);
    }

    console.log(`[UserCollection] 管理员创建应用集 ${created.length} 个，归属 ${owner.username}，操作人：${req.user?.username || req.user?.id}`);
    return success(res, {
      owner: { id: owner.id, username: owner.username, displayName: owner.display_name || owner.username },
      list: created,
    });
  } catch (err) {
    console.error('[UserCollection] adminCreate error:', err.message);
    return fail(res, '创建应用集失败', 500, 500);
  }
}

/** PATCH /api/admin/user-collections/:id —— 管理端：更新任意应用集的归属用户、名称/说明
 *  body: { owner?, name?, description? }，至少一项；owner 支持用户名 / 邮箱 / 用户 ID */
async function adminUpdate(req, res) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id || '')) return fail(res, '应用集不存在', 404, 404);
    const body = req.body || {};
    const hasOwner = body.owner != null;
    const hasName = body.name != null;
    const hasDescription = body.description != null;
    if (!hasOwner && !hasName && !hasDescription) {
      return fail(res, '没有需要更新的内容', 400, 400);
    }
    const { rows: [collection] } = await pool.query(
      'SELECT id, user_id, name, description FROM user_collections WHERE id = $1', [id]
    );
    if (!collection) return fail(res, '应用集不存在', 404, 404);

    let userId = collection.user_id;
    let owner = null;
    if (hasOwner) {
      owner = await resolveOwner(body.owner);
      if (!owner) return fail(res, '应用集归属用户不存在', 400, 400);
      if (owner.id !== collection.user_id) {
        const { rows: [count] } = await pool.query(
          'SELECT COUNT(*) AS count FROM user_collections WHERE user_id = $1', [owner.id]
        );
        if (Number(count.count) >= MAX_COLLECTIONS_PER_USER) {
          return fail(res, `目标用户最多创建 ${MAX_COLLECTIONS_PER_USER} 个应用集`, 400, 400);
        }
      }
      userId = owner.id;
    }

    let name = collection.name;
    let description = collection.description ?? '';
    if (hasName) {
      name = parseName(body);
      if (!name) {
        return fail(res, `应用集名称需为 1-${MAX_NAME_LENGTH} 个字符`, 400, 400);
      }
    }
    if (hasDescription) {
      description = parseDescription(body);
      if (description === null) {
        return fail(res, `应用集说明不能超过 ${MAX_DESCRIPTION_LENGTH} 字`, 400, 400);
      }
    }
    const { rows } = await updateAndRead('user_collections', 'id, user_id, name, description, updated_at', id,
      'UPDATE user_collections SET user_id = $1, name = $2, description = $3, updated_at = NOW() WHERE id = $4',
      [userId, name, description, id]
    );
    console.log(`[UserCollection] 管理员更新应用集 ${rows[0].name}(${id})，归属用户 ${userId}，操作人：${req.user?.username || req.user?.id}`);
    return success(res, {
      id: rows[0].id,
      userId: rows[0].user_id,
      name: rows[0].name,
      description: rows[0].description || '',
      updatedAt: rows[0].updated_at,
      ...(owner ? { owner: { id: owner.id, username: owner.username, email: owner.email || '' } } : {}),
    });
  } catch (err) {
    console.error('[UserCollection] adminUpdate error:', err.message);
    return fail(res, '更新应用集失败', 500, 500);
  }
}

/** POST /api/admin/user-collections/:id/apps —— 管理端：向任意用户应用集批量追加应用
 *  body: { appIds: string[] }，兼容单个 { appId } */
async function adminAddApps(req, res) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id || '')) return fail(res, '应用集不存在', 404, 404);
    const { rows: collections } = await pool.query('SELECT id, name FROM user_collections WHERE id = $1', [id]);
    if (!collections.length) return fail(res, '应用集不存在', 404, 404);

    const body = req.body || {};
    const rawApps = Array.isArray(body.appIds) ? body.appIds : [body.appId ?? body.app_id];
    const appIds = [...new Set(rawApps.map((appId) => String(appId ?? '').trim()).filter(Boolean))];
    if (!appIds.length || appIds.some((appId) => appId.length > 255)) {
      return fail(res, '应用 ID 无效', 400, 400);
    }

    const invalid = await findInvalidApps(appIds);
    if (invalid.length) {
      return fail(res, `以下应用不存在或已下架：${invalid.slice(0, 10).join(', ')}`, 400, 400);
    }

    const outcome = await pool.transaction(async (db) => {
      const locked = await db.query('SELECT id FROM user_collections WHERE id = $1 FOR UPDATE', [id]);
      if (!locked.rowCount) return null;
      const { rows: [total] } = await db.query(
        'SELECT COUNT(*) AS count FROM user_collection_apps WHERE collection_id = $1', [id]
      );
      if (Number(total.count) + appIds.length > MAX_APPS_PER_COLLECTION) return { full: true };

      let added = 0;
      for (const appId of appIds) {
        const inserted = await db.query(
          `INSERT INTO user_collection_apps (collection_id, app_id) VALUES ($1, $2)
           ON DUPLICATE KEY UPDATE collection_id = collection_id`,
          [id, appId]
        );
        if (inserted.rowCount) added += 1;
      }
      if (added) {
        await db.query('UPDATE user_collections SET updated_at = NOW() WHERE id = $1', [id]);
      }
      return { added, existing: appIds.length - added };
    });
    if (!outcome) return fail(res, '应用集不存在', 404, 404);
    if (outcome.full) {
      return fail(res, `每个应用集最多添加 ${MAX_APPS_PER_COLLECTION} 个应用`, 400, 400);
    }

    console.log(`[UserCollection] 管理员向应用集 ${collections[0].name}(${id}) 追加应用 ${outcome.added} 个，操作人：${req.user?.username || req.user?.id}`);
    return success(res, { collectionId: id, added: outcome.added, existing: outcome.existing, appIds });
  } catch (err) {
    console.error('[UserCollection] adminAddApps error:', err.message);
    return fail(res, '添加应用失败', 500, 500);
  }
}

/** POST /api/admin/user-collections/:id/apps/remove —— 管理端：批量移除应用
 *  body: { appIds: string[] }，兼容单个 { appId } */
async function adminRemoveApps(req, res) {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id || '')) return fail(res, '应用集不存在', 404, 404);
    const { rows: collections } = await pool.query('SELECT id, name FROM user_collections WHERE id = $1', [id]);
    if (!collections.length) return fail(res, '应用集不存在', 404, 404);

    const body = req.body || {};
    const rawApps = Array.isArray(body.appIds) ? body.appIds : [body.appId ?? body.app_id];
    const appIds = [...new Set(rawApps.map((appId) => String(appId ?? '').trim()).filter(Boolean))];
    if (!appIds.length) return fail(res, '应用 ID 无效', 400, 400);

    const outcome = await pool.transaction(async (db) => {
      const locked = await db.query('SELECT id FROM user_collections WHERE id = $1 FOR UPDATE', [id]);
      if (!locked.rowCount) return null;
      const result = await db.query(
        'DELETE FROM user_collection_apps WHERE collection_id = $1 AND app_id IN ($2)',
        [id, appIds]
      );
      if (result.rowCount) {
        await db.query('UPDATE user_collections SET updated_at = NOW() WHERE id = $1', [id]);
      }
      return { removed: result.rowCount, notFound: appIds.length - result.rowCount };
    });
    if (!outcome) return fail(res, '应用集不存在', 404, 404);

    console.log(`[UserCollection] 管理员从应用集 ${collections[0].name}(${id}) 移除应用 ${outcome.removed} 个，操作人：${req.user?.username || req.user?.id}`);
    return success(res, { collectionId: id, removed: outcome.removed, notFound: outcome.notFound, appIds });
  } catch (err) {
    console.error('[UserCollection] adminRemoveApps error:', err.message);
    return fail(res, '移除应用失败', 500, 500);
  }
}

module.exports = { listMine, create, update, remove, listApps, addApp, removeApp, listPublic, listForApp, adminList, adminListApps, adminDelete, adminCreate, adminUpdate, adminAddApps, adminRemoveApps, attachCollectionIcons };
