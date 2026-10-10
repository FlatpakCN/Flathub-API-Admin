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
 * GET    /api/v2/app-collections                 - 应用集专区（首页；公开，仅非空应用集；?keyword= 按名称/说明搜索）
 * GET    /api/v2/app-collections/hot|trending    - 热门/飙升应用排行（本站访问统计）
 * GET    /api/v2/user/collections                - 我的应用集列表（含成员数；?contains=appId 附带包含标记）
 * POST   /api/v2/user/collections                - 创建应用集（名称可重复，id 服务端生成）
 * PATCH  /api/v2/user/collections/:id            - 更新应用集信息（name / description 至少一项）
 * DELETE /api/v2/user/collections/:id            - 删除应用集（成员级联清理）
 * GET    /api/v2/user/collections/:id/apps       - 应用集内应用（开放读取：可分享链接；
 *                                                  登录后附带 isOwner / isFavorited / 作者信息）
 * POST   /api/v2/user/collections/:id/apps       - 添加应用（仅作者，body: { appId }）
 * DELETE /api/v2/user/collections/:id/apps/:appId - 移除应用（仅作者）
 * GET    /api/v2/user/favorites                  - 我的账户收藏（?type=app|collection，含展示信息）
 * POST   /api/v2/user/favorites                  - 收藏应用 / 收藏集（body: { type, id }，幂等）
 * DELETE /api/v2/user/favorites/:type/:id        - 取消收藏
 */
const express = require('express');
const router = express.Router();
const builderCtrl = require('../controllers/builderController');
const publicCtrl = require('../controllers/publicController');
const sessionCtrl = require('../controllers/sessionController');
const commentCtrl = require('../controllers/commentController');
const notificationCtrl = require('../controllers/notificationController');
const userCollectionCtrl = require('../controllers/userCollectionController');
const userFavoriteCtrl = require('../controllers/userFavoriteController');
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

// 应用集专区（首页右侧栏；公开，仅非空应用集）
router.get('/app-collections',
  rateLimit(60 * 1000, 60),
  userCollectionCtrl.listPublic
);

// 热门 / 飙升应用排行（本站访问统计；公开，替代原 Flathub 收藏集数据源）
router.get('/app-collections/hot',
  rateLimit(60 * 1000, 60),
  publicCtrl.getRankedApps
);
router.get('/app-collections/trending',
  rateLimit(60 * 1000, 60),
  publicCtrl.getRankedApps
);

// 包含某应用的应用集（应用详情页"相关应用集"；公开，按访问量取前 6）
router.get('/app-collections/for-app/:appId',
  rateLimit(60 * 1000, 60),
  userCollectionCtrl.listForApp
);

// 我的应用集（全部需登录；创建 / 添加应用有防刷限流）
router.get('/user/collections',
  optionalUser,
  requireUser,
  userCollectionCtrl.listMine
);
router.post('/user/collections',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 10, (req) => `uc1m:u${req.user?.id ?? req.ip}`),
  userCollectionCtrl.create
);
router.patch('/user/collections/:id',
  optionalUser,
  requireUser,
  userCollectionCtrl.update
);
router.delete('/user/collections/:id',
  optionalUser,
  requireUser,
  userCollectionCtrl.remove
);
router.get('/user/collections/:id/apps',
  optionalUser,
  userCollectionCtrl.listApps
);
router.post('/user/collections/:id/apps',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 30, (req) => `uca1m:u${req.user?.id ?? req.ip}`),
  userCollectionCtrl.addApp
);
router.delete('/user/collections/:id/apps/:appId',
  optionalUser,
  requireUser,
  userCollectionCtrl.removeApp
);

// 账户收藏（收藏应用 / 收藏别人的收藏集；全部需登录，收藏有防刷限流）
router.get('/user/favorites',
  optionalUser,
  requireUser,
  userFavoriteCtrl.list
);
router.post('/user/favorites',
  optionalUser,
  requireUser,
  rateLimit(60 * 1000, 30, (req) => `uf1m:u${req.user?.id ?? req.ip}`),
  userFavoriteCtrl.add
);
router.delete('/user/favorites/:type/:id',
  optionalUser,
  requireUser,
  userFavoriteCtrl.remove
);

// 我的评论（分页，附目标类型与名称）
router.get('/user/comments',
  optionalUser,
  requireUser,
  commentCtrl.listMine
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

// ========== 应用构建公开接口（apps.flatpak.cn 前台消费）==========
// 这两个接口每个请求都要读 COS + 同步执行 git 操作（阻塞事件循环），必须限流防滥用
router.get('/builder/apps', rateLimit(60 * 1000, 30), builderCtrl.publicList);
router.get('/builder/flatpakref/:app_id', rateLimit(60 * 1000, 60), builderCtrl.publicFlatpakref);

module.exports = router;
