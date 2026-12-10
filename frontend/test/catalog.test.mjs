import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestGet } from '../edge-functions/api/v2/catalog.js';

test('public catalog cache hits avoid an origin call and preserve response variants', async (context) => {
  const entries = new Map();
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new Request(url, options);
    assert.equal(request.headers.has('Cookie'), false);
    assert.equal(request.headers.has('Authorization'), false);
    calls.push(request.url);
    return Response.json({ code: 0, data: request.url });
  });
  const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    async match(key) { return entries.get(key.url)?.clone(); },
    async put(key, value) { entries.set(key.url, value.clone()); },
  } } });
  context.after(() => {
    if (previousCaches) Object.defineProperty(globalThis, 'caches', previousCaches);
    else delete globalThis.caches;
  });

  async function get(query) {
    const tasks = [];
    const response = await onRequestGet({
      request: new Request(`https://preview.example/api/v2/catalog?${query}`, {
        headers: { Cookie: 'session=private', Authorization: 'Bearer private' },
      }),
      waitUntil: task => tasks.push(task),
    });
    await Promise.all(tasks);
    return response;
  }

  const miss = await get('section=collections&limit=8&sort=new');
  const hit = await get('sort=new&section=collections&limit=8&ignored=1');
  assert.equal(miss.headers.get('X-Catalog-Cache'), 'MISS');
  assert.equal(hit.headers.get('X-Catalog-Cache'), 'HIT');
  assert.equal(hit.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await hit.json(), await miss.json());
  assert.equal(entries.values().next().value.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(calls.length, 1);

  await get('section=collections&limit=8&sort=hot');
  await get('section=collections&limit=10&sort=hot');
  assert.deepEqual(calls, [
    'https://preview.example/api/v2/app-collections?limit=8&sort=new',
    'https://preview.example/api/v2/app-collections?limit=8&sort=hot',
    'https://preview.example/api/v2/app-collections?limit=10&sort=hot',
  ]);
  assert.equal((await get('section=auth/session')).status, 400);
  assert.equal(calls.length, 3);

  globalThis.fetch.mock.mockImplementation(async () => Response.json({ code: 404 }, { status: 404 }));
  const missing = await get('section=daily');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('Cache-Control'), 'no-store');
  assert.equal(entries.size, 3);
});
