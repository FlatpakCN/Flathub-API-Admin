/**
 * 管理员后台 API 路由
 * 应用管理、系统配置、用户管理
 * （数据同步已移至 CNB 流水线，仅保留同步日志只读查询）
 *
 * 权限模型：authMiddleware 校验登录身份后，各路由再用 requirePermission(code)
 * 校验角色权限（超管放行）。个人自助接口（me/password/profile）无需权限码。
 */
const fs = require('fs');
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const authMiddleware = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const { rateLimit } = require('../middleware/rateLimit');
const { AppError } = require('../utils/errorHandler');
const adminCtrl = require('../controllers/adminController');
const downloadStatsCtrl = require('../controllers/downloadStatsController');
const authCtrl = require('../controllers/authController');
const userCtrl = require('../controllers/userController');
const jumbotronCtrl = require('../controllers/jumbotronController');
const backupCtrl = require('../controllers/backupController');
const commentCtrl = require('../controllers/commentController');
const sensitiveWordCtrl = require('../controllers/sensitiveWordController');
const userCollectionCtrl = require('../controllers/userCollectionController');

// ========== 文件上传配置（内存模式 → COS） ==========
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  },
});

// ========== 认证（无需中间件） ==========
// 登录接口防暴力破解：按「用户名 + 客户端 IP」双维度限流，15 分钟最多 20 次。
// 不能直接信任 X-Forwarded-For 头（客户端可伪造绕过）；req.ip 由 trust proxy 配置解析。
router.post('/auth/login',
  rateLimit(15 * 60 * 1000, 20, (req) => `login:${String(req.body?.username || '').toLowerCase()}@${req.ip || 'unknown'}`),
  authCtrl.login
);

// 以下接口需要后台登录。
router.use(authMiddleware);

// ----- 个人自助（仅需登录，无需权限码） -----
router.get('/auth/me', authCtrl.me);
router.put('/auth/password', authCtrl.changePassword);
router.put('/auth/profile', authCtrl.updateProfile);

// ========== 仪表盘 ==========
router.get('/dashboard/stats', requirePermission('dashboard:view'), adminCtrl.dashboardStats);
router.get('/downloads/summary', requirePermission('dashboard:view'), downloadStatsCtrl.getSummary);
router.get('/downloads/details', requirePermission('dashboard:view'), downloadStatsCtrl.getDetails);

// ========== 应用管理 ==========
router.get('/apps', requirePermission('app:list'), adminCtrl.listApps);
router.get('/app/:app_id', requirePermission('app:list'), adminCtrl.getApp);
router.put('/app/:app_id/localize', requirePermission('app:localize'), adminCtrl.localizeApp);
router.post('/app/:app_id/reset', requirePermission('app:localize'), adminCtrl.resetApp);
router.post('/apps/batch-reset', requirePermission('app:manage'), adminCtrl.batchResetApps);
router.post('/apps/batch-toggle-hidden', requirePermission('app:manage'), adminCtrl.batchToggleHidden);
router.post('/apps/batch-toggle-recommended', requirePermission('app:manage'), adminCtrl.batchToggleRecommended);

// ========== 图片上传 / 删除 ==========
router.post('/app/:app_id/upload-logo', requirePermission('app:localize'), upload.single('logo'), adminCtrl.uploadLogo);
router.post('/app/:app_id/upload-screenshot', requirePermission('app:localize'), upload.single('screenshot'), adminCtrl.uploadScreenshot);
router.delete('/app/:app_id/screenshot', requirePermission('app:localize'), adminCtrl.deleteCustomScreenshot);

// ========== 缓存数据查询 ==========
router.get('/cache/:key', requirePermission('app:list'), adminCtrl.getApiCache);

// ========== 元数据本地化 ==========
router.put('/meta/localized', requirePermission('app:localize'), adminCtrl.updateMetaLocalized);
router.delete('/meta/localized', requirePermission('app:localize'), adminCtrl.deleteMetaLocalized);
router.get('/meta/associated-apps', requirePermission('app:list'), adminCtrl.getMetaAssociatedApps);

