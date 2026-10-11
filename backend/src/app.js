/**
 * Flathub 应用镜像加速 & 本地化增强后台管理系统
 * 入口文件 - Express 应用启动
 *
 * 说明：数据同步不在本服务进程内执行。同步由 CNB 流水线完成
 * （定时任务 "crontab: ..." 或分支详情页按钮 → backend/scripts/syncNow.js），
 * 本服务只提供 Web API、静态资源托管与同步日志查询。
 */
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const config = require('./config');
const { initDatabase, seedData } = require('./config/dbInit');
const { notFoundHandler, globalErrorHandler } = require('./utils/errorHandler');
const sensitiveWordService = require('./services/sensitiveWordService');
const translateTaskService = require('./services/translateTaskService');

// ========== Express + HTTP ==========
const app = express();
const server = http.createServer(app);

// 中间件
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // 安全头

// 反向代理部署（nginx / EdgeOne 回源）：让 req.ip 取真实客户端 IP（限流与登录日志依赖）。
// 数字 = 可信代理层数，若链路是「CDN → nginx → 本服务」请改为 2，否则 XFF 可被伪造。
app.set('trust proxy', 1);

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
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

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
const adminRoutes = require('./routes/admin');

app.use('/api/v2', publicRoutes);     // 对外公共 API
app.use('/api/admin', adminRoutes);   // 管理员后台 API

// 健康检查
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ========== 错误处理 ==========
app.use(notFoundHandler);
app.use(globalErrorHandler);

// ========== 数据库建表 + 启动服务 ==========
const PORT = config.PORT;

async function startServer() {
  try {
    // JWT 密钥安全检查：生产环境必须显式配置，否则拒绝启动；
    // 开发环境自动生成临时随机密钥（重启后所有登录会话失效）
    if (!config.JWT_SECRET) {
      if (process.env.NODE_ENV === 'production') {
        console.error('[Server] 启动失败：生产环境必须通过环境变量 JWT_SECRET 配置签名密钥（可用 openssl rand -hex 32 生成）');
        process.exit(1);
      }
      config.JWT_SECRET = require('crypto').randomBytes(32).toString('hex');
      console.warn('[Server] ⚠ 未配置 JWT_SECRET，已生成临时随机密钥（重启后所有登录会话失效，请在 .env 中显式配置）');
    }

    // 初始化数据库表
    await initDatabase();
    // 写入种子数据（幂等，仅首次插入）
    await seedData();
    // 敏感词服务：首次自动导入预设词库并加载匹配引擎（内部容错，失败不阻断启动）
    await sensitiveWordService.init();

    // 回收孤儿翻译任务：服务重启前遗留的 admin 任务内存队列已丢失，立即标记失败
    // （pipeline 任务跑在流水线容器中，仅按超时规则回收，不受本服务重启影响）
    await translateTaskService.recoverStaleJobs(true);

    // 数据同步已移出服务进程：由 CNB 流水线的定时任务 / 分支详情页按钮触发，
    // 服务端只负责 Web API 与同步日志查询，不再注册 node-cron 定时任务。

    // 启动 HTTP 服务
    server.listen(PORT, () => {
      console.log('========================================');
      console.log('  Flathub 镜像加速后台管理系统 v1.0.0');
      console.log(`  服务地址: http://localhost:${PORT}`);
      console.log(`  公共 API: http://localhost:${PORT}/api/v2`);
      console.log(`  管理 API: http://localhost:${PORT}/api/admin`);
      console.log('========================================');
    });
  } catch (err) {
    console.error('[Server] 启动失败:', err.message);
    process.exit(1);
  }
}

startServer();

module.exports = app;
