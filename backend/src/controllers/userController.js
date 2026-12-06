/**
 * 用户管理控制器
 * 用户、角色、权限、操作定义、操作日志的 CRUD
 */
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { insertAndRead, updateAndRead } = require('../config/dbWrites');
const { success, paginate, fail } = require('../utils/response');

// ======================== 用户管理 ========================

async function listUsers(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const keyword = req.query.keyword || '';
    const status = req.query.status || '';

    const conditions = [];
    const params = [];
    let idx = 1;

    if (keyword) {
      conditions.push(`(LOWER(u.username) LIKE LOWER($${idx}) OR LOWER(u.display_name) LIKE LOWER($${idx}) OR LOWER(u.email) LIKE LOWER($${idx}))`);
      params.push(`%${keyword}%`);
      idx++;
    }
    if (status) {
      conditions.push(`u.status = $${idx}`);
      params.push(status);
      idx++;
    }

    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(`SELECT COUNT(*) FROM users u ${where}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    const offset = (page - 1) * pageSize;
    params.push(pageSize);
    params.push(offset);
    const { rows } = await pool.query(`
      SELECT u.id, u.username, u.display_name, u.email, u.is_super_admin, u.status,
             u.role_id, r.name AS role_name, u.logto_sub, u.last_login_at, u.last_login_ip, u.created_at
      FROM users u
      LEFT JOIN roles r ON r.id = u.role_id
      ${where}
      ORDER BY u.created_at DESC
      LIMIT $${idx} OFFSET $${idx + 1}
    `, params);

    return paginate(res, rows, total, page, pageSize);
  } catch (err) {
    console.error('[User] listUsers error:', err.message);
    return fail(res, '获取用户列表失败');
  }
}

async function createUser(req, res) {
  try {
    const { username, password, displayName, email, roleId, status } = req.body;
    if (!username || !password) {
      return fail(res, '用户名和密码不能为空', 400);
    }
    if (password.length < 6) {
      return fail(res, '密码长度不能少于6位', 400);
    }

    // 检查用户名是否已存在
    const exist = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
    if (exist.rows.length > 0) {
      return fail(res, '用户名已存在', 400);
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await insertAndRead('users', 'id, username, display_name, email, role_id, status, created_at',`
      INSERT INTO users (username, password_hash, display_name, email, role_id, status)
      VALUES ($1, $2, $3, $4, $5, $6)`, [username, hash, displayName || null, email || null, roleId || null, status || 'active']);

    return success(res, rows[0], '用户创建成功');
  } catch (err) {
    console.error('[User] createUser error:', err.message);
    return fail(res, '创建用户失败');
  }
}

async function updateUser(req, res) {
  try {
    const { id } = req.params;
    const { displayName, email, roleId, status, password } = req.body;

    // 不可修改自身为禁用
    if (parseInt(id) === req.user.id && status === 'disabled') {
      return fail(res, '不能禁用自己', 400);
    }

    const sets = [];
    const params = [];
    let idx = 1;

    if (displayName !== undefined) { sets.push(`display_name = $${idx++}`); params.push(displayName); }
    if (email !== undefined) { sets.push(`email = $${idx++}`); params.push(email); }
    if (roleId !== undefined) { sets.push(`role_id = $${idx++}`); params.push(roleId); }
    if (status !== undefined) { sets.push(`status = $${idx++}`); params.push(status); }
    if (password) {
      if (password.length < 6) return fail(res, '密码长度不能少于6位', 400);
      const hash = await bcrypt.hash(password, 10);
      sets.push(`password_hash = $${idx++}`);
      params.push(hash);
    }

    if (sets.length === 0) {
      return fail(res, '没有需要更新的字段', 400);
    }

    sets.push(`updated_at = NOW()`);
    params.push(id);

    const { rows } = await updateAndRead('users', 'id, username, display_name, email, role_id, status', id,`
      UPDATE users SET ${sets.join(', ')} WHERE id = $${idx}`, params);

    if (rows.length === 0) return fail(res, '用户不存在', 404);

    return success(res, rows[0], '用户更新成功');
  } catch (err) {
    console.error('[User] updateUser error:', err.message);
    return fail(res, '更新用户失败');
  }
}

async function deleteUser(req, res) {
  try {
    const { id } = req.params;
    if (parseInt(id) === req.user.id) {
      return fail(res, '不能删除自己', 400);
    }
    const result = await pool.query('DELETE FROM users WHERE id = $1', [id]);
    if (result.rowCount === 0) return fail(res, '用户不存在', 404);
    return success(res, null, '用户已删除');
  } catch (err) {
    console.error('[User] deleteUser error:', err.message);
    return fail(res, '删除用户失败');
  }
}

async function getUser(req, res) {
  try {
    const { id } = req.params;
    const { rows } = await pool.query(`
      SELECT u.id, u.username, u.display_name, u.email, u.is_super_admin, u.status,
             u.role_id, r.name AS role_name, u.logto_sub, u.last_login_at, u.last_login_ip, u.created_at, u.updated_at
      FROM users u
      LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1
    `, [id]);
    if (rows.length === 0) return fail(res, '用户不存在', 404);
    return success(res, rows[0]);
  } catch (err) {
    console.error('[User] getUser error:', err.message);
    return fail(res, '获取用户信息失败');
  }
}

/** 解除 Jumbotron 账号（Jumbotron 单点登录身份）绑定 */
async function unbindLogto(req, res) {
  try {
    const { id } = req.params;
    const check = await pool.query('SELECT id, logto_sub FROM users WHERE id = $1', [id]);
    if (check.rows.length === 0) return fail(res, '用户不存在', 404);
    if (!check.rows[0].logto_sub) return fail(res, '该账号尚未绑定 Jumbotron 账号', 400);

    await pool.query('UPDATE users SET logto_sub = NULL, updated_at = NOW() WHERE id = $1', [id]);
    return success(res, { id: parseInt(id, 10) }, '已解除 Jumbotron 账号绑定');
  } catch (err) {
    console.error('[User] unbindLogto error:', err.message);
    return fail(res, '解除绑定失败');
  }
}

// ======================== 角色管理 ========================

async function listRoles(req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT r.*, COUNT(u.id) AS user_count
      FROM roles r
      LEFT JOIN users u ON u.role_id = r.id
      GROUP BY r.id
      ORDER BY r.id
    `);
    return success(res, rows);
  } catch (err) {
    console.error('[User] listRoles error:', err.message);
    return fail(res, '获取角色列表失败');
  }
}

