const pool = require('../config/database');
const { flatpakrefCosConfig } = require('../utils/cosHelper');
const { appSourceFields, upstreamFlatpakRefUrl } = require('../services/appSources');
const { parseInstallDescriptor } = require('../services/flatparkRefs');
const { parseJson } = require('../utils/json');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const MAX_REF_BYTES = 64 * 1024;

// 仅信任 FLATPAKREF_COS_URL 指向的新镜像域名，并校验 App ID、对象路径与 SHA256
function trustedMirror(url, appId) {
  const mirrorBase = flatpakrefCosConfig().url;
  if (!mirrorBase) return null;
  let refUrl;
  try {
    refUrl = new URL(url);
  } catch {
    return null;
  }
  const base = new URL(mirrorBase);
  const prefix = `${base.href.replace(/\/+$/, '')}/apps/${encodeURIComponent(appId)}/flatpakref/`;
  if (base.protocol !== 'https:' || refUrl.origin !== base.origin || refUrl.username || refUrl.password ||
      refUrl.search || refUrl.hash || !refUrl.href.startsWith(prefix)) return null;
  const [digest, filename, extra] = refUrl.href.slice(prefix.length).split('/');
  return /^[0-9a-f]{64}$/.test(digest) && filename === `${encodeURIComponent(appId)}.flatpakref` && extra === undefined
    ? { url: refUrl.href, digest } : null;
}

async function fetchRef(url, appId, source, digest) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    const error = new Error(`安装文件 HTTP ${response.status}`);
    error.retryable = response.status >= 500 || [408, 429].includes(response.status);
    throw error;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > MAX_REF_BYTES) throw new Error('安装文件超出大小限制');
    chunks.push(chunk);
  }
  const ref = Buffer.concat(chunks, bytes);
  const fields = parseInstallDescriptor(ref);
  const repo = source === 'flatpark' ? 'https://dl.flatpark.org/' : 'https://dl.flathub.org/repo/';
  if (fields.get('Name') !== appId || fields.get('Url') !== repo || fields.get('IsRuntime') !== 'false' || !fields.get('GPGKey') ||
      (digest && createHash('sha256').update(ref).digest('hex') !== digest)) {
    throw new Error('安装文件与发布信息不一致');
  }
  return ref;
}

async function fetchUpstreamRef(url, appId, source) {
  for (const backoff of [250, 500]) {
    try {
      return await fetchRef(url, appId, source);
    } catch (error) {
      if (error.retryable === false) throw error;
      await delay(backoff);
    }
  }
  return fetchRef(url, appId, source);
}

async function downloadAppRef(req, res) {
  const appId = req.params.app_id;
  const expected = req.query.source;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,254}$/.test(appId) || appId.endsWith('.') ||
      (expected !== undefined && expected !== 'flathub' && expected !== 'flatpark')) return res.status(400).end();
  try {
    const { rows: [app] } = await pool.query(`
      SELECT o.app_id, o.source, o.source_available, o.metadata
      FROM apps_original o LEFT JOIN apps_localized l ON l.app_id = o.app_id
      WHERE o.app_id = $1 AND o.source_available = true AND COALESCE(l.is_hidden, false) = false
    `, [appId]);
    if (!app) return res.status(404).end();
    const source = appSourceFields(app, parseJson(app.metadata) || {});
    if (!source.flatpakref_url || (expected && expected !== source.source)) return res.status(404).end();

    const upstream = upstreamFlatpakRefUrl(appId, source.source);
    let ref;
    if (source.flatpakref_url !== upstream) {
      try {
        const mirror = trustedMirror(source.flatpakref_url, appId);
        if (mirror) ref = await fetchRef(mirror.url, appId, source.source, mirror.digest);
      } catch (err) {
        console.warn('[Install] COS 安装文件读取失败:', appId, err.message);
      }
    }
    ref ||= await fetchUpstreamRef(upstream, appId, source.source);
    return res.set('Content-Type', 'application/vnd.flatpak.ref')
      .set('Content-Disposition', `attachment; filename="${appId}.flatpakref"`)
      .set('X-Flatpak-Source', source.source)
      .set('Cache-Control', 'no-store')
      .send(ref);
  } catch (err) {
    console.error('[Install] 安装文件读取失败:', appId, err.message);
    return res.set('Cache-Control', 'no-store').status(502).end();
  }
}

module.exports = { downloadAppRef, trustedMirror };
