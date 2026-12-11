/**
 * Flathub 官方 API v2 兼容路由
 *
 * 挂载前缀：/api/v2/flathub
 * 目标：不改变站内 /api/v2 的 { code, message, data } 契约，
 *       为需要直接对接 Flathub v2 的客户端提供官方结构的只读接口。
 *
 * 与站内接口的差异：
 * - 不做统一包裹，直接返回官方 JSON 结构
 * - 分页参数 page / per_page / hits_per_page
 * - locale 参数按官方语义返回中文或英文
 */
const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/flathubCompatController');
const { publicRawCache } = require('../middleware/publicCache');

// 应用列表 / 详情 / 搜索
router.get('/appstream', publicRawCache(60 * 1000), ctrl.listAppstream);
router.get('/appstream/:app_id', publicRawCache(60 * 1000), ctrl.getAppstream);
router.post('/search', ctrl.search);

// 应用摘要与运行时信息
router.get('/summary/:app_id', publicRawCache(60 * 1000), ctrl.getSummary);
router.get('/runtimes', publicRawCache(5 * 60 * 1000, 120), ctrl.getRuntimes);
router.get('/platforms', publicRawCache(5 * 60 * 1000, 120), ctrl.getPlatforms);
router.get('/addon/:app_id', publicRawCache(60 * 1000), ctrl.getAddons);
router.get('/is-fullscreen-app/:app_id', publicRawCache(60 * 1000), ctrl.getIsFullscreen);

// 停止维护信息
router.get('/eol/rebase', publicRawCache(5 * 60 * 1000, 120), ctrl.getEolRebaseAll);
router.get('/eol/rebase/:app_id', publicRawCache(5 * 60 * 1000, 120), ctrl.getEolRebase);
router.get('/eol/message', publicRawCache(5 * 60 * 1000, 120), ctrl.getEolMessageAll);
router.get('/eol/message/:app_id', publicRawCache(5 * 60 * 1000, 120), ctrl.getEolMessage);

// 分类
router.get('/collection/category', publicRawCache(5 * 60 * 1000, 120), ctrl.getCategories);
router.get('/collection/category/:category/subcategories', publicRawCache(60 * 1000), ctrl.getCategoryApps);
router.get('/collection/category/:category', publicRawCache(60 * 1000), ctrl.getCategoryApps);

// 收藏集
router.get('/collection/popular', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('popular'));
router.get('/collection/trending', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('trending'));
router.get('/collection/recently-added', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('recently-added'));
router.get('/collection/recently-updated', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('recently-updated'));
router.get('/collection/mobile', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('mobile'));
router.get('/collection/verified', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('verified'));
router.get('/collection/favorites', publicRawCache(60 * 1000), ctrl.makeCollectionHandler('favorites'));

// 开发者 / 关键词
router.get('/collection/developer', publicRawCache(5 * 60 * 1000, 120), ctrl.getDevelopers);
router.get('/collection/developer/:developer', publicRawCache(60 * 1000), ctrl.getDeveloperApps);
router.get('/collection/keywords', publicRawCache(5 * 60 * 1000, 120), ctrl.getKeywords);
router.get('/collection/keyword', publicRawCache(60 * 1000), ctrl.getKeywordApps);

// App Picks（与官方一致：带日期路径；额外保留不带日期的当前值路径）
router.get('/app-picks/app-of-the-day', publicRawCache(60 * 1000), ctrl.getAppOfDay);
router.get('/app-picks/app-of-the-day/:date', publicRawCache(5 * 60 * 1000, 120), ctrl.getAppOfDay);
router.get('/app-picks/apps-of-the-week', publicRawCache(60 * 1000), ctrl.getAppsOfWeek);
router.get('/app-picks/apps-of-the-week/:date', publicRawCache(5 * 60 * 1000, 120), ctrl.getAppsOfWeek);

module.exports = router;
