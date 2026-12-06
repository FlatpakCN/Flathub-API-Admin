/**
 * Logto (OIDC) 认证支持
 * - 通过 Logto 的 JWKS 远程公钥校验 access token / id token（RS 签名）
 * - 将 Logto 身份（sub）映射到本地 users 表（logto_sub 字段）
 * - 提供自动建号 / 邮箱绑定逻辑，供 authController.logtoLogin 复用
 */
const { createRemoteJWKSet, jwtVerify } = require('jose');
const crypto = require('crypto');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { insertAndRead, updateAndRead } = require('../config/dbWrites');
const config = require('../config');
const { uploadBuffer, downloadAndUpload } = require('../utils/cosHelper');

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
    `SELECT id, username, display_name, email, avatar, role_id, is_super_admin, status, logto_sub
     FROM users WHERE logto_sub = $1`,
    [sub]
  );
  return rows[0] || null;
}

/** 从 MIME 类型推断图片扩展名（默认 png） */
function extFromMime(mime) {
  const map = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
  return map[String(mime).toLowerCase()] || 'png';
}

/** 从图片 URL 路径推断扩展名（默认 png） */
function extFromUrl(url) {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase().replace('.', '');
    return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) ? ext : 'png';
  } catch {
    return 'png';
  }
}

/**
 * 把 Logto picture claim（http(s) URL 或 data URL）转存到 COS
 * 对象键含内容哈希：头像变更后生成新键，天然区分版本
 * 转存失败不阻塞登录：http(s) 链接降级用原地址，data URL 放弃
 * @returns {Promise<string|null>} 头像地址
 */
async function mirrorAvatar(sub, picture) {
  if (!picture) return null;
  const hash = crypto.createHash('md5').update(picture).digest('hex').slice(0, 12);
  try {
    if (picture.startsWith('data:')) {
      const m = picture.match(/^data:([^;,]+)(;base64)?,(.*)$/);
      if (!m) return null;
      const buffer = m[2]
        ? Buffer.from(m[3], 'base64')
        : Buffer.from(decodeURIComponent(m[3]));
      return await uploadBuffer(`avatars/${sub}/${hash}.${extFromMime(m[1])}`, buffer, {
        ContentType: m[1],
      });
    }
    if (/^https?:\/\//i.test(picture)) {
      const url = await downloadAndUpload(picture, `avatars/${sub}/${hash}.${extFromUrl(picture)}`);
      return url || picture;
    }
  } catch {
    // COS 未配置或转存失败：降级用原链接（仅 http(s)）
  }
  return /^https?:\/\//i.test(picture) ? picture : null;
}

/**
 * 判断头像地址是否为本站 COS 上的地址（myqcloud 域名且位于 avatars/ 路径下）
 * 已在本站 COS 的头像无需重复转存
 */
function isOwnCosAvatar(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.hostname.endsWith('.myqcloud.com') && u.pathname.startsWith('/avatars/');
  } catch {
    return false;
  }
}

/**
 * 用 Account API 访问令牌拉取 Jumbotron 实时资料（姓名/头像）
 * 令牌由前端随 idToken 一并提交；拉取失败返回 null（回退用 idToken claims）
 */
