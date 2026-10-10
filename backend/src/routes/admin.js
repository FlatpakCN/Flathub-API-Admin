/**
 * 管理员后台 API 路由
 * 应用管理、系统配置、用户管理
 * （数据同步已移至 CNB 流水线，仅保留同步日志只读查询）
 *
 * 权限模型：authMiddleware 校验登录身份后，各路由再用 requirePermission(code)
 * 校验角色权限（超管放行）。个人自助接口（me/password/profile/logto 绑定）无需权限码。
 */
const fs = require('fs');
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const authMiddleware = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const { rateLimit } = require('../middleware/rateLimit');
const { AppError } = require('../utils/errorHandler');
const adminCtrl = require('../controllers/adminController');
const authCtrl = require('../controllers/authController');
const userCtrl = require('../controllers/userController');
const backupCtrl = require('../controllers/backupController');
const builderCtrl = require('../controllers/builderController');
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

// ----- 个人自助（仅需登录，无需权限码） -----
router.get('/auth/me', authCtrl.me);
router.put('/auth/password', authCtrl.changePassword);
router.put('/auth/profile', authCtrl.updateProfile);
router.post('/auth/logto/bind', authCtrl.logtoBind);
router.post('/auth/logto/unbind', authCtrl.logtoUnbind);

// ========== 仪表盘 ==========
router.get('/dashboard/stats', requirePermission('dashboard:view'), adminCtrl.dashboardStats);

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
router.post('/users/:id/unbind-logto', requirePermission('user:edit'), userCtrl.unbindLogto);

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

// ========== 应用构建（pkg2flatpak 流水线）==========
// 上传走磁盘存储（大包分片上传 COS），配置与镜像 COS/AI 配置完全独立（builder_config）
const builderTmp = path.resolve(__dirname, '../../uploads/builder-tmp');
fs.mkdirSync(builderTmp, { recursive: true });
const builderUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, builderTmp),
    filename: (req, file, cb) => cb(null, `builder_${Date.now()}_${Math.round(Math.random() * 1e6)}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(deb|rpm|appimage)$/i.test(file.originalname);
    // AppError 才能被 globalErrorHandler 按自定义状态码处理（普通 Error 会兜底成 500"服务器内部错误"）
    cb(ok ? null : new AppError('仅支持 .deb / .rpm / .AppImage 包文件', 400, 400), ok);
  },
});

router.get('/builder/config', authMiddleware, builderCtrl.getConfig);
router.put('/builder/config', authMiddleware, requirePermission('system:config'), builderCtrl.saveConfig);
router.post('/builder/upload', authMiddleware, requirePermission('app:manage'), builderUpload.single('package'), builderCtrl.upload);
router.get('/builder/apps', authMiddleware, requirePermission('app:list'), builderCtrl.listApps);
router.post('/builder/rebuild', authMiddleware, requirePermission('app:manage'), builderCtrl.rebuild);
router.get('/builder/logs', authMiddleware, requirePermission('log:view'), builderCtrl.getLog);
router.get('/builder/manifest', authMiddleware, requirePermission('app:list'), builderCtrl.getManifest);
router.post('/builder/sync-flatpakref', authMiddleware, requirePermission('app:manage'), builderCtrl.syncFlatpakref);
router.post('/builder/enroll', authMiddleware, requirePermission('app:manage'), builderCtrl.enroll);
router.get('/builder/app-fields', authMiddleware, requirePermission('app:list'), builderCtrl.getFields);
router.put('/builder/app-fields', authMiddleware, requirePermission('app:manage'), builderCtrl.saveFields);
const shotUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.resolve(__dirname, '../../uploads/builder-tmp')),
    filename: (req, file, cb) => cb(null, `shot_${Date.now()}_${Math.round(Math.random() * 1e6)}.png`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(/\.png$/i.test(file.originalname)
    ? null : new AppError('截图仅支持 PNG 格式', 400, 400), /\.png$/i.test(file.originalname)),
});
router.post('/builder/screenshots', authMiddleware, requirePermission('app:manage'), shotUpload.array('screenshots', 6), builderCtrl.uploadScreenshots);
// COS 预签名直传（大包流量不过服务器）
router.post('/builder/presign', authMiddleware, requirePermission('app:manage'), builderCtrl.presign);
router.post('/builder/finalize', authMiddleware, requirePermission('app:manage'), builderCtrl.finalizeUpload);
