/**
 * 公共只读接口的进程内 TTL 缓存
 *
 * 云函数的热实例会复用同一个进程，首页排行、收藏集、精选、分类这类
 * 只读数据在 TTL 内直接返回上次的响应体，避免每个请求都查库。
 * 命中时同时下发 Cache-Control，让浏览器和边缘节点也能缓存一小段时间。
 */

const entries = new Map();
const MAX_ENTRIES = 300;
const MAX_BODY_BYTES = 512 * 1024;

function prune(now) {
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(key);
  }
  // 过期项清理后仍超限时，按插入顺序淘汰最旧的
  while (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value);
  }
}

/**
 * @param {number} ttlMs - 进程内缓存有效期（毫秒）
 * @param {number} [maxAgeSeconds=30] - 下发给客户端的 Cache-Control max-age
 * @param {(req: import('express').Request) => boolean} [skip] - 返回 true 时跳过缓存
 */
function publicCache(ttlMs, maxAgeSeconds = 30, skip = () => false) {
  return (req, res, next) => {
    // 客户端显式要求不走缓存（如测试、强制刷新）时直接透传
    const bypass = /\bno-cache\b/i.test(req.headers['cache-control'] || '');
    if (req.method !== 'GET' || bypass || skip(req)) return next();

    // 这些接口都是公开只读数据，响应内容与 Origin 无关；统一放开为 *，
    // 避免边缘节点按 Origin 缓存出缺少 CORS 头的副本导致浏览器请求失败
    res.set('Access-Control-Allow-Origin', '*');
    res.removeHeader('Access-Control-Allow-Credentials');

    const key = req.originalUrl;
    const hit = entries.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      res.set('Cache-Control', `public, max-age=${maxAgeSeconds}`);
      res.type('application/json');
      return res.send(hit.body);
    }

    // 只缓存 200 + 业务成功（code === 0）的响应，失败不缓存便于下次重试
    const json = res.json.bind(res);
    res.json = (payload) => {
      if (res.statusCode === 200 && payload?.code === 0) {
        const body = JSON.stringify(payload);
        if (body.length <= MAX_BODY_BYTES) {
          entries.set(key, { body, expiresAt: Date.now() + ttlMs });
          prune(Date.now());
        }
        res.set('Cache-Control', `public, max-age=${maxAgeSeconds}`);
        res.type('application/json');
        return res.send(body);
      }
      return json(payload);
    };
    next();
  };
}

module.exports = { publicCache, publicRawCache };

/**
 * 官方兼容接口的进程内缓存：直接缓存 200 响应体（无 { code } 包裹）。
 * @param {number} ttlMs - 进程内缓存有效期（毫秒）
 * @param {number} [maxAgeSeconds=30] - 下发给客户端的 Cache-Control max-age
 */
function publicRawCache(ttlMs, maxAgeSeconds = 30) {
  return (req, res, next) => {
    const bypass = /\bno-cache\b/i.test(req.headers['cache-control'] || '');
    if (req.method !== 'GET' || bypass) return next();

    res.set('Access-Control-Allow-Origin', '*');
    res.removeHeader('Access-Control-Allow-Credentials');

    const key = req.originalUrl;
    const hit = entries.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      res.set('Cache-Control', `public, max-age=${maxAgeSeconds}`);
      res.type('application/json');
      return res.send(hit.body);
    }

    const json = res.json.bind(res);
    res.json = (payload) => {
      if (res.statusCode === 200) {
        const body = JSON.stringify(payload);
        if (body.length <= MAX_BODY_BYTES) {
          entries.set(key, { body, expiresAt: Date.now() + ttlMs });
          prune(Date.now());
        }
        res.set('Cache-Control', `public, max-age=${maxAgeSeconds}`);
        res.type('application/json');
        return res.send(body);
      }
      return json(payload);
    };
    next();
  };
}
