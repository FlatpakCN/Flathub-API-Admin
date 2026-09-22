/**
 * 管理员后台 API 路由
 * 应用管理、系统配置、用户管理
 * （数据同步已移至 CNB 流水线，仅保留同步日志只读查询）
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const authMiddleware = require('../middleware/auth');
const adminCtrl = require('../controllers/adminController');
const authCtrl = require('../controllers/authController');
const userCtrl = require('../controllers/userController');
const backupCtrl = require('../controllers/backupController');
const commentCtrl = require('../controllers/commentController');
const sensitiveWordCtrl = require('../controllers/sensitiveWordController');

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
router.post('/auth/login', authCtrl.login);

// Logto（OIDC）登录：前端传 Logto 签发的 idToken/accessToken，后端校验并换取后台 JWT
router.post('/auth/logto', authCtrl.logtoLogin);
// Logto 配置发现（供前端初始化 SDK 使用；未启用时 enabled=false）
router.get('/auth/logto/config', (req, res) => {
  const { isLogtoEnabled } = require('../middleware/logtoAuth');
  const config = require('../config');
  res.json({
    code: 0,
    data: {
      enabled: isLogtoEnabled(),
      endpoint: isLogtoEnabled() ? config.LOGTO_ENDPOINT : '',
      appId: isLogtoEnabled() ? config.LOGTO_APP_ID : '',
      resource: isLogtoEnabled() ? config.LOGTO_API_RESOURCE : '',
    },
  });
});

// ========== 以下所有路由均需认证 ==========
router.use(authMiddleware);

router.get('/auth/me', authCtrl.me);
router.put('/auth/password', authCtrl.changePassword);
router.put('/auth/profile', authCtrl.updateProfile);
router.post('/auth/logto/bind', authCtrl.logtoBind);
router.post('/auth/logto/unbind', authCtrl.logtoUnbind);

// ========== 仪表盘 ==========
router.get('/dashboard/stats', adminCtrl.dashboardStats);

// ========== 应用管理 ==========
router.get('/apps', adminCtrl.listApps);
router.get('/app/:app_id', adminCtrl.getApp);
router.put('/app/:app_id/localize', adminCtrl.localizeApp);
router.post('/app/:app_id/reset', adminCtrl.resetApp);
router.post('/apps/batch-reset', adminCtrl.batchResetApps);
router.post('/apps/batch-toggle-hidden', adminCtrl.batchToggleHidden);

// ========== 图片上传 / 删除 ==========
router.post('/app/:app_id/upload-logo', upload.single('logo'), adminCtrl.uploadLogo);
router.post('/app/:app_id/upload-screenshot', upload.single('screenshot'), adminCtrl.uploadScreenshot);
router.delete('/app/:app_id/screenshot', adminCtrl.deleteCustomScreenshot);

// ========== 缓存数据查询 ==========
router.get('/cache/:key', adminCtrl.getApiCache);

// ========== 元数据本地化 ==========
router.put('/meta/localized', adminCtrl.updateMetaLocalized);
router.delete('/meta/localized', adminCtrl.deleteMetaLocalized);
router.get('/meta/associated-apps', adminCtrl.getMetaAssociatedApps);

// ========== 收藏集本地化 ==========
router.get('/collection/localized', adminCtrl.getCollectionLocalized);
router.put('/collection/localized', adminCtrl.updateCollectionLocalized);

// ========== 精选应用本地化 ==========
router.get('/app-picks/localized', adminCtrl.getAppPicksLocalized);
router.put('/app-picks/localized', adminCtrl.updateAppPicksLocalized);

// ========== 同步日志（只读；同步本身由 CNB 流水线执行） ==========
router.get('/sync/logs', adminCtrl.getSyncLogs);

// ========== 用户管理 ==========
router.get('/users', userCtrl.listUsers);
router.post('/users', userCtrl.createUser);
router.get('/users/:id', userCtrl.getUser);
router.put('/users/:id', userCtrl.updateUser);
router.delete('/users/:id', userCtrl.deleteUser);
router.post('/users/:id/unbind-logto', userCtrl.unbindLogto);

// ========== 评论管理 ==========
router.get('/comments', commentCtrl.adminList);
router.put('/comments/:id/status', commentCtrl.adminSetStatus);
router.put('/comments/:id/pin', commentCtrl.adminSetPin);
router.delete('/comments/:id', commentCtrl.adminDelete);

// ========== 敏感词管理（评论内容过滤） ==========
router.get('/sensitive-words/stats', sensitiveWordCtrl.stats);
router.post('/sensitive-words/clear', sensitiveWordCtrl.clearAll);
router.post('/sensitive-words/import', sensitiveWordCtrl.importPreset);
router.post('/sensitive-words/test', sensitiveWordCtrl.test);
router.get('/sensitive-words', sensitiveWordCtrl.list);
router.post('/sensitive-words', sensitiveWordCtrl.create);
router.put('/sensitive-words/:id', sensitiveWordCtrl.update);
router.delete('/sensitive-words/:id', sensitiveWordCtrl.remove);

// ========== 角色管理 ==========
router.get('/roles', userCtrl.listRoles);
router.post('/roles', userCtrl.createRole);
router.put('/roles/:id', userCtrl.updateRole);
router.delete('/roles/:id', userCtrl.deleteRole);
router.get('/roles/:roleId/permissions', userCtrl.getRolePermissions);
router.put('/roles/permissions', userCtrl.updateRolePermissions);

// ========== 权限管理 ==========
router.get('/permissions', userCtrl.listPermissions);

// ========== 操作日志 ==========
router.get('/operation-logs', userCtrl.listOperationLogs);

// ========== 操作管理 ==========
router.get('/operations', userCtrl.listOperations);
router.post('/operations', userCtrl.createOperation);
router.put('/operations/:id', userCtrl.updateOperation);
router.delete('/operations/:id', userCtrl.deleteOperation);

// ========== 数据备份与恢复 ==========
router.post('/backup/create', backupCtrl.createBackupTask);
router.get('/backup/list', backupCtrl.listBackups);
router.get('/backup/download/:filename', backupCtrl.downloadBackup);
router.post('/backup/restore', backupCtrl.createRestoreTask);
router.delete('/backup/:filename', backupCtrl.deleteBackup);

// ========== 异步备份任务管理 ==========
router.post('/backup/task', backupCtrl.createBackupTask);
router.post('/backup/restore-task', backupCtrl.createRestoreTask);
router.get('/backup/tasks', backupCtrl.listBackupTasks);
router.get('/backup/task/:id', backupCtrl.getBackupTask);
router.delete('/backup/task/:id', backupCtrl.deleteBackupTask);

// ========== 备份上传配置（使用磁盘存储，因为后续需要文件路径解压校验） ==========
const backupDir = path.resolve(__dirname, '../../backups');
const backupStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, backupDir);
  },
  filename: (req, file, cb) => {
    cb(null, '.upload_tmp_' + Date.now() + '.tar.gz');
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

router.post('/backup/upload', backupUpload.single('backup'), backupCtrl.uploadBackup);

// ========== AI 翻译 ==========
router.post('/app/:appId/ai-translate', adminCtrl.aiTranslate);
router.post('/apps/batch-ai-translate', adminCtrl.batchAiTranslate);
router.post('/apps/ai-translate-all', adminCtrl.startAllAiTranslate);
router.get('/apps/ai-translate-status/:jobId', adminCtrl.getAiTranslateStatus);
router.post('/apps/ai-translate-cancel', adminCtrl.cancelAiTranslate);

// ========== 系统配置 ==========
router.get('/system/config', adminCtrl.getSystemConfig);
router.put('/system/config', adminCtrl.updateSystemConfig);
router.post('/system/test-cos', adminCtrl.testCosConnection);

module.exports = router;
