/**
 * Admin 后台认证中间件
 * 1. 优先校验本地签发的 JWT Bearer Token
 * 2. 校验失败时，若已配置 Logto 则尝试校验 Logto access token（按 logto_sub 映射本地用户）
 * 超级管理员通过 is_super_admin 标识，跳过角色权限检查
 */
const jwt = require('jsonwebtoken');
const config = require('../config');
const pool = require('../config/database');
const { isLogtoEnabled, getAppIds, verifyLogtoToken, findUserByLogtoSub } = require('./logtoAuth');

async function lookupLocalUser(id) {
  const { rows } = await pool.query(
    'SELECT id, username, role_id, status, is_super_admin FROM users WHERE id = $1', [id]
  );
  return rows[0];
}

async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ code: 401, message: '未授权：缺少认证令牌' });
  }
  let loadUser;
  let authType = 'local';
  let logtoSub;
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    loadUser = () => lookupLocalUser(decoded.id);
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ code: 401, message: '未授权：令牌已过期，请重新登录' });
    }
  }

  if (!loadUser && isLogtoEnabled()) {
    try {
      const payload = await verifyLogtoToken(token, config.LOGTO_API_RESOURCE || getAppIds());
      logtoSub = payload.sub;
      authType = 'logto';
      loadUser = () => findUserByLogtoSub(logtoSub);
    } catch {
      // Invalid external credentials use the same response as invalid local credentials.
    }
  }

  if (!loadUser) {
    return res.status(401).json({ code: 401, message: '未授权：令牌无效' });
  }

  try {
    const user = await loadUser();
    if (!user) {
      return authType === 'local'
        ? res.status(401).json({ code: 401, message: '未授权：账号不存在' })
        : res.status(403).json({ code: 403, message: '该 Logto 账号尚未绑定后台用户' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ code: 403, message: '账号已被禁用，请联系管理员' });
    }
    req.user = {
      id: user.id,
      username: user.username,
      roleId: user.role_id || null,
      isSuperAdmin: Boolean(user.is_super_admin),
      authType,
      ...(logtoSub && { logtoSub }),
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = authMiddleware;
