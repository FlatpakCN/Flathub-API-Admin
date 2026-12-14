const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createGzip } = require('node:zlib');
const tar = require('tar-stream');
const { escapeId } = require('mysql2');
const pool = require('../config/database');
const { uploadBuffer } = require('../utils/cosHelper');
const { getBackupCos } = require('../utils/cosUploads');
const { readBackupArchive, TABLES } = require('./backupArchive');
const tasks = require('./backupTaskManager');

async function createBackup(task, archive, storage) {
  await tasks.updateTask(task.id, 'running', 10, '正在导出数据...');
  const pack = tar.pack();
  const output = pipeline(pack, createGzip(), fs.createWriteStream(archive));
  output.catch(() => {});
  try {
    await pool.transaction(async (db) => {
      for (const table of TABLES) {
        const { rows } = await db.query(`SELECT * FROM ${table}`);
        await new Promise((resolve, reject) => {
          pack.entry({ name: table + '.json' }, JSON.stringify(rows), (error) => error ? reject(error) : resolve());
        });
      }
    });
    pack.finalize();
    await output;
  } catch (error) {
    pack.destroy(error);
    await output.catch(() => {});
    throw error;
  }

  await tasks.updateTask(task.id, 'running', 80, '正在上传备份...');
  const date = new Date(task.created_at).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
  const filename = `backup_${date}_${task.id}.tar.gz`;
  const { size } = await fsp.stat(archive);
  if (size > tasks.MAX_BACKUP_BYTES) throw new Error('备份文件超出大小限制');
  await storage.cos.uploadFile({
    Bucket: storage.bucket, Region: storage.region, Key: tasks.backupKey(filename),
    FilePath: archive, ACL: 'private', ContentType: 'application/gzip',
  });
  await tasks.updateTask(task.id, 'completed', 100, '备份创建成功', {
    filename, size, sizeText: tasks.formatSize(size), createdAt: new Date().toISOString(),
  });
}

function replaceMedia(value, urls) {
  if (typeof value === 'string') return urls.get(value) || value;
  if (Array.isArray(value)) return value.map((entry) => replaceMedia(entry, urls));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, replaceMedia(entry, urls)]));
}

async function restoreRows(db, archive, media) {
  for (const table of [...TABLES].reverse()) {
    if (table !== 'apps_original' && archive.has(table)) await db.query(`DELETE FROM ${table}`);
  }
  for (const table of TABLES) {
    if (!archive.has(table)) continue;
    const { rows: columns } = await db.query(`
      SELECT COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_KEY AS constraint_type
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = $1
      ORDER BY ORDINAL_POSITION
    `, [table]);

    for (const archivedRow of archive.get(table)) {
      const row = table === 'apps_original'
        ? { source: 'flathub', source_available: true, ...archivedRow }
        : archivedRow;
      if (columns.some((col) => col.constraint_type === 'PRI' && row[col.name] == null)) {
        throw new Error(`备份表 ${table} 缺少主键`);
      }
      const present = columns.filter((col) => Object.hasOwn(row, col.name));
      const keys = present.map((col) => escapeId(col.name, true));
      const placeholders = present.map((_, index) => '$' + (index + 1));
      const values = present.map(({ name, type }) => {
        const value = replaceMedia(row[name], media);
        if (value === null) return null;
        if (type === 'json') return JSON.stringify(value);
        if (type === 'datetime' && typeof value === 'string') {
          const normalized = value.replace(' ', 'T');
          const date = new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized : normalized + 'Z');
          if (!Number.isFinite(date.getTime())) throw new Error(`备份表 ${table} 包含无效日期`);
          return date;
        }
        return value;
      });
      const merge = table === 'apps_original'
        ? ' ON DUPLICATE KEY UPDATE ' + keys.map((key) => `${key} = VALUES(${key})`).join(', ')
        : '';
      await db.query(
        `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders.join(', ')})${merge}`,
        values
      );
    }
  }
}

async function restoreBackup(task, archive, storage) {
  await tasks.updateTask(task.id, 'running', 10, '正在下载备份...');
  const params = { Bucket: storage.bucket, Region: storage.region, Key: tasks.backupKey(task.task_data.filename) };
  const head = await storage.cos.headObject(params);
  if (Number(head.headers['content-length']) > tasks.MAX_BACKUP_BYTES) throw new Error('备份文件超出大小限制');
  const etag = head.headers.etag;
  if (task.task_data.etag && task.task_data.etag !== etag) throw new Error('备份文件已变更，请重新提交恢复');
  await storage.cos.getObject({ ...params, IfMatch: etag, Output: fs.createWriteStream(archive) });
  await tasks.updateTask(task.id, 'running', 30, '正在校验备份...');
  const urls = new Map();
  const data = await readBackupArchive(fs.createReadStream(archive), {
    async onMedia(key, content) {
      const url = await uploadBuffer(`restored/${task.id}/${key}`, content);
      urls.set(`/uploads/${key}`, url);
      if (!key.startsWith('apps/')) urls.set(`/uploads/apps/${key}`, url);
    },
  });

  await tasks.updateTask(task.id, 'running', 75, '正在恢复数据...');
  await pool.transaction(async (db) => {
    const { rows } = await db.query(
      "SELECT id FROM backup_tasks WHERE id = $1 AND status = 'running' FOR UPDATE",
      [task.id]
    );
    if (!rows.length) return;
    await restoreRows(db, data, urls);
    await tasks.updateTask(task.id, 'completed', 100, '数据恢复成功', null, db);
  });
}

async function runNextBackup() {
  const connection = await pool.connect();
  try {
    const { rows: [lock] } = await connection.query(
      "SELECT GET_LOCK(CONCAT('fhub-backup-', MD5(DATABASE())), 0) AS acquired"
    );
    if (!lock.acquired) return false;
    try {
      const task = await pool.transaction(async (db) => {
        const { rows: [current] } = await db.query(
          "SELECT * FROM backup_tasks WHERE status IN ('pending', 'running') ORDER BY created_at, id LIMIT 1 FOR UPDATE"
        );
        if (!current) return null;
        await tasks.updateTask(current.id, 'running', current.progress, '正在执行任务...', null, db);
        return current;
      });
      if (!task) return false;
      let tmp;
      try {
        tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'flathub-backup-'));
        const archive = path.join(tmp, 'archive.tar.gz');
        const storage = await getBackupCos();
        if (task.type === 'backup') await createBackup(task, archive, storage);
        else if (task.type === 'restore') await restoreBackup(task, archive, storage);
        else throw new Error('未知备份任务类型');
      } catch (error) {
        await tasks.updateTask(task.id, 'failed', task.progress, error.message);
        throw error;
      } finally {
        if (tmp) await fsp.rm(tmp, { recursive: true, force: true });
      }
      return true;
    } finally {
      await connection.query("SELECT RELEASE_LOCK(CONCAT('fhub-backup-', MD5(DATABASE())))");
    }
  } finally {
    connection.release();
  }
}

module.exports = { runNextBackup };
