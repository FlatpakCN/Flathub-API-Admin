/**
 * 数据备份与恢复控制器
 * 备份范围：apps_original + apps_localized 表 + uploads/apps 目录
 * 使用 pg 连接池导出/恢复数据，不依赖 pg_dump/psql
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const { success, fail } = require('../utils/response');

const BACKUP_DIR = path.resolve(__dirname, '../../backups');
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads/apps');

// 确保备份目录存在
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

/** 生成备份文件名 */
function backupFilename() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `backup_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.tar.gz`;
}

/** 可读文件大小 */
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

/**
 * 从指定表查询全部数据，返回行数组
 */
async function exportTable(tableName) {
  const { rows } = await pool.query(`SELECT * FROM ${tableName} ORDER BY app_id`);
  return rows;
}

/**
 * 清空表并插入数据（事务内执行）
 */
async function importTable(tableName, rows) {
  if (!rows || rows.length === 0) return;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 清空
    await client.query(`TRUNCATE TABLE ${tableName} CASCADE`);

    // 获取列名（去掉 system_version 以避免冲突）
    const keys = Object.keys(rows[0]).filter(k => k !== 'system_version');
    const cols = keys.join(', ');
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');

    for (const row of rows) {
      const values = keys.map(k => row[k] ?? null);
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

/**
 * POST /api/admin/backup/create
 * 创建备份：导出表数据为 JSON + 复制上传文件 → 打包 tar.gz
 */
async function createBackup(req, res) {
  try {
    const filename = backupFilename();
    const backupPath = path.join(BACKUP_DIR, filename);
    const tmpDir = path.join(BACKUP_DIR, '.tmp_' + Date.now());

    fs.mkdirSync(tmpDir, { recursive: true });

    // 1. 导出数据库表 → JSON
    const tables = ['apps_original', 'apps_localized'];
    for (const table of tables) {
      const rows = await exportTable(table);
      fs.writeFileSync(
        path.join(tmpDir, `${table}.json`),
        JSON.stringify(rows, null, 2),
        'utf-8'
      );
    }

    // 2. 复制 uploads 目录
    const uploadsBackupPath = path.join(tmpDir, 'uploads');
    if (fs.existsSync(UPLOAD_DIR)) {
      execSync(`cp -r "${UPLOAD_DIR}" "${uploadsBackupPath}"`, { stdio: 'pipe', timeout: 300000 });
    } else {
      fs.mkdirSync(uploadsBackupPath, { recursive: true });
    }

    // 3. 打包为 tar.gz
    execSync(
      `tar -czf "${backupPath}" -C "${tmpDir}" apps_original.json apps_localized.json uploads`,
      { stdio: 'pipe', timeout: 300000 }
    );

    // 4. 清理临时目录
    fs.rmSync(tmpDir, { recursive: true, force: true });

    const stats = fs.statSync(backupPath);

    return success(res, {
      filename,
      size: stats.size,
      sizeText: formatSize(stats.size),
      createdAt: new Date().toISOString(),
    }, '备份创建成功');
  } catch (err) {
    console.error('[Backup] 创建备份失败:', err.message);
    return fail(res, '创建备份失败: ' + err.message);
  }
}

/**
 * GET /api/admin/backup/list
 * 获取备份列表
 */
async function listBackups(req, res) {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('backup_') && f.endsWith('.tar.gz'))
      .map(f => {
        const stats = fs.statSync(path.join(BACKUP_DIR, f));
        return {
          filename: f,
          size: stats.size,
          sizeText: formatSize(stats.size),
          createdAt: stats.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    return success(res, files);
  } catch (err) {
    console.error('[Backup] 获取备份列表失败:', err.message);
    return fail(res, '获取备份列表失败');
  }
}

/**
 * POST /api/admin/backup/restore
 * 从备份恢复数据
 * body: { filename: string }
 */
async function restoreBackup(req, res) {
  try {
    const { filename } = req.body;
    if (!filename) return fail(res, '请指定要恢复的备份文件', 400);

    const backupPath = path.join(BACKUP_DIR, filename);
    if (!fs.existsSync(backupPath)) {
      return fail(res, '备份文件不存在', 404);
    }

    const tmpDir = path.join(BACKUP_DIR, '.restore_' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });

    try {
      // 1. 解压备份文件
      execSync(`tar -xzf "${backupPath}" -C "${tmpDir}"`, { stdio: 'pipe', timeout: 300000 });

      const uploadsRestorePath = path.join(tmpDir, 'uploads');

      // 2. 恢复数据库（JSON → INSERT）
      const tables = ['apps_original', 'apps_localized'];
      for (const table of tables) {
        const jsonPath = path.join(tmpDir, `${table}.json`);
        if (fs.existsSync(jsonPath)) {
          const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
          await importTable(table, data);
        }
      }

      // 3. 恢复上传文件
      if (fs.existsSync(uploadsRestorePath)) {
        if (fs.existsSync(UPLOAD_DIR)) {
          fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
        }
        execSync(`cp -r "${uploadsRestorePath}" "${UPLOAD_DIR}"`, { stdio: 'pipe', timeout: 300000 });
      }

      return success(res, null, '数据恢复成功');
    } finally {
      // 清理临时目录
      if (fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  } catch (err) {
    console.error('[Backup] 恢复备份失败:', err.message);
    return fail(res, '恢复备份失败: ' + err.message);
  }
}

/**
 * DELETE /api/admin/backup/:filename
 * 删除备份文件
 */
async function deleteBackup(req, res) {
  try {
    const { filename } = req.params;
    const backupPath = path.join(BACKUP_DIR, filename);

    if (!fs.existsSync(backupPath)) {
      return fail(res, '备份文件不存在', 404);
    }

    // 防止路径穿越
    const resolved = path.resolve(backupPath);
    if (!resolved.startsWith(BACKUP_DIR)) {
      return fail(res, '非法的文件名', 400);
    }

    fs.unlinkSync(backupPath);
    return success(res, null, '备份文件已删除');
  } catch (err) {
    console.error('[Backup] 删除备份失败:', err.message);
    return fail(res, '删除备份失败');
  }
}

/**
 * POST /api/admin/backup/upload
 * 上传备份文件（multer 中间件处理后调用）
 * 接收 .tar.gz，解压校验后移至备份目录
 */
async function uploadBackup(req, res) {
  try {
    if (!req.file) {
      return fail(res, '请上传备份文件', 400);
    }

    const uploadedPath = req.file.path;
    const tmpDir = path.join(BACKUP_DIR, '.upload_' + Date.now());

    try {
      // 1. 解压到临时目录
      fs.mkdirSync(tmpDir, { recursive: true });
      execSync(`tar -xzf "${uploadedPath}" -C "${tmpDir}"`, { stdio: 'pipe', timeout: 300000 });

      // 2. 校验必需文件存在
      const requiredFiles = ['apps_original.json', 'apps_localized.json'];
      for (const file of requiredFiles) {
        const filePath = path.join(tmpDir, file);
        if (!fs.existsSync(filePath)) {
          return fail(res, `备份文件缺少 ${file}`, 400);
        }
      }

      // 3. 校验 JSON 格式
      for (const file of requiredFiles) {
        const filePath = path.join(tmpDir, file);
        try {
          const content = fs.readFileSync(filePath, 'utf-8');
          JSON.parse(content);
        } catch (parseErr) {
          return fail(res, `${file} 格式无效：${parseErr.message}`, 400);
        }
      }

      // 4. 校验 uploads/ 目录存在
      const uploadsPath = path.join(tmpDir, 'uploads');
      if (!fs.existsSync(uploadsPath) || !fs.statSync(uploadsPath).isDirectory()) {
        return fail(res, '备份缺少 uploads/ 目录', 400);
      }

      // 5. 生成目标文件名并移至备份目录
      const filename = backupFilename();
      const destPath = path.join(BACKUP_DIR, filename);
      fs.renameSync(uploadedPath, destPath);

      const stats = fs.statSync(destPath);

      return success(res, {
        filename,
        size: stats.size,
        sizeText: formatSize(stats.size),
        createdAt: new Date().toISOString(),
      }, '备份上传成功');
    } finally {
      // 清理临时目录
      if (fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      // 清理 multer 上传的临时文件（如果移动失败仍残留）
      if (fs.existsSync(uploadedPath)) {
        fs.unlinkSync(uploadedPath);
      }
    }
  } catch (err) {
    console.error('[Backup] 上传备份失败:', err.message);
    return fail(res, '上传备份失败: ' + err.message);
  }
}

/**
 * GET /api/admin/backup/download/:filename
 * 下载备份文件
 */
async function downloadBackup(req, res) {
  try {
    const { filename } = req.params;
    const backupPath = path.join(BACKUP_DIR, filename);

    // 防止路径穿越
    const resolved = path.resolve(backupPath);
    if (!resolved.startsWith(BACKUP_DIR)) {
      return fail(res, '非法的文件名', 400);
    }

    if (!fs.existsSync(backupPath)) {
      return fail(res, '备份文件不存在', 404);
    }

    return res.download(backupPath, filename);
  } catch (err) {
    console.error('[Backup] 下载备份失败:', err.message);
    return fail(res, '下载备份失败');
  }
}

module.exports = { createBackup, listBackups, restoreBackup, deleteBackup, uploadBackup, downloadBackup };