/**
 * Logto (OIDC) 认证支持
 * - 通过 Logto 的 JWKS 远程公钥校验 access token / id token（RS 签名）
 * - 将 Logto 身份（sub）映射到本地 users 表（logto_sub 字段）
 * - 提供自动建号 / 邮箱绑定逻辑，供 authController.logtoLogin 复用
 */
const { createRemoteJWKSet, jwtVerify } = require('jose');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const config = require('../config');

/** Logto 是否已启用（配置了 ENDPOINT + APP_ID 即启用） */
function isLogtoEnabled() {
  return Boolean(config.LOGTO_ENDPOINT && config.LOGTO_APP_ID);
}

/**
 * 应用 ID 列表（LOGTO_APP_ID 支持逗号分隔配置多个前端应用，
 * ID token 的 audience 校验会对所有已注册应用放行）
 */
function getAppIds() {
  return String(config.LOGTO_APP_ID)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** JWKS 单例（jose 内部自带缓存与刷新，这里只复用对象避免重复创建） */
let jwksCache = null;
function getJwks() {
  if (!jwksCache) {
    const uri = config.LOGTO_JWKS_URI || `${config.LOGTO_ENDPOINT.replace(/\/+$/, '')}/oidc/jwks`;
    jwksCache = createRemoteJWKSet(new URL(uri));
  }
  return jwksCache;
}

function getIssuer() {
  return config.LOGTO_ISSUER || `${config.LOGTO_ENDPOINT.replace(/\/+$/, '')}/oidc`;
}

/**
 * 校验 Logto 签发的 JWT 并返回 payload
 * @param {string} token    - JWT 字符串
 * @param {string} audience - 期望的 aud（ID token 为应用 ID，access token 为 API 资源标识）
 */
async function verifyLogtoToken(token, audience) {
  const { payload } = await jwtVerify(token, getJwks(), {
    issuer: getIssuer(),
    audience,
  });
  return payload;
}

/** 根据 logto_sub 查找本地用户 */
async function findUserByLogtoSub(sub) {
  const { rows } = await pool.query(
    `SELECT id, username, display_name, email, role_id, is_super_admin, status, logto_sub
     FROM users WHERE logto_sub = $1`,
    [sub]
  );
  return rows[0] || null;
}

/** 生成不重复的用户名 */
async function pickUsername(base, sub) {
  const safe = String(base || '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 80);
  const candidates = [
    safe || `logto_${String(sub).slice(0, 8)}`,
    `logto_${String(sub).slice(0, 8)}`,
    `logto_${String(sub).slice(0, 8)}_${Math.random().toString(36).slice(2, 6)}`,
  ];
  for (const name of candidates) {
    const { rows } = await pool.query('SELECT 1 FROM users WHERE username = $1', [name]);
    if (rows.length === 0) return name;
  }
  return `logto_${Date.now()}`;
}

/**
 * 根据已验证的 Logto token payload 查找 / 绑定 / 创建本地用户
 * 绑定优先级：logto_sub 精确匹配 > 邮箱匹配（需 email_verified）> 自动创建
 * @param {object} payload - Logto token payload（含 sub / email / preferred_username / name）
 * @returns {{ user: object, action: 'matched'|'linked'|'created' }}
 */
async function findOrCreateLogtoUser(payload) {
  const sub = payload.sub;
  const existing = await findUserByLogtoSub(sub);
  if (existing) {
    // 同步最新的邮箱 / 昵称（账户中心修改后随新 token 生效），其余字段不动
    const { rows } = await pool.query(
      `UPDATE users
       SET email = COALESCE($1, email),
           display_name = COALESCE(NULLIF($2, ''), display_name),
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, username, display_name, email, role_id, is_super_admin, status, logto_sub`,
      [payload.email || null, payload.name || '', existing.id]
    );
    return { user: rows[0] || existing, action: 'matched' };
  }

  // 尝试用已验证的邮箱绑定已有账号
  if (payload.email && payload.email_verified === true) {
    const { rows } = await pool.query(
      'SELECT id, username, email FROM users WHERE lower(email) = lower($1)',
      [payload.email]
    );
    const byEmail = rows[0];
    if (byEmail) {
      await pool.query(
        'UPDATE users SET logto_sub = $1, updated_at = NOW() WHERE id = $2',
        [sub, byEmail.id]
      );
      return { user: { ...byEmail, logto_sub: sub }, action: 'linked' };
    }
  }

  if (!config.LOGTO_AUTO_CREATE_USERS) {
    return { user: null, action: 'not-found' };
  }

  // 自动创建：无角色、非超管，密码为不可用的随机哈希（本地密码登录无效）
  const username = await pickUsername(payload.preferred_username || payload.username, sub);
  const hash = await bcrypt.hash(Math.random().toString(36) + Date.now(), 10);
  const { rows } = await pool.query(
    `INSERT INTO users (username, password_hash, display_name, email, logto_sub, status)
     VALUES ($1, $2, $3, $4, $5, 'active')
     RETURNING id, username, display_name, email, role_id, is_super_admin, status, logto_sub`,
    [username, hash, payload.name || username, payload.email || null, sub]
  );
  return { user: rows[0], action: 'created' };
}

/**
 * Logto access token 校验中间件（audience = API 资源标识）
 * 校验通过后按 logto_sub 加载本地用户并挂载 req.user（与 JWT 中间件同构）
 */
async function logtoAuthMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ code: 401, message: '未授权：缺少认证令牌' });
  }
  try {
    const payload = await verifyLogtoToken(token, config.LOGTO_API_RESOURCE || getAppIds());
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
    next();
  } catch (err) {
    const message = err && err.code === 'ERR_JWT_EXPIRED' ? '未授权：令牌已过期，请重新登录' : '未授权：令牌无效';
    return res.status(401).json({ code: 401, message });
  }
}

module.exports = {
  isLogtoEnabled,
  getAppIds,
  verifyLogtoToken,
  findUserByLogtoSub,
  findOrCreateLogtoUser,
  logtoAuthMiddleware,
};
