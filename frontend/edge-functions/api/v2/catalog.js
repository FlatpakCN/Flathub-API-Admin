const sections = new Map([
  ['daily', { path: '/app-picks/app-of-the-day', ttl: 300 }],
  ['weekly', { path: '/app-picks/apps-of-the-week', ttl: 300 }],
  ['categories', { path: '/collection/category', ttl: 300 }],
  ['hot', { path: '/app-collections/hot', ttl: 60, limit: 24, defaultLimit: 12 }],
  ['trending', { path: '/app-collections/trending', ttl: 60, limit: 24, defaultLimit: 12 }],
  ['collections', { path: '/app-collections', ttl: 60, limit: 100, defaultLimit: 10 }],
]);

function jsonResponse(body, status, cacheStatus, maxAge = 0) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-Catalog-Cache',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
  };
  if (cacheStatus) headers['X-Catalog-Cache'] = cacheStatus;
  return new Response(body, { status, headers });
}

export async function onRequestGet({ request, waitUntil }) {
  const { origin, searchParams } = new URL(request.url);
  const section = searchParams.get('section');
  const config = sections.get(section);
  if (!config) {
    return jsonResponse(JSON.stringify({ code: 400, message: '无效的目录数据类型' }), 400, 'BYPASS');
  }

  // Fetch the existing Cloud Function route. Only these fixed public paths can be selected.
  const upstream = new URL(`/api/v2${config.path}`, origin);
  const key = new URL(`/api/v2/catalog/cache/v1/${section}`, origin);
  if (config.limit) {
    const limit = Math.min(config.limit, Math.max(1, parseInt(searchParams.get('limit'), 10) || config.defaultLimit));
    upstream.searchParams.set('limit', String(limit));
    key.pathname += `/${limit}`;
  }
  if (section === 'collections') {
    const sort = searchParams.get('sort') === 'hot' ? 'hot' : 'new';
    upstream.searchParams.set('sort', sort);
    key.pathname += `/${sort}`;
  }

  const cache = globalThis.caches?.default;
  const cacheKey = new Request(key.href);
  if (cache) {
    try {
      const entry = await cache.match(cacheKey);
      if (entry?.ok) return jsonResponse(entry.body, 200, 'HIT', 15);
    } catch {
      // An unavailable or expired edge entry still allows an origin read.
    }
  }

  try {
    const response = await fetch(upstream.href, { redirect: 'manual' });
    if (response.headers.has('Set-Cookie')) throw new Error('Unexpected cookie from catalog origin');
    const body = await response.json();
    const payload = JSON.stringify(body);
    if (!response.ok || body?.code !== 0) {
      return jsonResponse(payload, response.status, 'BYPASS');
    }
    if (cache) {
      const entry = jsonResponse(payload, 200, null, config.ttl);
      const write = Promise.resolve().then(() => cache.put(cacheKey, entry)).catch(() => {});
      if (waitUntil) waitUntil(write);
      else await write;
    }
    return jsonResponse(payload, 200, 'MISS', 15);
  } catch {
    return jsonResponse(JSON.stringify({ code: 502, message: '目录服务暂不可用' }), 502);
  }
}
