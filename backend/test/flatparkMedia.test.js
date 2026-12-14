const { test } = require('node:test');
const assert = require('node:assert/strict');

const appId = 'org.example.Flatpakref';
const digest = 'a'.repeat(64);
const mirrorUrl = `https://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`;

function entry(metadata) {
  return {
    id: appId,
    icon: null,
    detail: { screenshots: [], metadata: { _flatparkRefRevision: 'rev-1' } },
    metadata,
  };
}

const synced = {
  _flatparkMedia: {
    flatpakref: 'rev-1',
    flatpakrefHash: digest,
    flatpakrefCheckedAt: new Date().toISOString(),
  },
};

test('flatpakref media refresh backfills old bucket links and skips new bucket links', () => {
  const { mediaChanges } = require('../src/services/flatparkSync');
  const previous = process.env.FLATPAKREF_COS_URL;
  process.env.FLATPAKREF_COS_URL = 'https://dl.flatpak.cn';
  try {
    // 同哈希但链接仍指向旧桶：必须补传
    assert.equal(mediaChanges(entry({
      ...synced,
      _localFlatpakRef: `https://media.example.com/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`,
    })).updateFlatpakref, true);
    // 同哈希且已在新桶：跳过
    assert.equal(mediaChanges(entry({ ...synced, _localFlatpakRef: mirrorUrl })).updateFlatpakref, false);
    // 链接缺失：重新上传
    assert.equal(mediaChanges(entry({ ...synced })).updateFlatpakref, true);
  } finally {
    if (previous === undefined) delete process.env.FLATPAKREF_COS_URL;
    else process.env.FLATPAKREF_COS_URL = previous;
  }
});

test('flatpakref media refresh retries when the mirror domain is not configured', () => {
  const { mediaChanges } = require('../src/services/flatparkSync');
  const previous = process.env.FLATPAKREF_COS_URL;
  delete process.env.FLATPAKREF_COS_URL;
  try {
    assert.equal(mediaChanges(entry({ ...synced, _localFlatpakRef: mirrorUrl })).updateFlatpakref, true);
  } finally {
    if (previous === undefined) delete process.env.FLATPAKREF_COS_URL;
    else process.env.FLATPAKREF_COS_URL = previous;
  }
});
