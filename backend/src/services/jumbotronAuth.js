const crypto = require('node:crypto');
const pool = require('../config/database');
const { AppError } = require('../utils/errorHandler');

const production = process.env.NODE_ENV === 'production';
const sessionCookie = production ? '__Host-flatpak_session' : 'flatpak_session';
const loginCookie = production ? '__Host-flatpak_login' : 'flatpak_login';
const cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax', path: '/' };
const random = () => crypto.randomBytes(32).toString('base64url');
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const subjectPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sessionRefClaim = 'https://jumbotron.cn/claims/session_ref';
const sessionRefPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;
const webOrigin = new URL(process.env.JUMBOTRON_WEB_ORIGIN || 'https://apps.flatpak.cn').origin;

let discovery;

function allowedSource(req) {
  return req.get('origin') === webOrigin;
}

function configured() {
  return Boolean(process.env.JUMBOTRON_ISSUER && process.env.JUMBOTRON_CLIENT_ID
    && process.env.JUMBOTRON_CLIENT_SECRET && process.env.JUMBOTRON_CALLBACK_URL);
}

function getProvider() {
  if (!discovery) {
    discovery = discover().catch((error) => {
      discovery = undefined;
      throw error;
    });
  }
  return discovery;
}

async function discover() {
  const oidc = await import('openid-client');
  const issuer = new URL(process.env.JUMBOTRON_ISSUER);
  const callback = new URL(process.env.JUMBOTRON_CALLBACK_URL);
  const devHTTP = !production && ['localhost', '127.0.0.1'].includes(issuer.hostname);
  const secureCallback = callback.protocol === 'https:' || (!production &&
    callback.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(callback.hostname));
  if (!secureCallback || callback.username || callback.password || callback.search || callback.hash
    || callback.pathname !== '/api/v2/auth/callback' || (production && !webOrigin.startsWith('https:'))) {
    throw new Error('Invalid JUMBOTRON_CALLBACK_URL or JUMBOTRON_WEB_ORIGIN');
  }
  const id = process.env.JUMBOTRON_CLIENT_ID;
  const secret = process.env.JUMBOTRON_CLIENT_SECRET;
  const execute = [oidc.enableNonRepudiationChecks];
  if (devHTTP) execute.unshift(oidc.allowInsecureRequests);
  const config = await oidc.discovery(issuer, id, undefined, oidc.ClientSecretBasic(secret), { execute, timeout: 6 });
  const sessionStatusURL = new URL('/oauth/session-status', issuer);
  const clientAuthorization = 'Basic ' + Buffer.from(id + ':' + secret).toString('base64');
  return { oidc, config, callback, sessionStatusURL, clientAuthorization };
}

function returnPath(value) {
  if (typeof value !== 'string' || !/^\/(?![\/\\])/.test(value) || value.length > 2048) return '/';
  const url = new URL(value, webOrigin);
  if (url.origin !== webOrigin || url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}

async function beginLogin(returnTo, previous) {
  const { oidc, config, callback } = await getProvider();
  const browser = random();
  const state = random();
  const nonce = random();
  const verifier = random();
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: callback.href,
    response_type: 'code',
    scope: 'openid profile',
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  });
  await pool.transaction(async (db) => {
    if (previous) await db.query('DELETE FROM jumbotron_login_requests WHERE browser_hash=$1', [hash(previous)]);
    await db.query(`INSERT INTO jumbotron_login_requests (browser_hash,state,nonce,verifier,return_path,expires_at)
      VALUES ($1,$2,$3,$4,$5,DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE))`,
    [hash(browser), state, nonce, verifier, returnPath(returnTo)]);
  });
  return { browser, url };
}

async function consumeLogin(browser) {
  return pool.transaction(async (db) => {
    const key = hash(browser);
    const { rows: [request] } = await db.query(`SELECT state,nonce,verifier,return_path FROM jumbotron_login_requests
      WHERE browser_hash=$1 AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE`, [key]);
    if (request) await db.query('DELETE FROM jumbotron_login_requests WHERE browser_hash=$1', [key]);
    return request;
  });
}

