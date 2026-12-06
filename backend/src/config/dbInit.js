const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('./index');
const pool = require('./database');

async function initDatabase() {
  const directory = path.join(__dirname, '../../migrations/mysql');
  const migrations = (await fs.readdir(directory)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  const db = await pool.connect();
  try {
    const { rows: [lock] } = await db.query(
      "SELECT GET_LOCK(CONCAT('fhub-migrate-', MD5(DATABASE())), 30) AS acquired"
    );
    if (!lock.acquired) throw new Error('数据库迁移正在执行');
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          filename VARCHAR(255) PRIMARY KEY,
          applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ) ENGINE=InnoDB
      `);
      const { rows } = await db.query('SELECT filename FROM schema_migrations');
      const applied = new Set(rows.map(({ filename }) => filename));
      for (const filename of migrations) {
        if (applied.has(filename)) continue;
        const source = await fs.readFile(path.join(directory, filename), 'utf8');
        // MySQL 5.7 commits DDL implicitly. Migration statements must be safe to rerun.
        for (const statement of source.split(';').map((sql) => sql.trim()).filter(Boolean)) {
          await db.query(statement);
        }
        await db.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      }
    } finally {
      await db.query("SELECT RELEASE_LOCK(CONCAT('fhub-migrate-', MD5(DATABASE())))");
    }
  } finally {
    db.release();
  }
}

/** 种子数据：预设权限 + 角色 + 超级管理员（幂等，仅首次插入） */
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
    ['collection:view', '查看应用集', '应用集'],
    ['collection:edit', '编辑应用集', '应用集'],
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
    ['comment:list', '查看评论', '评论管理'],
    ['comment:manage', '管理评论(隐藏/删除/置顶)', '评论管理'],
    ['backup:manage', '数据备份与恢复', '系统配置'],
    ['operation:list', '查看操作定义', '操作管理'],
    ['operation:manage', '管理操作定义', '操作管理'],
  ];

  for (const [code, name, group] of permissions) {
    await pool.query(
      `INSERT INTO permissions (code, name, group_name)
       VALUES ($1, $2, $3)
       ON DUPLICATE KEY UPDATE code = code`,
      [code, name, group]
    );
  }

  // ---------- 角色预设 ----------
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('超级管理员', '系统超级管理员，拥有所有权限', true)
     ON DUPLICATE KEY UPDATE name = name`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('普通管理员', '拥有除用户管理外的完整操作权限', false)
     ON DUPLICATE KEY UPDATE name = name`
  );
  await pool.query(
    `INSERT INTO roles (name, description, is_system)
     VALUES ('运营人员', '仅可操作应用、应用集、精选应用的本地化', false)
     ON DUPLICATE KEY UPDATE name = name`
  );

  // 为普通/运营角色分配对应权限
  const roleResult = await pool.query('SELECT id, name FROM roles WHERE is_system = false');
  for (const role of roleResult.rows) {
    const existing = await pool.query('SELECT COUNT(*) FROM role_permissions WHERE role_id = $1', [role.id]);
    if (parseInt(existing.rows[0].count) > 0) continue;

    let permCodes;
    if (role.name === '普通管理员') {
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'app:manage', 'sync:trigger', 'sync:view', 'sync:configure', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit', 'system:config',
                    'log:view', 'operation:list', 'operation:manage', 'comment:list', 'comment:manage', 'backup:manage'];
    } else { // 运营人员
      permCodes = ['dashboard:view', 'app:list', 'app:localize', 'sync:view', 'collection:view', 'collection:edit', 'apppicks:view', 'apppicks:edit'];
    }

    const permResult = await pool.query('SELECT id FROM permissions WHERE code IN ($1)', [permCodes]);
    for (const p of permResult.rows) {
      await pool.query(
        'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON DUPLICATE KEY UPDATE role_id = role_id',
        [role.id, p.id]
      );
    }
  }

  // ---------- 超级管理员 ----------
  const existingAdmin = await pool.query("SELECT id FROM users WHERE username = 'admin'");
  if (existingAdmin.rows.length === 0) {
    // 生产环境禁止用默认弱密码建超管（对齐 JWT_SECRET 的启动检查）；开发环境仅告警
    if (config.SUPER_ADMIN_PASSWORD === 'admin123' && process.env.NODE_ENV === 'production') {
      throw new Error('生产环境禁止使用默认超管密码，请通过环境变量 SUPER_ADMIN_PASSWORD 指定强密码后重启');
    }
    const hash = await bcrypt.hash(config.SUPER_ADMIN_PASSWORD, 10);
    await pool.query(`
      INSERT INTO users (username, password_hash, display_name, is_super_admin, status)
      VALUES ('admin', $1, '超级管理员', true, 'active')
    `, [hash]);
    console.log('[Seed] 超级管理员已创建，请立即登录后台修改密码');
    if (config.SUPER_ADMIN_PASSWORD === 'admin123') {
      console.warn('[Seed] ⚠ 超级管理员正在使用默认弱密码，请尽快在后台修改！');
    }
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
       ON DUPLICATE KEY UPDATE code = code`,
      [code, name]
    );
  }

  console.log('[DB] 种子数据初始化完成');
}

module.exports = { initDatabase, seedData };
