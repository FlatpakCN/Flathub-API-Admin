/**
 * 腾讯云 COS 对象存储工具
 * 封装 cos-nodejs-sdk-v5 的上传/删除/获取 URL 操作
 * 配置来源优先级：环境变量（流水线密钥文件注入）→ 数据库 system_config（后台配置）
 */
const path = require('path');
const dns = require('dns').promises;
const { loadCosConfig } = require('../config/serviceSettings');

// COS SDK 实例缓存（按需初始化）
let cosInstance = null;
let currentCredentials = '';

/**
 * 复用同一个 SecretId/SecretKey 的 COS 客户端
 * Bucket/Region 由每次请求自行指定，站点媒体与 FlatPark 安装文件可使用不同桶
 */
function cosClient(config) {
  const credentials = `${config.secret_id}:${config.secret_key}`;
  if (!cosInstance || currentCredentials !== credentials) {
    // 动态导入（仅在需要时初始化）
    const COS = require('cos-nodejs-sdk-v5');
    cosInstance = new COS({
      SecretId: config.secret_id,
      SecretKey: config.secret_key,
    });
    currentCredentials = credentials;
  }
  return cosInstance;
}

/**
 * FlatPark .flatpakref 独立 COS 桶配置（全部来自环境变量）
 * SecretId/SecretKey 复用站点 COS 的 COS_SECRET_ID / COS_SECRET_KEY，不新增密钥项
 * @returns {{bucket: string, region: string, url: string}} url 为去掉末尾斜杠的 HTTPS 下载域名
 */
function flatpakrefCosConfig() {
  const rawUrl = (process.env.FLATPAKREF_COS_URL || '').trim().replace(/\/+$/, '');
  let url = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) {
        url = parsed.href.replace(/\/+$/, '');
      }
    } catch {
      // 无效地址按未配置处理，下载链接回退上游
    }
  }
  return {
    bucket: (process.env.FLATPAKREF_COS_BUCKET || '').trim(),
    region: (process.env.FLATPAKREF_COS_REGION || '').trim(),
    url,
  };
}

/**
 * 初始化 COS SDK 实例
 */
async function getCos() {
  const config = await loadCosConfig();
  if (!config || !config.secret_id || !config.secret_key || !config.bucket || !config.region) {
    throw new Error('COS 配置未完成，请设置环境变量 COS_SECRET_ID/COS_SECRET_KEY/COS_BUCKET/COS_REGION，或在系统配置中设置 SecretId/SecretKey/Bucket/Region');
  }

  return { cos: cosClient(config), bucket: config.bucket, region: config.region, url: config.cos_url || null };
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
 * 上传 FlatPark .flatpakref 到独立 COS 桶
 * 对象原样保存（保留上游 GPGKey / RuntimeRepo），MIME 固定为 application/vnd.flatpak.ref
 * @param {string} cosKey - 对象键，如 apps/org.example.App/flatpakref/<sha256>/org.example.App.flatpakref
 * @param {Buffer} buffer - 原始 .flatpakref 内容
 * @returns {Promise<string>} 由 FLATPAKREF_COS_URL 拼接的公开下载地址
 */
async function uploadFlatpakref(cosKey, buffer) {
  const target = flatpakrefCosConfig();
  if (!target.bucket || !target.region || !target.url) {
    throw new Error('FlatPark 安装文件 COS 未配置（需 FLATPAKREF_COS_BUCKET / FLATPAKREF_COS_REGION / FLATPAKREF_COS_URL）');
  }
  const config = await loadCosConfig();
  if (!config || !config.secret_id || !config.secret_key) {
    throw new Error('COS SecretId/SecretKey 未配置，无法上传 FlatPark 安装文件');
  }

  await new Promise((resolve, reject) => {
    cosClient(config).putObject({
      Bucket: target.bucket,
      Region: target.region,
      Key: cosKey,
      Body: buffer,
      ContentType: 'application/vnd.flatpak.ref',
      CacheControl: 'public, max-age=31536000',
    }, (err) => {
      if (err) {
        reject(new Error(`COS 上传失败: ${err.message || err.code || JSON.stringify(err)}`));
      } else {
        resolve();
      }
    });
  });
  return `${target.url}/${cosKey}`;
}

// 私网/保留 IP 判定：阻止 SSRF 访问内网服务与云 metadata 端点（169.254.169.254）
function isPrivateIp(ip) {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, ''); // IPv4-mapped IPv6
  if (normalized.includes(':')) { // IPv6
    return normalized === '::' || normalized === '::1'
      || /^f[cd][0-9a-f]{2}:/.test(normalized)   // fc00::/7 唯一本地
      || /^fe[89ab][0-9a-f]:/.test(normalized);  // fe80::/10 链路本地
  }
  const m = normalized.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return true; // 无法解析的格式按私网处理（拒绝）
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || a >= 224                       // 本机/内网/组播保留
    || (a === 100 && b >= 64 && b <= 127)                                    // 100.64/10 CGNAT
    || (a === 169 && b === 254)                                              // 链路本地（含云 metadata）
    || (a === 172 && b >= 16 && b <= 31)                                     // 172.16/12
    || (a === 192 && b === 168);                                             // 192.168/16
}

/**
 * 校验外部 URL 可安全抓取：仅 http(s)、域名可解析、解析结果不含私网/保留地址。
 * 抛错 = 拒绝。注：校验后 fetch 会再次解析 DNS，严格防 DNS rebinding 需锁 IP 直连，此处按常规防护处理。
 */
async function assertPublicHttpUrl(urlStr) {
  const u = new URL(urlStr); // 非法 URL 直接抛错
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('仅支持 http(s) 协议');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$/i.test(host)) throw new Error('不允许访问 localhost');
  const isIpLiteral = /^(\d+\.){3}\d+$/.test(host) || host.includes(':');
  const addrs = isIpLiteral
    ? [host]
    : (await dns.lookup(host, { all: true, verbatim: true })).map((r) => r.address);
  if (!addrs.length) throw new Error('域名无法解析');
  if (addrs.some(isPrivateIp)) throw new Error('不允许访问内网/保留地址');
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
    // 手动跟随重定向（最多 3 跳），每一跳都重新做 SSRF 校验——fetch 默认自动跟随会绕过校验
    let currentUrl = sourceUrl;
    let response = null;
    for (let hop = 0; hop < 4; hop++) {
      await assertPublicHttpUrl(currentUrl);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      try {
        response = await fetch(currentUrl, { signal: controller.signal, redirect: 'manual' });
      } finally {
        clearTimeout(timeoutId);
      }
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) return null;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }
    if (!response || !response.ok) return null;

    // 大小上限 10MB：防止把大文件/无限流读进内存
    const MAX_BYTES = 10 * 1024 * 1024;
    const len = Number(response.headers.get('content-length') || 0);
    if (len > MAX_BYTES) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_BYTES) return null;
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
  flatpakrefCosConfig,
  getCos,
  uploadBuffer,
  uploadFlatpakref,
  downloadAndUpload,
  deleteObject,
  urlToKey,
  getMimeType,
};