async function createRole(req, res) {
  try {
    const { name, description } = req.body;
    if (!name) return fail(res, '角色名称不能为空', 400);
    const { rows } = await insertAndRead('roles', '*',
      'INSERT INTO roles (name, description) VALUES ($1, $2)',
      [name, description || null]
    );
    return success(res, rows[0], '角色创建成功');
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, '角色名称已存在', 400);
    console.error('[User] createRole error:', err.message);
    return fail(res, '创建角色失败');
  }
}

async function updateRole(req, res) {
  try {
    const { id } = req.params;
    const { name, description } = req.body;
    if (!name) return fail(res, '角色名称不能为空', 400);

    // 检查是否系统角色
    const check = await pool.query('SELECT is_system, name FROM roles WHERE id = $1', [id]);
    if (check.rows.length === 0) return fail(res, '角色不存在', 404);
    if (check.rows[0].is_system && name !== check.rows[0].name) {
      return fail(res, '系统内置角色不可修改名称', 400);
    }

    const { rows } = await updateAndRead('roles', '*', id,
      'UPDATE roles SET name = $1, description = $2, updated_at = NOW() WHERE id = $3',
      [name, description || null, id]
    );
    return success(res, rows[0], '角色更新成功');
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, '角色名称已存在', 400);
    console.error('[User] updateRole error:', err.message);
    return fail(res, '更新角色失败');
  }
}

async function deleteRole(req, res) {
  try {
    const { id } = req.params;
    // 检查系统角色
    const check = await pool.query('SELECT is_system FROM roles WHERE id = $1', [id]);
    if (check.rows.length === 0) return fail(res, '角色不存在', 404);
    if (check.rows[0].is_system) return fail(res, '系统内置角色不可删除', 400);

    // 检查是否有用户引用
    const userCount = await pool.query('SELECT COUNT(*) FROM users WHERE role_id = $1', [id]);
    if (parseInt(userCount.rows[0].count) > 0) {
      return fail(res, '该角色下还有用户，无法删除', 400);
    }

    await pool.query('DELETE FROM roles WHERE id = $1', [id]);
    return success(res, null, '角色已删除');
  } catch (err) {
    console.error('[User] deleteRole error:', err.message);
    return fail(res, '删除角色失败');
  }
}

// ======================== 权限管理 ========================

async function listPermissions(req, res) {
  try {
    const { rows } = await pool.query('SELECT * FROM permissions ORDER BY group_name, id');
    return success(res, rows);
  } catch (err) {
    console.error('[User] listPermissions error:', err.message);
    return fail(res, '获取权限列表失败');
  }
}

