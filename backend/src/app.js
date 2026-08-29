/**
 * Flathub 应用镜像加速 & 本地化增强后台管理系统
 * 入口文件 - Express 应用启动（含 Socket.IO 实时日志）
 */
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const cron = require('node-cron');
const config = require('./config');
const pool = require('./config/database');
const { initDatabase, seedData } = require('./config/dbInit');
const { notFoundHandler, globalErrorHandler } = require('./utils/errorHandler');
const syncCtrl = require('./controllers/syncController');
const syncEmitter = require('./services/syncEmitter');

// ========== Express + HTTP + Socket.IO ==========
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

// 中间件
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // 安全头
app.use(cors());                                     // 跨域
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

// ========== Socket.IO 实时日志推送 ==========
io.on('connection', (socket) => {
  console.log(`[Socket.IO] 客户端已连接: ${socket.id}`);

  const onLog = (data) => socket.emit('sync:log', data);
  syncEmitter.on('sync:log', onLog);

  socket.on('disconnect', () => {
    console.log(`[Socket.IO] 客户端已断开: ${socket.id}`);
    syncEmitter.removeListener('sync:log', onLog);
  });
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

    // ========== 定时同步任务（默认禁用，由前端手动触发） ==========
    let syncJob = null;
    if (config.SYNC_ENABLED) {
      const { fullSync } = require('./services/syncService');
      syncJob = cron.schedule(config.SYNC_CRON, async () => {
        console.log('[Cron] 触发定时同步任务...');
        try {
          await fullSync();
        } catch (err) {
          console.error('[Cron] 定时同步失败:', err.message);
        }
      });
      console.log(`[Cron] 定时同步已启动，Cron: ${config.SYNC_CRON}`);
      syncCtrl.setScheduleRef(syncJob);
    } else {
      console.log('[Cron] 定时同步已禁用，用户可通过前端手动触发');
    }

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
