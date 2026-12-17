const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { test } = require('node:test');

const integration = { skip: process.env.RUN_MYSQL_INTEGRATION !== '1' };

test('HTTP contracts on MySQL 5.7', integration, async (context) => {
  const db = require('../src/config/database');
  const { initDatabase, seedData } = require('../src/config/dbInit');
  const config = require('../src/config');
  assert.match(config.DB_NAME, /^flathub_test(?:_\w+)?$/, 'Use an isolated flathub_test database');
  let server;
  try {
    const { rows: [version] } = await db.query('SELECT VERSION() AS version');
    assert.match(version.version, /^5\.7\./);
    await initDatabase();
    await initDatabase();
    const { rows: applied } = await db.query('SELECT filename FROM schema_migrations ORDER BY filename');
    assert.equal(applied[0].filename, '001_initial.sql');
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
          // 集成测试直接改库后要求立即读回，绕过接口的进程内缓存
          'Cache-Control': 'no-cache',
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
    const readiness = await fetch(base + '/ready');
    assert.equal(readiness.status, 200);
    assert.equal((await readiness.json()).status, 'ok');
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

    const detailPath = `/api/v2/appstream/${appId}?countView=0`;
    const downloadPath = `/api/v2/appstream/${appId}/downloads`;
    assert.equal((await api(detailPath)).download_count, 0);
    await api(downloadPath, { action: 'open_command' }, 'POST', 400);
    await api(`/api/v2/appstream/${legacyAppId}/downloads`, { action: 'install' }, 'POST', 404);
    await api('/api/v2/appstream/org.example.Missing/downloads', { action: 'install' }, 'POST', 404);
    const reported = await Promise.all([
      api(downloadPath, { action: 'install' }),
      api(downloadPath, { action: 'copy_command' }),
    ]);
    assert.deepEqual(reported.map(item => item.download_count).sort(), [1, 2]);
    assert.equal((await api(detailPath)).download_count, 2);
    assert.equal((await api('/api/v2/appstream?detail=1')).list.find(item => item.id === appId).download_count, 2);
    const officialDetail = await fetch(`${base}/api/v2/flathub/appstream/${appId}`);
    assert.equal(officialDetail.status, 200);
    assert.equal(Object.hasOwn(await officialDetail.json(), 'download_count'), false);

    const dayInChina = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dayStats = await api(`/api/admin/downloads/summary?period=day&date=${dayInChina}`);
    assert.deepEqual(dayStats.selected, { downloads: 2, installClicks: 1, commandCopies: 1 });
    assert.equal(dayStats.totals.lifetime, 2);
    assert.equal(dayStats.totals.day, 2);
    assert.deepEqual(dayStats.trend, [{ date: dayInChina, installClicks: 1, commandCopies: 1 }]);
    const events = await api(`/api/admin/downloads/details?period=day&date=${dayInChina}&view=events&appId=${appId}`);
    assert.equal(events.total, 2);
    assert.deepEqual(events.list.map(row => row.action).sort(), ['copy_command', 'install']);
    assert.ok(events.list.every(row => row.appId === appId && row.occurredAt.startsWith(dayInChina)));
    assert.equal((await fetch(`${base}/api/admin/downloads/summary`)).status, 401);
    await api('/api/admin/downloads/summary?period=day&date=2024-02-30', undefined, undefined, 400);

    await db.query(`
      INSERT INTO app_download_daily (download_date, app_id, install_clicks, command_copies)
      VALUES ('2024-02-25', $1, 1, 0), ('2024-02-29', $1, 2, 0), ('2024-03-01', $1, 0, 3), ('2024-04-01', $1, 0, 4)
    `, [appId]);
    // 10 次带日期的下载和 9 次开始记录明细前的历史累计量。
    await db.query('UPDATE app_download_total SET download_count = download_count + 19 WHERE app_id = $1', [appId]);
    for (const [period, downloads, from, to] of [
      ['week', 5, '2024-02-26', '2024-03-03'],
      ['month', 3, '2024-03-01', '2024-03-31'],
      ['quarter', 6, '2024-01-01', '2024-03-31'],
      ['year', 10, '2024-01-01', '2024-12-31'],
    ]) {
      const summary = await api(`/api/admin/downloads/summary?period=${period}&date=2024-03-01`);
      assert.deepEqual([summary.range.from, summary.range.to, summary.selected.downloads], [from, to, downloads]);
      assert.equal(summary.ranking[0].appId, appId);
      assert.equal(summary.ranking[0].downloads, downloads);
    }
    const lifetimeStats = await api('/api/admin/downloads/summary?period=all');
    assert.deepEqual(lifetimeStats.selected, { downloads: 21, installClicks: 4, commandCopies: 8 });
    assert.equal(lifetimeStats.ranking[0].downloads, 21);
    const detailsPath = `/api/admin/downloads/details?period=week&date=2024-03-01&appId=${appId}&pageSize=1`;
    const firstPage = await api(detailsPath + '&page=1');
    assert.equal(firstPage.total, 2);
    assert.deepEqual(firstPage.list[0], {
      date: '2024-03-01', appId, appName: 'Migration % Name', downloads: 3, installClicks: 0, commandCopies: 3,
    });
    assert.equal((await api(detailsPath + '&page=2')).list[0].date, '2024-02-29');
    assert.equal((await api('/api/admin/downloads/details?period=all&keyword=%25')).total, 5);
    assert.equal((await api('/api/admin/downloads/details?period=all&keyword=missing')).total, 0);

    const flatparkId = 'org.example.FlatParkSmoke';
    const { upsertAppOriginal } = require('../src/services/appSyncStore');
    await db.transaction(tx => upsertAppOriginal(tx, flatparkId, {
      name: 'FlatPark smoke', metadata: { arches: ['x86_64'], branch: 'stable' },
    }, 'flatpark'));
    const flatparkDetail = await api(`/api/v2/appstream/${flatparkId}?countView=0`);
    assert.equal(flatparkDetail.source, 'flatpark');
    assert.deepEqual(flatparkDetail.arches, ['x86_64']);
    assert.equal(flatparkDetail.flatpakref_url, `https://dl.flatpark.org/${flatparkId}.flatpakref`);
    const originalFetch = global.fetch;
    const descriptor = `[Flatpak Ref]\nName=${flatparkId}\nBranch=stable\nUrl=https://dl.flatpark.org/\nGPGKey=fixture\nIsRuntime=false\n`;
    const refDigest = createHash('sha256').update(descriptor).digest('hex');
    process.env.FLATPAKREF_COS_URL = 'https://dl.flatpak.cn';
    const mirrorUrl = `https://dl.flatpak.cn/apps/${flatparkId}/flatpakref/${refDigest}/${flatparkId}.flatpakref`;
    const untrustedUrl = `https://mirror.example.com/apps/${flatparkId}/flatpakref/${refDigest}/${flatparkId}.flatpakref`;
    const mismatchUrl = `https://dl.flatpak.cn/apps/${flatparkId}/flatpakref/${'b'.repeat(64)}/${flatparkId}.flatpakref`;
    let refAttempts = 0;
    let mirrorAttempts = 0;
    let untrustedAttempts = 0;
    let mismatchAttempts = 0;
    context.mock.method(global, 'fetch', async (url, options) => {
      if (url === flatparkDetail.flatpakref_url) {
        return ++refAttempts === 1 ? new Response(null, { status: 503 }) : new Response(descriptor);
      }
      if (url === mirrorUrl) {
        mirrorAttempts++;
        return new Response(descriptor);
      }
      if (url === untrustedUrl) {
        untrustedAttempts++;
        return new Response(descriptor);
      }
      if (url === mismatchUrl) {
        mismatchAttempts++;
        return new Response(descriptor);
      }
      return originalFetch(url, options);
    });
    const installUrl = `${base}/api/v2/install/${flatparkId}.flatpakref`;
    const refResponse = await fetch(`${installUrl}?source=flatpark`);
    assert.equal(refResponse.status, 200);
    assert.match(refResponse.headers.get('content-type'), /^application\/vnd\.flatpak\.ref/);
    assert.equal(refResponse.headers.get('x-flatpak-source'), 'flatpark');
    assert.equal(await refResponse.text(), descriptor);
    assert.equal((await fetch(`${installUrl}?source=flathub`)).status, 404);
    assert.equal(refAttempts, 2);
    assert.equal((await api(`/api/v2/appstream/${flatparkId}?countView=0`)).download_count, 0);

    // 新镜像域名可用：详情返回新桶地址，安装接口校验 App ID / 路径 / SHA256 后直接回源新桶
    const mirrorMetadata = {
      _flatparkRefRevision: 'fixture-ref',
      _flatparkMedia: { flatpakref: 'fixture-ref' },
      _localFlatpakRef: mirrorUrl,
    };
    await db.query(
      'UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON)) WHERE app_id = $2',
      [JSON.stringify(mirrorMetadata), flatparkId]
    );
    assert.equal((await api(`/api/v2/appstream/${flatparkId}?countView=0`)).flatpakref_url, mirrorUrl);
    const mirroredRef = await fetch(`${installUrl}?source=flatpark`);
    assert.equal(mirroredRef.status, 200);
    assert.equal(await mirroredRef.text(), descriptor);
    assert.equal(mirrorAttempts, 1);

    // 其他镜像域名不被信任：详情保留库中链接，但安装接口回退 FlatPark 官方地址
    await db.query(
      'UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON)) WHERE app_id = $2',
      [JSON.stringify({ ...mirrorMetadata, _localFlatpakRef: untrustedUrl }), flatparkId]
    );
    assert.equal((await api(`/api/v2/appstream/${flatparkId}?countView=0`)).flatpakref_url, untrustedUrl);
    const untrustedRef = await fetch(`${installUrl}?source=flatpark`);
    assert.equal(untrustedRef.status, 200);
    assert.equal(await untrustedRef.text(), descriptor);
    assert.equal(untrustedAttempts, 0);

    // 新镜像域名但对象路径中的 SHA256 与文件内容不一致：同样回退 FlatPark 官方地址
    await db.query(
      'UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON)) WHERE app_id = $2',
      [JSON.stringify({ ...mirrorMetadata, _localFlatpakRef: mismatchUrl }), flatparkId]
    );
    const mismatchRef = await fetch(`${installUrl}?source=flatpark`);
    assert.equal(mismatchRef.status, 200);
    assert.equal(await mismatchRef.text(), descriptor);
    assert.equal(mismatchAttempts, 1);
    assert.equal(refAttempts, 4);
    assert.deepEqual((await api('/api/v2/appstream?source=flatpark')).list, [flatparkId]);
    assert.equal((await api('/api/v2/search?source=flatpark')).list[0].source, 'flatpark');
    assert.equal((await fetch(`${base}/api/v2/flathub/appstream/${flatparkId}`)).status, 404);
    assert.equal((await (await fetch(`${base}/api/v2/flathub/appstream`)).json()).includes(flatparkId), false);
    await db.query('UPDATE apps_localized SET name_zh = $1 WHERE app_id = $2', ['译名', flatparkId]);
    await db.transaction(tx => upsertAppOriginal(tx, flatparkId, { name: 'Flathub smoke' }));
    await db.transaction(tx => upsertAppOriginal(tx, flatparkId, { name: 'Old FlatPark data' }, 'flatpark'));
    const promoted = await api(`/api/v2/appstream/${flatparkId}?countView=0`);
    assert.equal(promoted.name, '译名');
    assert.equal(promoted.source, 'flathub');
    assert.equal((await fetch(`${installUrl}?source=flatpark`)).status, 404);
    const compat = await fetch(`${base}/api/v2/flathub/appstream/${flatparkId}`, { headers: { 'Cache-Control': 'no-cache' } });
    assert.equal(compat.status, 200);
    const compatDetail = await compat.json();
    assert.equal(compatDetail.name, 'Flathub smoke');
    assert.equal('source' in compatDetail, false);
    const seedViews = await db.query('SELECT count FROM app_view_daily WHERE app_id = $1', [appId]);
    const hiddenAppId = 'org.example.HiddenSummary';
    await db.query('INSERT INTO apps_original (app_id, name_en) VALUES ($1, $2)', [hiddenAppId, 'Hidden']);
    await db.query('INSERT INTO apps_localized (app_id, is_hidden) VALUES ($1, true)', [hiddenAppId]);
    await api(`/api/v2/appstream/${hiddenAppId}/downloads`, { action: 'install' }, 'POST', 404);
    const summaryUrl = '/api/v2/appstream/batch/summary';
    const summaries = await api(`${summaryUrl}?id=${legacyAppId}&id=${hiddenAppId}&id=${appId}&id=missing&id=${appId}`);
    assert.deepEqual(summaries.map(({ id, name, icon }) => ({ id, name, icon })), [
      { id: appId, name: 'Migration % Name', icon: 'https://example.com/logo.png' },
    ]);
    assert.deepEqual(await db.query('SELECT count FROM app_view_daily WHERE app_id = $1', [appId]), seedViews);
    await api(summaryUrl, undefined, undefined, 400);
    assert.equal((await api('/api/v2/app-collections/hot')).kind, 'hot');
    assert.equal((await api('/api/v2/app-collections/trending')).kind, 'trending');
    await api('/api/admin/builder/config', undefined, undefined, 404);

    await db.query(
      "INSERT INTO system_config (`key`, value) VALUES ('builder_config', '{}') ON DUPLICATE KEY UPDATE value = VALUES(value)"
    );
    const settings = await api('/api/admin/system/config');
    assert.equal(Object.hasOwn(settings, 'builder_config'), false);
    const saved = await api('/api/admin/system/config', { deepseek_model: 'fixture-model' }, 'PUT');
    assert.equal(saved.deepseek_model, 'fixture-model');
    assert.equal(Object.hasOwn(saved, 'builder_config'), false);
    assert.equal(saved.deepseek_api_key_configured, false);
    assert.equal(Object.hasOwn(saved, 'cos_config'), false);
    process.env.CONFIG_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
    const fixtureKey = 'fixture-' + randomBytes(12).toString('hex');
    const changed = await api('/api/admin/system/config', { deepseek_api_key: fixtureKey }, 'PUT');
    assert.equal(changed.deepseek_api_key_configured, true);
    assert.equal(Object.hasOwn(changed, 'deepseek_api_key'), false);
    const { rows: [stored] } = await db.query("SELECT value FROM system_config WHERE `key` = 'deepseek_api_key'");
    assert.match(stored.value, /^enc:v1:/);
    const { loadDeepSeekConfig, loadCosConfig } = require('../src/config/serviceSettings');
    assert.equal((await loadDeepSeekConfig()).deepseek_api_key, fixtureKey);
    const cosSecretId = 'fixture-cos-id';
    const cosSecretKey = 'fixture-cos-key';
    const storage = await api('/api/admin/system/config', {
      cos_bucket: 'fixture-1250000000', cos_region: 'ap-test',
      cos_secret_id: cosSecretId, cos_secret_key: cosSecretKey,
    }, 'PUT');
    assert.equal(storage.cos_secret_id_configured, true);
    assert.equal(storage.cos_secret_key_configured, true);
    assert.equal(Object.hasOwn(storage, 'cos_secret_key'), false);
    await api('/api/admin/system/config', { cos_url: 'https://media.example.test' }, 'PUT');
    const effectiveCos = await loadCosConfig();
    assert.equal(effectiveCos.secret_id, cosSecretId);
    assert.equal(effectiveCos.secret_key, cosSecretKey);
    assert.equal(effectiveCos.cos_url, 'https://media.example.test');
    const { rows: [canonical] } = await db.query("SELECT value FROM system_config WHERE `key` = 'cos_config'");
    assert.match(JSON.parse(canonical.value).secret_key, /^enc:v1:/);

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

    const alternateAppId = 'org.example.AdminCatalogOrder';
    await db.query(`INSERT INTO apps_original (app_id, name_en) VALUES ($1, $2)
      ON DUPLICATE KEY UPDATE name_en = VALUES(name_en)`, [alternateAppId, 'Manual app']);
    await db.query(`INSERT INTO apps_localized (app_id, description_zh) VALUES ($1, $2)
      ON DUPLICATE KEY UPDATE description_zh = VALUES(description_zh)`, [alternateAppId, '仅描述已本地化']);
    assert.equal((await api('/api/admin/apps?keyword=AdminCatalogOrder&localized=yes')).list[0].is_localized, true);
    assert.deepEqual((await api('/api/admin/apps?keyword=LocalBuilder&dataFilter=public')).list, []);
    await api('/api/admin/collection/localized', [{
      collection_type: 'popular', app_ids: [alternateAppId, legacyAppId, appId],
    }], 'PUT');
    const savedCollections = await api('/api/admin/collection/localized');
    assert.deepEqual(savedCollections.find(item => item.collection_type === 'popular').apps.map(item => item.app_id),
      [alternateAppId, legacyAppId, appId]);
    assert.deepEqual((await api('/api/v2/collection/popular?pageSize=1')).hits.map(item => item.app_id), [alternateAppId]);
    assert.deepEqual((await api('/api/v2/collection/popular?pageSize=1&page=2')).hits.map(item => item.app_id), [appId]);
    await api('/api/admin/collection/localized', [{ collection_type: 'popular', app_ids: [] }], 'PUT');
    assert.deepEqual((await api('/api/v2/collection/popular')).hits, []);
    await api('/api/admin/collection/localized', [{ collection_type: 'popular', app_ids: null }], 'PUT');
    assert.deepEqual((await api('/api/v2/collection/popular')).hits.map(item => item.app_id), [appId]);

    await api('/api/admin/app-picks/localized', { pick_type: 'day', app_ids: [alternateAppId, appId] }, 'PUT', 400);
    await api('/api/admin/app-picks/localized', { pick_type: 'day', app_ids: [legacyAppId] }, 'PUT', 400);
    await api('/api/admin/app-picks/localized', { pick_type: 'day', app_ids: [alternateAppId] }, 'PUT');
    await api('/api/admin/app-picks/localized', { pick_type: 'week', app_ids: [alternateAppId, appId] }, 'PUT');
    const dailyPick = await api('/api/v2/app-picks/app-of-the-day');
    assert.equal(dailyPick.app_id, alternateAppId);
    assert.equal(dailyPick.name, 'Manual app');
    const adminPicks = await api('/api/admin/app-picks/localized');
    assert.equal(adminPicks.find(item => item.pick_type === 'day').default_apps[0].app_id, legacyAppId);
    const dashboard = await api('/api/admin/dashboard/stats');
    assert.equal(dashboard.todayPick.app_id, alternateAppId);
    assert.deepEqual(dashboard.weekPicks.map(item => item.app_id), [alternateAppId, appId]);
    assert.deepEqual((await api('/api/v2/app-picks/apps-of-the-week')).apps.map(item => item.app_id), [alternateAppId, appId]);
    await api('/api/admin/app-picks/localized', { pick_type: 'day', app_ids: null }, 'PUT');
    await api('/api/admin/app-picks/localized', { pick_type: 'week', app_ids: null }, 'PUT');
    await api('/api/v2/app-picks/app-of-the-day', undefined, undefined, 404);
    await db.query('DELETE FROM apps_localized WHERE app_id = $1', [alternateAppId]);
    await db.query('DELETE FROM apps_original WHERE app_id = $1', [alternateAppId]);

    const collection = await api('/api/v2/user/collections', { name: '迁移🧪' });
    assert.match(collection.id, /^[a-f\d-]{36}$/);
    const adminCollection = await api('/api/admin/user-collections', {
      collections: [{ name: '管理员应用集', description: '管理端批量创建', apps: [appId] }],
    });
    assert.equal(adminCollection.list.length, 1);
    assert.equal(adminCollection.list[0].appCount, 1);
    assert.equal(adminCollection.list[0].apps[0], appId);
    const adminAppend = await api('/api/admin/user-collections/' + adminCollection.list[0].id + '/apps', {
      appIds: [appId],
    });
    assert.equal(adminAppend.added, 0);
    assert.equal(adminAppend.existing, 1);
    const adminUpdated = await api('/api/admin/user-collections/' + adminCollection.list[0].id, {
      description: '管理端更新说明',
    }, 'PATCH');
    assert.equal(adminUpdated.description, '管理端更新说明');
    const adminRemoved = await api('/api/admin/user-collections/' + adminCollection.list[0].id + '/apps/remove', {
      appIds: [appId],
    });
    assert.equal(adminRemoved.removed, 1);
    const members = '/api/v2/user/collections/' + collection.id + '/apps';
    assert.equal((await api(members, { appId })).added, true);
    assert.equal((await api(members, { appId })).added, false);
    await api(members, { appId: legacyAppId }, 'POST', 404);
    await db.query(`
      INSERT INTO user_collection_apps (collection_id, app_id) VALUES ($1, $2)
    `, [collection.id, legacyAppId]);
    assert.equal((await api('/api/v2/user/collections?contains=' + appId)).list.find((item) => item.id === collection.id).containsApp, true);
    assert.deepEqual((await api('/api/admin/user-collections/' + collection.id + '/apps')).list.map(item => item.app_id), [appId]);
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
    const account = await api('/api/admin/users', {
      username: 'migration-test-' + randomBytes(6).toString('hex'),
      password: randomBytes(16).toString('hex'),
      roleId: role.id,
    });
    assert.equal(account.role_id, role.id);
    assert.equal((await api('/api/admin/users/' + account.id, { roleId: null }, 'PUT')).role_id, null);
    await api('/api/admin/users/' + account.id, undefined, 'DELETE');
    await api('/api/admin/roles/' + role.id, undefined, 'DELETE');

    const backup = await api('/api/admin/backup/task', {}, 'POST');
    assert.equal((await api('/api/admin/backup/task/' + backup.taskId)).status, 'pending');
    await api('/api/admin/backup/task/' + backup.taskId, undefined, 'DELETE');
    const cosUploads = require('../src/utils/cosUploads');
    const archiveObjects = new Map();
    const fakeCos = {
      async uploadFile({ Key, FilePath }) {
        archiveObjects.set(Key, await readFile(FilePath));
      },
      async headObject({ Key }) {
        const archive = archiveObjects.get(Key);
        assert.ok(archive);
        return { headers: { 'content-length': archive.length, etag: createHash('sha256').update(archive).digest('hex') } };
      },
      async getObject({ Key, IfMatch, Output }) {
        assert.equal(IfMatch, (await this.headObject({ Key })).headers.etag);
        Output.end(archiveObjects.get(Key));
        await once(Output, 'close');
      },
    };
    context.mock.method(cosUploads, 'getBackupCos', async () => ({ cos: fakeCos, bucket: 'private-test', region: 'test' }));
    const backupTasks = require('../src/services/backupTaskManager');
    const { runNextBackup } = require('../src/services/backupWorker');
    const exportId = await backupTasks.createTaskRecord('backup');
    assert.equal(await runNextBackup(), true);
    const exported = await backupTasks.getTask(exportId);
    assert.equal(exported.status, 'completed');
    await db.query('UPDATE apps_original SET name_en = $1 WHERE app_id = $2', ['Changed after backup', appId]);
    const restoreId = await backupTasks.createTaskRecord('restore', { filename: exported.result.filename });
    assert.equal(await runNextBackup(), true);
    assert.equal((await backupTasks.getTask(restoreId)).status, 'completed');
    const { rows: [restored] } = await db.query('SELECT name_en FROM apps_original WHERE app_id = $1', [appId]);
    assert.equal(restored.name_en, 'Migration % Name');
    const translation = await api('/api/admin/apps/batch-ai-translate', { app_ids: [appId] });
    assert.equal((await api('/api/admin/apps/ai-translate-status/' + translation.jobId)).status, 'pending');
    await api('/api/admin/apps/ai-translate-cancel', { jobId: translation.jobId });
    assert.equal((await api('/api/admin/apps/ai-translate-status/' + translation.jobId)).status, 'cancelled');
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.end();
  }
});

