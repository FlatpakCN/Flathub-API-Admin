/**
 * 后台管理 API 封装
 */
import axios from 'axios';
import request from './public';

function uploadFile(path, formData, field, options = {}) {
  const file = formData.get(field);
  if (!file || file.size <= 4 * 1024 * 1024) {
    return request.post(path, formData, {
      ...options,
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  }
  const contentType = file.type || (field === 'backup' ? 'application/gzip' : 'application/octet-stream');
  return directUpload(path, file, contentType, options);
}

async function directUpload(path, file, contentType, options) {
  const { data } = await request.post(path, {
    name: file.name, size: file.size, contentType,
  }, { params: { prepare: 1 } });
  await axios.put(data.uploadUrl, file, {
    timeout: options.timeout || 120000,
    headers: { 'Content-Type': contentType },
    onUploadProgress: options.onUploadProgress,
  });
  return request.post(path, { uploadTicket: data.uploadTicket }, { timeout: options.timeout });
}

const admin = {
  // ===== 缓存数据 =====
  getApiCache(key) {
    return request.get(`/admin/cache/${key}`);
  },

  // ===== 元数据本地化 =====
  updateMetaLocalized(data) {
    return request.put('/admin/meta/localized', data);
  },
  deleteMetaLocalized(data) {
    return request.delete('/admin/meta/localized', { data });
  },
  getMetaAssociatedApps(params) {
    return request.get('/admin/meta/associated-apps', { params });
  },

  // ===== 仪表盘 =====
  getDashboardStats() {
    return request.get('/admin/dashboard/stats');
  },
  getDownloadSummary(params) {
    return request.get('/admin/downloads/summary', { params });
  },
  getDownloadDetails(params) {
    return request.get('/admin/downloads/details', { params });
  },

  // ===== 应用管理 =====
  listApps(params) {
    return request.get('/admin/apps', { params });
  },
  getApp(appId) {
    return request.get(`/admin/app/${encodeURIComponent(appId)}`);
  },
  localizeApp(appId, data) {
    return request.put(`/admin/app/${encodeURIComponent(appId)}/localize`, data);
  },
  resetApp(appId) {
    return request.post(`/admin/app/${encodeURIComponent(appId)}/reset`);
  },
  batchResetApps(appIds) {
    return request.post('/admin/apps/batch-reset', { app_ids: appIds });
  },
  batchToggleHidden(appIds, hidden) {
    return request.post('/admin/apps/batch-toggle-hidden', { app_ids: appIds, hidden });
  },
  batchToggleRecommended(appIds, recommended) {
    return request.post('/admin/apps/batch-toggle-recommended', { app_ids: appIds, recommended });
  },

  // ===== 收藏集 =====
  getCollectionLocalized() {
    return request.get('/admin/collection/localized');
  },
  updateCollectionLocalized(data) {
    return request.put('/admin/collection/localized', data);
  },

  // ===== 精选应用本地化 =====
  getAppPicksLocalized() {
    return request.get('/admin/app-picks/localized');
  },
  updateAppPicksLocalized(data) {
    return request.put('/admin/app-picks/localized', data);
  },

  // ===== 同步日志（只读；数据同步由 CNB 流水线执行，后台不再触发同步） =====
  getSyncLogs(params) {
    return request.get('/admin/sync/logs', { params });
  },

  // ===== 用户管理 =====
  listUsers(params) {
    return request.get('/admin/users', { params });
  },
  createUser(data) {
    return request.post('/admin/users', data);
  },
  getUser(id) {
    return request.get(`/admin/users/${id}`);
  },
  updateUser(id, data) {
    return request.put(`/admin/users/${id}`, data);
  },
  deleteUser(id) {
    return request.delete(`/admin/users/${id}`);
  },

  // ===== Jumbotron 账号匹配绑定 =====
  jumbotronMatchInfo() {
    return request.get('/admin/jumbotron/match');
  },
  jumbotronMatch(data) {
    return request.post('/admin/jumbotron/match', data);
  },

  // ===== 个人中心 =====
  getMe() {
    return request.get('/admin/auth/me');
  },
  updateProfile(data) {
    return request.put('/admin/auth/profile', data);
  },
  changePassword(data) {
    return request.put('/admin/auth/password', data);
  },

  // ===== 评论管理 =====
  listComments(params) {
    return request.get('/admin/comments', { params });
  },
  setCommentStatus(id, status) {
    return request.put(`/admin/comments/${id}/status`, { status });
  },
  setCommentPin(id, pinned) {
    return request.put(`/admin/comments/${id}/pin`, { pinned });
  },
  deleteComment(id) {
    return request.delete(`/admin/comments/${id}`);
  },

  // ===== 用户应用集管理 =====
  listUserCollections(params) {
    return request.get('/admin/user-collections', { params });
  },
  getUserCollectionApps(id) {
    return request.get(`/admin/user-collections/${encodeURIComponent(id)}/apps`);
  },
  deleteUserCollection(id) {
    return request.delete(`/admin/user-collections/${id}`);
  },

  // ===== 敏感词管理 =====
  listSensitiveWords(params) {
    return request.get('/admin/sensitive-words', { params });
  },
  createSensitiveWords(data) {
    return request.post('/admin/sensitive-words', data);
  },
  updateSensitiveWord(id, data) {
    return request.put(`/admin/sensitive-words/${id}`, data);
  },
  deleteSensitiveWord(id) {
    return request.delete(`/admin/sensitive-words/${id}`);
  },
  importSensitiveWords() {
    return request.post('/admin/sensitive-words/import');
  },
  clearSensitiveWords() {
    return request.post('/admin/sensitive-words/clear');
  },
  getSensitiveWordStats() {
    return request.get('/admin/sensitive-words/stats');
  },
  testSensitiveWord(data) {
    return request.post('/admin/sensitive-words/test', data);
  },

  // ===== 角色管理 =====
  listRoles() {
    return request.get('/admin/roles');
  },
  createRole(data) {
    return request.post('/admin/roles', data);
  },
  updateRole(id, data) {
    return request.put(`/admin/roles/${id}`, data);
  },
  deleteRole(id) {
    return request.delete(`/admin/roles/${id}`);
  },
  getRolePermissions(roleId) {
    return request.get(`/admin/roles/${roleId}/permissions`);
  },
  updateRolePermissions(data) {
    return request.put('/admin/roles/permissions', data);
  },

  // ===== 权限管理 =====
  listPermissions() {
    return request.get('/admin/permissions');
  },

  // ===== 操作日志 =====
  listOperationLogs(params) {
    return request.get('/admin/operation-logs', { params });
  },

  // ===== 操作管理 =====
  listOperations() {
    return request.get('/admin/operations');
  },
  createOperation(data) {
    return request.post('/admin/operations', data);
  },
  updateOperation(id, data) {
    return request.put(`/admin/operations/${id}`, data);
  },
  deleteOperation(id) {
    return request.delete(`/admin/operations/${id}`);
  },

  // ===== 图片上传/删除（FormData） =====
  uploadLogo(appId, formData) {
    return uploadFile(`/admin/app/${encodeURIComponent(appId)}/upload-logo`, formData, 'logo');
  },
  uploadScreenshot(appId, formData) {
    return uploadFile(`/admin/app/${encodeURIComponent(appId)}/upload-screenshot`, formData, 'screenshot');
  },
  deleteCustomScreenshot(appId, data) {
    return request.delete(`/admin/app/${encodeURIComponent(appId)}/screenshot`, { data });
  },

  // ===== AI 翻译 =====
  aiTranslate(appId) {
    return request.post(`/admin/app/${encodeURIComponent(appId)}/ai-translate`);
  },
  batchAiTranslate(appIds) {
    return request.post('/admin/apps/batch-ai-translate', { app_ids: appIds });
  },
  startAllAiTranslate() {
    return request.post('/admin/apps/ai-translate-all');
  },
  getAiTranslateStatus(jobId) {
    return request.get(`/admin/apps/ai-translate-status/${encodeURIComponent(jobId)}`);
  },
  cancelAiTranslate(jobId) {
    return request.post('/admin/apps/ai-translate-cancel', { jobId });
  },

  // ===== 翻译任务（翻译日志页面） =====
  listTranslateJobs(params) {
    return request.get('/admin/apps/translate-jobs', { params });
  },
  getTranslateJob(jobId) {
    return request.get(`/admin/apps/translate-jobs/${encodeURIComponent(jobId)}`);
  },

  // ===== 系统配置 =====
  getSystemConfig() {
    return request.get('/admin/system/config');
  },
  updateSystemConfig(data) {
    return request.put('/admin/system/config', data);
  },
  testCosConnection(data) {
    return request.post('/admin/system/test-cos', data);
  },

  // ===== 数据备份与恢复 =====
  createBackup() {
    return request.post('/admin/backup/task');
  },
  listBackups() {
    return request.get('/admin/backup/list');
  },
  restoreBackup(filename) {
    return request.post('/admin/backup/restore-task', { filename });
  },
  downloadBackup(filename) {
    return request.get(`/admin/backup/download/${encodeURIComponent(filename)}`, { params: { signed: 1 } });
  },
  deleteBackup(filename) {
    return request.delete(`/admin/backup/${encodeURIComponent(filename)}`);
  },
  uploadBackup(formData, onProgress) {
    return uploadFile('/admin/backup/upload', formData, 'backup', {
      timeout: 600000, onUploadProgress: onProgress,
    });
  },

  // ===== 备份任务管理 =====
  listBackupTasks() {
    return request.get('/admin/backup/tasks');
  },
  getBackupTask(taskId) {
    return request.get(`/admin/backup/task/${encodeURIComponent(taskId)}`);
  },
  deleteBackupTask(taskId) {
    return request.delete(`/admin/backup/task/${encodeURIComponent(taskId)}`);
  },
};

export default admin;
