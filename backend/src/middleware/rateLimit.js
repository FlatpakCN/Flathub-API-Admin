const { createHash } = require('node:crypto');
const pool = require('../config/database');

function rateLimit(windowMs, max, keyOf) {
  return async (req, res, next) => {
    const key = keyOf ? keyOf(req) : `${req.method}:${req.baseUrl}${req.route.path}:${req.ip || 'unknown'}`;
    const bucket = createHash('sha256').update(`${windowMs}:${key}`).digest('hex');
    try {
      const now = Date.now();
      const { hits, expires_at: resetAt } = await pool.transaction(async (db) => {
        await db.query(`
          INSERT INTO api_rate_limits (bucket_key, hits, expires_at) VALUES ($1, 1, $3)
          ON DUPLICATE KEY UPDATE
            hits = IF(expires_at <= $2, 1, hits + 1),
            expires_at = IF(expires_at <= $2, $3, expires_at)
        `, [bucket, now, now + windowMs]);
        const { rows } = await db.query(
          'SELECT hits, expires_at FROM api_rate_limits WHERE bucket_key = $1', [bucket]
        );
        return rows[0];
      });

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - hits)));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
      if (hits > max) {
        const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({
          code: 429,
          message: `操作过于频繁，请 ${retryAfter} 秒后再试`,
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { rateLimit };
