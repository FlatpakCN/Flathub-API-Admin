/**
 * 管理员后台 API 路由
 * 应用管理、同步管理、系统配置、用户管理
 */
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const authMiddleware = require('../middleware/auth');
const adminCtrl = require('../controllers/adminController');
const syncCtrl = require('../controllers/syncController');
const authCtrl = require('../controllers/authController');
const userCtrl = require('../controllers/userController');
const backupCtrl = require('../controllers/backupController');

// ========== 文件上传配置 ==========
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const appId = req.params.app_id;
    const type = file.fieldname === 'logo' ? 'logo' : 'custom';
    const dir = path.resolve(__dirname, `../../uploads/apps/${appId}/${type}`);
    require('fs').mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png';
    const prefix = file.fieldname === 'logo' ? 'icon' : `custom_${Date.now()}`;
    cb(null, `${prefix}${ext}`);
  },
});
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

// ========== 以下所有路由均需认证 ==========
router.use(authMiddleware);

router.get('/auth/me', authCtrl.me);
router.put('/auth/password', authCtrl.changePassword);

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

// ========== 同步管理 ==========
router.post('/sync/trigger', syncCtrl.triggerSync);
router.post('/sync/trigger-incremental', syncCtrl.triggerIncrementalSync);
router.post('/sync/abort', syncCtrl.abortSyncHandler);
router.get('/sync/logs', syncCtrl.getSyncLogs);
router.get('/sync/config', syncCtrl.getSyncConfig);
router.put('/sync/config', syncCtrl.updateSyncConfig);
router.get('/sync/status', syncCtrl.getSyncRunningStatus);

// ========== 用户管理 ==========
router.get('/users', userCtrl.listUsers);
router.post('/users', userCtrl.createUser);
router.get('/users/:id', userCtrl.getUser);
router.put('/users/:id', userCtrl.updateUser);
router.delete('/users/:id', userCtrl.deleteUser);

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

module.exports = router;
