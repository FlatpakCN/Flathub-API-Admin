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

// 本地 JWT 只在签发时校验身份；为让「禁用账号」及时生效（token 有效期最长 7 天），
// 每次请求复查账号状态。结果缓存 60s，避免每个管理请求都多一次 DB 查询。
const userStatusCache = new Map(); // user id -> { status, expiresAt }
async function getUserStatus(id) {
  const now = Date.now();
  const hit = userStatusCache.get(id);
  if (hit && hit.expiresAt > now) return hit.status;
  try {
    const { rows } = await pool.query('SELECT status FROM users WHERE id = $1', [id]);
    const status = rows[0] ? rows[0].status : null;
    userStatusCache.set(id, { status, expiresAt: now + 60 * 1000 });
    return status;
  } catch (e) {
    // DB 抖动时放行（fail-open）：能走到这里的请求后续也要查库，硬拒只会把故障放大成全后台不可用
    console.error('[auth] 复查账号状态失败（放行）:', e.message);
    return 'active';
  }
}

async function authMiddleware(req, res, next) {
  // 优先从 query 参数读取 token（支持浏览器直接下载等场景）
  let token = req.query.token;
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    }
  }

  if (!token) {
    return res.status(401).json({ code: 401, message: '未授权：缺少认证令牌' });
  }
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    // 复查账号状态：被封禁/删除的账号即使持有未过期 JWT 也不放行
    const status = await getUserStatus(decoded.id);
    if (!status) {
      return res.status(401).json({ code: 401, message: '未授权：账号不存在' });
    }
    if (status !== 'active') {
      return res.status(403).json({ code: 403, message: '账号已被禁用，请联系管理员' });
    }
    req.user = {
      id: decoded.id,
      username: decoded.username,
      roleId: decoded.roleId || null,
      isSuperAdmin: decoded.isSuperAdmin || false,
      authType: 'local',
    };
    return next();
  } catch (err) {
    // 本地 JWT 无效时，尝试 Logto 令牌
    if (isLogtoEnabled()) {
      try {
        const payload = await verifyLogtoToken(
          token,
          config.LOGTO_API_RESOURCE || getAppIds()
        );
        const user = await findUserByLogtoSub(payload.sub);
        if (!user) {
          return res.status(403).json({ code: 403, message: '该 Logto 账号尚未绑定后台用户' });
        }
        if (user.status !== 'active') {
          return res.status(403).json({ code: 403, message: '账号已被禁用，请联系管理员' });
        }
        req.user = {
          id: user.id,
          username: user.username,
          roleId: user.role_id || null,
          isSuperAdmin: user.is_super_admin || false,
          authType: 'logto',
          logtoSub: payload.sub,
        };
        return next();
      } catch {
        // 落到统一的无效令牌响应
      }
    }
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ code: 401, message: '未授权：令牌已过期，请重新登录' });
    }
    return res.status(401).json({ code: 401, message: '未授权：令牌无效' });
  }
}

module.exports = authMiddleware;