test('FlatPark limits, refreshes, and withdraws availability only after a successful snapshot', integration, async (context) => {
  const db = require('../src/config/database');
  const config = require('../src/config');
  assert.match(config.DB_NAME, /^flathub_test(?:_\w+)?$/);
  const { initDatabase } = require('../src/config/dbInit');
  await initDatabase();
  const fixture = (id, version) => [id, {
    id, icon: null, key: 'fixture-key',
    detail: { name: id, screenshots: [], metadata: { _flatparkSnapshot: version, _flatparkRefRevision: `ref-${version}` } },
  }];
  const stays = 'org.example.FlatParkStays';
  const removed = 'org.example.FlatParkRemoved';
  const overlap = 'org.example.FlatParkOverlap';
  let catalog = new Map([fixture(stays, '1'), fixture(removed, '1'), fixture(overlap, '1')]);
  let sourceFails = false;
  context.mock.method(require('../src/services/flatparkCatalog'), 'loadFlatparkCatalog', async () => {
    if (sourceFails) throw new Error('fixture download failed');
    return catalog;
  });
  context.mock.method(require('../src/services/syncService'), 'fetchFlathubAppIds', async () => [overlap]);
  const originalRef = Buffer.from(`[Flatpak Ref]\nName=${removed}\nBranch=stable\n`);
  process.env.FLATPAKREF_COS_URL = 'https://dl.flatpak.cn';
  process.env.FLATPAKREF_COS_BUCKET = 'flatpakref-1250000000';
  process.env.FLATPAKREF_COS_REGION = 'ap-test';
  process.env.COS_SECRET_ID = 'AKIDfixture';
  process.env.COS_SECRET_KEY = 'fixture-secret';
  const flatpakrefUploads = [];
  let flatpakrefUploadFails = false;
  context.mock.method(require('../src/services/flatparkRefs'), 'downloadFlatpakRef', async () => originalRef);
  context.mock.method(require('../src/utils/cosHelper'), 'uploadFlatpakref', async (key, content) => {
    if (flatpakrefUploadFails) throw new Error('fixture upload failed');
    flatpakrefUploads.push({ key, content });
    return `https://dl.flatpak.cn/${key}`;
  });
  context.mock.method(require('../src/utils/cosHelper'), 'uploadBuffer', async (key) => `https://media.example.com/${key}`);
  const { syncFlatpark } = require('../src/services/flatparkSync');
  async function originals() {
    return (await db.query(`
      SELECT app_id, source_available, JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._flatparkSnapshot')) AS version
      FROM apps_original WHERE app_id IN ($1) ORDER BY app_id
    `, [[stays, removed, overlap]])).rows;
  }
  try {
    const preview = await syncFlatpark({ dryRun: true });
    assert.deepEqual(preview.added, [removed, stays]);
    assert.deepEqual(preview.overlapping, [overlap]);
    assert.deepEqual(await originals(), []);
    assert.equal((await syncFlatpark()).changed, 2);
    catalog = new Map([fixture(stays, '2'), fixture(overlap, '1')]);
    sourceFails = true;
    await assert.rejects(syncFlatpark(), /fixture download failed/);
    assert.equal((await originals())[0].source_available, true);
    sourceFails = false;
    assert.equal((await syncFlatpark({ limit: 1 })).unavailable, 0);
    assert.equal((await originals())[1].version, '2');
    assert.equal((await syncFlatpark()).unavailable, 1);
    assert.equal((await originals())[0].source_available, false);
    assert.deepEqual((await db.query('SELECT app_id FROM apps_localized WHERE app_id = $1', [removed])).rows, [{ app_id: removed }]);
    catalog.set(removed, fixture(removed, '1')[1]);
    assert.equal((await syncFlatpark()).changed, 1);
    assert.equal((await originals())[0].source_available, true);
    assert.equal((await syncFlatpark({ skipMedia: false, limit: 1 })).mediaFailures, 0);
    const key = `apps/${removed}/flatpakref/${createHash('sha256').update(originalRef).digest('hex')}/${removed}.flatpakref`;
    assert.deepEqual(flatpakrefUploads, [{ key, content: originalRef }]);
    const readPublished = async () => (await db.query(
      'SELECT app_id, source, source_available, metadata FROM apps_original WHERE app_id = $1', [removed]
    )).rows[0];
    let published = await readPublished();
    const { appSourceFields } = require('../src/services/appSources');
    assert.equal(appSourceFields(published, published.metadata).flatpakref_url, `https://dl.flatpak.cn/${key}`);

    // 旧桶同哈希补传：SHA256 相同但链接仍指向旧桶时重新上传
    const legacyUrl = `https://media.example.com/${key}`;
    await db.query(
      'UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON)) WHERE app_id = $2',
      [JSON.stringify({ _localFlatpakRef: legacyUrl }), removed]
    );
    assert.equal((await syncFlatpark({ skipMedia: false, limit: 1 })).mediaFailures, 0);
    assert.equal(flatpakrefUploads.length, 2);
    assert.deepEqual(flatpakrefUploads[1], { key, content: originalRef });
    published = await readPublished();
    assert.equal(published.metadata._localFlatpakRef, `https://dl.flatpak.cn/${key}`);

    // 重复同步：已在新桶的同哈希文件跳过上传
    assert.equal((await syncFlatpark({ skipMedia: false })).mediaFailures, 0);
    const settledUploads = flatpakrefUploads.length;
    assert.equal((await syncFlatpark({ skipMedia: false })).mediaFailures, 0);
    assert.equal(flatpakrefUploads.length, settledUploads);

    // 上传失败：清空链接并回退 FlatPark 官方地址，下次同步继续重试
    flatpakrefUploadFails = true;
    await db.query(
      'UPDATE apps_original SET metadata = JSON_MERGE_PATCH(metadata, CAST($1 AS JSON)) WHERE app_id = $2',
      [JSON.stringify({ _localFlatpakRef: legacyUrl }), removed]
    );
    assert.equal((await syncFlatpark({ skipMedia: false, limit: 1 })).mediaFailures, 1);
    published = await readPublished();
    assert.equal(published.metadata._localFlatpakRef ?? null, null);
    assert.equal(appSourceFields(published, published.metadata).flatpakref_url, `https://dl.flatpark.org/${removed}.flatpakref`);
    assert.equal(flatpakrefUploads.length, settledUploads);

    flatpakrefUploadFails = false;
    assert.equal((await syncFlatpark({ skipMedia: false, limit: 1 })).mediaFailures, 0);
    assert.equal(flatpakrefUploads.length, settledUploads + 1);
    published = await readPublished();
    assert.equal(published.metadata._localFlatpakRef, `https://dl.flatpak.cn/${key}`);
  } finally {
    await db.end();
  }
});

