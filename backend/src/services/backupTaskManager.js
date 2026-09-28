/**
 * 备份任务管理器
 * 在后台异步执行备份/恢复操作，更新进度和状态并持久化到数据库
 */
const pool = require('../config/database');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const BACKUP_DIR = path.resolve(__dirname, '../../backups');
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads/apps');

// 确保备份目录和上传目录存在（启动时自动创建）
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const BACKUP_TABLES = [
  'apps_original', 'apps_localized',
  'meta_localized', 'collection_localized',
  'app_picks_localized',
];

const RESTORE_ORDER = [
  'apps_original', 'apps_localized',
  'meta_localized', 'collection_localized',
  'app_picks_localized',
];

const TABLE_ORDER = {
  apps_original: 'app_id',
  apps_localized: 'app_id',
  meta_localized: 'type, key',
  collection_localized: 'collection_type',
  app_picks_localized: 'pick_type',
};

/** 白名单校验表名 */
function validateTableName(tableName) {
  if (!BACKUP_TABLES.includes(tableName)) {
    throw new Error(`非法表名: ${tableName}`);
  }
}

/** 生成备份文件名 */
function backupFilename() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `backup_${date}_${time}.tar.gz`;
}

/** 格式化文件大小 */
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

/**
 * 导出表数据
 */
async function exportTable(tableName) {
  validateTableName(tableName);
  const orderCol = TABLE_ORDER[tableName] || '1';
  const { rows } = await pool.query(`SELECT * FROM ${tableName} ORDER BY ${orderCol}`);
  return rows;
}

/**
 * 清空表并插入数据（事务内执行）
 */
