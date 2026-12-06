const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const pool = require('./database');
const { AppError } = require('../utils/errorHandler');

const encryptedPrefix = 'enc:v1:';
const cosFields = {
  cos_secret_id: 'secret_id',
  cos_secret_key: 'secret_key',
  cos_bucket: 'bucket',
  cos_region: 'region',
  cos_url: 'cos_url',
};
const fields = ['deepseek_api_key', 'deepseek_api_base', 'deepseek_model', ...Object.keys(cosFields)];
const secretFields = ['deepseek_api_key', 'cos_secret_id', 'cos_secret_key'];
const cosEnvFields = {
  secret_id: 'COS_SECRET_ID',
  secret_key: 'COS_SECRET_KEY',
  bucket: 'COS_BUCKET',
  region: 'COS_REGION',
  cos_url: 'COS_URL',
};

function encryptionKey() {
  const key = Buffer.from(process.env.CONFIG_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) {
    throw new AppError('请配置 CONFIG_ENCRYPTION_KEY 后再保存或读取加密密钥', 503);
  }
  return key;
}

function encrypt(value, field) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(field));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return encryptedPrefix + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function readSecret(value, field) {
  if (!value?.startsWith(encryptedPrefix)) return value || '';
  const bytes = Buffer.from(value.slice(encryptedPrefix.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(field));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

async function readSettings(db, keys) {
  const { rows } = await db.query('SELECT `key`, value FROM system_config WHERE `key` IN ($1)', [keys]);
  return Object.fromEntries(rows.map(({ key, value }) => [key, value]));
}

function storedCos(settings) {
  let canonical;
  try { canonical = JSON.parse(settings.cos_config || '{}'); } catch { canonical = {}; }
  return Object.fromEntries(Object.entries(cosFields).map(([key, name]) => [
    name, canonical?.[name] ?? settings[key] ?? '',
  ]));
}

function environmentCos() {
  if (!Object.values(cosEnvFields).some((key) => process.env[key])) return null;
  return Object.fromEntries(Object.entries(cosEnvFields).map(([field, key]) => [field, process.env[key] || '']));
}

async function loadCosConfig() {
  const env = environmentCos();
  if (env) return env;
  const settings = await readSettings(pool, ['cos_config', ...Object.keys(cosFields)]);
  if (Object.keys(settings).length === 0) return null;
  const cos = storedCos(settings);
  cos.secret_id = readSecret(cos.secret_id, 'cos_secret_id');
  cos.secret_key = readSecret(cos.secret_key, 'cos_secret_key');
  return cos;
}

async function loadDeepSeekConfig() {
  const settings = await readSettings(pool, ['deepseek_api_key', 'deepseek_api_base', 'deepseek_model']);
  const envKey = process.env.DEEPSEEK_API_KEY;
  return {
    deepseek_api_key: envKey || readSecret(settings.deepseek_api_key, 'deepseek_api_key'),
    deepseek_api_base: process.env.DEEPSEEK_API_BASE || (envKey ? '' : settings.deepseek_api_base),
    deepseek_model: settings.deepseek_model,
  };
}

async function publicSettings() {
  const settings = await readSettings(pool, [...fields, 'cos_config']);
  const envCos = environmentCos();
  const cos = envCos || storedCos(settings);
  const envDeepSeek = Boolean(process.env.DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_BASE);
  return {
    deepseek_api_key_configured: Boolean(process.env.DEEPSEEK_API_KEY || settings.deepseek_api_key),
    deepseek_managed_by_env: envDeepSeek,
    deepseek_api_base: process.env.DEEPSEEK_API_BASE ||
      (process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com' : settings.deepseek_api_base || ''),
    deepseek_model: settings.deepseek_model || '',
    cos_secret_id_configured: Boolean(cos.secret_id),
    cos_secret_key_configured: Boolean(cos.secret_key),
    cos_managed_by_env: Boolean(envCos),
    cos_bucket: cos.bucket,
    cos_region: cos.region,
    cos_url: cos.cos_url,
  };
}

async function putSetting(db, field, value) {
  await db.query(`
    INSERT INTO system_config (\`key\`, value) VALUES ($1, $2)
    ON DUPLICATE KEY UPDATE value = VALUES(value)
  `, [field, value]);
}

async function updateSettings(body, req) {
  const updates = {};
  for (const field of fields) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || value.length > 4096) throw new AppError(field + ' 格式无效', 400);
    if (secretFields.includes(field) && !value.trim()) continue;
    updates[field] = value.trim();
  }

  const protectedFields = [...secretFields, 'deepseek_api_base'];
  if (!req.user.isSuperAdmin && protectedFields.some((field) => Object.hasOwn(updates, field))) {
    throw new AppError('仅超级管理员可以更换密钥或修改翻译服务地址', 403);
  }
  if (updates.deepseek_api_base && !URL.canParse(updates.deepseek_api_base)) {
    throw new AppError('翻译服务地址格式无效', 400);
  }
  if (updates.deepseek_api_base) {
    const url = new URL(updates.deepseek_api_base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new AppError('翻译服务地址必须为有效的 HTTPS 基础地址', 400);
    }
  }

  const keys = Object.keys(updates);
  const cosKeys = keys.filter((key) => Object.hasOwn(cosFields, key));
  const envCos = environmentCos();
  if (cosKeys.length && envCos) throw new AppError('COS 配置由部署环境管理', 409);
  if ((process.env.DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_BASE) &&
      ['deepseek_api_key', 'deepseek_api_base'].some((key) => Object.hasOwn(updates, key))) {
    throw new AppError('DeepSeek 密钥和地址由部署环境管理', 409);
  }
  if (Object.hasOwn(updates, 'cos_secret_id') !== Object.hasOwn(updates, 'cos_secret_key')) {
    throw new AppError('请同时提供新的 COS SecretId 和 SecretKey', 400);
  }
  if (!keys.length) return;

  await pool.transaction(async (db) => {
    if (cosKeys.length) {
      // Ensure the row exists and lock it before reading and merging concurrent updates.
      await db.query(`
        INSERT INTO system_config (\`key\`, value) VALUES ('cos_config', '{}')
        ON DUPLICATE KEY UPDATE \`key\` = VALUES(\`key\`)
      `);
      const stored = await readSettings(db, ['cos_config', ...Object.keys(cosFields)]);
      const cos = storedCos(stored);
      for (const key of cosKeys) {
        cos[cosFields[key]] = secretFields.includes(key) ? encrypt(updates[key], key) : updates[key];
      }
      await putSetting(db, 'cos_config', JSON.stringify(cos));
      await db.query('DELETE FROM system_config WHERE `key` IN ($1)', [Object.keys(cosFields)]);
    }
    for (const key of keys.filter((field) => !Object.hasOwn(cosFields, field))) {
      await putSetting(db, key, secretFields.includes(key) ? encrypt(updates[key], key) : updates[key]);
    }
    await db.query(`
      INSERT INTO operation_logs (user_id, username, action, target_type, detail, ip)
      VALUES ($1, $2, 'system:config', 'system', $3, $4)
    `, [req.user.id, req.user.username, JSON.stringify({ fields: keys }), req.ip]);
  });
}

module.exports = { loadCosConfig, loadDeepSeekConfig, publicSettings, updateSettings };