async function completeLogin(query, browser, previous) {
  if (!browser) return null;
  const request = await consumeLogin(browser);
  if (!request) return null;
  const { oidc, config, callback } = await getProvider();
  const url = new URL(callback);
  url.search = query;
  const tokens = await oidc.authorizationCodeGrant(config, url, {
    expectedState: request.state,
    expectedNonce: request.nonce,
    pkceCodeVerifier: request.verifier,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  const subject = claims?.sub;
  const sessionRef = claims?.[sessionRefClaim];
  if (typeof subject !== 'string' || !subjectPattern.test(subject)) return null;
  if (typeof sessionRef !== 'string' || !sessionRefPattern.test(sessionRef)) return null;
  const profile = await oidc.fetchUserInfo(config, tokens.access_token, subject);
  const name = textField(profile.name, 80) || 'Jumbotron 用户';
  const avatar = pictureUrl(profile.picture);
  const session = random();
  const saved = await commitSession(subject, name, avatar, sessionRef, session, previous);
  return saved ? { session, path: returnPath(request.return_path) } : null;
}

async function commitSession(subject, name, avatar, sessionRef, session, previous) {
  const insert = () => pool.transaction(async (db) => {
    const { rows: [identity] } = await db.query(
      'SELECT user_id FROM jumbotron_identities WHERE subject=$1 FOR UPDATE', [subject],
    );
    let userId = identity?.user_id;
    if (userId == null) {
      const username = 'jumbotron_' + subject.replaceAll('-', '');
      const result = await db.query(`INSERT INTO users (username, password_hash, display_name, avatar, status)
        VALUES ($1, '!', $2, $3, 'active')`, [username, name, avatar]);
      userId = result.insertId;
      await db.query('INSERT INTO jumbotron_identities (subject,user_id) VALUES ($1,$2)', [subject, userId]);
    }
    const { rows: [user] } = await db.query('SELECT status FROM users WHERE id=$1 FOR UPDATE', [userId]);
    if (user?.status !== 'active') return false;
    await db.query('UPDATE users SET display_name=$1, avatar=$2, last_login_at=UTC_TIMESTAMP(3) WHERE id=$3', [name, avatar, userId]);
    if (previous) await db.query('DELETE FROM jumbotron_web_sessions WHERE token_hash=$1', [hash(previous)]);
    await db.query(`INSERT INTO jumbotron_web_sessions (token_hash,user_id,auth_session_ref,expires_at)
      VALUES ($1,$2,$3,DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 12 HOUR))`, [hash(session), userId, sessionRef]);
    return true;
  });
  try {
    return await insert();
  } catch (error) {
    if (!['ER_LOCK_DEADLOCK', 'ER_DUP_ENTRY'].includes(error.code)) throw error;
    return insert();
  }
}

function textField(value, maxLength) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, maxLength).join('') : '';
}

function pictureUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    const authOrigin = new URL(process.env.JUMBOTRON_ISSUER).origin;
    if (!url.username && !url.password && (url.protocol === 'https:' || (!production && url.origin === authOrigin))) return value;
  } catch {}
  return null;
}

async function loadWebSession(token) {
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return null;
  const { rows: [user] } = await pool.query(`SELECT u.id,u.username,u.display_name,u.avatar,u.role_id,u.is_super_admin,u.status,s.auth_session_ref
    FROM jumbotron_web_sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=$1 AND s.expires_at>UTC_TIMESTAMP(3) AND u.status='active'`, [hash(token)]);
  if (!user) return null;
  const { auth_session_ref: sessionRef, ...profile } = user;
  if (!sessionRef || !await isAuthSessionActive(sessionRef)) {
    await deleteWebSession(token);
    return null;
  }
  return profile;
}

async function isAuthSessionActive(sessionRef) {
  try {
    const { sessionStatusURL, clientAuthorization } = await getProvider();
    const response = await fetch(sessionStatusURL, {
      method: 'POST',
      headers: { Authorization: clientAuthorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_ref: sessionRef }),
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    const result = await response.json();
    if (response.ok && typeof result?.active === 'boolean') return result.active;
  } catch {
    // Only a confirmed revocation may delete the session. A failed check blocks this request.
  }
  throw new AppError('暂时无法确认账号登录状态，请稍后重试。', 503, 503);
}

async function deleteWebSession(token) {
  if (token) await pool.query('DELETE FROM jumbotron_web_sessions WHERE token_hash=$1', [hash(token)]);
}

module.exports = {
  configured, allowedSource, webOrigin, cookieOptions, sessionCookie, loginCookie,
  beginLogin, completeLogin, loadWebSession, deleteWebSession,
};
