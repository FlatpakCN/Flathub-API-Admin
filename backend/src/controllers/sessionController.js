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
 *   POST   /api/v2/auth/avatar   - 上传头像（dataURL 转存 COS）
 *   PUT    /api/v2/auth/profile  - 修改姓名/头像（转发 Jumbotron Account API）
 *
 * 姓名与头像以 Jumbotron 账号资料为事实源：登录时同步拉取，站内修改经
 * Account API 写回 Jumbotron（需控制台启用 Account API 并开放字段编辑）
 */
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const pool = require('../config/database');
const { updateAndRead } = require('../config/dbWrites');
const config = require('../config');
const { success, fail } = require('../utils/response');
const { uploadBuffer } = require('../utils/cosHelper');
const {
  isLogtoEnabled,
  getAppIds,
  verifyLogtoToken,
  findOrCreateLogtoUser,
  patchLogtoAccount,
  patchLogtoUser,
  isOwnCosAvatar,
  mirrorAvatar,
} = require('../middleware/logtoAuth');
const { issueToken } = require('./authHelpers');

/** 头像上传限制：2MB，支持 PNG/JPG/WebP/GIF */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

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
      const { idToken, accountToken } = req.body || {};
      if (!idToken) {
        return fail(res, '缺少 idToken', 400, 400);
      }
      const payload = await verifyLogtoToken(idToken, getAppIds());
      const { user } = await findOrCreateLogtoUser(payload, accountToken);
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
        user: { id: user.id, username: user.username, displayName: user.display_name, email: user.email, avatar: user.avatar || null },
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
        'SELECT id, username, display_name, email, avatar, is_super_admin, role_id, status FROM users WHERE id = $1',
        [decoded.id]
      );
      const user = rows[0];
      if (!user || user.status !== 'active') {
        res.clearCookie(config.SESSION_COOKIE_NAME, sessionCookieOptions());
        return success(res, { authenticated: false });
      }
      success(res, {
        authenticated: true,
        user: { id: user.id, username: user.username, displayName: user.display_name, email: user.email, avatar: user.avatar || null },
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
   * 上传头像（dataURL）：转存 COS 后返回地址（不写入资料，由 updateProfile 确认）
   * body: { imageData: 'data:image/png;base64,...' }
   */
  async uploadAvatar(req, res, next) {
    try {
      if (!req.user.logto_sub) {
        return fail(res, '当前账号未绑定 Jumbotron 账号，无法上传头像', 400, 400);
      }
      const m = String((req.body || {}).imageData || '').match(
        /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/
      );
      if (!m) {
        return fail(res, '仅支持 PNG/JPG/WebP/GIF 格式图片', 400, 400);
      }
      const buffer = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
      if (buffer.length === 0) {
        return fail(res, '图片内容为空', 400, 400);
      }
      if (buffer.length > MAX_AVATAR_BYTES) {
        return fail(res, '头像文件不能超过 2MB', 400, 400);
      }
      const hash = crypto.createHash('md5').update(buffer).digest('hex').slice(0, 12);
      const ext = AVATAR_MIME_EXT[m[1]];
      const url = await uploadBuffer(`avatars/${req.user.logto_sub}/${hash}.${ext}`, buffer, {
        ContentType: m[1],
      });
      success(res, { url }, '头像已上传');
    } catch (err) {
      if (/COS 配置未完成/.test(err.message || '')) {
        return fail(res, '头像存储服务未配置，请联系管理员', 502, 502);
      }
      next(err);
    }
  },

  /**
   * 修改个人资料（姓名/头像）：先同步 Jumbotron 账号，再更新本地
   * body: { displayName?, avatar?, accountToken? }
   * - accountToken 为前端 getAccessToken() 获取的 OP 不透明令牌（新版 Account API 无 resource 标识）
   * - avatar 为本站 COS 地址（uploadAvatar 返回）或 http(s) 外链（后端会转存）
   * - 优先 Account API 转发；令牌缺失或失败时回退 Management API（需配置 M2M 应用凭据）
   */
  async updateProfile(req, res, next) {
    try {
      const { displayName, avatar, accountToken } = req.body || {};
      if (displayName === undefined && avatar === undefined) {
        return fail(res, '没有需要更新的字段', 400, 400);
      }
      if (!req.user.logto_sub) {
        return fail(res, '当前账号未绑定 Jumbotron 账号', 400, 400);
      }

      const fields = {};
      if (displayName !== undefined) {
        const name = String(displayName).trim();
        if (!name) {
          return fail(res, '昵称不能为空', 400, 400);
        }
        if (name.length > 50) {
          return fail(res, '昵称长度不能超过 50 个字符', 400, 400);
        }
        fields.name = name;
      }
      let avatarUrl = null;
      if (avatar !== undefined) {
        avatarUrl = String(avatar || '').trim();
        if (!/^https?:\/\//i.test(avatarUrl)) {
          return fail(res, '头像地址无效', 400, 400);
        }
        fields.avatar = avatarUrl;
      }

      // 同步到 Jumbotron 账号（资料事实源）：
      // 优先 Account API（前端携带的 OP 不透明令牌，真实鉴权由 Jumbotron 完成）；
      // 令牌缺失或失败时回退 Management API（M2M 应用凭据）
      let updated = null;
      if (accountToken) {
        updated = await patchLogtoAccount(accountToken, fields);
      }
      if (!updated && config.LOGTO_M2M_APP_ID && config.LOGTO_M2M_APP_SECRET) {
        updated = await patchLogtoUser(req.user.logto_sub, fields);
      }
      if (!updated) {
        return fail(res, 'Jumbotron 账号资料修改失败：请确认控制台已启用 Account API 且 Name/Avatar 可编辑，或后端已配置 LOGTO_M2M_APP_ID / LOGTO_M2M_APP_SECRET', 502, 502);
      }

      // 更新本地（外链头像转存 COS）
      const sets = [];
      const params = [];
      if (fields.name !== undefined) {
        sets.push(`display_name = $${params.length + 1}`);
        params.push(fields.name);
      }
      if (avatarUrl) {
        const finalUrl = isOwnCosAvatar(avatarUrl)
          ? avatarUrl
          : (await mirrorAvatar(req.user.logto_sub, avatarUrl)) || avatarUrl;
        sets.push(`avatar = $${params.length + 1}`);
        params.push(finalUrl);
        avatarUrl = finalUrl;
      }
      let rows = [];
      if (sets.length > 0) {
        sets.push('updated_at = NOW()');
        const result = await updateAndRead('users', 'id, username, display_name, email, avatar', req.user.id,
          `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length + 1}`,
          [...params, req.user.id]
        );
        rows = result.rows;
      }
      const user = rows[0] || {};
      success(res, {
        displayName: user.display_name ?? fields.name ?? req.user.display_name,
        avatar: user.avatar ?? avatarUrl ?? req.user.avatar ?? null,
      }, '资料已更新');
    } catch (err) {
      next(err);
    }
  },
};

module.exports = sessionController;
