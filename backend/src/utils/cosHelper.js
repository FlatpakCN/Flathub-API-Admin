/**
 * 腾讯云 COS 对象存储工具
 * 封装 cos-nodejs-sdk-v5 的上传/删除/获取 URL 操作
 * 配置从数据库 system_config 读取，运行时动态初始化
 */
const path = require('path');
const pool = require('../config/database');

// COS SDK 实例缓存（按需初始化）
let cosInstance = null;
let currentConfig = {};

/**
 * 从数据库加载 COS 配置
 */
async function loadCosConfig() {
  const result = await pool.query(
    `SELECT value FROM system_config WHERE key = 'cos_config'`
  );
  if (result.rows.length === 0) return null;
  try {
    return JSON.parse(result.rows[0].value);
  } catch {
    return null;
  }
}

/**
 * 初始化 COS SDK 实例
 */
async function getCos() {
  const config = await loadCosConfig();
  if (!config || !config.secret_id || !config.secret_key || !config.bucket || !config.region) {
    throw new Error('COS 配置未完成，请先在系统配置中设置 SecretId/SecretKey/Bucket/Region');
  }

  // 配置未变化时复用实例
  const configKey = `${config.secret_id}:${config.secret_key}:${config.bucket}:${config.region}`;
  if (cosInstance && currentConfig.key === configKey) {
    return { cos: cosInstance, bucket: config.bucket, region: config.region, url: config.cos_url || null };
  }

  // 动态导入（仅在需要时初始化）
  const COS = require('cos-nodejs-sdk-v5');
  cosInstance = new COS({
    SecretId: config.secret_id,
    SecretKey: config.secret_key,
  });
  currentConfig = { key: configKey };
  return { cos: cosInstance, bucket: config.bucket, region: config.region, url: config.cos_url || null };
}

/**
 * 上传 Buffer 到 COS
 * @param {string} cosKey - COS 对象键（如 apps/org.flatpak.hello/logo/icon.png）
 * @param {Buffer} buffer - 文件内容
 * @param {object} [options] - 可选参数
 * @param {string} [options.ContentType] - MIME 类型
 * @param {boolean} [options.noCache] - 是否设置缓存控制
 * @returns {Promise<string>} 可公开访问的 COS URL
 */
async function uploadBuffer(cosKey, buffer, options = {}) {
  const { cos, bucket, region, url: cosUrl } = await getCos();

  const params = {
    Bucket: bucket,
    Region: region,
    Key: cosKey,
    Body: buffer,
    ContentType: options.ContentType || getMimeType(cosKey),
  };

  if (options.noCache) {
    params.CacheControl = 'no-cache, no-store, must-revalidate';
  } else {
    params.CacheControl = 'public, max-age=31536000';
  }

  return new Promise((resolve, reject) => {
    cos.putObject(params, (err, data) => {
      if (err) {
        reject(new Error(`COS 上传失败: ${err.message || err.code || JSON.stringify(err)}`));
      } else {
        // 返回 CDN/源站 URL（优先使用自定义域名，否则回退默认格式）
        const url = cosUrl ? `${cosUrl}/${cosKey}` : `https://${bucket}.cos.${region}.myqcloud.com/${cosKey}`;
        resolve(url);
      }
    });
  });
}

/**
 * 从 URL 下载文件并上传到 COS
 * @param {string} sourceUrl - 源文件 URL（如 Flathub CDN）
 * @param {string} cosKey - COS 对象键
 * @returns {Promise<string|null>} COS URL，失败返回 null
 */
async function downloadAndUpload(sourceUrl, cosKey) {
  if (!sourceUrl) return null;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    const response = await fetch(sourceUrl, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    return await uploadBuffer(cosKey, buffer);
  } catch {
    return null;
  }
}

/**
 * 删除 COS 对象
 * @param {string} cosKey - COS 对象键
 */
async function deleteObject(cosKey) {
  if (!cosKey) return;
  try {
    const { cos, bucket, region } = await getCos();
    return new Promise((resolve, reject) => {
      cos.deleteObject({
        Bucket: bucket,
        Region: region,
        Key: cosKey,
      }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  } catch {
    // 删除失败的静默处理
  }
}

/**
 * 从 COS URL 提取对象键
 * @param {string} cosUrl - 如 https://bucket.cos.region.myqcloud.com/path/to/file
 * @returns {string|null} 对象键
 */
function urlToKey(cosUrl) {
  if (!cosUrl) return null;
  try {
    const u = new URL(cosUrl);
    // 格式: https://<bucket>.cos.<region>.myqcloud.com/<key>
    return u.pathname.replace(/^\//, '');
  } catch {
    return null;
  }
}

/**
 * 获取 MIME 类型
 */
function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  };
  return map[ext] || 'application/octet-stream';
}

module.exports = {
  loadCosConfig,
  getCos,
  uploadBuffer,
  downloadAndUpload,
  deleteObject,
  urlToKey,
  getMimeType,
};
