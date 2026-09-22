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

// ========== Express + HTTP ==========
const app = express();
const server = http.createServer(app);

// 中间件
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // 安全头
// 跨域：允许携带 Cookie（跨站会话 /api/v2/auth/session 需要）
app.use(cors({ origin: true, credentials: true }));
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
    // 初始化数据库表
    await initDatabase();
    // 写入种子数据（幂等，仅首次插入）
    await seedData();
    // 敏感词服务：首次自动导入预设词库并加载匹配引擎（内部容错，失败不阻断启动）
    await sensitiveWordService.init();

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
