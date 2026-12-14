const LEGACY_BUILD_APP = "JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._origin')) <=> 'builder'";
const FLATHUB_SYNC_APP = `source = 'flathub' AND NOT (${LEGACY_BUILD_APP})`;

/**
 * 清洗关键词数组：去掉 Flathub 上游数据中混入的首尾引号/空白/制表符，
 * 过滤空串并按原顺序去重
 * 例如 '"game' / '"USB' / '\tadventure"' → 'game' / 'USB' / 'adventure'
 * 上游条目为 { keyword, count } 对象（保留 count），兼容历史纯字符串形态
 */
function sanitizeKeywords(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const isObject = raw !== null && typeof raw === 'object';
    const value = isObject ? raw.keyword : raw;
    const k = String(value ?? '')
      .replace(/^[\s"'\u201c\u201d\u2018\u2019]+/, '')
      .replace(/[\s"'\u201c\u201d\u2018\u2019]+$/, '')
      .trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(isObject ? { ...raw, keyword: k } : k);
  }
  return out;
}

/**
 * 同一 App ID 优先采用 Flathub。保留人工本地化和同来源的媒体引用。
 */
async function upsertAppOriginal(db, appId, detail, source = 'flathub') {
  // MySQL evaluates the assignments in order. Update source after evaluating the media merge.
  const keepExisting = `(${LEGACY_BUILD_APP} OR (VALUES(source) = 'flatpark' AND source <> 'flatpark'))`;
  await db.query(`
    INSERT INTO apps_original (
      app_id, name_en, summary_en, description_en,
      developer_name, project_license, type,
      categories, screenshots, releases, metadata, keywords,
      urls, is_free_license, is_mobile_friendly, is_eol, source, synced_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NOW())
    ON DUPLICATE KEY UPDATE
      name_en = IF(${keepExisting}, name_en, VALUES(name_en)),
      summary_en = IF(${keepExisting}, summary_en, VALUES(summary_en)),
      description_en = IF(${keepExisting}, description_en, VALUES(description_en)),
      developer_name = IF(${keepExisting}, developer_name, VALUES(developer_name)),
      project_license = IF(${keepExisting}, project_license, VALUES(project_license)),
      type = IF(${keepExisting}, type, VALUES(type)),
      categories = IF(${keepExisting}, categories, VALUES(categories)),
      screenshots = IF(${keepExisting}, screenshots, VALUES(screenshots)),
      releases = IF(${keepExisting}, releases, VALUES(releases)),
      keywords = IF(${keepExisting}, keywords, VALUES(keywords)),
      urls = IF(${keepExisting}, urls, VALUES(urls)),
      is_free_license = IF(${keepExisting}, is_free_license, VALUES(is_free_license)),
      is_mobile_friendly = IF(${keepExisting}, is_mobile_friendly, VALUES(is_mobile_friendly)),
      is_eol = IF(${keepExisting}, is_eol, VALUES(is_eol)),
      source_available = IF(${keepExisting}, source_available, true),
      synced_at = IF(${keepExisting}, synced_at, NOW()),
      metadata = IF(${keepExisting}, metadata, JSON_MERGE_PATCH(
        VALUES(metadata),
        JSON_OBJECT(
          '_localLogo', IF(source = VALUES(source), JSON_EXTRACT(metadata, '$._localLogo'), NULL),
          '_localScreenshots', IF(source = VALUES(source), JSON_EXTRACT(metadata, '$._localScreenshots'), NULL),
          '_localFlatpakRef', IF(source = VALUES(source), JSON_EXTRACT(metadata, '$._localFlatpakRef'), NULL),
          '_flatparkMedia', IF(source = VALUES(source), JSON_EXTRACT(metadata, '$._flatparkMedia'), NULL),
          '_customLogo', JSON_EXTRACT(metadata, '$._customLogo')
        )
      )),
      source = IF(${keepExisting}, source, VALUES(source))
  `, [
    appId,
    detail.name || '',
    detail.summary || '',
    detail.description || '',
    detail.developer_name || '',
    detail.project_license || '',
    detail.type || 'desktop-application',
    JSON.stringify(detail.categories || []),
    JSON.stringify(detail.screenshots || []),
    JSON.stringify(detail.releases || []),
    JSON.stringify({
      ...(detail.metadata || {}),
      _icon: detail.icon || null,
      _icons: detail.icons || [],
    }),
    JSON.stringify(sanitizeKeywords(detail.keywords)),
    JSON.stringify(detail.urls || {}),
    detail.is_free_license || false,
    detail.isMobileFriendly || false,
    detail.is_eol || false,
    source,
  ]);

  await db.query(`
    INSERT INTO apps_localized (app_id, updated_at)
    VALUES ($1, NOW())
    ON DUPLICATE KEY UPDATE app_id = app_id
  `, [appId]);
}

module.exports = { upsertAppOriginal, sanitizeKeywords, FLATHUB_SYNC_APP };
