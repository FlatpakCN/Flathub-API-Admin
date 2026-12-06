const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');

test('HTTP contracts on MySQL 5.7', { skip: process.env.RUN_MYSQL_INTEGRATION !== '1' }, async () => {
  const db = require('../src/config/database');
  const { initDatabase, seedData } = require('../src/config/dbInit');
  const config = require('../src/config');
  assert.match(config.DB_NAME, /^flathub_test(?:_\w+)?$/, 'Use an isolated flathub_test database');
  let server;
  try {
    const { rows: [version] } = await db.query('SELECT VERSION() AS version');
    assert.match(version.version, /^5\.7\./);
    await initDatabase();
    await seedData();
    const app = require('../src/app');
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    let token;
    async function api(path, body, method, status = 200) {
      const res = await fetch(base + path, {
        method: method || (body ? 'POST' : 'GET'),
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: body && JSON.stringify(body),
      });
      const value = await res.json();
      assert.equal(res.status, status, path + ' ' + JSON.stringify(value));
      if (path !== '/health' && status === 200) assert.equal(value.code, 0, path);
      return value.data ?? value;
    }

    const appId = 'org.example.MigrationSmoke';
    const legacyAppId = 'org.example.LocalBuilder';
    for (const [id, name, metadata] of [
      [appId, 'Migration % Name', { _localLogo: 'https://example.com/logo.png' }],
      [legacyAppId, 'Builder Smoke', { _origin: 'builder', _localLogo: 'https://example.com/retired.png' }],
    ]) {
      await db.query(`
        INSERT INTO apps_original (app_id, name_en, categories, keywords, metadata, is_free_license)
        VALUES ($1, $2, '["Graphics"]', '["Pixel Art"]', $3, true)
        ON DUPLICATE KEY UPDATE metadata = VALUES(metadata)
      `, [id, name, JSON.stringify(metadata)]);
    }
    const { status } = await api('/health');
    assert.equal(status, 'ok');
    const login = await api('/api/admin/auth/login', { username: 'admin', password: config.SUPER_ADMIN_PASSWORD });
    token = login.token;
    assert.ok(token);
    await api('/api/v2/collection/category', undefined, undefined, 404);
    for (const endpoint of [
      '/api/v2/appstream', '/api/v2/appstream?detail=1', '/api/v2/collection/category/graphic',
      '/api/v2/collection/recommended', '/api/v2/app-collections/hot', '/api/v2/app-collections/trending',
      '/api/v2/appstream/' + appId, '/api/v2/auth/session', '/api/v2/notifications', '/api/v2/user/comments',
      '/api/admin/auth/me', '/api/admin/dashboard/stats', '/api/admin/apps?keyword=Migration',
      '/api/admin/users', '/api/admin/roles', '/api/admin/permissions', '/api/admin/operations',
      '/api/admin/system/config', '/api/admin/operation-logs?startDate=2026-01-01&endDate=2026-12-06',
      '/api/admin/meta/associated-apps?type=categories&key=Graphics',
      '/api/admin/meta/associated-apps?type=keywords&key=Pixel%20Art',
      '/api/admin/sync/logs', '/api/admin/backup/tasks', '/api/admin/apps/translate-jobs',
      '/api/admin/sensitive-words', '/api/admin/sensitive-words/stats', '/api/admin/comments', '/api/admin/user-collections',
    ]) await api(endpoint);

    assert.equal((await api('/api/v2/search?keyword=%25&category=graphic&keyword_tag=PIXEL')).total, 1);
    assert.equal((await api('/api/v2/search?keyword=Builder')).total, 0);
    await api('/api/v2/appstream/' + legacyAppId, undefined, undefined, 404);
    await api('/api/admin/builder/config', undefined, undefined, 404);

    await db.query(
      "INSERT INTO system_config (`key`, value) VALUES ('builder_config', '{}') ON DUPLICATE KEY UPDATE value = VALUES(value)"
    );
    const settings = await api('/api/admin/system/config');
    assert.equal(Object.hasOwn(settings, 'builder_config'), false);
    const saved = await api('/api/admin/system/config', { deepseek_model: 'fixture-model' }, 'PUT');
    assert.equal(saved.deepseek_model, 'fixture-model');
    assert.equal(Object.hasOwn(saved, 'builder_config'), false);

    await db.query(`
      INSERT INTO apps_localized (app_id, is_recommended) VALUES ($1, true), ($2, true)
      ON DUPLICATE KEY UPDATE is_recommended = true
    `, [appId, legacyAppId]);
    assert.deepEqual((await api('/api/v2/collection/recommended')).map((item) => item.app_id), [appId]);
    const historicApps = [legacyAppId, appId];
    const historicHits = historicApps.map((app_id) => ({ app_id }));
    await db.query(`
      INSERT INTO collection_localized (collection_type, app_ids) VALUES ('domestic', $1)
      ON DUPLICATE KEY UPDATE app_ids = VALUES(app_ids)
    `, [JSON.stringify(historicApps)]);
    await db.query(`
      INSERT INTO collection_cache (collection_type, raw_data) VALUES ('popular', $1)
      ON DUPLICATE KEY UPDATE raw_data = VALUES(raw_data)
    `, [JSON.stringify({ hits: historicHits })]);
    const curated = await api('/api/v2/collection/domestic');
    assert.deepEqual(curated.map((item) => item.app_id), [appId]);
    const popular = await api('/api/v2/collection/popular?hitsPerPage=1&pageSize=1');
    assert.deepEqual(popular.hits.map((item) => item.app_id), [appId]);
    await db.query(`
      INSERT INTO app_picks (pick_type, app_id, date_info) VALUES ('day', $1, $2), ('week', $1, $3)
      ON DUPLICATE KEY UPDATE app_id = VALUES(app_id), date_info = VALUES(date_info)
    `, [legacyAppId, JSON.stringify({ app_id: legacyAppId }), JSON.stringify({ apps: historicHits })]);
    await api('/api/v2/app-picks/app-of-the-day', undefined, undefined, 404);
    const weekly = await api('/api/v2/app-picks/apps-of-the-week');
    assert.deepEqual(weekly.apps.map((item) => item.app_id), [appId]);

    const collection = await api('/api/v2/user/collections', { name: '迁移🧪' });
    assert.match(collection.id, /^[a-f\d-]{36}$/);
    const members = '/api/v2/user/collections/' + collection.id + '/apps';
    assert.equal((await api(members, { appId })).added, true);
    assert.equal((await api(members, { appId })).added, false);
    await api(members, { appId: legacyAppId }, 'POST', 404);
    await db.query(`
      INSERT INTO user_collection_apps (collection_id, app_id) VALUES ($1, $2)
    `, [collection.id, legacyAppId]);
    assert.equal((await api('/api/v2/user/collections?contains=' + appId)).list.find((item) => item.id === collection.id).containsApp, true);
    for (const endpoint of [members, '/api/v2/app-collections?sort=hot', '/api/v2/app-collections/for-app/' + appId]) {
      await api(endpoint);
    }
    const favorite = { type: 'collection', id: collection.id };
    assert.equal((await api('/api/v2/user/favorites', favorite)).added, true);
    assert.equal((await api('/api/v2/user/favorites', favorite)).added, false);
    assert.deepEqual((await api('/api/v2/user/favorites?type=collection')).list[0].icons, ['https://example.com/logo.png']);

    const comment = await api('/api/v2/comments', { targetType: 'app', targetKey: appId, content: '测试评论' });
    await api('/api/v2/comments?targetType=app&targetKey=' + appId);
    assert.equal((await api('/api/admin/comments/' + comment.id + '/pin', { pinned: true }, 'PUT')).is_pinned, true);
    await api('/api/admin/comments/' + comment.id, undefined, 'DELETE');
    const role = await api('/api/admin/roles', { name: 'Migration smoke ' + Date.now() });
    await api('/api/admin/roles/' + role.id, { name: role.name, description: 'test' }, 'PUT');
    await api('/api/admin/roles/' + role.id, undefined, 'DELETE');

    const backup = await api('/api/admin/backup/task', {}, 'POST');
    assert.equal((await api('/api/admin/backup/task/' + backup.taskId)).status, 'pending');
    await api('/api/admin/backup/task/' + backup.taskId, undefined, 'DELETE');
    const translation = await api('/api/admin/apps/batch-ai-translate', { app_ids: [appId] });
    assert.equal((await api('/api/admin/apps/ai-translate-status/' + translation.jobId)).status, 'pending');
    await api('/api/admin/apps/ai-translate-cancel', { jobId: translation.jobId });
    assert.equal((await api('/api/admin/apps/ai-translate-status/' + translation.jobId)).status, 'cancelled');
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.end();
  }
});
