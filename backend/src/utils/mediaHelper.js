/**
 * 媒体文件工具
 * 从 Flathub 下载 LOGO / 截图到本地
 */
const fs = require('fs');
const path = require('path');
const UPLOAD_ROOT = path.resolve(__dirname, '../../uploads/apps');

/**
 * 确保应用资源目录存在
 */
function ensureAppDirs(appId) {
  const logoDir = path.join(UPLOAD_ROOT, appId, 'logo');
  const ssDir = path.join(UPLOAD_ROOT, appId, 'screenshots');
  const customDir = path.join(UPLOAD_ROOT, appId, 'custom');
  fs.mkdirSync(logoDir, { recursive: true });
  fs.mkdirSync(ssDir, { recursive: true });
  fs.mkdirSync(customDir, { recursive: true });
  return { logoDir, ssDir, customDir };
}

/**
 * 下载单个文件到目标目录
 * @param {string} url - 远程 URL
 * @param {string} destDir - 目标目录
 * @param {string} fileName - 文件名（不含扩展名）
 * @returns {{localUrl: string|null, ext: string}} 对象
 */
async function downloadFile(url, destDir, fileName) {
  if (!url) return { localUrl: null, ext: '' };
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) return { localUrl: null, ext: '' };
    const buffer = Buffer.from(await response.arrayBuffer());
    const urlPath = new URL(url).pathname;
    let ext = path.extname(urlPath);
    if (!ext || ext.length > 6) ext = '.png';
    const safeName = `${fileName}${ext}`;
    const fullPath = path.join(destDir, safeName);
    fs.writeFileSync(fullPath, buffer);
    // 返回从浏览器可访问的相对路径（相对 backend/）
    const rel = '/' + path.relative(path.resolve(__dirname, '../../'), fullPath).replace(/\\/g, '/');
    return { localUrl: rel, ext };
  } catch {
    return { localUrl: null, ext: '' };
  }
}

/**
 * 下载应用 LOGO
 * @returns {{localUrl: string|null, ext: string}}
 */
async function downloadLogo(appId, iconUrl) {
  const { logoDir } = ensureAppDirs(appId);
  // 清空旧 logo
  try {
    const oldFiles = fs.readdirSync(logoDir);
    for (const f of oldFiles) fs.unlinkSync(path.join(logoDir, f));
  } catch { /* ignore */ }
  return await downloadFile(iconUrl, logoDir, 'icon');
}

/**
 * 下载应用截图（所有尺寸）
 * 将 Flathub 截图的每个尺寸都下载到本地，使用原始文件名
 * @returns {Array<{sizes: Array<{src, scale, width, height}>, caption, default}>}
 */
async function downloadScreenshots(appId, screenshots) {
  const { ssDir } = ensureAppDirs(appId);
  // 清空旧截图
  try {
    const oldFiles = fs.readdirSync(ssDir);
    for (const f of oldFiles) fs.unlinkSync(path.join(ssDir, f));
  } catch { /* ignore */ }

  const results = [];
  for (let i = 0; i < screenshots.length; i++) {
    const ss = screenshots[i];
    if (!ss?.sizes?.length) {
      results.push({ sizes: [], caption: ss?.caption || '', default: ss?.default || false });
      continue;
    }

    const localSizes = [];
    for (const size of ss.sizes) {
      if (!size.src) continue;
      const urlPath = new URL(size.src).pathname;
      const fileName = path.basename(urlPath); // 如 "image-1_1248x702@1.png"
      const fullPath = path.join(ssDir, fileName);

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);
        const response = await fetch(size.src, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (response.ok) {
          const buffer = Buffer.from(await response.arrayBuffer());
          fs.writeFileSync(fullPath, buffer);
          // 返回相对路径（相对 backend/）
          const rel = '/' + path.relative(path.resolve(__dirname, '../../'), fullPath).replace(/\\/g, '/');
          localSizes.push({ src: rel, scale: size.scale, width: size.width, height: size.height });
        } else {
          // 下载失败则保留原始 URL 作为兜底
          localSizes.push({ src: size.src, scale: size.scale, width: size.width, height: size.height });
        }
      } catch {
        localSizes.push({ src: size.src, scale: size.scale, width: size.width, height: size.height });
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
 * 删除应用所有媒体文件
 */
function removeAppMedia(appId) {
  const appDir = path.join(UPLOAD_ROOT, appId);
  try {
    fs.rmSync(appDir, { recursive: true, force: true });
  } catch { /* ignore */ }
}

module.exports = {
  UPLOAD_ROOT,
  ensureAppDirs,
  downloadFile,
  downloadLogo,
  downloadScreenshots,
  removeAppMedia,
};
