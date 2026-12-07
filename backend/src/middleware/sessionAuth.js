const jwt = require('jsonwebtoken');
const config = require('../config');
const pool = require('../config/database');
const auth = require('../services/jumbotronAuth');

async function loadAdmin(token) {
  let decoded;
  try { decoded = jwt.verify(token, config.JWT_SECRET); } catch { return null; }
  const { rows: [user] } = await pool.query(`SELECT id,username,display_name,avatar,role_id,is_super_admin,status
    FROM users WHERE id=$1 AND status='active' AND (is_super_admin=1 OR role_id IS NOT NULL)`, [decoded.id]);
  return user || null;
}

async function optionalUser(req, res, next) {
  try {
    const authorization = req.get('authorization');
    const cookie = req.cookies[auth.sessionCookie];
    if (authorization?.startsWith('Bearer ')) {
      req.user = await loadAdmin(authorization.slice(7));
    } else if (cookie) {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !auth.allowedSource(req)) {
        return res.status(403).json({ code: 403, message: '请求来源无效' });
      }
      req.user = await auth.loadWebSession(cookie);
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ code: 401, message: '请先登录后再进行此操作' });
  return next();
}

module.exports = { optionalUser, requireUser };