// ========== 收藏集本地化 ==========
router.get('/collection/localized', requirePermission('collection:view'), adminCtrl.getCollectionLocalized);
router.put('/collection/localized', requirePermission('collection:edit'), adminCtrl.updateCollectionLocalized);

// ========== 用户应用集管理 ==========
router.get('/user-collections', requirePermission('collection:view'), userCollectionCtrl.adminList);
router.post('/user-collections', requirePermission('collection:edit'), userCollectionCtrl.adminCreate);
router.patch('/user-collections/:id', requirePermission('collection:edit'), userCollectionCtrl.adminUpdate);
router.get('/user-collections/:id/apps', requirePermission('collection:view'), userCollectionCtrl.adminListApps);
router.post('/user-collections/:id/apps', requirePermission('collection:edit'), userCollectionCtrl.adminAddApps);
router.post('/user-collections/:id/apps/remove', requirePermission('collection:edit'), userCollectionCtrl.adminRemoveApps);
router.delete('/user-collections/:id', requirePermission('collection:edit'), userCollectionCtrl.adminDelete);

// ========== 精选应用本地化 ==========
router.get('/app-picks/localized', requirePermission('apppicks:view'), adminCtrl.getAppPicksLocalized);
router.put('/app-picks/localized', requirePermission('apppicks:edit'), adminCtrl.updateAppPicksLocalized);

// ========== 同步日志（只读；同步本身由 CNB 流水线执行） ==========
router.get('/sync/logs', requirePermission('sync:view'), adminCtrl.getSyncLogs);

// ========== 用户管理 ==========
router.get('/users', requirePermission('user:list'), userCtrl.listUsers);
router.post('/users', requirePermission('user:create'), userCtrl.createUser);
router.get('/users/:id', requirePermission('user:list'), userCtrl.getUser);
router.put('/users/:id', requirePermission('user:edit'), userCtrl.updateUser);
router.delete('/users/:id', requirePermission('user:delete'), userCtrl.deleteUser);

// ========== Jumbotron 账号匹配绑定（按用户名/邮箱，先预览后写库） ==========
router.get('/jumbotron/match', requirePermission('user:edit'), jumbotronCtrl.matchInfo);
router.post('/jumbotron/match', requirePermission('user:edit'), jumbotronCtrl.match);

// ========== 评论管理 ==========
router.get('/comments', requirePermission('comment:list'), commentCtrl.adminList);
router.put('/comments/:id/status', requirePermission('comment:manage'), commentCtrl.adminSetStatus);
router.put('/comments/:id/pin', requirePermission('comment:manage'), commentCtrl.adminSetPin);
router.delete('/comments/:id', requirePermission('comment:manage'), commentCtrl.adminDelete);

// ========== 敏感词管理（评论内容过滤） ==========
router.get('/sensitive-words/stats', requirePermission('comment:list'), sensitiveWordCtrl.stats);
router.post('/sensitive-words/clear', requirePermission('comment:manage'), sensitiveWordCtrl.clearAll);
router.post('/sensitive-words/import', requirePermission('comment:manage'), sensitiveWordCtrl.importPreset);
router.post('/sensitive-words/test', requirePermission('comment:list'), sensitiveWordCtrl.test);
router.get('/sensitive-words', requirePermission('comment:list'), sensitiveWordCtrl.list);
router.post('/sensitive-words', requirePermission('comment:manage'), sensitiveWordCtrl.create);
router.put('/sensitive-words/:id', requirePermission('comment:manage'), sensitiveWordCtrl.update);
router.delete('/sensitive-words/:id', requirePermission('comment:manage'), sensitiveWordCtrl.remove);

