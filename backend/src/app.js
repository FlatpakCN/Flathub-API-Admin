const express = require('express');
const path = require('path');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const config = require('./config');
const pool = require('./config/database');
const { notFoundHandler, globalErrorHandler } = require('./utils/errorHandler');

if (process.env.NODE_ENV === 'production' &&
    (!config.JWT_SECRET || config.JWT_SECRET === 'change-me-openssl-rand-hex-32')) {
  throw new Error('必须通过环境变量设置 JWT_SECRET');
}
if (!config.JWT_SECRET) {
  config.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');
}

const app = express();

// 中间件
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // 安全头

// 反向代理部署（nginx / EdgeOne 回源）：让 req.ip 取真实客户端 IP（限流与登录日志依赖）。
// 数字 = 可信代理层数，若链路是「CDN → nginx → 本服务」请改为 2，否则 XFF 可被伪造。
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 0));

// 跨域：白名单放行（*.flatpak.cn 子域 + 管理后台域名 flatpak.jumbotron.cn + 本地开发），
// 允许携带 Cookie（跨站会话 /api/v2/auth/session 需要）。
// 不能用 origin: true（反射任意 Origin + credentials 会令 CORS 完全失效）；
// 额外域名通过环境变量 CORS_ORIGINS 追加（逗号分隔）。
const EXTRA_CORS_ORIGINS = (process.env.CORS_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    // 无 Origin 头（服务端调用 / curl / 同源请求）不涉及 CORS，直接放行
    if (!origin) return callback(null, true);
    let hostname = '';
    try { hostname = new URL(origin).hostname; } catch { return callback(null, false); }
    const allowed = EXTRA_CORS_ORIGINS.includes(origin)
      || /^(.+\.)?flatpak\.cn$/i.test(hostname)     // 主域 flatpak.cn 及全部子域（裸域不带子域前缀，不能只匹配子域）
      || /^flatpak\.jumbotron\.cn$/i.test(hostname) // 管理后台部署域名（与 COS 桶 CORS 配置一致）
      || /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(hostname);
    // callback(null, false)：不抛 500，只是不下发 CORS 头（浏览器自行拦截）
    callback(null, allowed);
  },
  credentials: true,
}));

app.use(cookieParser());                             // Cookie 解析
app.use(express.json({ limit: '10mb' }));            // JSON 解析（限制 10MB）
app.use(express.urlencoded({ extended: true }));

// 静态文件托管：让前端能访问上传的图片
if (process.env.NODE_ENV !== 'production') {
  app.use('/uploads', express.static(path.join(__dirname, '../uploads')));
}
app.get('/uploads/*', async (req, res, next) => {
  try {
    const key = req.params[0];
    const segments = key.split('/');
    if (segments.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return next();
    const cosConfig = await require('./utils/cosHelper').loadCosConfig();
    if (!cosConfig?.bucket || !cosConfig?.region) return next();
    const base = cosConfig.cos_url || `https://${cosConfig.bucket}.cos.${cosConfig.region}.myqcloud.com`;
    return res.redirect(302, `${base.replace(/\/+$/, '')}/legacy-uploads/${segments.map(encodeURIComponent).join('/')}`);
  } catch (error) {
    return next(error);
  }
});

// 请求日志
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
  });
  next();
});

// ========== 路由注册 ==========
const publicRoutes = require('./routes/public');
const flathubCompatRoutes = require('./routes/flathubCompat');
const adminRoutes = require('./routes/admin');

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api/v2/flathub', flathubCompatRoutes); // Flathub 官方 API v2 兼容层（无站内包裹）
app.use('/api/v2', publicRoutes);     // 对外公共 API
app.use('/api/admin', adminRoutes);   // 管理员后台 API

// 健康检查
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

let databaseCheck;
app.get('/ready', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  databaseCheck ??= pool.query('SELECT 1').finally(() => { databaseCheck = undefined; });
  let timeout;
  try {
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('数据库就绪检查超时')), 1500);
    });
    await Promise.race([databaseCheck, deadline]);
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  } finally {
    clearTimeout(timeout);
  }
});

// ========== 错误处理 ==========
app.use(notFoundHandler);
app.use(globalErrorHandler);

module.exports = app;
