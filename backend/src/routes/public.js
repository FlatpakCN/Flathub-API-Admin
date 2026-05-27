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
 */
const express = require('express');
const router = express.Router();
const publicCtrl = require('../controllers/publicController');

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
