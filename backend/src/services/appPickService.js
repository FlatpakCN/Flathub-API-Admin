const pool = require('../config/database');
const { parseJson } = require('../utils/json');

async function getPickSelections() {
  const [cache, localized] = await Promise.all([
    pool.query('SELECT pick_type, app_id, date_info, synced_at FROM app_picks'),
    pool.query('SELECT pick_type, app_ids, title_zh, subtitle_zh, description_zh FROM app_picks_localized'),
  ]);

  return Object.fromEntries(['day', 'week'].map(type => {
    const source = cache.rows.find(row => row.pick_type === type);
    const settings = localized.rows.find(row => row.pick_type === type) || {};
    const dateInfo = parseJson(source?.date_info) || {};
    const primaryId = dateInfo.app_id || source?.app_id;
    const originalApps = type === 'week' && Array.isArray(dateInfo.apps)
      ? dateInfo.apps.filter(app => app?.app_id)
      : (type === 'day' && primaryId ? [{ app_id: primaryId }] : []);
    const ids = parseJson(settings.app_ids);
    const selectedIds = Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string' && id))] : [];
    const customIds = selectedIds.length ? (type === 'day' ? selectedIds.slice(0, 1) : selectedIds) : null;
    const entries = customIds
      ? customIds.map((app_id, index) => ({ app_id, position: index + 1, isFullscreen: false }))
      : originalApps;

    return [type, {
      settings, dateInfo, originalApps, entries, customIds,
      syncedAt: source?.synced_at || null,
      hasCache: Boolean(source),
    }];
  }));
}

async function getPickApplications(ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(`
    SELECT o.app_id, o.name_en, o.summary_en, o.description_en, o.metadata, o.screenshots,
           l.name_zh, l.summary_zh, l.description_zh, l.screenshots_zh,
           (NOT o.source_available OR COALESCE(l.is_hidden, false) OR
             (JSON_UNQUOTE(JSON_EXTRACT(o.metadata, '$._origin')) <=> 'builder')) AS unavailable
    FROM apps_original o
    LEFT JOIN apps_localized l ON o.app_id = l.app_id
    WHERE o.app_id IN ($1)
  `, [ids]);
  return new Map(rows.map(row => [row.app_id, row]));
}

function isPickVisible(app, customIds) {
  return app ? !app.unavailable : !customIds;
}

module.exports = { getPickSelections, getPickApplications, isPickVisible };
