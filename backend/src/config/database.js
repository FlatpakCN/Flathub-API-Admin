const mysql = require('mysql2/promise');
const config = require('./index');

let pool;

function getPool() {
  if (!pool) {
    const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = config;
    if (!DB_HOST || !DB_NAME || !DB_USER || (process.env.NODE_ENV === 'production' && !DB_PASSWORD)) {
      throw new Error('请通过环境变量配置 MySQL 连接');
    }
    if (![DB_PORT, config.DB_CONNECTION_LIMIT, config.DB_CONNECT_TIMEOUT_MS, config.DB_QUEUE_LIMIT]
      .every((value) => Number.isSafeInteger(value) && value > 0) || DB_PORT > 65535) {
      throw new Error('MySQL 端口或连接池环境变量无效');
    }
    const ssl = config.DB_SSL ? {
      ca: config.DB_SSL_CA_BASE64 ? Buffer.from(config.DB_SSL_CA_BASE64, 'base64') : undefined,
      rejectUnauthorized: true,
      verifyIdentity: config.DB_SSL_VERIFY_IDENTITY,
      minVersion: 'TLSv1.2',
    } : undefined;
    pool = mysql.createPool({
      host: DB_HOST,
      port: DB_PORT,
      database: DB_NAME,
      user: DB_USER,
      password: DB_PASSWORD,
      ssl,
      charset: 'utf8mb4_bin',
      timezone: 'Z',
      connectTimeout: config.DB_CONNECT_TIMEOUT_MS,
      connectionLimit: config.DB_CONNECTION_LIMIT,
      maxIdle: config.DB_CONNECTION_LIMIT,
      idleTimeout: 30000,
      queueLimit: config.DB_QUEUE_LIMIT,
      waitForConnections: true,
      decimalNumbers: true,
      flags: '-FOUND_ROWS',
      typeCast(field, next) {
        if (field.type === 'TINY' && field.length === 1) {
          const value = field.string();
          return value === null ? null : value === '1';
        }
        return next();
      },
    });
    pool.on('connection', (connection) => {
      connection.query("SET SESSION time_zone = '+00:00'", (err) => {
        if (err) connection.destroy();
      });
    });
  }
  return pool;
}

// Keep the existing numbered bindings for dynamically built filters and repeated parameters.
async function queryOn(connection, statement, params = []) {
  const values = [];
  const sql = statement.replace(/\$(\d+)/g, (_, index) => {
    if (Number(index) < 1 || Number(index) > params.length) {
      throw new RangeError('Missing SQL binding ' + index);
    }
    const value = params[Number(index) - 1];
    if (Array.isArray(value)) {
      values.push(...value);
      return value.length ? value.map(() => '?').join(', ') : 'NULL';
    }
    values.push(value ?? null);
    return '?';
  });
  if (values.length === 0) {
    const [result] = await connection.query(sql);
    return normalizeResult(result);
  }
  const [result] = await connection.execute(sql, values);
  return normalizeResult(result);
}

function normalizeResult(result) {
  if (Array.isArray(result)) return { rows: result, rowCount: result.length };
  return { rows: [], rowCount: result.affectedRows, insertId: result.insertId };
}

async function connect() {
  const connection = await getPool().getConnection();
  return {
    query: (sql, params) => queryOn(connection, sql, params),
    transaction: (callback) => transactionOn(connection, callback),
    release: () => connection.release(),
  };
}

async function transactionOn(connection, callback) {
  await connection.beginTransaction();
  try {
    const result = await callback({
      query: (sql, params) => queryOn(connection, sql, params),
    });
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
    }
    throw error;
  }
}

async function transaction(callback) {
  const db = await connect();
  try {
    return await db.transaction(callback);
  } finally {
    db.release();
  }
}

module.exports = {
  query: async (sql, params) => queryOn(getPool(), sql, params),
  connect,
  transaction,
  end: async () => {
    if (!pool) return;
    const closing = pool;
    pool = undefined;
    await closing.end();
  },
};