async function fetchAccountProfile(accountToken) {
  if (!accountToken || !config.LOGTO_ENDPOINT) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${config.LOGTO_ENDPOINT.replace(/\/+$/, '')}/api/my-account`, {
      headers: { Authorization: `Bearer ${accountToken}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * 用 Account API 访问令牌修改 Jumbotron 账号资料（PATCH /api/my-account）
 * fields 形如 { name, avatar }；失败返回 null
 * 需在 Logto 控制台启用 Account API 并开放对应字段编辑权限
 */
async function patchLogtoAccount(accountToken, fields) {
  if (!accountToken || !config.LOGTO_ENDPOINT || !fields || Object.keys(fields).length === 0) {
    return null;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${config.LOGTO_ENDPOINT.replace(/\/+$/, '')}/api/my-account`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accountToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(fields),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json().catch(() => ({}));
  } catch {
    return null;
  }
}

// ===== Logto Management API（M2M 应用凭据，站内修改昵称/头像用） =====

let mgmtResourceCache = null; // 探测成功的 Management API 资源标识
let mgmtTokenCache = { resource: null, token: null, expiresAt: 0 };

/** 用 M2M 凭据申请指定资源的 access token（client_credentials），失败返回 null */
async function requestMgmtToken(resource) {
  const appId = config.LOGTO_M2M_APP_ID;
  const appSecret = config.LOGTO_M2M_APP_SECRET;
  if (!appId || !appSecret || !resource) return null;
  try {
    const base = config.LOGTO_ENDPOINT.replace(/\/+$/, '');
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: appId,
      client_secret: appSecret,
      resource,
    });
    const res = await fetch(`${base}/oidc/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.access_token) return null;
    mgmtTokenCache = {
      resource,
      token: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60 * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

/**
 * 探测 Management API 资源标识并缓存（新旧版本标识不同）：
 * 新版为 https://default.logto.management，旧版为 <endpoint>/api
 */
async function getMgmtToken() {
  const cached = mgmtTokenCache;
  if (cached.token && Date.now() < cached.expiresAt) return cached.token;
  if (mgmtResourceCache) return requestMgmtToken(mgmtResourceCache);
  const base = config.LOGTO_ENDPOINT.replace(/\/+$/, '');
  for (const resource of ['https://default.logto.management', `${base}/api`]) {
    const token = await requestMgmtToken(resource);
    if (token) {
      mgmtResourceCache = resource;
      return token;
    }
  }
  return null;
}

/** 强制作废 Management API 令牌缓存（401 时重试用） */
function invalidateMgmtToken() {
  mgmtTokenCache = { resource: null, token: null, expiresAt: 0 };
}

/**
 * 用 Management API 直接修改 Jumbotron 用户资料（PATCH /api/users/{userId}）
 * fields 形如 { name, avatar }；失败返回 null
 * 需在后端配置 LOGTO_M2M_APP_ID / LOGTO_M2M_APP_SECRET（Logto 控制台创建 M2M 应用）
 */
async function patchLogtoUser(sub, fields) {
  if (!sub || !fields || Object.keys(fields).length === 0) return null;
  let token = await getMgmtToken();
  if (!token) return null;
  const base = config.LOGTO_ENDPOINT.replace(/\/+$/, '');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${base}/api/users/${encodeURIComponent(sub)}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(fields),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 401 && attempt === 0) {
        // 令牌可能已过期：作废缓存后重试一次
        invalidateMgmtToken();
        token = await getMgmtToken();
        if (!token) return null;
        continue;
      }
      if (!res.ok) return null;
      return await res.json().catch(() => ({}));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 登录时同步 Jumbotron 账号资料（姓名 + 头像）到本地用户
 * 资料来源优先级：Account API 实时拉取 > idToken claims；两者都无则跳过
 * 姓名与头像以 Jumbotron 账号资料为唯一事实源（站内不提供昵称编辑）
 * 头像仅在与库内版本不一致（内容哈希不同）时才转存，避免每次登录重复下载
 */
async function syncLogtoProfile(payload, user, accountToken) {
  if (!user) return;
  const profile = await fetchAccountProfile(accountToken);
  const updates = {};
  const rawName = profile ? profile.name : payload.name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (name && name !== user.display_name) {
    updates.display_name = name.slice(0, 100);
  }
  const rawPicture = profile ? (profile.avatar || null) : payload.picture;
  if (rawPicture) {
    if (isOwnCosAvatar(rawPicture)) {
      // 已在本站 COS 的头像（站内上传或此前转存）直接对齐，无需下载
      if (rawPicture !== user.avatar) updates.avatar = rawPicture;
    } else {
      const hash = crypto.createHash('md5').update(rawPicture).digest('hex').slice(0, 12);
      if (!user.avatar || !user.avatar.includes(`/${hash}.`)) {
        const avatar = await mirrorAvatar(payload.sub, rawPicture);
        if (avatar && avatar !== user.avatar) updates.avatar = avatar;
      }
    }
  }
  const keys = Object.keys(updates);
  if (keys.length === 0) return;

  const sets = keys.map((k, i) => `${k} = $${i + 1}`);
  sets.push('updated_at = NOW()');
  await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${keys.length + 1}`, [
    ...keys.map((k) => updates[k]),
    user.id,
  ]);
  if (updates.display_name !== undefined) user.display_name = updates.display_name;
  if (updates.avatar !== undefined) user.avatar = updates.avatar;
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
 * @param {string} [accountToken] - Account API 访问令牌（用于实时拉取姓名/头像，可选）
 * @returns {{ user: object, action: 'matched'|'linked'|'created' }}
 */
async function findOrCreateLogtoUser(payload, accountToken) {
  const sub = payload.sub;
  const existing = await findUserByLogtoSub(sub);
  if (existing) {
    // 同步最新的邮箱（账户中心修改后随新 token 生效）
    const { rows } = await updateAndRead('users', 'id, username, display_name, email, avatar, role_id, is_super_admin, status, logto_sub', existing.id,
      `UPDATE users
       SET email = COALESCE($1, email), updated_at = NOW()
       WHERE id = $2`,
      [payload.email || null, existing.id]
    );
    const user = rows[0] || existing;
    // 姓名/头像以 Jumbotron 账号资料为准，登录时同步（头像转存 COS，失败降级）
    await syncLogtoProfile(payload, user, accountToken);
    return { user, action: 'matched' };
  }

  // 尝试用已验证的邮箱绑定已有账号。
  // 安全边界：仅绑定"无后台权限"的普通账号（无角色且非超管）——
  // 带 role_id / is_super_admin 的是后台管理身份，若按邮箱自动绑定，
  // 任何人在 Logto 租户注册同名已验证邮箱即可静默接管后台账号
  if (payload.email && payload.email_verified === true) {
    const user = await pool.transaction(async (db) => {
      const { rows } = await db.query(`
        SELECT id, username, display_name, email, avatar, role_id, is_super_admin, status
        FROM users WHERE lower(email) = lower($1) AND status = 'active'
          AND is_super_admin = false AND role_id IS NULL AND logto_sub IS NULL
        LIMIT 2 FOR UPDATE
      `, [payload.email]);
      if (rows.length !== 1) return null;
      await db.query('UPDATE users SET logto_sub = $1, updated_at = NOW() WHERE id = $2', [sub, rows[0].id]);
      return { ...rows[0], logto_sub: sub };
    });
    if (user) {
      await syncLogtoProfile(payload, user, accountToken);
      return { user, action: 'linked' };
    }
  }

  if (!config.LOGTO_AUTO_CREATE_USERS) {
    return { user: null, action: 'not-found' };
  }

  // 自动创建：无角色、非超管，密码为不可用的随机哈希（本地密码登录无效）
  const username = await pickUsername(payload.preferred_username || payload.username, sub);
  const hash = await bcrypt.hash(Math.random().toString(36) + Date.now(), 10);
  const { rows } = await insertAndRead('users', 'id, username, display_name, email, avatar, role_id, is_super_admin, status, logto_sub',
    `INSERT INTO users (username, password_hash, display_name, email, logto_sub, status)
     VALUES ($1, $2, $3, $4, $5, 'active')`,
    [username, hash, payload.name || username, payload.email || null, sub]
  );
  const user = rows[0];
  await syncLogtoProfile(payload, user, accountToken);
  return { user, action: 'created' };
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
  patchLogtoAccount,
  patchLogtoUser,
  isOwnCosAvatar,
  mirrorAvatar,
};