// ========== 角色管理 ==========
router.get('/roles', requirePermission('role:list'), userCtrl.listRoles);
router.post('/roles', requirePermission('role:create'), userCtrl.createRole);
router.put('/roles/:id', requirePermission('role:edit'), userCtrl.updateRole);
router.delete('/roles/:id', requirePermission('role:delete'), userCtrl.deleteRole);
router.get('/roles/:roleId/permissions', requirePermission('role:list'), userCtrl.getRolePermissions);
router.put('/roles/permissions', requirePermission('permission:assign'), userCtrl.updateRolePermissions);

// ========== 权限管理 ==========
router.get('/permissions', requirePermission('permission:list'), userCtrl.listPermissions);

// ========== 操作日志 ==========
router.get('/operation-logs', requirePermission('log:view'), userCtrl.listOperationLogs);

// ========== 操作管理 ==========
router.get('/operations', requirePermission('operation:list'), userCtrl.listOperations);
router.post('/operations', requirePermission('operation:manage'), userCtrl.createOperation);
router.put('/operations/:id', requirePermission('operation:manage'), userCtrl.updateOperation);
router.delete('/operations/:id', requirePermission('operation:manage'), userCtrl.deleteOperation);

// ========== 数据备份与恢复 ==========
router.post('/backup/create', requirePermission('backup:manage'), backupCtrl.createBackupTask);
router.get('/backup/list', requirePermission('backup:manage'), backupCtrl.listBackups);
router.get('/backup/download/:filename', requirePermission('backup:manage'), backupCtrl.downloadBackup);
router.post('/backup/restore', requirePermission('backup:manage'), backupCtrl.createRestoreTask);
router.delete('/backup/:filename', requirePermission('backup:manage'), backupCtrl.deleteBackup);

// ========== 异步备份任务管理 ==========
router.post('/backup/task', requirePermission('backup:manage'), backupCtrl.createBackupTask);
router.post('/backup/restore-task', requirePermission('backup:manage'), backupCtrl.createRestoreTask);
router.get('/backup/tasks', requirePermission('backup:manage'), backupCtrl.listBackupTasks);
router.get('/backup/task/:id', requirePermission('backup:manage'), backupCtrl.getBackupTask);
router.delete('/backup/task/:id', requirePermission('backup:manage'), backupCtrl.deleteBackupTask);

// ========== 备份上传配置（使用磁盘存储，因为后续需要文件路径解压校验） ==========
const backupStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, tmpdir());
  },
  filename: (req, file, cb) => {
    cb(null, 'flathub-upload-' + randomUUID() + '.tar.gz');
  },
});
const backupUpload = multer({
  storage: backupStorage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/gzip' || file.originalname.endsWith('.tar.gz')) {
      cb(null, true);
    } else {
      cb(new Error('仅支持 .tar.gz 格式的备份文件'), false);
    }
  },
});

router.post('/backup/upload', requirePermission('backup:manage'), backupUpload.single('backup'), backupCtrl.uploadBackup);

// ========== AI 翻译 ==========
router.post('/app/:appId/ai-translate', requirePermission('app:localize'), adminCtrl.aiTranslate);
router.post('/apps/batch-ai-translate', requirePermission('app:localize'), adminCtrl.batchAiTranslate);
router.post('/apps/ai-translate-all', requirePermission('app:localize'), adminCtrl.startAllAiTranslate);
router.get('/apps/ai-translate-status/:jobId', requirePermission('app:list'), adminCtrl.getAiTranslateStatus);
router.post('/apps/ai-translate-cancel', requirePermission('app:localize'), adminCtrl.cancelAiTranslate);
// 翻译任务列表/详情（翻译日志页面）
router.get('/apps/translate-jobs', requirePermission('app:list'), adminCtrl.listTranslateJobs);
router.get('/apps/translate-jobs/:jobId', requirePermission('app:list'), adminCtrl.getTranslateJobDetail);

// ========== 系统配置 ==========
router.get('/system/config', requirePermission('system:config'), adminCtrl.getSystemConfig);
router.put('/system/config', requirePermission('system:config'), adminCtrl.updateSystemConfig);
router.post('/system/test-cos', requirePermission('system:config'), adminCtrl.testCosConnection);

module.exports = router;
