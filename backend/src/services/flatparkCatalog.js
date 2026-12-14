const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { gunzipSync } = require('node:zlib');
const { DOMParser } = require('@xmldom/xmldom');
const parseSpdx = require('spdx-expression-parse');
const licenses = require('spdx-license-list');
const { downloadFlatparkRepo } = require('./flatparkRefs');

const execFileAsync = promisify(execFile);
const REMOTE = 'flatpark';
const STABLE_REF = /^app\/([a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+){2,})\/([a-zA-Z0-9_]+)\/stable$/;
const MAX_APPSTREAM_BYTES = 32 * 1024 * 1024;

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function children(node, name) {
  return Array.from(node?.childNodes || []).filter(child => child.nodeType === 1 && (!name || child.nodeName === name));
}

function localized(node, name) {
  const elements = children(node, name);
  return elements.find(element => !element.hasAttribute('xml:lang')) ||
    elements.find(element => /^en(?:[-_]|$)/i.test(element.getAttribute('xml:lang') || ''));
}

function value(node, name) {
  return localized(node, name)?.textContent.trim() || '';
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderDescription(node) {
  if (!node) return '';
  if (node.nodeType === 3 || node.nodeType === 4) return escapeHtml(node.nodeValue);
  if (node.nodeType !== 1) return '';
  const body = Array.from(node.childNodes).filter(child => !child.getAttribute?.('xml:lang') ||
    /^en(?:[-_]|$)/i.test(child.getAttribute('xml:lang'))).map(renderDescription).join('');
  return /^(p|ul|ol|li|em|strong|code)$/.test(node.nodeName) ? `<${node.nodeName}>${body}</${node.nodeName}>` : body;
}

function publicUrl(text) {
  try {
    const url = new URL(text);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* ignore missing or invalid URLs */ }
  return null;
}

function freeLicense(expression) {
  function isFree(term) {
    if (term.conjunction === 'and') return isFree(term.left) && isFree(term.right);
    if (term.conjunction === 'or') return isFree(term.left) || isFree(term.right);
    return licenses[term.license]?.osiApproved === true || term.license === 'LicenseRef-public-domain';
  }
  try {
    return isFree(parseSpdx(expression));
  } catch {
    return false;
  }
}

function readScreenshots(component) {
  return children(localized(component, 'screenshots'), 'screenshot').map(shot => ({
    caption: value(shot, 'caption'),
    default: shot.getAttribute('type') === 'default',
    sizes: children(shot, 'image').filter(image => !image.getAttribute('xml:lang')).flatMap(image => {
      const src = publicUrl(image.textContent.trim());
      return src ? [{ src, width: image.getAttribute('width') || '', height: image.getAttribute('height') || '', scale: `${image.getAttribute('scale') || '1'}x` }] : [];
    }),
  })).filter(shot => shot.sizes.length > 0);
}

function readReleases(component) {
  return children(localized(component, 'releases'), 'release').flatMap(release => {
    const version = release.getAttribute('version');
    if (!version) return [];
    const date = release.getAttribute('date');
    const rawTimestamp = release.getAttribute('timestamp');
    const timestamp = rawTimestamp ? Number(rawTimestamp) : Date.parse(date) / 1000;
    const description = renderDescription(localized(release, 'description')).trim();
    return [{ version, type: release.getAttribute('type') || 'stable', timestamp: Number.isFinite(timestamp) ? timestamp : null, description }];
  });
}

function readRefs(stdout) {
  const apps = new Map();
  for (const line of stdout.trim().split('\n')) {
    const [ref, options = ''] = line.trim().split('\t');
    const match = STABLE_REF.exec(ref);
    if (!match || /(?:^|[,\s])eol(?:=|[,\s]|$)/i.test(options)) continue;
    const [, id, arch] = match;
    if (!apps.has(id)) apps.set(id, new Set());
    apps.get(id).add(arch);
  }
  if (!apps.size) throw new Error('FlatPark 仓库未返回任何 stable 应用');
  return apps;
}

async function readIcon(component, directory) {
  const icons = children(component, 'icon').filter(icon => icon.getAttribute('type') === 'cached');
  icons.sort((a, b) => Number(b.getAttribute('width')) - Number(a.getAttribute('width')));
  for (const icon of icons) {
    const filename = icon.textContent.trim();
    const size = `${icon.getAttribute('width')}x${icon.getAttribute('height')}`;
    if (!/^\d{2,3}x\d{2,3}$/.test(size) || !/^[\w.-]+\.png$/i.test(filename)) continue;
    const scale = icon.getAttribute('scale') || '1';
    if (!/^[1-9]$/.test(scale)) continue;
    const iconPath = path.join(directory, 'icons', scale === '1' ? size : `${size}@${scale}`, filename);
    try {
      const stat = await fs.stat(iconPath);
      if (stat.size <= 1024 * 1024) return await fs.readFile(iconPath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  return null;
}

async function readAppstream(directory, refs, apps, { includeIcons, repo }) {
  let file = path.join(directory, 'appstream.xml');
  const stat = await fs.stat(file).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    file += '.gz';
    return fs.stat(file);
  });
  if (stat.size > MAX_APPSTREAM_BYTES) throw new Error('FlatPark AppStream 文件超出大小限制');
  const content = await fs.readFile(file);
  const xml = (file.endsWith('.gz') ? gunzipSync(content, { maxOutputLength: MAX_APPSTREAM_BYTES }) : content).toString('utf8');
  const root = new DOMParser({ onError(level, message) {
    if (level !== 'warning') throw new Error(message);
  } }).parseFromString(xml, 'application/xml').documentElement;
  if (root?.nodeName !== 'components') throw new Error('FlatPark AppStream 格式无效');

  for (const component of children(root, 'component')) {
    const bundle = children(component, 'bundle').find(element => element.getAttribute('type') === 'flatpak');
    const match = STABLE_REF.exec(bundle?.textContent.trim() || '');
    if (!match || !refs.has(match[1]) || apps.has(match[1])) continue;
    const id = match[1];
    const name = value(component, 'name');
    if (!name) continue;
    const projectLicense = value(component, 'project_license');
    const urls = Object.fromEntries(children(component, 'url').flatMap(url => {
      const href = publicUrl(url.textContent.trim());
      const type = url.getAttribute('type');
      return href && type ? [[type, href]] : [];
    }));
    const detail = {
      name,
      summary: value(component, 'summary'),
      description: renderDescription(localized(component, 'description')).trim(),
      developer_name: value(localized(component, 'developer'), 'name') || value(component, 'developer_name'),
      project_license: projectLicense,
      is_free_license: freeLicense(projectLicense),
      type: component.getAttribute('type') || 'desktop-application',
      categories: children(localized(component, 'categories'), 'category').map(category => category.textContent.trim()).filter(Boolean),
      keywords: children(localized(component, 'keywords'), 'keyword').filter(keyword => !keyword.getAttribute('xml:lang')).map(keyword => keyword.textContent.trim()),
      releases: readReleases(component),
      screenshots: readScreenshots(component),
      urls,
      metadata: {
        arches: [...refs.get(id)].sort(),
        branch: 'stable',
        runtime: bundle.getAttribute('runtime') || null,
        sdk: bundle.getAttribute('sdk') || null,
      },
    };
    detail.metadata._flatparkRefRevision = hash(`${repo.revision}\n${name}`);
    detail.metadata._flatparkSnapshot = hash(JSON.stringify(detail));
    apps.set(id, { id, detail, key: repo.key, icon: includeIcons ? await readIcon(component, directory) : null });
  }
}

async function loadFlatparkCatalog({ includeIcons = false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'flatpark-catalog-'));
  const env = {
    ...process.env,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    FLATPAK_USER_DIR: path.join(directory, 'flatpak'),
    XDG_DATA_HOME: path.join(directory, 'data'),
    XDG_CACHE_HOME: path.join(directory, 'cache'),
  };
  const run = async (...args) => {
    try {
      return (await execFileAsync('flatpak', args, { env, timeout: 120000, maxBuffer: 4 * 1024 * 1024 })).stdout;
    } catch (err) {
      if (err.code === 'ENOENT') throw new Error('FlatPark 同步需要在运行环境中安装 flatpak');
      throw new Error(err.stderr?.trim() || err.message);
    }
  };
  try {
    const repo = await downloadFlatparkRepo();
    repo.revision = hash(repo.content);
    const repoFile = path.join(directory, 'flatpark.flatpakrepo');
    await fs.writeFile(repoFile, repo.content);
    await run('remote-add', '--user', '--if-not-exists', REMOTE, repoFile);
    const refArgs = ['remote-ls', '--user', '--app', '--arch=*', '--columns=ref,options', REMOTE];
    const listing = await run(...refArgs);
    const refs = readRefs(listing);
    const apps = new Map();
    const architectures = [...new Set(['x86_64', ...[...refs.values()].flatMap(arches => [...arches])])];
    for (const arch of architectures) {
      if (apps.size === refs.size) break;
      if (![...refs].some(([id, arches]) => arches.has(arch) && !apps.has(id))) continue;
      await run('update', '--user', '--noninteractive', '--appstream', `--arch=${arch}`, REMOTE);
      const appstream = path.join(env.FLATPAK_USER_DIR, 'appstream', REMOTE, arch, 'active');
      await readAppstream(appstream, refs, apps, { includeIcons, repo });
    }
    if (apps.size !== refs.size) throw new Error(`FlatPark AppStream 仅覆盖 ${apps.size}/${refs.size} 个仓库应用`);
    return apps;
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

module.exports = { loadFlatparkCatalog, hash };
