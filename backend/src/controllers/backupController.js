/**
 * 数据备份与恢复控制器
 * 备份/恢复操作改为异步任务（持久化到 backup_tasks 表）
 * 列出/下载/删除/上传备份文件为同步操作
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const { success, fail } = require('../utils/response');
const taskManager = require('../services/backupTaskManager');

const BACKUP_DIR = taskManager.BACKUP_DIR;
const UPLOAD_DIR = taskManager.UPLOAD_DIR;
const BACKUP_TABLES = [
  'apps_original', 'apps_localized',
  'meta_localized', 'collection_localized',
  'app_picks_localized',
];

/**
 * 白名单校验表名（保留给 uploadBackup 校验使用）
 */
function validateTableName(tableName) {
  if (!BACKUP_TABLES.includes(tableName)) {
    throw new Error('非法表名: ' + tableName);
  }
}

// ===========================
//  异步任务相关 API
// ===========================

/**
 * POST /api/admin/backup/task
 * 创建备份任务（立即返回 taskId）
 */
async function createBackupTask(req, res) {
  try {
    const taskId = await taskManager.createTaskRecord('backup');
    // 异步执行，不等待完成
    taskManager.runBackupTask(taskId).catch(err => {
      console.error('[BackupTask] 后台备份异常:', err.message);
    });
    return success(res, { taskId, type: 'backup' }, '备份任务已提交');
  } catch (err) {
    console.error('[Backup] 提交备份任务失败:', err.message);
    return fail(res, '提交备份任务失败: ' + err.message);
  }
}

/**
 * POST /api/admin/backup/restore-task
 * 创建恢复任务（立即返回 taskId）
 */
async function createRestoreTask(req, res) {
  try {
    const { filename } = req.body;
    if (!filename) return fail(res, '请指定要恢复的备份文件', 400);

    // 路径安全校验：仅允许备份目录内的 .tar.gz 文件（防目录穿越）
    if (!filename.endsWith('.tar.gz') || path.basename(filename) !== filename) {
      return fail(res, '非法的备份文件名', 403);
    }
    const backupPath = path.resolve(BACKUP_DIR, filename);
    if (!backupPath.startsWith(BACKUP_DIR + path.sep)) {
      return fail(res, '非法的文件路径', 403);
    }
    if (!fs.existsSync(backupPath)) {
      return fail(res, '备份文件不存在', 404);
    }

    const taskId = await taskManager.createTaskRecord('restore', { filename });
    // 异步执行
    taskManager.runRestoreTask(taskId, filename).catch(err => {
      console.error('[BackupTask] 后台恢复异常:', err.message);
    });
    return success(res, { taskId, type: 'restore' }, '恢复任务已提交');
  } catch (err) {
    console.error('[Backup] 提交恢复任务失败:', err.message);
    return fail(res, '提交恢复任务失败: ' + err.message);
  }
}

/**
 * GET /api/admin/backup/tasks
 * 获取所有备份任务列表
 */
async function listBackupTasks(req, res) {
  try {
    const tasks = await taskManager.listTasks();
    return success(res, tasks);
  } catch (err) {
    console.error('[Backup] 获取任务列表失败:', err.message);
    return fail(res, '获取任务列表失败: ' + err.message);
  }
}

/**
 * GET /api/admin/backup/task/:id
 * 获取单个任务详情
 */
async function getBackupTask(req, res) {
  try {
    const { id } = req.params;
    const task = await taskManager.getTask(id);
    if (!task) return fail(res, '任务不存在', 404);
    return success(res, task);
  } catch (err) {
    console.error('[Backup] 获取任务详情失败:', err.message);
    return fail(res, '获取任务详情失败: ' + err.message);
  }
}

/**
 * DELETE /api/admin/backup/task/:id
 * 删除任务记录
 */
async function deleteBackupTask(req, res) {
  try {
    const { id } = req.params;
    await taskManager.deleteTask(id);
    return success(res, null, '任务记录已删除');
  } catch (err) {
    console.error('[Backup] 删除任务失败:', err.message);
    return fail(res, '删除任务失败: ' + err.message);
  }
}

