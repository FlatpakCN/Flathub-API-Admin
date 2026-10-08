/**
 * 应用构建（pkg2flatpak 流水线）API
 */
import request from './public';

const builder = {
  // 配置（密钥脱敏返回；保存时含 **** 的字段不覆盖原值）
  getConfig() {
    return request.get('/admin/builder/config');
  },
  saveConfig(data) {
    return request.put('/admin/builder/config', data);
  },

  // 上传包（大文件：独立长超时 + onUploadProgress）
  upload(file, note, onProgress) {
    const fd = new FormData();
    fd.append('package', file);
    if (note) fd.append('note', note);
    return request.post('/admin/builder/upload', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 0, // 大文件不设超时
      onUploadProgress: (e) => {
        if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
      },
    });
  },

  // 应用列表（INDEX × state 合并）
  listApps() {
    return request.get('/admin/builder/apps', { timeout: 60000 });
  },

  // 强制重建
  rebuild(key) {
    return request.post('/admin/builder/rebuild', { key }, { timeout: 120000 });
  },

  // 构建日志
  getLog(key) {
    return request.get(`/admin/builder/logs`, { params: { key }, timeout: 60000 });
  },

  // 归档 manifest
  getManifest(key) {
    return request.get(`/admin/builder/manifest`, { params: { key }, timeout: 60000 });
  },

  // 收录到应用库（幂等）
  enroll(key, fields) {
    return request.post('/admin/builder/enroll', { key, fields }, { timeout: 60000 });
  },

  // 字段读写
  getFields(key) {
    return request.get('/admin/builder/app-fields', { params: { key }, timeout: 60000 });
  },
  saveFields(key, fields) {
    return request.put('/admin/builder/app-fields', { key, fields }, { timeout: 60000 });
  },

  // COS 预签名直传（浏览器直连 COS，服务器零流量）
  presign(filename, size) {
    return request.post('/admin/builder/presign', { filename, size }, { timeout: 30000 });
  },
  finalizeUpload(payload) {
    return request.post('/admin/builder/finalize', payload, { timeout: 120000 });
  },
  // 浏览器直连 PUT（不走后端 axios 实例——无鉴权头、无 base、超时放开）
  directPut(url, file, onProgress) {
    // Content-Length 由浏览器自动管理（禁手动设置，否则与预签名不符）
    return import('axios').then(({ default: axios }) => axios.put(url, file, {
      headers: { 'Content-Type': 'application/octet-stream' },
      timeout: 0,
      onUploadProgress: (e) => { if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100)); },
    }));
  },
  // COS 错误是 XML 体，解析出 <Message>/<Code> 给用户可读信息
  parseCosError(e) {
    const raw = typeof e?.response?.data === 'string' ? e.response.data : '';
    const pick = (tag) => (raw.match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>')) || [])[1];
    return pick('Message') || pick('Code') || e?.response?.data?.error || e?.response?.data?.message || e?.message;
  },

  // 手动上传截图（png，≤6 张）
  uploadScreenshots(appId, files) {
    const fd = new FormData();
    fd.append('app_id', appId);
    files.forEach((f) => fd.append('screenshots', f));
    return request.post('/admin/builder/screenshots', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300000,
    });
  },
};

export default builder;
