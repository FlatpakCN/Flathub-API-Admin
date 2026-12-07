const auth = require('../services/jumbotronAuth');
const { success, fail } = require('../utils/response');

const headers = (res) => res.set('Referrer-Policy', 'no-referrer');

module.exports = {
  async start(req, res, next) {
    headers(res);
    if (!auth.configured()) return fail(res, '登录服务未配置', 503, 503);
    try {
      const { browser, url } = await auth.beginLogin(req.query.returnTo, req.cookies[auth.loginCookie]);
      res.cookie(auth.loginCookie, browser, { ...auth.cookieOptions, maxAge: 10 * 60_000 });
      return res.redirect(303, url.href);
    } catch (error) {
      return next(error);
    }
  },

  async callback(req, res) {
    headers(res);
    const browser = req.cookies[auth.loginCookie];
    res.clearCookie(auth.loginCookie, auth.cookieOptions);
    try {
      const query = new URL(req.originalUrl, 'https://local.invalid').search;
      const result = await auth.completeLogin(query, browser, req.cookies[auth.sessionCookie]);
      if (result) {
        res.cookie(auth.sessionCookie, result.session, { ...auth.cookieOptions, maxAge: 12 * 60 * 60_000 });
        return res.redirect(303, new URL(result.path, auth.webOrigin).href);
      }
    } catch (error) {
      console.warn('[Jumbotron Auth] callback failed:', error.code || error.name);
    }
    return res.redirect(303, new URL('/me?auth_error=1', auth.webOrigin).href);
  },

  async get(req, res, next) {
    try {
      const loginAvailable = auth.configured();
      const user = await auth.loadWebSession(req.cookies[auth.sessionCookie]);
      if (!user) return success(res, { authenticated: false, loginAvailable });
      return success(res, {
        authenticated: true,
        loginAvailable,
        user: { id: user.id, username: user.username, displayName: user.display_name, avatar: user.avatar || null },
      });
    } catch (error) {
      return next(error);
    }
  },

  async destroy(req, res, next) {
    if (!auth.allowedSource(req)) return fail(res, '请求来源无效', 403, 403);
    try {
      await auth.deleteWebSession(req.cookies[auth.sessionCookie]);
      res.clearCookie(auth.sessionCookie, auth.cookieOptions);
      return success(res, { authenticated: false });
    } catch (error) {
      return next(error);
    }
  },
};