// ===========================
//  文件操作相关 API（保持同步）
// ===========================

/**
 * 生成备份文件名（用于兼容旧接口）
 */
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
 * GET /api/admin/backup/list
 * 列出所有备份文件
 */
async function listBackups(req, res) {
  try {
    if (!fs.existsSync(BACKUP_DIR)) {
      return success(res, []);
    }
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.tar.gz') && !f.startsWith('.'))
      .map(f => {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return {
          filename: f,
          size: stat.size,
          sizeText: formatSize(stat.size),
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return success(res, files);
  } catch (err) {
    console.error('[Backup] 获取备份列表失败:', err.message);
    return fail(res, '获取备份列表失败: ' + err.message);
  }
}

/**
 * GET /api/admin/backup/download/:filename
 * 下载备份文件
 */
async function downloadBackup(req, res) {
  try {
    const { filename } = req.params;
    const safePath = path.resolve(BACKUP_DIR, filename);
    if (!safePath.startsWith(BACKUP_DIR)) {
      return fail(res, '非法的文件路径', 403);
    }
    if (!fs.existsSync(safePath)) {
      return fail(res, '文件不存在', 404);
    }
    res.download(safePath);
  } catch (err) {
    console.error('[Backup] 下载失败:', err.message);
    return fail(res, '下载失败: ' + err.message);
  }
}

/**
 * DELETE /api/admin/backup/:filename
 * 删除备份文件
 */
async function deleteBackup(req, res) {
  try {
    const { filename } = req.params;
    const safePath = path.resolve(BACKUP_DIR, filename);
    if (!safePath.startsWith(BACKUP_DIR)) {
      return fail(res, '非法的文件路径', 403);
    }
    if (!fs.existsSync(safePath)) {
      return fail(res, '文件不存在', 404);
    }
    fs.unlinkSync(safePath);
    return success(res, null, '备份文件已删除');
  } catch (err) {
    console.error('[Backup] 删除失败:', err.message);
    return fail(res, '删除失败: ' + err.message);
  }
}

/**
 * POST /api/admin/backup/upload
 * 上传备份文件（使用 multer 处理后）
 */
async function uploadBackup(req, res) {
  try {
    if (!req.file) {
      return fail(res, '请上传备份文件', 400);
    }

    const tmpPath = req.file.path;
    // 仅取文件名部分（防路径穿越），且必须是 .tar.gz
    const originalName = path.basename(req.file.originalname || '');
    if (!originalName.endsWith('.tar.gz')) {
      try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
      return fail(res, '仅支持 .tar.gz 格式的备份文件', 400);
    }

    // 校验备份文件内容：至少包含 apps_original.json
    const tmpDir = path.join(BACKUP_DIR, '.validate_' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      execFileSync('tar', ['-xzf', tmpPath, '-C', tmpDir], { stdio: 'pipe', timeout: 30000 });
      const requiredFile = path.join(tmpDir, 'apps_original.json');
      if (!fs.existsSync(requiredFile)) {
        return fail(res, '无效的备份文件：缺少 apps_original.json', 400);
      }
    } finally {
      // 清理校验临时目录
      if (fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    // 重命名为原始文件名（防冲突加时间戳前缀）
    const targetPath = path.join(BACKUP_DIR, originalName);
    if (fs.existsSync(targetPath)) {
      const ext = path.extname(originalName);
      const base = path.basename(originalName, ext);
      const finalName = `${base}_${Date.now()}${ext}`;
      fs.renameSync(tmpPath, path.join(BACKUP_DIR, finalName));
    } else {
      fs.renameSync(tmpPath, targetPath);
    }

    return success(res, { filename: originalName }, '备份上传成功');
  } catch (err) {
    console.error('[Backup] 上传备份失败:', err.message);
    return fail(res, '上传备份失败: ' + err.message);
  }
}

module.exports = {
  // 异步任务
  createBackupTask,
  createRestoreTask,
  listBackupTasks,
  getBackupTask,
  deleteBackupTask,
  // 文件操作
  listBackups,
  downloadBackup,
  deleteBackup,
  uploadBackup,
};
