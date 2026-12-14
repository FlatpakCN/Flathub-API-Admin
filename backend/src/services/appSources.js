const FLATPARK_REPO = 'https://dl.flatpark.org/flatpark.flatpakrepo';

function flatparkRefUrl(appId) {
  return new URL(`${encodeURIComponent(appId)}.flatpakref`, FLATPARK_REPO).href;
}

function upstreamFlatpakRefUrl(appId, source) {
  return source === 'flatpark'
    ? flatparkRefUrl(appId)
    : `https://dl.flathub.org/repo/appstream/${encodeURIComponent(appId)}.flatpakref`;
}

function appSourceFields(row, metadata) {
  const source = metadata._origin === 'builder' ? 'builder' : row.source;
  const available = source !== 'builder' && Boolean(row.source_available);
  const localRef = metadata._flatparkRefRevision && metadata._flatparkMedia?.flatpakref === metadata._flatparkRefRevision
    ? metadata._localFlatpakRef
    : null;
  return {
    source,
    source_available: available,
    arches: Array.isArray(metadata.arches) ? metadata.arches : null,
    branch: metadata.branch || null,
    flatpakref_url: available
      ? ((source === 'flatpark' && localRef) || upstreamFlatpakRefUrl(row.app_id, source))
      : null,
  };
}

module.exports = { FLATPARK_REPO, appSourceFields, flatparkRefUrl, upstreamFlatpakRefUrl };
