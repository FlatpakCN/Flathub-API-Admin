/**
 * 对外公共 API 路由
 * 镜像加速 Flathub 原生接口
 * GET /api/v2/appstream          - 应用 ID 列表
 * GET /api/v2/appstream/:app_id  - 应用详情
 * GET /api/v2/search             - 搜索应用（多条件筛选）
 * GET /api/v2/collection/category           - 分类列表
 * GET /api/v2/collection/category/:category  - 分类下应用
 * GET /api/v2/collection/:type              - 收藏集数据
 * GET /api/v2/app-picks/app-of-the-day[/:date]    - 每日精选
 * GET /api/v2/app-picks/apps-of-the-week[/:date]  - 每周精选
 * GET /api/v2/app-picks/app-of-the-week[/:date]   - 每周精选（别名）
 * POST   /api/v2/auth/session - 跨站会话：用 Logto idToken 换取父域 Cookie
 * GET    /api/v2/auth/session - 跨站会话：查询当前登录用户
 * DELETE /api/v2/auth/session - 跨站会话：退出登录
 * POST   /api/v2/auth/avatar  - 上传头像（dataURL 转存 COS）
 * PUT    /api/v2/auth/profile - 修改姓名/头像（同步 Jumbotron Account API）
 * GET    /api/v2/notifications              - 通知列表（回复 / @提及，含未读数）
 * GET    /api/v2/notifications/unread-count - 通知未读数
 * POST   /api/v2/notifications/read         - 通知标记已读
 */
const express = require('express');
const router = express.Router();
const publicCtrl = require('../controllers/publicController');
const sessionCtrl = require('../controllers/sessionController');
const commentCtrl = require('../controllers/commentController');
const notificationCtrl = require('../controllers/notificationController');
const { optionalUser, requireUser } = require('../middleware/sessionAuth');
const { rateLimit } = require('../middleware/rateLimit');

// 跨站会话（基于父域 Cookie 的登录态共享）
router.post('/auth/session', sessionCtrl.create);
router.get('/auth/session', sessionCtrl.get);
router.delete('/auth/session', sessionCtrl.destroy);

// 头像上传（dataURL 转存 COS；防刷限流：每用户每分钟最多 10 次）
router.post('/auth/avatar',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 10, (req) => `av1m:u${req.user?.id ?? req.ip}`),
  sessionCtrl.uploadAvatar
);

// 个人资料修改（姓名/头像，同步 Jumbotron Account API；防刷限流：每用户每分钟最多 5 次）
router.put('/auth/profile',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 5, (req) => `p1m:u${req.user?.id ?? req.ip}`),
  sessionCtrl.updateProfile
);

// 评论系统（游客只读；发表需登录，支持会话 Cookie 或 Bearer 鉴权）
// 防刷限流：同一用户每分钟最多 5 条、每小时最多 20 条（未登录按 IP 计数，随后被 401）
router.get('/comments',
  rateLimit(60 * 1000, 60),
  commentCtrl.listPublic
);
router.post('/comments',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 5, (req) => `c1m:u${req.user?.id ?? req.ip}`),
  rateLimit(60 * 60 * 1000, 20, (req) => `c1h:u${req.user?.id ?? req.ip}`),
  commentCtrl.createPublic
);

// 通知中心（回复 / @提及；游客返回空列表 / 0，标记已读需登录）
router.get('/notifications', optionalUser, notificationCtrl.list);
router.get('/notifications/unread-count', optionalUser, notificationCtrl.unreadCount);
router.post('/notifications/read',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 30, (req) => `nr1m:u${req.user?.id ?? req.ip}`),
  notificationCtrl.markRead
);

// 应用搜索
router.get('/search', publicCtrl.searchApps);

// 应用列表
router.get('/appstream', publicCtrl.listApps);

// 应用详情
router.get('/appstream/:app_id', publicCtrl.getAppDetail);

// 分类列表（必须在 collection/:type 之前）
router.get('/collection/category', publicCtrl.getCategoryList);
router.get('/collection/category/:category', publicCtrl.getCategoryApps);

// 收藏集缓存
router.get('/collection/:type', publicCtrl.getCollection);

// App Picks（兼容 Flathub 原生路径，可选日期参数）
router.get('/app-picks/app-of-the-day', publicCtrl.getAppOfDay);
router.get('/app-picks/app-of-the-day/:date', publicCtrl.getAppOfDay);
router.get('/app-picks/apps-of-the-week', publicCtrl.getAppsOfWeek);
router.get('/app-picks/apps-of-the-week/:date', publicCtrl.getAppsOfWeek);
router.get('/app-picks/app-of-the-week', publicCtrl.getAppsOfWeek);
router.get('/app-picks/app-of-the-week/:date', publicCtrl.getAppsOfWeek);

module.exports = router;
