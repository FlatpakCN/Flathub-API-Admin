const { test } = require('node:test');
const assert = require('node:assert/strict');
const { downloadFlatparkRepo, downloadFlatpakRef } = require('../src/services/flatparkRefs');

test('FlatPark .flatpakref preserves the upstream bytes and uses the repository signing key', async (context) => {
  const id = 'org.example.FlatPark';
  const remote = 'https://dl.flatpark.org/';
  const key = 'dGVzdC1rZXk=';
  const repo = `[Flatpak Repo]\nUrl=${remote}\nGPGKey=${key}\n`;
  const ref = `[Flatpak Ref]\r\nName=${id}\r\nBranch=stable\r\nUrl=${remote}\r\nGPGKey=${key}\r\nIsRuntime=false\r\nRuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo\r\n`;
  context.mock.method(global, 'fetch', async url => {
    if (url === `${remote}flatpark.flatpakrepo`) return new Response(repo);
    assert.equal(url, `${remote}${id}.flatpakref`);
    return new Response(ref);
  });
  const descriptor = await downloadFlatparkRepo();
  assert.equal(descriptor.key, key);
  assert.deepEqual(await downloadFlatpakRef(id, descriptor.key), Buffer.from(ref));
  await assert.rejects(downloadFlatpakRef(id, 'old-key'), /发布信息不一致/);
});
