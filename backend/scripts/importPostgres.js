const { Client, types } = require('pg');
const { escapeId } = require('mysql2');
const pool = require('../src/config/database');
const { initDatabase, seedData } = require('../src/config/dbInit');

// MySQL DATE represents a calendar date, so do not convert it through host time.
types.setTypeParser(1082, (value) => value);

const TABLES = [
  'apps_original', 'apps_localized', 'sync_logs', 'translation_jobs', 'system_config',
  'collection_cache', 'app_picks', 'api_cache', 'collection_localized', 'app_picks_localized',
  'meta_localized', 'roles', 'permissions', 'users', 'role_permissions', 'operation_logs',
  'user_operations', 'backup_tasks', 'comments', 'app_view_daily', 'notifications', 'sensitive_words',
  'user_collections', 'user_collection_apps', 'user_favorites', 'collection_view_daily',
];

const sourceSchema = process.env.SOURCE_DB_SCHEMA || 'public';
const sourceTimeZone = process.env.SOURCE_DB_TIMEZONE || 'UTC';
const sourceIdent = (value) => '"' + value.replaceAll('"', '""') + '"';

function convertRow(table, row) {
  for (const key of ['categories', 'categories_zh']) {
    const value = row[key];
    if (value != null && !Array.isArray(value)) row[key] = typeof value === 'string' ? [value] : [];
  }
  if (table === 'translation_jobs' || table === 'backup_tasks') {
    if (row.status === 'pending' || row.status === 'running') {
      row.status = 'failed';
      row.message = '原 PostgreSQL 执行器任务已中断，可重新提交';
      if (table === 'translation_jobs') row.finished_at = new Date();
    }
  }
  return row;
}

async function insertRows(dest, table, columns, rows) {
  let pending = [];
  let bytes = 0;
  const names = columns.map((col) => escapeId(col.name, true)).join(', ');
  async function write() {
    if (!pending.length) return;
    const bindings = pending.map((row, rowIndex) =>
      '(' + row.map((_, colIndex) => '$' + (rowIndex * columns.length + colIndex + 1)).join(', ') + ')'
    );
    await dest.query(
      `INSERT INTO ${table} (${names}) VALUES ${bindings.join(', ')}`, pending.flat()
    );
    pending = [];
    bytes = 0;
  }
  for (const original of rows) {
    const row = convertRow(table, original);
    const values = columns.map(({ name, type }) => {
      if (row[name] == null) return null;
      return type === 'json' ? JSON.stringify(row[name]) : row[name];
    });
    const size = Buffer.byteLength(JSON.stringify(values));
    if (bytes + size > 1024 * 1024) await write();
    pending.push(values);
    bytes += size;
  }
  await write();
}

async function importTable(source, dest, table) {
  const { rows: sourceColumns } = await source.query(
    'SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
    [sourceSchema, table]
  );
  if (!sourceColumns.length) {
    if (table === 'apps_original' || table === 'users') throw new Error(`源库缺少必需表 ${table}`);
    console.log(`[Import] 源库未创建 ${table}，保留目标空表`);
    return;
  }

  const { rows: targetColumns } = await dest.query(`
    SELECT COLUMN_NAME AS name, DATA_TYPE AS type
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = $1
    ORDER BY ORDINAL_POSITION
  `, [table]);
  const sourceTypes = new Map(sourceColumns.map((col) => [col.column_name, col.data_type]));
  const columns = targetColumns.filter((col) => sourceTypes.has(col.name) &&
    !['active_slot', 'lease_token', 'lease_until'].includes(col.name));
  const projection = columns.map(({ name }) => {
    const quoted = sourceIdent(name);
    return sourceTypes.get(name) === 'timestamp without time zone'
      ? `(${quoted} AT TIME ZONE $3) AS ${quoted}` : quoted;
  }).join(', ');
  const qualified = sourceIdent(sourceSchema) + '.' + sourceIdent(table);
  const sourceFilter = table === 'system_config' ? ` WHERE "key" <> 'builder_config'` : '';
  const { rows: [expected] } = await source.query(`SELECT COUNT(*) AS total FROM ${qualified}${sourceFilter}`);
  const batchSize = 200;
  const order = table === 'comments' ? 'parent_id IS NOT NULL, id' : 'ctid';
  for (let offset = 0; offset < Number(expected.total); offset += batchSize) {
    const params = projection.includes('$3') ? [batchSize, offset, sourceTimeZone] : [batchSize, offset];
    const { rows } = await source.query(
      `SELECT ${projection} FROM ${qualified}${sourceFilter} ORDER BY ${order} LIMIT $1 OFFSET $2`, params
    );
    await insertRows(dest, table, columns, rows);
  }
  const { rows: [actual] } = await dest.query(`SELECT COUNT(*) AS total FROM ${table}`);
  if (Number(actual.total) !== Number(expected.total)) throw new Error(`${table} 行数校验失败`);
  console.log(`[Import] ${table}: ${actual.total} 行`);
}

async function main() {
  if (!process.env.SOURCE_DB_HOST || !process.env.SOURCE_DB_USER || !process.env.SOURCE_DB_NAME) {
    throw new Error('请设置 SOURCE_DB_HOST、SOURCE_DB_USER、SOURCE_DB_NAME 和源库密码');
  }
  const ca = process.env.SOURCE_DB_SSL_CA_BASE64;
  const source = new Client({
    host: process.env.SOURCE_DB_HOST, port: Number(process.env.SOURCE_DB_PORT || 5432),
    user: process.env.SOURCE_DB_USER, password: process.env.SOURCE_DB_PASSWORD,
    database: process.env.SOURCE_DB_NAME,
    ssl: process.env.SOURCE_DB_SSL === 'true' ? {
      rejectUnauthorized: true, ca: ca ? Buffer.from(ca, 'base64') : undefined,
    } : undefined,
  });
  await initDatabase();
  await source.connect();
  try {
    await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await pool.transaction(async (dest) => {
      for (const table of TABLES) {
        const { rowCount } = await dest.query(`SELECT 1 FROM ${table} LIMIT 1`);
        if (rowCount) throw new Error(`目标表 ${table} 已有数据，请使用空数据库`);
      }
      for (const table of TABLES) await importTable(source, dest, table);
    });
    await source.query('COMMIT');
  } finally {
    await source.end();
  }
  await seedData();
}

main().catch((error) => {
  console.error('[Import]', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
