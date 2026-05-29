/**
 * 媒体文件工具
 * 优先级: COS 对象存储 → 本地文件系统 → null
 * 不再保留原始 Flathub CDN URL 作为兜底
 */
const path = require('path');
const fs = require('fs');
const cosHelper = require('./cosHelper');

/** 上传文件根目录（由 app.use('/uploads', static(...)) 托管） */
const UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

/** 确保目录存在 */
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * 生成 COS 对象键
 */
function cosKeyFor(appId, type, filename) {
  return `apps/${appId}/${type}/${filename}`;
}

/**
 * 从 URL 下载文件到本地磁盘
 * @returns {string|null} 保存后的绝对路径，失败返回 null
 */
async function downloadLocal(sourceUrl, destPath) {
  if (!sourceUrl) return null;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    const response = await fetch(sourceUrl, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    ensureDir(path.dirname(destPath));
    fs.writeFileSync(destPath, buffer);
    return destPath;
  } catch {
    return null;
  }
}

/**
 * 下载应用 LOGO
 * 策略: COS → 本地文件系统 → null
 * @returns {{localUrl: string|null, ext: string}}
 */
async function downloadLogo(appId, iconUrl) {
  if (!iconUrl) return { localUrl: null, ext: '' };

  const urlPath = new URL(iconUrl).pathname;
  let ext = path.extname(urlPath);
  if (!ext || ext.length > 6) ext = '.png';

  // 1) 尝试 COS
  try {
    const cosConfig = await cosHelper.loadCosConfig();
    if (cosConfig) {
      const key = cosKeyFor(appId, 'logo', `icon_${Date.now()}${ext}`);
      const cosUrl = await cosHelper.downloadAndUpload(iconUrl, key);
      if (cosUrl) return { localUrl: cosUrl, ext };
    }
  } catch {
    // COS 不可用，静默降级到本地
  }

  // 2) 降级到本地文件系统
  try {
    const filename = `icon_${Date.now()}${ext}`;
    const localFile = path.join(UPLOADS_DIR, 'logos', appId, filename);
    const result = await downloadLocal(iconUrl, localFile);
    if (result) {
      const localUrl = `/uploads/logos/${appId}/${filename}`;
      return { localUrl, ext };
    }
  } catch {
    // 本地写入失败
  }

  return { localUrl: null, ext: '' };
}

/**
 * 下载应用截图（所有尺寸）
 * 策略: COS → 本地文件系统 → 跳过该项（不保留原始 URL）
 * @returns {Array<{sizes: Array<{src, scale, width, height}>, caption, default}>}
 */
async function downloadScreenshots(appId, screenshots) {
  const results = [];
  const cosConfig = await cosHelper.loadCosConfig();

  for (let i = 0; i < screenshots.length; i++) {
    const ss = screenshots[i];
    if (!ss?.sizes?.length) {
      results.push({ sizes: [], caption: ss?.caption || '', default: ss?.default || false });
      continue;
    }

    const localSizes = [];
    for (const size of ss.sizes) {
      if (!size.src) continue;
      let finalSrc = null;

      // 1) 尝试 COS
      if (cosConfig) {
        try {
          const urlPath = new URL(size.src).pathname;
          const fileName = path.basename(urlPath);
          const fileExt = path.extname(fileName);
          const baseName = path.basename(fileName, fileExt);
          const key = cosKeyFor(appId, 'screenshots', `${baseName}_${Date.now()}${fileExt}`);
          const cosUrl = await cosHelper.downloadAndUpload(size.src, key);
          if (cosUrl) finalSrc = cosUrl;
        } catch {
          // COS 失败，降级到本地
        }
      }

      // 2) 降级到本地文件系统
      if (!finalSrc) {
        try {
          const urlPath = new URL(size.src).pathname;
          const fileName = path.basename(urlPath);
          const fileExt = path.extname(fileName);
          const baseName = path.basename(fileName, fileExt);
          const localFilename = `${baseName}_${Date.now()}${fileExt}`;
          const localFile = path.join(UPLOADS_DIR, 'screenshots', appId, localFilename);
          const result = await downloadLocal(size.src, localFile);
          if (result) {
            finalSrc = `/uploads/screenshots/${appId}/${localFilename}`;
          }
        } catch {
          // 本地也失败，跳过该项
        }
      }

      // 3) 两种都失败 → 不 push 该项（null/空）
      if (finalSrc) {
        localSizes.push({ src: finalSrc, scale: size.scale, width: size.width, height: size.height });
      }
    }

    results.push({
      sizes: localSizes,
      caption: ss.caption || '',
      default: ss.default || false,
    });
  }
  return results;
}

/**
 * 删除应用所有媒体文件（COS + 本地）
 */
async function removeAppMedia(appId) {
  // COS 删除（不强制，失败静默）
  try {
    const cosConfig = await cosHelper.loadCosConfig();
    if (cosConfig) {
      // COS 版暂不实现批量删除（可通过生命周期策略自动清理过期文件）
    }
  } catch { /* 静默 */ }

  // 本地删除
  try {
    const logoDir = path.join(UPLOADS_DIR, 'logos', appId);
    const ssDir = path.join(UPLOADS_DIR, 'screenshots', appId);
    if (fs.existsSync(logoDir)) fs.rmSync(logoDir, { recursive: true, force: true });
    if (fs.existsSync(ssDir)) fs.rmSync(ssDir, { recursive: true, force: true });
  } catch { /* 静默 */ }
}

module.exports = {
  downloadLogo,
  downloadScreenshots,
  removeAppMedia,
};
