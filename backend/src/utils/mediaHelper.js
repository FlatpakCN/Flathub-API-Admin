/**
 * 媒体文件工具
 * 同步媒体存入 COS，下载失败时保留已有引用。
 */
const path = require('path');
const fs = require('fs');
const cosHelper = require('./cosHelper');

/** 上传文件根目录（由 app.use('/uploads', static(...)) 托管） */
const UPLOADS_DIR = path.resolve(__dirname, '../../uploads');

/**
 * 生成 COS 对象键
 */
function cosKeyFor(appId, type, filename) {
  return `apps/${appId}/${type}/${filename}`;
}

/**
 * 下载应用 LOGO
 * COS 下载失败时返回空结果。
 * @returns {{localUrl: string|null, ext: string}}
 */
async function downloadLogo(appId, iconUrl) {
  if (!iconUrl) return { localUrl: null, ext: '' };

  const urlPath = new URL(iconUrl).pathname;
  let ext = path.extname(urlPath);
  if (!ext || ext.length > 6) ext = '.png';

  try {
    const key = cosKeyFor(appId, 'logo', `icon_${Date.now()}${ext}`);
    const cosUrl = await cosHelper.downloadAndUpload(iconUrl, key);
    if (cosUrl) return { localUrl: cosUrl, ext };
  } catch (error) {
    console.warn(`[Media] ${appId} LOGO 保存失败:`, error.message);
  }
  return { localUrl: null, ext: '' };
}

/**
 * 下载应用截图（所有尺寸）
 * COS 下载失败时保留截图位置，便于对应原始截图索引。
 * @returns {Array<{sizes: Array<{src, scale, width, height}>, caption, default}>}
 */
async function downloadScreenshots(appId, screenshots) {
  const results = [];
  const cosConfig = await cosHelper.loadCosConfig();
  if (!cosConfig) return [];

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

      try {
        const fileName = path.basename(new URL(size.src).pathname);
        const fileExt = path.extname(fileName);
        const baseName = path.basename(fileName, fileExt);
        const key = cosKeyFor(appId, 'screenshots', `${baseName}_${Date.now()}${fileExt}`);
        finalSrc = await cosHelper.downloadAndUpload(size.src, key);
      } catch (error) {
        console.warn(`[Media] ${appId} 截图保存失败:`, error.message);
      }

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
  return results.some((shot) => shot.sizes.length) ? results : [];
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
