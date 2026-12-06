const pool = require('./database');

function insertAndRead(table, columns, sql, params, id) {
  return pool.transaction(async (db) => {
    const result = await db.query(sql, params);
    return db.query(`SELECT ${columns} FROM ${table} WHERE id = $1`, [id ?? result.insertId]);
  });
}

function updateAndRead(table, columns, id, sql, params) {
  return pool.transaction(async (db) => {
    const existing = await db.query(`SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
    if (!existing.rowCount) return existing;
    await db.query(sql, params);
    return db.query(`SELECT ${columns} FROM ${table} WHERE id = $1`, [id]);
  });
}

module.exports = { insertAndRead, updateAndRead };
