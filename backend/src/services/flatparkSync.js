const pool = require('../config/database');
const { parseJson } = require('../utils/json');
const { uploadBuffer, uploadFlatpakref, flatpakrefCosConfig } = require('../utils/cosHelper');
const { downloadScreenshots } = require('../utils/mediaHelper');
const { upsertAppOriginal } = require('./appSyncStore');
const { fetchFlathubAppIds, formatAppList } = require('./syncService');
const { loadFlatparkCatalog, hash } = require('./flatparkCatalog');
const { downloadFlatpakRef } = require('./flatparkRefs');

const lockName = "CONCAT('fhub-flatpark-', MD5(DATABASE()))";
const REF_REFRESH_MS = 24 * 60 * 60 * 1000;

function flatpakrefKey(id, checksum) {
  return `apps/${id}/flatpakref/${checksum}/${id}.flatpakref`;
}

function flatpakrefMirrorUrl(id, checksum) {
  const base = flatpakrefCosConfig().url;
  return base && checksum ? `${base}/${flatpakrefKey(id, checksum)}` : null;
}

function planFlatparkSync(apps, flathubIds, rows) {
  const flathub = new Set(flathubIds);
  const existing = new Map(rows.map(row => [row.app_id, row]));
  const plan = { added: [], updated: [], overlapping: [], promotedByFlathub: [], unavailable: [], protected: [] };
  const eligible = [];
  for (const id of [...apps.keys()].sort()) {
    const entry = apps.get(id);
    const row = existing.get(id);
    if (flathub.has(id)) {
      plan.overlapping.push(id);
      continue;
    }
    if (row && row.source !== 'flatpark') {
      plan.protected.push(id);
      continue;
    }
    const metadata = parseJson(row?.metadata) || {};
    const changed = !row?.source_available || metadata._flatparkSnapshot !== entry.detail.metadata._flatparkSnapshot;
    if (!row) plan.added.push(id);
    else if (changed) plan.updated.push(id);
    eligible.push({ ...entry, changed, metadata });
  }
  for (const row of rows) {
    if (row.source !== 'flatpark') continue;
    if (flathub.has(row.app_id)) plan.promotedByFlathub.push(row.app_id);
    if (row.source_available && !apps.has(row.app_id)) plan.unavailable.push(row.app_id);
  }
  return { plan, eligible };
}

function mediaChanges(entry) {
  const synced = entry.metadata._flatparkMedia || {};
  const logo = entry.icon ? hash(entry.icon) : null;
  const screenshots = hash(JSON.stringify(entry.detail.screenshots));
  const flatpakref = entry.detail.metadata._flatparkRefRevision;
  const refreshRef = Date.now() - (Date.parse(synced.flatpakrefCheckedAt) || 0) >= REF_REFRESH_MS;
  // 现有链接不在 FLATPAKREF_COS_URL 指向的新桶（含缺失）时也要重新上传，便于旧桶文件补传
  const mirrorUrl = flatpakrefMirrorUrl(entry.id, synced.flatpakrefHash);
  const syncedRef = Boolean(mirrorUrl && entry.metadata._localFlatpakRef === mirrorUrl);
  return {
    logo,
    screenshots,
    flatpakref,
    updateLogo: logo !== (synced.logo || null),
    updateScreenshots: screenshots !== synced.screenshots && (entry.detail.screenshots.length > 0 || Boolean(synced.screenshots)),
    updateFlatpakref: Boolean(flatpakref && (flatpakref !== synced.flatpakref || !syncedRef || refreshRef)),
  };
}

function needsMedia({ media }) {
  return media.updateLogo || media.updateScreenshots || media.updateFlatpakref;
}

