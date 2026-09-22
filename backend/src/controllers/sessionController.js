/**
 * 跨站会话控制器（基于 api.flatpak.cn 的父域 Cookie）
 *
 * 作用：Logto 会话存在 auth.jumbotron.cn 域下，前端站点（www/apps.flatpak.cn）
 * 之间无法直接共享登录态。本控制器把登录结果落到后端签发的 HttpOnly Cookie，
 * Cookie 域配置为父域（COOKIE_DOMAIN=.flatpak.cn）后，两个站点对
 * api.flatpak.cn 的请求都会自动携带，实现「主站登录 → Apps 打开即登录」。
 *
 * 端点：
 *   POST   /api/v2/auth/session  - 用 Logto idToken 换取会话 Cookie
 *   GET    /api/v2/auth/session  - 查询当前会话用户（未登录返回 authenticated: false）
 *   DELETE /api/v2/auth/session  - 退出登录（清除 Cookie）
 */
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const config = require('../config');
const { success, fail } = require('../utils/response');
const { isLogtoEnabled, getAppIds, verifyLogtoToken, findOrCreateLogtoUser } = require('../middleware/logtoAuth');
const { issueToken } = require('./authHelpers');

/** 会话 Cookie 选项（生产环境 Secure + 父域；开发环境 host-only，localhost 各端口共享） */
function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {}),
    maxAge: 7 * 24 * 60 * 60 * 1000, // 与 JWT 过期一致（7 天）
  };
}

const sessionController = {
  /** 创建会话：前端在 Logto 登录回调后调用 */
  async create(req, res, next) {
    try {
      if (!isLogtoEnabled()) {
        return fail(res, '服务端未启用 Logto 登录', 404, 404);
      }
      const { idToken } = req.body || {};
      if (!idToken) {
        return fail(res, '缺少 idToken', 400, 400);
      }
      const payload = await verifyLogtoToken(idToken, getAppIds());
      const { user } = await findOrCreateLogtoUser(payload);
      if (!user) {
        return fail(res, '该 Logto 账号尚未绑定用户，请联系管理员', 403, 403);
      }
      if (user.status !== 'active') {
        return fail(res, '账号已被禁用，请联系管理员', 403, 403);
      }

      const token = issueToken(user);
      res.cookie(config.SESSION_COOKIE_NAME, token, sessionCookieOptions());
      success(res, {
        authenticated: true,
        user: { id: user.id, username: user.username, displayName: user.display_name, email: user.email },
      }, '会话已创建');
    } catch (err) {
      if (['ERR_JWT_EXPIRED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_INVALID'].includes(err.code)) {
        return fail(res, 'Logto 令牌无效或已过期', 401, 401);
      }
      next(err);
    }
  },

  /** 查询会话：前端启动时调用，检测是否已有共享登录态 */
  async get(req, res, next) {
    try {
      const token = req.cookies ? req.cookies[config.SESSION_COOKIE_NAME] : null;
      if (!token) {
        return success(res, { authenticated: false });
      }
      let decoded;
      try {
        decoded = jwt.verify(token, config.JWT_SECRET);
      } catch {
        res.clearCookie(config.SESSION_COOKIE_NAME, sessionCookieOptions());
        return success(res, { authenticated: false });
      }
      const { rows } = await pool.query(
        'SELECT id, username, display_name, email, is_super_admin, role_id, status FROM users WHERE id = $1',
        [decoded.id]
      );
      const user = rows[0];
      if (!user || user.status !== 'active') {
        res.clearCookie(config.SESSION_COOKIE_NAME, sessionCookieOptions());
        return success(res, { authenticated: false });
      }
      success(res, {
        authenticated: true,
        user: { id: user.id, username: user.username, displayName: user.display_name, email: user.email },
      });
    } catch (err) {
      next(err);
    }
  },

  /** 销毁会话（退出登录） */
  async destroy(req, res) {
    res.clearCookie(config.SESSION_COOKIE_NAME, sessionCookieOptions());
    success(res, { authenticated: false }, '会话已清除');
  },

  /**
   * 修改个人资料（昵称）：更新共享会话用户的显示名
   * 前端各站点的导航栏与评论昵称均以此字段为准
   */
  async updateProfile(req, res, next) {
    try {
      const { displayName } = req.body || {};
      if (displayName === undefined) {
        return fail(res, '没有需要更新的字段', 400, 400);
      }
      const name = String(displayName).trim();
      if (name.length > 50) {
        return fail(res, '昵称长度不能超过 50 个字符', 400, 400);
      }
      const { rows } = await pool.query(
        `UPDATE users SET display_name = $1, updated_at = NOW() WHERE id = $2
         RETURNING id, username, display_name, email`,
        [name || null, req.user.id]
      );
      if (rows.length === 0) {
        return fail(res, '用户不存在', 404, 404);
      }
      const user = rows[0];
      success(res, {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        email: user.email,
      }, '昵称已更新');
    } catch (err) {
      next(err);
    }
  },
};

module.exports = sessionController;
