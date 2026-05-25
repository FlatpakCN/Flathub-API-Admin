/**
 * 对外公共 API 路由
 * 镜像加速 Flathub 原生接口
 * GET /api/v2/appstream          - 应用 ID 列表
 * GET /api/v2/appstream/:app_id  - 应用详情
 * GET /api/v2/search             - 搜索应用（多条件筛选）
 * GET /api/v2/collection/:type   - 收藏集数据
 * GET /api/v2/app-picks/:type    - App Picks（day / week）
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

// 收藏集缓存
router.get('/collection/:type', publicCtrl.getCollection);

// App Picks
router.get('/app-picks/:type', publicCtrl.getAppPick);

module.exports = router;
