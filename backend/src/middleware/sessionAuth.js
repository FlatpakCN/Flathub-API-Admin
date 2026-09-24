/**
 * 公开功能（评论等）的用户识别中间件
 * 1. 优先读取跨站会话 Cookie（SESSION_COOKIE_NAME，父域共享登录态）
 * 2. 其次校验 Authorization: Bearer（本地后台 JWT 或 Logto access token）
 *
 * optionalUser：解析成功挂 req.user，失败静默按游客（req.user = null）继续
 * requireUser：要求已登录，否则 401
 */
const jwt = require('jsonwebtoken');
const config = require('../config');
const pool = require('../config/database');
const { isLogtoEnabled, getAppIds, verifyLogtoToken, findUserByLogtoSub } = require('./logtoAuth');

async function loadUserById(id) {
  const { rows } = await pool.query(
    'SELECT id, username, display_name, email, avatar, role_id, is_super_admin, status, logto_sub FROM users WHERE id = $1',
    [id]
  );
  const user = rows[0];
  if (!user || user.status !== 'active') return null;
  return user;
}

async function optionalUser(req, res, next) {
  req.user = null;
  try {
    // 1. 跨站会话 Cookie
    const cookieToken = req.cookies ? req.cookies[config.SESSION_COOKIE_NAME] : null;
    if (cookieToken) {
      try {
        const decoded = jwt.verify(cookieToken, config.JWT_SECRET);
        req.user = await loadUserById(decoded.id);
        if (req.user) return next();
      } catch {
        // 会话无效，继续尝试 Bearer
      }
    }

    // 2. Authorization: Bearer（本地 JWT → Logto token 回退，与 auth.js 同构）
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token) {
      try {
        const decoded = jwt.verify(token, config.JWT_SECRET);
        req.user = await loadUserById(decoded.id);
        if (req.user) return next();
      } catch {
        // 本地 JWT 无效，尝试 Logto
      }
      if (isLogtoEnabled()) {
        try {
          const payload = await verifyLogtoToken(token, config.LOGTO_API_RESOURCE || getAppIds());
          const user = await findUserByLogtoSub(payload.sub);
          if (user && user.status === 'active') {
            req.user = user;
          }
        } catch {
          // 按游客处理
        }
      }
    }
  } catch (err) {
    console.error('[sessionAuth] 解析用户失败:', err.message);
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ code: 401, message: '请先登录后再进行此操作' });
  }
  next();
}

module.exports = { optionalUser, requireUser };
