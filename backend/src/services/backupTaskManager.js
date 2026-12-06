const path = require('node:path');
const { randomUUID } = require('node:crypto');
const pool = require('../config/database');
const { getBackupCos } = require('../utils/cosUploads');

const BACKUP_PREFIX = 'backups/';
const MAX_BACKUP_BYTES = 2 * 1024 * 1024 * 1024;
const fields = 'id, type, status, progress, message, task_data, result, created_at, updated_at';

function validFilename(name) {
  return typeof name === 'string' && name.length <= 200 && !name.startsWith('.') &&
    name.endsWith('.tar.gz') && path.basename(name) === name && !/[\\\\\x00-\x1f]/.test(name);
}

function backupKey(name) {
  if (!validFilename(name)) throw new Error('非法的备份文件名');
  return BACKUP_PREFIX + name;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(2) + ' MB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GB';
}

async function listBackups() {
  const { cos, bucket, region } = await getBackupCos();
  const files = [];
  let marker;
  do {
    const page = await cos.getBucket({ Bucket: bucket, Region: region, Prefix: BACKUP_PREFIX, Marker: marker });
    for (const object of page.Contents || []) {
      const filename = object.Key.slice(BACKUP_PREFIX.length);
      if (!validFilename(filename)) continue;
      const size = Number(object.Size);
      files.push({ filename, size, sizeText: formatSize(size), createdAt: new Date(object.LastModified).toISOString() });
    }
    marker = page.IsTruncated === 'true' || page.IsTruncated === true ? page.NextMarker || page.Contents?.at(-1)?.Key : undefined;
  } while (marker);
  return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function headBackup(filename) {
  const { cos, bucket, region } = await getBackupCos();
  return cos.headObject({ Bucket: bucket, Region: region, Key: backupKey(filename) });
}

async function createTaskRecord(type, taskData = {}) {
  const id = randomUUID();
  await pool.query(`
    INSERT INTO backup_tasks (id, type, status, progress, message, task_data)
    VALUES ($1, $2, 'pending', 0, '', $3)
  `, [id, type, JSON.stringify(taskData)]);
  return id;
}

async function updateTask(id, status, progress, message, result = null, db = pool) {
  return db.query(`
    UPDATE backup_tasks SET status = $2, progress = $3, message = $4,
      result = $5, updated_at = NOW()
    WHERE id = $1
  `, [id, status, progress, message, result === null ? null : JSON.stringify(result)]);
}

async function listTasks() {
  const { rows } = await pool.query(`SELECT ${fields} FROM backup_tasks ORDER BY created_at DESC`);
  return rows;
}

async function getTask(id) {
  const { rows } = await pool.query(`SELECT ${fields} FROM backup_tasks WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function deleteTask(id) {
  const { rowCount } = await pool.query("DELETE FROM backup_tasks WHERE id = $1 AND status <> 'running'", [id]);
  if (rowCount) return true;
  const task = await getTask(id);
  return task?.status !== 'running';
}

module.exports = {
  createTaskRecord, updateTask, listTasks, getTask, deleteTask, listBackups,
  headBackup, backupKey, validFilename, formatSize, MAX_BACKUP_BYTES,
};
