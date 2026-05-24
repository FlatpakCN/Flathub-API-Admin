/**
 * 全局环境变量配置
 * 从 .env 文件加载，提供统一配置入口
 */
require('dotenv').config();

module.exports = {
  PORT: parseInt(process.env.PORT, 10) || 3000,

  // 数据库
  DB_HOST: process.env.DB_HOST || 'localhost',
  DB_PORT: parseInt(process.env.DB_PORT, 10) || 5432,
  DB_NAME: process.env.DB_NAME || 'flathub',
  DB_USER: process.env.DB_USER || 'postgres',
  DB_PASSWORD: process.env.DB_PASSWORD || 'postgres',

  // 同步配置
  SYNC_CRON: process.env.SYNC_CRON || '0 */6 * * *',
  SYNC_ENABLED: process.env.SYNC_ENABLED === 'true',
  SYNC_CONCURRENCY: parseInt(process.env.SYNC_CONCURRENCY, 10) || 3,

  // Flathub API
  FLATHUB_API_BASE: process.env.FLATHUB_API_BASE || 'https://flathub.org/api/v2',
  FLATHUB_API_KEY: process.env.FLATHUB_API_KEY || '',

  // 管理后台
  JWT_SECRET: process.env.JWT_SECRET || 'flathub_jwt_secret_change_me',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',

  // 超级管理员初始密码（首次启动时写入数据库）
  SUPER_ADMIN_PASSWORD: process.env.SUPER_ADMIN_PASSWORD || 'admin123',
};