async function importTable(tableName, rows) {
  if (!rows || rows.length === 0) return;
  validateTableName(tableName);

  // 查询表的 JSON/JSONB 列名
  const { rows: colInfo } = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = $1 AND (data_type = 'json' OR data_type = 'jsonb')
  `, [tableName]);
  const jsonColumns = new Set(colInfo.map(c => c.column_name));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`TRUNCATE TABLE ${tableName} CASCADE`);

    const keys = Object.keys(rows[0]).filter(k => k !== 'system_version');
    const cols = keys.join(', ');
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');

    for (const row of rows) {
      const values = keys.map(k => {
        const v = row[k] ?? null;
        // JSON/JSONB 列必须全部序列化，否则 JS 对象直接传给 pg
        // 驱动会遇到 "invalid input syntax for type json" 错误
        if (v !== null && jsonColumns.has(k)) {
          return JSON.stringify(v);
        }
        return v;
      });
      await client.query(
        `INSERT INTO ${tableName} (${cols}) VALUES (${placeholders})`,
        values
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ===========================
//  任务状态管理（持久化到DB）
// ===========================

/**
 * 在数据库中创建一条任务记录
 */
async function createTaskRecord(type, taskData = {}) {
  const id = uuidv4();
  const now = new Date().toISOString();
  await pool.query(
    `INSERT INTO backup_tasks (id, type, status, progress, message, task_data, created_at, updated_at)
     VALUES ($1, $2, 'pending', 0, '', $3, $4, $4)`,
    [id, type, JSON.stringify(taskData), now]
  );
  return id;
}

/**
 * 更新任务状态（字段白名单，防止未来调用方把不可信内容拼进 SQL）
 */
const TASK_UPDATABLE_FIELDS = ['status', 'progress', 'message', 'task_data', 'result'];

async function updateTask(id, updates) {
  const sets = [];
  const values = [];
  let idx = 1;

  for (const [key, value] of Object.entries(updates)) {
    if (!TASK_UPDATABLE_FIELDS.includes(key)) continue;
    if (key === 'task_data' || key === 'result') {
      sets.push(`${key} = $${idx}::jsonb`);
      values.push(JSON.stringify(value));
    } else {
      sets.push(`${key} = $${idx}`);
      values.push(value);
    }
    idx++;
  }

  sets.push(`updated_at = NOW()`);
  values.push(id);

  await pool.query(
    `UPDATE backup_tasks SET ${sets.join(', ')} WHERE id = $${idx}`,
    values
  );
}

/**
 * 执行备份任务（后台运行）
 */
async function runBackupTask(taskId) {
  try {
    await updateTask(taskId, { status: 'running', progress: 0, message: '开始导出数据...' });

    const filename = backupFilename();
    const backupPath = path.join(BACKUP_DIR, filename);
    const tmpDir = path.join(BACKUP_DIR, '.tmp_' + Date.now());

    fs.mkdirSync(tmpDir, { recursive: true });

    // 1. 导出全部数据库表 → JSON（每张表 10% 进度）
    const totalTables = BACKUP_TABLES.length;
    for (let i = 0; i < totalTables; i++) {
      const table = BACKUP_TABLES[i];
      await updateTask(taskId, {
        progress: Math.round((i / totalTables) * 40),
        message: `正在导出表 ${table} (${i + 1}/${totalTables})...`,
      });
      const rows = await exportTable(table);
      fs.writeFileSync(
        path.join(tmpDir, `${table}.json`),
        JSON.stringify(rows, null, 2),
        'utf-8'
      );
    }

    // 2. 复制 uploads 目录（10% 进度）
    await updateTask(taskId, { progress: 45, message: '正在复制上传文件...' });
    const uploadsBackupPath = path.join(tmpDir, 'uploads');
    if (fs.existsSync(UPLOAD_DIR)) {
      fs.cpSync(UPLOAD_DIR, uploadsBackupPath, { recursive: true });
    } else {
      fs.mkdirSync(uploadsBackupPath, { recursive: true });
    }

    // 3. 打包为 tar.gz（10% 进度）
    await updateTask(taskId, { progress: 80, message: '正在打包备份文件...' });
    const tarFiles = [...BACKUP_TABLES.map(t => `${t}.json`), 'uploads'];
    execFileSync('tar', ['-czf', backupPath, '-C', tmpDir, ...tarFiles], { stdio: 'pipe', timeout: 300000 });

    // 4. 清理临时目录
    fs.rmSync(tmpDir, { recursive: true, force: true });

    const stats = fs.statSync(backupPath);

    await updateTask(taskId, {
      status: 'completed',
      progress: 100,
      message: '备份创建成功',
      result: {
        filename,
        size: stats.size,
        sizeText: formatSize(stats.size),
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('[BackupTask] 备份失败:', err.message);
    await updateTask(taskId, {
      status: 'failed',
      message: err.message,
    });
  }
}

/**
 * 执行恢复任务（后台运行）
 */
async function runRestoreTask(taskId, filename) {
  try {
    await updateTask(taskId, { status: 'running', progress: 0, message: '开始恢复数据...' });

    // 防御性路径校验（与控制器一致，双保险）
    if (!filename.endsWith('.tar.gz') || path.basename(filename) !== filename) {
      throw new Error('非法的备份文件名');
    }
    const backupPath = path.resolve(BACKUP_DIR, filename);
    if (!backupPath.startsWith(BACKUP_DIR + path.sep)) {
      throw new Error('非法的备份文件路径');
    }
    if (!fs.existsSync(backupPath)) {
      throw new Error('备份文件不存在');
    }

    const tmpDir = path.join(BACKUP_DIR, '.restore_' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });

    // 1. 解压备份文件
    await updateTask(taskId, { progress: 5, message: '正在解压备份文件...' });
    execFileSync('tar', ['-xzf', backupPath, '-C', tmpDir], { stdio: 'pipe', timeout: 300000 });

    const uploadsRestorePath = path.join(tmpDir, 'uploads');

    // 2. 恢复全部数据库表（按依赖顺序，每张表约 15%）
    const totalTables = RESTORE_ORDER.length;
    for (let i = 0; i < totalTables; i++) {
      const table = RESTORE_ORDER[i];
      const jsonPath = path.join(tmpDir, `${table}.json`);
      if (fs.existsSync(jsonPath)) {
        const pct = 10 + Math.round(((i + 1) / totalTables) * 70);
        await updateTask(taskId, {
          progress: pct,
          message: `正在恢复表 ${table} (${i + 1}/${totalTables})...`,
        });
        const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
        await importTable(table, data);
      }
    }

    // 3. 恢复上传文件
    await updateTask(taskId, { progress: 90, message: '正在恢复上传文件...' });
    if (fs.existsSync(uploadsRestorePath)) {
      if (fs.existsSync(UPLOAD_DIR)) {
        fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
      }
      fs.cpSync(uploadsRestorePath, UPLOAD_DIR, { recursive: true });
    }

    // 清理临时目录
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    await updateTask(taskId, {
      status: 'completed',
      progress: 100,
      message: '数据恢复成功',
    });
  } catch (err) {
    console.error('[BackupTask] 恢复失败:', err.message);
    await updateTask(taskId, {
      status: 'failed',
      message: err.message,
    });
  }
}

/**
 * 获取所有任务
 */
async function listTasks() {
  const { rows } = await pool.query(
    'SELECT * FROM backup_tasks ORDER BY created_at DESC'
  );
  return rows.map(r => ({
    ...r,
    task_data: typeof r.task_data === 'string' ? JSON.parse(r.task_data) : r.task_data,
    result: typeof r.result === 'string' ? JSON.parse(r.result) : r.result,
  }));
}

/**
 * 获取单个任务
 */
async function getTask(id) {
  const { rows } = await pool.query('SELECT * FROM backup_tasks WHERE id = $1', [id]);
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    ...r,
    task_data: typeof r.task_data === 'string' ? JSON.parse(r.task_data) : r.task_data,
    result: typeof r.result === 'string' ? JSON.parse(r.result) : r.result,
  };
}

/**
 * 删除任务记录
 */
async function deleteTask(id) {
  await pool.query('DELETE FROM backup_tasks WHERE id = $1', [id]);
}

module.exports = {
  BACKUP_DIR,
  UPLOAD_DIR,
  createTaskRecord,
  runBackupTask,
  runRestoreTask,
  listTasks,
  getTask,
  deleteTask,
  formatSize,
  backupFilename,
};
