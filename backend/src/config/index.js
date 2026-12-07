/**
 * 全局环境变量配置
 * 从 .env 文件加载，提供统一配置入口
 */
require('dotenv').config({ quiet: true });

module.exports = {
  // 数据库
  DB_HOST: process.env.DB_HOST || (process.env.NODE_ENV === 'production' ? '' : '127.0.0.1'),
  DB_PORT: Number(process.env.DB_PORT || 3306),
  DB_NAME: process.env.DB_NAME || (process.env.NODE_ENV === 'production' ? '' : 'flathub'),
  DB_USER: process.env.DB_USER || '',
  DB_PASSWORD: process.env.DB_PASSWORD || '',
  DB_SSL: process.env.DB_SSL === undefined ? process.env.NODE_ENV === 'production' : process.env.DB_SSL === 'true',
  DB_SSL_CA_BASE64: process.env.DB_SSL_CA_BASE64 || '',
  DB_SSL_VERIFY_IDENTITY: process.env.DB_SSL_VERIFY_IDENTITY !== 'false',
  DB_CONNECTION_LIMIT: Number(process.env.DB_CONNECTION_LIMIT || 3),
  DB_CONNECT_TIMEOUT_MS: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
  DB_QUEUE_LIMIT: Number(process.env.DB_QUEUE_LIMIT || 16),

  // 同步配置（同步由 CNB 流水线执行：周期在 .cnb.yml 的 "crontab: ..." 配置，
  // 服务端不再有定时任务；这里仅保留流水线脚本 syncNow.js 使用的并发数）
  SYNC_CONCURRENCY: parseInt(process.env.SYNC_CONCURRENCY, 10) || 3,

  // Flathub API
  FLATHUB_API_BASE: process.env.FLATHUB_API_BASE || 'https://flathub.org/api/v2',
  FLATHUB_API_KEY: process.env.FLATHUB_API_KEY || '',

  // 管理后台
  // JWT_SECRET 必须通过环境变量显式配置（app.js 启动时校验：
  // 生产环境缺失则拒绝启动，开发环境自动生成临时密钥）
  JWT_SECRET: process.env.JWT_SECRET || '',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',

  // 超级管理员初始密码（首次启动时写入数据库）
  SUPER_ADMIN_PASSWORD: process.env.SUPER_ADMIN_PASSWORD || 'admin123',
};
