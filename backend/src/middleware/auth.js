/**
 * Admin 后台认证中间件
 * 验证 JWT Bearer Token，解析用户信息并挂载到 req.user
 * 超级管理员通过 is_super_admin 标识，跳过角色权限检查
 */
const jwt = require('jsonwebtoken');
const config = require('../config');

function authMiddleware(req, res, next) {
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
    req.user = {
      id: decoded.id,
      username: decoded.username,
      roleId: decoded.roleId || null,
      isSuperAdmin: decoded.isSuperAdmin || false,
    };
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ code: 401, message: '未授权：令牌已过期，请重新登录' });
    }
    return res.status(401).json({ code: 401, message: '未授权：令牌无效' });
  }
}

module.exports = authMiddleware;
