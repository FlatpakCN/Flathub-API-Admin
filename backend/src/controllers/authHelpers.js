/**
 * 认证公共辅助函数
 * 管理后台本地登录及审计记录
 */
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const config = require('../config');

/** 签发后台 JWT */
function issueToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      roleId: user.role_id,
      isSuperAdmin: user.is_super_admin,
    },
    config.JWT_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN }
  );
}

/** 登录成功后的公共动作：更新登录信息 + 写操作日志 */
async function postLoginBookkeeping(req, user, detail) {
  // req.ip 由 trust proxy 配置解析（直接读 XFF 头可被伪造）
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  await pool.query(
    'UPDATE users SET last_login_at = NOW(), last_login_ip = $1 WHERE id = $2',
    [ip, user.id]
  );
  await pool.query(
    `INSERT INTO operation_logs (user_id, username, action, target_type, target_id, detail, ip)
     VALUES ($1, $2, 'login', 'user', $3, $4, $5)`,
    [user.id, user.username, user.id.toString(), detail, ip]
  );
}

module.exports = { issueToken, postLoginBookkeeping };