async function updateRolePermissions(req, res) {
  try {
    const { roleId, permissionIds } = req.body;
    if (!roleId || !Array.isArray(permissionIds)) {
      return fail(res, '参数无效', 400);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
      for (const pid of permissionIds) {
        await client.query(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON DUPLICATE KEY UPDATE role_id = role_id',
          [roleId, pid]
        );
      }
      await client.query('COMMIT');
      return success(res, null, '权限分配已更新');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[User] updateRolePermissions error:', err.message);
    return fail(res, '更新权限失败');
  }
}

async function getRolePermissions(req, res) {
  try {
    const { roleId } = req.params;
    const { rows } = await pool.query(
      'SELECT permission_id FROM role_permissions WHERE role_id = $1',
      [roleId]
    );
    return success(res, rows.map(r => r.permission_id));
  } catch (err) {
    console.error('[User] getRolePermissions error:', err.message);
    return fail(res, '获取角色权限失败');
  }
}

// ======================== 操作日志 ========================

async function listOperationLogs(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const keyword = req.query.keyword || '';
    const action = req.query.action || '';
    const startDate = req.query.startDate || '';
    const endDate = req.query.endDate || '';

    const conditions = [];
    const params = [];
    let idx = 1;

    if (keyword) {
      conditions.push(`(LOWER(l.username) LIKE LOWER($${idx}) OR LOWER(l.action) LIKE LOWER($${idx}) OR LOWER(l.detail) LIKE LOWER($${idx}) OR LOWER(l.target_type) LIKE LOWER($${idx}))`);
      params.push(`%${keyword}%`);
      idx++;
    }
    if (action) {
      conditions.push(`l.action = $${idx}`);
      params.push(action);
      idx++;
    }
    if (startDate) {
      conditions.push(`l.created_at >= $${idx}`);
      params.push(startDate);
      idx++;
    }
    if (endDate) {
      conditions.push(`l.created_at <= DATE_ADD(CAST($${idx} AS DATE), INTERVAL 1 DAY)`);
      params.push(endDate);
      idx++;
    }

    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(`SELECT COUNT(*) FROM operation_logs l ${where}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    const offset = (page - 1) * pageSize;
    params.push(pageSize);
    params.push(offset);
    const { rows } = await pool.query(`
      SELECT l.* FROM operation_logs l
      ${where}
      ORDER BY l.created_at DESC
      LIMIT $${idx} OFFSET $${idx + 1}
    `, params);

    return paginate(res, rows, total, page, pageSize);
  } catch (err) {
    console.error('[User] listOperationLogs error:', err.message);
    return fail(res, '获取操作日志失败');
  }
}

// ======================== 操作管理（操作定义） ========================

async function listOperations(req, res) {
  try {
    const { rows } = await pool.query('SELECT * FROM user_operations ORDER BY id');
    return success(res, rows);
  } catch (err) {
    console.error('[User] listOperations error:', err.message);
    return fail(res, '获取操作列表失败');
  }
}

async function createOperation(req, res) {
  try {
    const { code, name, description } = req.body;
    if (!code || !name) return fail(res, '编码和名称不能为空', 400);
    const { rows } = await insertAndRead('user_operations', '*',
      'INSERT INTO user_operations (code, name, description) VALUES ($1, $2, $3)',
      [code, name, description || null]
    );
    return success(res, rows[0], '操作创建成功');
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, '操作编码已存在', 400);
    console.error('[User] createOperation error:', err.message);
    return fail(res, '创建操作失败');
  }
}

async function updateOperation(req, res) {
  try {
    const { id } = req.params;
    const { name, description } = req.body;
    if (!name) return fail(res, '名称不能为空', 400);
    const { rows } = await updateAndRead('user_operations', '*', id,
      'UPDATE user_operations SET name = $1, description = $2 WHERE id = $3',
      [name, description || null, id]
    );
    if (rows.length === 0) return fail(res, '操作不存在', 404);
    return success(res, rows[0], '操作更新成功');
  } catch (err) {
    console.error('[User] updateOperation error:', err.message);
    return fail(res, '更新操作失败');
  }
}

async function deleteOperation(req, res) {
  try {
    const { id } = req.params;
    const check = await pool.query('SELECT is_system FROM user_operations WHERE id = $1', [id]);
    if (check.rows.length === 0) return fail(res, '操作不存在', 404);
    if (check.rows[0].is_system) return fail(res, '系统内置操作不可删除', 400);
    await pool.query('DELETE FROM user_operations WHERE id = $1', [id]);
    return success(res, null, '操作已删除');
  } catch (err) {
    console.error('[User] deleteOperation error:', err.message);
    return fail(res, '删除操作失败');
  }
}

module.exports = {
  listUsers,
  createUser,
  updateUser,
  deleteUser,
  getUser,
  unbindLogto,
  listRoles,
  createRole,
  updateRole,
  deleteRole,
  listPermissions,
  updateRolePermissions,
  getRolePermissions,
  listOperationLogs,
  listOperations,
  createOperation,
  updateOperation,
  deleteOperation,
};
