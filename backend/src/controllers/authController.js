/**
 * 认证控制器
 * 处理登录、登出、获取当前用户信息
 */
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { updateAndRead } = require('../config/dbWrites');
const config = require('../config');
const { success, fail } = require('../utils/response');
const { isLogtoEnabled, getAppIds, verifyLogtoToken, findOrCreateLogtoUser } = require('../middleware/logtoAuth');
const { issueToken, postLoginBookkeeping } = require('./authHelpers');
const { getUserPermissionCodes } = require('../middleware/permission');

const authController = {
  /** 登录 */
  async login(req, res, next) {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return fail(res, '用户名和密码不能为空', 400, 400);
      }

      // 查询用户
      const { rows } = await pool.query(
        'SELECT id, username, password_hash, display_name, role_id, is_super_admin, status FROM users WHERE username = $1',
        [username]
      );

      if (rows.length === 0) {
        return fail(res, '用户名或密码错误', 401, 401);
      }

      const user = rows[0];

      // 检查账号状态
      if (user.status !== 'active') {
        return fail(res, '账号已被禁用，请联系管理员', 403, 403);
      }

      // 验证密码
      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        return fail(res, '用户名或密码错误', 401, 401);
      }

      // 生成 JWT
      const token = issueToken(user);

      // 更新最后登录时间
      await postLoginBookkeeping(req, user, '用户登录');

      // permissions 供前端按权限过滤菜单/路由（超管为 ['*']）
      const permissions = await getUserPermissionCodes({ isSuperAdmin: user.is_super_admin, roleId: user.role_id });
      success(res, {
        token,
        user: {
          id: user.id, username: user.username, displayName: user.display_name,
          isSuperAdmin: user.is_super_admin, roleId: user.role_id, permissions,
        },
      }, '登录成功');
    } catch (err) {
      next(err);
    }
  },

  /** Logto 登录：校验 Logto 签发的 token → 映射本地用户 → 签发后台 JWT */
  async logtoLogin(req, res, next) {
    try {
      if (!isLogtoEnabled()) {
        return fail(res, '服务端未启用 Logto 登录', 404, 404);
      }
      const { idToken, accessToken } = req.body || {};
      if (!idToken && !accessToken) {
        return fail(res, '缺少 idToken 或 accessToken', 400, 400);
      }

      // ID token 的 audience 是应用 ID（支持多个前端应用）；access token 的 audience 是 API 资源标识
      let payload;
      if (idToken) {
        payload = await verifyLogtoToken(idToken, getAppIds());
      } else {
        if (!config.LOGTO_API_RESOURCE) {
          return fail(res, '服务端未配置 LOGTO_API_RESOURCE，无法校验 accessToken', 400, 400);
        }
        payload = await verifyLogtoToken(accessToken, config.LOGTO_API_RESOURCE);
      }

      const { user, action } = await findOrCreateLogtoUser(payload);
      if (!user) {
        return fail(res, '该 Logto 账号尚未绑定后台用户，请联系管理员', 403, 403);
      }
      if (user.status !== 'active') {
        return fail(res, '账号已被禁用，请联系管理员', 403, 403);
      }

      const token = issueToken(user);
      await postLoginBookkeeping(req, user, `Logto 登录（${action === 'created' ? '自动建号' : action === 'linked' ? '邮箱绑定' : '已有绑定'}）`);

      const permissions = await getUserPermissionCodes({ isSuperAdmin: user.is_super_admin, roleId: user.role_id });
      success(res, {
        token,
        user: {
          id: user.id, username: user.username, displayName: user.display_name,
          isSuperAdmin: user.is_super_admin, roleId: user.role_id, permissions,
        },
      }, '登录成功');
    } catch (err) {
      if (['ERR_JWT_EXPIRED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID'].includes(err.code)) {
        return fail(res, 'Logto 令牌无效或已过期', 401, 401);
      }
      next(err);
    }
  },

  /** 绑定 Logto 账号（需先以本地账号登录） */
  async logtoBind(req, res, next) {
    try {
      if (!isLogtoEnabled()) {
        return fail(res, '服务端未启用 Logto 登录', 404, 404);
      }
      const { idToken } = req.body || {};
      if (!idToken) {
        return fail(res, '缺少 idToken', 400, 400);
      }
      const payload = await verifyLogtoToken(idToken, getAppIds());

      // 该 Logto 身份是否已被其他账号绑定
      const { rows } = await pool.query('SELECT id, username FROM users WHERE logto_sub = $1', [payload.sub]);
      if (rows.length > 0 && rows[0].id !== req.user.id) {
        return fail(res, `该 Logto 账号已绑定用户 ${rows[0].username}`, 409, 409);
      }

      await pool.query('UPDATE users SET logto_sub = $1, updated_at = NOW() WHERE id = $2', [payload.sub, req.user.id]);
      success(res, { logtoSub: payload.sub }, 'Logto 账号绑定成功');
    } catch (err) {
      if (['ERR_JWT_EXPIRED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID'].includes(err.code)) {
        return fail(res, 'Logto 令牌无效或已过期', 401, 401);
      }
      next(err);
    }
  },

  /** 解绑 Logto 账号（需先登录） */
  async logtoUnbind(req, res, next) {
    try {
      await pool.query('UPDATE users SET logto_sub = NULL, updated_at = NOW() WHERE id = $1', [req.user.id]);
      success(res, null, 'Logto 账号解绑成功');
    } catch (err) {
      next(err);
    }
  },

  /** 获取当前登录用户信息 */
  async me(req, res, next) {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.display_name, u.email, u.is_super_admin, u.status,
                u.role_id, r.name AS role_name, u.last_login_at, u.last_login_ip, u.created_at
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1`,
        [req.user.id]
      );

      if (rows.length === 0) {
        return fail(res, '用户不存在', 404, 404);
      }

      // 附带权限码列表，前端刷新页面后也能按权限渲染菜单
      const me = rows[0];
      me.permissions = await getUserPermissionCodes({ isSuperAdmin: me.is_super_admin, roleId: me.role_id });
      success(res, me);
    } catch (err) {
      next(err);
    }
  },

  /** 修改密码 */
  async changePassword(req, res, next) {
    try {
      const { oldPassword, newPassword } = req.body;
      if (!oldPassword || !newPassword) {
        return fail(res, '旧密码和新密码不能为空', 400, 400);
      }
      if (newPassword.length < 6) {
        return fail(res, '新密码长度不能少于6位', 400, 400);
      }

      const { rows } = await pool.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [req.user.id]
      );
      if (rows.length === 0) {
        return fail(res, '用户不存在', 404, 404);
      }

      const valid = await bcrypt.compare(oldPassword, rows[0].password_hash);
      if (!valid) {
        return fail(res, '旧密码错误', 400, 400);
      }

      const hash = await bcrypt.hash(newPassword, 10);
      await pool.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
        hash,
        req.user.id,
      ]);

      success(res, null, '密码修改成功');
    } catch (err) {
      next(err);
    }
  },

  /** 修改个人资料（昵称 / 邮箱） */
  async updateProfile(req, res, next) {
    try {
      const { displayName, email } = req.body;
      const sets = [];
      const params = [];
      let idx = 1;

      if (displayName !== undefined) {
        const name = String(displayName).trim();
        if (name.length > 50) {
          return fail(res, '昵称长度不能超过 50 个字符', 400, 400);
        }
        sets.push(`display_name = $${idx++}`);
        params.push(name || null);
      }
      if (email !== undefined) {
        const mail = String(email).trim();
        if (mail) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
            return fail(res, '邮箱格式不正确', 400, 400);
          }
          // 邮箱用于 Jumbotron 账号绑定匹配，需保证唯一
          const dup = await pool.query(
            'SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2',
            [mail, req.user.id]
          );
          if (dup.rows.length > 0) {
            return fail(res, '该邮箱已被其他账号使用', 409, 409);
          }
        }
        sets.push(`email = $${idx++}`);
        params.push(mail || null);
      }

      if (sets.length === 0) {
        return fail(res, '没有需要更新的字段', 400, 400);
      }

      sets.push('updated_at = NOW()');
      params.push(req.user.id);

      const { rows } = await updateAndRead('users', 'id, username, display_name, email', req.user.id,
        `UPDATE users SET ${sets.join(', ')} WHERE id = $${idx}`,
        params
      );
      if (rows.length === 0) {
        return fail(res, '用户不存在', 404, 404);
      }

      success(res, rows[0], '个人资料更新成功');
    } catch (err) {
      next(err);
    }
  },
};

module.exports = authController;
