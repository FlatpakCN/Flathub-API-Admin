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

async function initDatabase() {
  console.log('[DB] 检查并创建数据库表...');

  // 1. 官方原始数据表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS apps_original (
      app_id VARCHAR(255) PRIMARY KEY,
      name_en VARCHAR(255),
      summary_en TEXT,
      description_en TEXT,
      developer_name VARCHAR(255),
      project_license VARCHAR(255),
      type VARCHAR(50),
      categories JSONB,
      screenshots JSONB,
      releases JSONB,
      metadata JSONB,
      keywords JSONB,
      urls JSONB,
      is_free_license BOOLEAN,
      is_mobile_friendly BOOLEAN,
      is_eol BOOLEAN,
      synced_at TIMESTAMP DEFAULT NOW(),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 2. 管理员自定义本地化表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS apps_localized (
      app_id VARCHAR(255) PRIMARY KEY REFERENCES apps_original(app_id),
      name_zh VARCHAR(255),
      summary_zh TEXT,
      description_zh TEXT,
      categories_zh JSONB,
      custom_tags JSONB,
      is_recommended BOOLEAN DEFAULT false,
      is_hidden BOOLEAN DEFAULT false,
      admin_note TEXT,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 2a. 迁移：给 apps_original 添加 keywords 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS keywords JSONB
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2b. 迁移：给 apps_original 添加 urls 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS urls JSONB
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2c. 迁移：给 apps_original 添加 is_free_license / is_mobile_friendly / is_eol 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_free_license BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_mobile_friendly BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }
  try {
    await pool.query(`
      ALTER TABLE apps_original
      ADD COLUMN IF NOT EXISTS is_eol BOOLEAN
    `);
  } catch (e) {
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 2d. 迁移：给 apps_localized 添加 screenshots_zh 列（兼容旧库）
  try {
    await pool.query(`
      ALTER TABLE apps_localized
      ADD COLUMN IF NOT EXISTS screenshots_zh JSONB
    `);
  } catch (e) {
    // 如果列已存在或表不存在则忽略
    if (!e.message.includes('already exists') && !e.message.includes('does not exist')) throw e;
  }

  // 3. 同步日志表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sync_logs (
      id SERIAL PRIMARY KEY,
      task_name VARCHAR(100),
      status VARCHAR(20),
      message TEXT,
      duration INT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 4. 系统配置表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_config (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT,
      remark TEXT
    );
  `);

  // 5. 收藏集缓存表（popular / trending / newest / recently-updated / mobile）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_cache (
      collection_type VARCHAR(50) PRIMARY KEY,
      raw_data JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 6. App Picks 表（每日 / 每周精选）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_picks (
      pick_type VARCHAR(20) PRIMARY KEY,
      app_id VARCHAR(255),
      date_info JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 7. 通用 API 缓存表（categories / keywords / developers 等）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_cache (
      cache_key VARCHAR(255) PRIMARY KEY,
      raw_data JSONB,
      synced_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 9. 收藏集本地化表（中文名称/描述 + 自定义 app 列表）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_localized (
      collection_type VARCHAR(50) PRIMARY KEY,
      name_zh VARCHAR(255),
      description_zh TEXT,
      app_ids JSONB,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 10. 精选应用本地化表（中文标题/描述 + 自定义 app 列表）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_picks_localized (
      pick_type VARCHAR(20) PRIMARY KEY,
      title_zh VARCHAR(255),
      subtitle_zh VARCHAR(255),
      description_zh TEXT,
      app_ids JSONB,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 11. 迁移：给已有本地化表添加 app_ids 列（兼容旧表）
  try {
    await pool.query(`ALTER TABLE collection_localized ADD COLUMN IF NOT EXISTS app_ids JSONB`);
  } catch (e) { /* 忽略 */ }
  try {
    await pool.query(`ALTER TABLE app_picks_localized ADD COLUMN IF NOT EXISTS app_ids JSONB`);
  } catch (e) { /* 忽略 */ }

  // ====== 元数据本地化表 ======

  // 12. 分类/关键词/开发者本地化
  await pool.query(`
    CREATE TABLE IF NOT EXISTS meta_localized (
      type VARCHAR(20) NOT NULL,
      key VARCHAR(255) NOT NULL,
      name_zh VARCHAR(255),
      updated_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (type, key)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_meta_localized_type ON meta_localized(type)`);

  // ====== 用户管理相关表 ======

  // 13. 用户表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      display_name VARCHAR(100),
      email VARCHAR(255),
      role_id INTEGER,
      is_super_admin BOOLEAN DEFAULT false,
      status VARCHAR(20) DEFAULT 'active',
      last_login_at TIMESTAMP,
      last_login_ip VARCHAR(45),
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 13. 角色表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) UNIQUE NOT NULL,
      description TEXT,
      is_system BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 14. 权限表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS permissions (
      id SERIAL PRIMARY KEY,
      code VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      group_name VARCHAR(100),
      description TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 15. 角色权限关联表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS role_permissions (
      id SERIAL PRIMARY KEY,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      UNIQUE(role_id, permission_id)
    );
  `);

  // 16. 操作日志表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operation_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER,
      username VARCHAR(100),
      action VARCHAR(100) NOT NULL,
      target_type VARCHAR(50),
      target_id VARCHAR(255),
      detail TEXT,
      ip VARCHAR(45),
      user_agent TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 17. 操作定义表
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_operations (
      id SERIAL PRIMARY KEY,
      code VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      is_system BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 18. 备份任务表（持久化后台任务状态）
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_tasks (
      id VARCHAR(36) PRIMARY KEY,
      type VARCHAR(20) NOT NULL DEFAULT 'backup',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      progress INTEGER NOT NULL DEFAULT 0,
      message TEXT DEFAULT '',
      task_data JSONB DEFAULT '{}',
      result JSONB DEFAULT NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  console.log('[DB] 数据库表初始化完成');
}

/** 种子数据：预设权限 + 角色 + 超级管理员 */
async function seedData() {
  const bcrypt = require('bcryptjs');

  // ---------- 权限预设 ----------
  const permissions = [
    ['dashboard:view', '查看仪表盘', '仪表盘'],
    ['app:list', '查看应用列表', '应用管理'],
    ['app:localize', '编辑本地化', '应用管理'],
    ['app:manage', '管理应用(隐藏/推荐)', '应用管理'],
    ['sync:trigger', '触发同步', '同步管理'],
    ['sync:view', '查看同步日志', '同步管理'],
    ['sync:configure', '配置同步设置', '同步管理'],
    ['collection:view', '查看收藏集', '收藏集'],
    ['collection:edit', '编辑收藏集', '收藏集'],
    ['apppicks:view', '查看精选应用', '精选应用'],
    ['apppicks:edit', '编辑精选应用', '精选应用'],
    ['system:config', '系统配置管理', '系统配置'],
    ['user:list', '查看用户', '用户管理'],
    ['user:create', '创建用户', '用户管理'],
    ['user:edit', '编辑用户', '用户管理'],
    ['user:delete', '删除用户', '用户管理'],
    ['role:list', '查看角色', '角色管理'],
    ['role:create', '创建角色', '角色管理'],
    ['role:edit', '编辑角色', '角色管理'],
    ['role:delete', '删除角色', '角色管理'],
    ['permission:list', '查看权限', '权限管理'],
    ['permission:assign', '分配权限', '权限管理'],
    ['log:view', '查看操作日志', '日志管理'],
    ['operation:list', '查看操作定义', '操作管理'],
    ['operation:manage', '管理操作定义', '操作管理'],
  ];

  for (const [code, name, group] of permissions) {
    await pool.query(
      `INSERT INTO permissions (code, name, group_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING`,
      [code, name, group]
    );
  }

  // ---------- 角色预设 ----------
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('超级管理员', '系统超级管理员，拥有所有权限', true)
     ON CONFLICT (name) DO NOTHING`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('普通管理员', '拥有除用户管理外的完整操作权限', false)
     ON CONFLICT (name) DO NOTHING`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('运营人员', '仅可操作应用、收藏集、精选应用的本地化', false)
     ON CONFLICT (name) DO NOTHING`
  );

  // 为普通/运营角色分配对应权限
  const roleResult = await pool.query('SELECT id, name FROM roles WHERE is_system = false');
  for (const role of roleResult.rows) {
    const existing = await pool.query('SELECT COUNT(*) FROM role_permissions WHERE role_id = $1', [role.id]);
    if (parseInt(existing.rows[0].count) > 0) continue;

    let permCodes;
    if (role.name === '普通管理员') {
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'app:manage', 'sync:trigger', 'sync:view', 'sync:configure', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit', 'system:config',
                    'log:view', 'operation:list', 'operation:manage'];
    } else { // 运营人员
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'sync:view', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit'];
    }

    const permResult = await pool.query('SELECT id FROM permissions WHERE code = ANY($1)', [permCodes]);
    for (const p of permResult.rows) {
      await pool.query(
        'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [role.id, p.id]
      );
    }
  }

  // ---------- 超级管理员 ----------
  const existingAdmin = await pool.query("SELECT id FROM users WHERE username = 'admin'");
  if (existingAdmin.rows.length === 0) {
    const hash = await bcrypt.hash(config.SUPER_ADMIN_PASSWORD, 10);
    await pool.query(`
      INSERT INTO users (username, password_hash, display_name, is_super_admin, status)
      VALUES ('admin', $1, '超级管理员', true, 'active')
    `, [hash]);
    console.log(`[Seed] 超级管理员已创建（默认密码: ${config.SUPER_ADMIN_PASSWORD}）`);
  }

  // ---------- 初始操作定义 ----------
  const operations = [
    ['login', '登录系统'],
    ['logout', '退出系统'],
    ['app:localize', '编辑应用本地化'],
    ['app:reset', '重置应用本地化'],
    ['sync:trigger', '触发同步'],
    ['user:create', '创建用户'],
    ['user:update', '编辑用户'],
    ['user:delete', '删除用户'],
    ['role:create', '创建角色'],
    ['role:update', '编辑角色'],
    ['role:delete', '删除角色'],
    ['permission:assign', '分配权限'],
    ['system:config', '修改系统配置'],
  ];

  for (const [code, name] of operations) {
    await pool.query(
      `INSERT INTO user_operations (code, name, is_system)
       VALUES ($1, $2, true)
       ON CONFLICT (code) DO NOTHING`,
      [code, name]
    );
  }

  console.log('[DB] 种子数据初始化完成');
}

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
