const { pipeline } = require('node:stream/promises');
const { createGunzip } = require('node:zlib');
const tar = require('tar-stream');

const TABLES = ['apps_original', 'apps_localized', 'meta_localized', 'collection_localized', 'app_picks_localized'];
const MAX_JSON_BYTES = 128 * 1024 * 1024;
const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

async function readBackupArchive(input, { onMedia } = {}) {
  const data = new Map();
  let total = 0;
  const unpack = tar.extract();
  const extraction = pipeline(input, createGunzip(), unpack);
  extraction.catch(() => {});

  try {
    for await (const entry of unpack) {
      const { type, size } = entry.header;
      const name = entry.header.name.replace(/^\.\//, '').replace(/\/$/, '');
      const parts = name.split('/');
      if (type === 'directory' && (name === '.' || name === '')) continue;
      if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) {
        throw new Error('备份包包含无效路径');
      }
      if (type === 'directory') continue;
      if (type !== 'file') throw new Error('备份包包含不支持的文件类型');
      total += size;
      if (total > MAX_ARCHIVE_BYTES) throw new Error('备份包解压后超出大小限制');
      const table = TABLES.find((table) => name === `${table}.json`);
      const isMedia = parts[0] === 'uploads' && parts.length > 1;
      if (table && (size > MAX_JSON_BYTES || data.has(table))) throw new Error('备份表文件超限或重复');
      if (onMedia && isMedia && size > MAX_MEDIA_BYTES) throw new Error('备份媒体文件超出大小限制');
      const chunks = [];
      for await (const chunk of entry) {
        if (table || (onMedia && isMedia)) chunks.push(chunk);
      }
      if (table) {
        const rows = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
          throw new Error(`备份表 ${table} 格式无效`);
        }
        data.set(table, rows);
      } else if (onMedia && isMedia) {
        await onMedia(parts.slice(1).join('/'), Buffer.concat(chunks));
      }
    }
    await extraction;
  } catch (error) {
    unpack.destroy(error);
    await extraction.catch(() => {});
    throw error;
  }
  if (!data.has('apps_original')) throw new Error('无效的备份文件：缺少 apps_original.json');
  return data;
}

module.exports = { readBackupArchive, TABLES };