test('Meta sync records failure, partial success, and recovery', integration, async () => {
  const db = require('../src/config/database');
  const config = require('../src/config');
  assert.match(config.DB_NAME, /^flathub_test(?:_\w+)?$/);
  const { initDatabase } = require('../src/config/dbInit');
  await initDatabase();

  let scenario = 'failed';
  const upstream = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ok = scenario === 'success' || (scenario === 'partial' && url.pathname === '/collection/category');
    const value = url.pathname.includes('/app-of-the-day/') ? { app_id: 'org.example.Meta' }
      : url.pathname.includes('/apps-of-the-week/') ? { apps: [] }
        : ['/collection/category', '/collection/keywords', '/collection/developer'].includes(url.pathname)
          ? {} : { hits: [] };
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  try {
    for (const [current, expectedExitCode] of [['failed', 1], ['partial', 0], ['success', 0]]) {
      scenario = current;
      const child = spawn(process.execPath, [resolve(__dirname, '../scripts/syncNow.js'), 'meta'], {
        env: { ...process.env, FLATHUB_API_BASE: 'http://127.0.0.1:' + upstream.address().port },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      const [code] = await once(child, 'close');
      assert.equal(code, expectedExitCode, output);
      const { rows: [latest] } = await db.query("SELECT status FROM sync_logs WHERE task_name = 'meta_sync' ORDER BY id DESC LIMIT 1");
      assert.equal(latest.status, current, output);
    }
  } finally {
    await new Promise((done) => upstream.close(done));
    await db.end();
  }
});