async function syncMedia(entries, concurrency) {
  const pending = entries.filter(needsMedia);
  let next = 0;
  let done = 0;
  const failures = [];
  async function worker() {
    while (next < pending.length) {
      const { id, detail, key, icon, media, metadata } = pending[next++];
      const patch = { _flatparkMedia: {} };
      const reasons = [];
      if (media.updateFlatpakref) {
        let checksum;
        try {
          const content = await downloadFlatpakRef(id, key);
          checksum = hash(content);
          const target = flatpakrefMirrorUrl(id, checksum);
          if (!target) throw new Error('FLATPAKREF_COS_URL 未配置');
          // 同一文件已在新桶同步成功时跳过；链接仍指向旧桶则补传
          if (metadata._localFlatpakRef !== target) {
            patch._localFlatpakRef = await uploadFlatpakref(flatpakrefKey(id, checksum), content);
          }
          Object.assign(patch._flatparkMedia, {
            flatpakref: media.flatpakref,
            flatpakrefHash: checksum,
            flatpakrefCheckedAt: new Date().toISOString(),
          });
        } catch (err) {
          // 配置缺失或上传失败：清空链接，API 回退 FlatPark 官方地址，后续同步继续重试
          if (checksum) patch._localFlatpakRef = null;
          console.warn(`[FlatPark] ${id} .flatpakref 同步失败: ${err.message}`);
          reasons.push(`.flatpakref 同步失败: ${err.message}`);
        }
      }
      if (media.updateLogo) {
        try {
          patch._localLogo = icon ? await uploadBuffer(`apps/${id}/logo/flatpark_${media.logo}.png`, icon) : null;
          patch._flatparkMedia.logo = media.logo;
        } catch (err) {
          console.warn(`[FlatPark] ${id} 图标同步失败: ${err.message}`);
          reasons.push(`图标同步失败: ${err.message}`);
        }
      }
      if (media.updateScreenshots) {
        try {
          const screenshots = await downloadScreenshots(id, detail.screenshots);
          if (screenshots.length || !detail.screenshots.length) patch._localScreenshots = screenshots;
          if (screenshots.length === detail.screenshots.length && screenshots.every(shot => shot.sizes.length)) {
            patch._flatparkMedia.screenshots = media.screenshots;
          } else {
            reasons.push('截图下载不完整');
          }
        } catch (err) {
          console.warn(`[FlatPark] ${id} 截图同步失败: ${err.message}`);
          reasons.push(`截图同步失败: ${err.message}`);
        }
      }
      if (Object.keys(patch).length > 1 || Object.keys(patch._flatparkMedia).length) {
        await pool.query(`
          UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON))
          WHERE app_id = $2 AND source = 'flatpark' AND source_available = true
            AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._flatparkSnapshot')) = $3
        `, [JSON.stringify(patch), id, detail.metadata._flatparkSnapshot]);
      }
      if (reasons.length) failures.push({ id, reasons });
      done++;
      if (done % 25 === 0 || done === pending.length) console.log(`[FlatPark] 媒体同步 ${done}/${pending.length}`);
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
  const rejected = workers.find(worker => worker.status === 'rejected');
  if (rejected) throw rejected.reason;
  return failures;
}

async function loadSnapshot(includeIcons) {
  const [apps, flathubIds] = await Promise.allSettled([loadFlatparkCatalog({ includeIcons }), fetchFlathubAppIds()]);
  if (apps.status === 'rejected') throw apps.reason;
  if (flathubIds.status === 'rejected') throw flathubIds.reason;
  return { apps: apps.value, flathubIds: flathubIds.value };
}

async function readOriginals(db) {
  const { rows } = await db.query(`
    SELECT app_id, source, source_available,
      CASE WHEN source = 'flatpark' THEN metadata END AS metadata
    FROM apps_original ORDER BY app_id
  `);
  return rows;
}

async function applySnapshot({ limit, skipMedia }) {
  const db = await pool.connect();
  try {
    const { rows: [lock] } = await db.query(`SELECT GET_LOCK(${lockName}, 0) AS acquired`);
    if (!lock.acquired) return { busy: true };
    try {
      const { apps, flathubIds } = await loadSnapshot(!skipMedia);
      return await db.transaction(async transaction => {
        const { eligible, plan } = planFlatparkSync(apps, flathubIds, await readOriginals(transaction));
        const pending = eligible.map(entry => ({ ...entry, media: mediaChanges(entry) })).filter(entry =>
          entry.changed || (!skipMedia && needsMedia(entry)));
        const selected = limit === null ? pending : pending.slice(0, limit);
        const changes = selected.filter(entry => entry.changed);
        for (const { id, detail } of changes) await upsertAppOriginal(transaction, id, detail, 'flatpark');

        let unavailable = 0;
        if (limit === null && plan.unavailable.length) {
          const { rowCount } = await transaction.query(`
            UPDATE apps_original SET source_available = false
            WHERE source = 'flatpark' AND source_available = true AND app_id IN ($1)
          `, [plan.unavailable]);
          unavailable = rowCount;
        }
        return { catalogSize: apps.size, selected, changed: changes.length, unavailable, overlapping: plan.overlapping };
      });
    } finally {
      await db.query(`SELECT RELEASE_LOCK(${lockName})`);
    }
  } finally {
    db.release();
  }
}

async function logSync(status, message, started) {
  await pool.query(`
    INSERT INTO sync_logs (task_name, status, message, duration)
    VALUES ('flatpark_sync', $1, $2, $3)
  `, [status, message, Math.round((Date.now() - started) / 1000)]);
}

async function syncFlatpark({ dryRun = false, upstreamOnly = false, limit = null, skipMedia = true, concurrency = 3 } = {}) {
  if (dryRun) {
    const { apps, flathubIds } = await loadSnapshot(false);
    const { plan } = planFlatparkSync(apps, flathubIds, upstreamOnly ? [] : await readOriginals(pool));
    return { catalogSize: apps.size, flathubCatalogSize: flathubIds.length, upstreamOnly, ...plan };
  }

  const started = Date.now();
  try {
    const result = await applySnapshot({ limit, skipMedia });
    if (result.busy) return result;
    const { selected, ...summary } = result;
    const mediaFailures = skipMedia ? [] : await syncMedia(selected, Math.max(1, Math.min(concurrency, 20)));
    const overlapDetail = summary.overlapping.length
      ? `（${formatAppList(summary.overlapping)}）`
      : '';
    const failureDetail = mediaFailures.length
      ? `（${formatAppList(mediaFailures.map(({ id, reasons }) => `${id}：${reasons.join('；')}`))}）`
      : '';
    const message = `目录 ${summary.catalogSize} 个，入库或更新 ${summary.changed} 个，下架 ${summary.unavailable} 个，与 Flathub 重合 ${summary.overlapping.length} 个${overlapDetail}，媒体待重试 ${mediaFailures.length} 个${failureDetail}`;
    console.log(`[FlatPark] ${message}`);
    await logSync(mediaFailures.length ? 'partial' : 'success', message, started);
    return { ...summary, mediaFailures: mediaFailures.length, failedApps: mediaFailures.map(({ id }) => id) };
  } catch (err) {
    await logSync('failed', err.message, started).catch(logError => console.error('[FlatPark] 写入同步日志失败:', logError.message));
    throw err;
  }
}

module.exports = { syncFlatpark, mediaChanges };
