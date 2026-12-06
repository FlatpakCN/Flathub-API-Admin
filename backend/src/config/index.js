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

  // Logto（OIDC 单点登录，可选；配置 LOGTO_APP_ID 后启用）
  // 默认值与前端 logto.js 一致（均为公开信息），未配置环境变量时也可用；
  // LOGTO_APP_ID 支持逗号分隔多个前端应用（主站 / Apps / 管理后台）
  LOGTO_ENDPOINT: process.env.LOGTO_ENDPOINT || 'https://auth.jumbotron.cn',
  LOGTO_APP_ID: process.env.LOGTO_APP_ID || 'c2r6gi7qwog87l2gfw226,7olvb727nx6cznyuo3zl7',
  // API 资源标识（Logto 后台注册的 API Indicator，签发的 access token 以它为 audience）
  LOGTO_API_RESOURCE: process.env.LOGTO_API_RESOURCE || 'https://api.flatpak.cn',
  // 以下两项一般无需覆盖：默认 <endpoint>/oidc 与 <endpoint>/oidc/jwks
  LOGTO_ISSUER: process.env.LOGTO_ISSUER || '',
  LOGTO_JWKS_URI: process.env.LOGTO_JWKS_URI || '',
  // Logto 首次登录是否自动创建本地用户（否则仅允许已绑定/邮箱匹配的用户登录）
  LOGTO_AUTO_CREATE_USERS: process.env.LOGTO_AUTO_CREATE_USERS !== 'false',
  // Logto Management API 机器对机器（M2M）应用凭据：站内修改昵称/头像时后端用
  // 它调用 Management API 直接更新用户资料；留空则该功能报错提示配置缺失
  LOGTO_M2M_APP_ID: process.env.LOGTO_M2M_APP_ID || '',
  LOGTO_M2M_APP_SECRET: process.env.LOGTO_M2M_APP_SECRET || '',

  // 超级管理员初始密码（首次启动时写入数据库）
  SUPER_ADMIN_PASSWORD: process.env.SUPER_ADMIN_PASSWORD || 'admin123',

  // 跨站会话 Cookie（Logto 登录后由 /api/v2/auth/session 签发；
  // 设置为 .flatpak.cn 时，www/apps 等子域名站点共享登录态；本地开发留空）
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN || '',
  SESSION_COOKIE_NAME: 'flathub_session',
};
