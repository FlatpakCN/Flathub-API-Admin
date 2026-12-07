const jwt = require('jsonwebtoken');
const config = require('../config');
const pool = require('../config/database');

async function authMiddleware(req, res, next) {
  const authorization = req.get('authorization');
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  if (!token) return res.status(401).json({ code: 401, message: '未授权：缺少认证令牌' });

  let decoded;
  try {
    decoded = jwt.verify(token, config.JWT_SECRET);
  } catch (error) {
    const message = error.name === 'TokenExpiredError' ? '未授权：令牌已过期，请重新登录' : '未授权：令牌无效';
    return res.status(401).json({ code: 401, message });
  }

  try {
    const { rows: [user] } = await pool.query(
      'SELECT id, username, role_id, status, is_super_admin FROM users WHERE id = $1', [decoded.id],
    );
    if (!user) return res.status(401).json({ code: 401, message: '未授权：账号不存在' });
    if (user.status !== 'active') return res.status(403).json({ code: 403, message: '账号已被禁用，请联系管理员' });
    req.user = {
      id: user.id,
      username: user.username,
      roleId: user.role_id || null,
      isSuperAdmin: Boolean(user.is_super_admin),
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = authMiddleware;
