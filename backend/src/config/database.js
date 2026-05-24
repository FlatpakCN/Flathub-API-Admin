/**
 * 数据库连接配置
 * 使用 pg 连接池管理 PostgreSQL 连接
 */
const { Pool } = require('pg');
const config = require('./index');

const pool = new Pool({
  host: config.DB_HOST,
  port: config.DB_PORT,
  database: config.DB_NAME,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  max: 20,                         // 连接池最大连接数
  idleTimeoutMillis: 30000,        // 空闲超时（毫秒）
  connectionTimeoutMillis: 5000,    // 连接超时（毫秒）
});

// 测试数据库连接
pool.query('SELECT NOW()')
  .then(() => console.log('[DB] PostgreSQL 连接成功'))
  .catch(err => console.error('[DB] PostgreSQL 连接失败:', err.message));

module.exports = pool;
