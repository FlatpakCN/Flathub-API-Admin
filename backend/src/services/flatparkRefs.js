const { FLATPARK_REPO, flatparkRefUrl } = require('./appSources');

const REMOTE_BASE = new URL('.', FLATPARK_REPO).href;
const MAX_BYTES = 64 * 1024;

async function readDescriptor(url, group) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}: ${url}`);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw new Error('FlatPark 安装文件超出大小限制');
    chunks.push(chunk);
  }

  const content = Buffer.concat(chunks, bytes);
  const values = parseInstallDescriptor(content, group);
  if (values.get('Url') !== REMOTE_BASE || !values.get('GPGKey')) {
    throw new Error('FlatPark 安装文件的仓库地址或 GPGKey 无效');
  }
  return { content, values };
}

function parseInstallDescriptor(content, group = 'Flatpak Ref') {
  const [header, ...lines] = content.toString('utf8').trim().split(/\r?\n/);
  if (header !== `[${group}]`) throw new Error(`FlatPark 安装文件缺少 [${group}]`);
  const values = new Map();
  for (const line of lines) {
    if (!line || /^\s*[#;]/.test(line)) continue;
    const separator = line.indexOf('=');
    const key = line.slice(0, separator).trim();
    if (separator < 1 || values.has(key)) throw new Error('FlatPark 安装文件的字段无效');
    values.set(key, line.slice(separator + 1).trim());
  }
  return values;
}

async function downloadFlatparkRepo() {
  const { content, values } = await readDescriptor(FLATPARK_REPO, 'Flatpak Repo');
  return { content, key: values.get('GPGKey') };
}

async function downloadFlatpakRef(appId, key) {
  const { content, values } = await readDescriptor(flatparkRefUrl(appId), 'Flatpak Ref');
  if (values.get('Name') !== appId || values.get('Branch') !== 'stable' || values.get('IsRuntime') !== 'false' ||
    values.get('GPGKey') !== key || !values.get('RuntimeRepo')?.startsWith('https://')) {
    throw new Error(`FlatPark .flatpakref 与 ${appId} 的发布信息不一致`);
  }
  return content;
}

module.exports = { downloadFlatparkRepo, downloadFlatpakRef, parseInstallDescriptor };
