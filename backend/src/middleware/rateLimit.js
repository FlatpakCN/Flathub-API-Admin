/**
 * 简单内存限流中间件（固定窗口计数）
 * 用于评论发表等写接口的防刷：同一用户/IP 在时间窗口内限制请求次数。
 *
 * - 计数保存在进程内存，适用于单实例部署（本项目为单容器）；
 *   若未来多实例部署，需换共享存储（如 Redis）实现。
 * - 定期清理过期桶，避免 Map 无限增长。
 */
const buckets = new Map(); // key -> { count, resetAt }

// 每分钟清理一次已过期的桶（unref：不阻止进程退出）
const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 60 * 1000);
sweeper.unref();

/**
 * 创建限流中间件
 * @param {number} windowMs   时间窗口（毫秒）
 * @param {number} max        窗口内允许的最大请求数
 * @param {(req: import('express').Request) => string} [keyOf] 限流 key（默认按 IP）
 */
function rateLimit(windowMs, max, keyOf) {
  return (req, res, next) => {
    const key = keyOf ? `${keyOf(req)}` : req.ip || 'unknown';
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    // 标准 RateLimit 响应头（IETF draft 格式）
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        code: 429,
        message: `操作过于频繁，请 ${retryAfter} 秒后再试`,
      });
    }
    next();
  };
}

module.exports = { rateLimit };
