const { test } = require('node:test');
const assert = require('node:assert/strict');

const appId = 'org.example.Mirror';
const digest = 'a'.repeat(64);
const mirrorUrl = `https://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`;

function withEnv(values, callback) {
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return callback();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('install mirror accepts only FLATPAKREF_COS_URL origin and object path', () => {
  const { trustedMirror } = require('../src/controllers/installController');
  withEnv({
    FLATPAKREF_COS_URL: 'https://dl.flatpak.cn/',
    COS_URL: 'https://media.example.com',
  }, () => {
    assert.deepEqual(trustedMirror(mirrorUrl, appId), { url: mirrorUrl, digest });
    assert.equal(trustedMirror(
      `https://media.example.com/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://mirror.example.com/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://dl.flatpak.cn.evil.test/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `http://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://dl.flatpak.cn/apps/org.example.Other/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/other.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://dl.flatpak.cn/apps/${appId}/flatpakref/not-a-sha256/${appId}.flatpakref`, appId), null);
    assert.equal(trustedMirror(
      `https://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref?download=1`, appId), null);
  });
});

test('install mirror is disabled without a valid FLATPAKREF_COS_URL', () => {
  const { trustedMirror } = require('../src/controllers/installController');
  withEnv({ FLATPAKREF_COS_URL: undefined }, () => {
    assert.equal(trustedMirror(mirrorUrl, appId), null);
  });
  withEnv({ FLATPAKREF_COS_URL: 'http://dl.flatpak.cn' }, () => {
    assert.equal(trustedMirror(
      `http://dl.flatpak.cn/apps/${appId}/flatpakref/${digest}/${appId}.flatpakref`, appId), null);
  });
});
