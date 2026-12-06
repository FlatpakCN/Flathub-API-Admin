const { createHmac, randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { AppError } = require('./errorHandler');
const { getCos } = require('./cosHelper');

const AUDIENCE = 'flathub-cos-upload';
const UPLOAD_TTL = 3600;

function uploadKey() {
  return createHmac('sha256', config.JWT_SECRET).update(AUDIENCE).digest();
}

async function getBackupCos() {
  const storage = await getCos();
  if (!process.env.COS_BACKUP_BUCKET) {
    throw new Error('请配置私有 COS 备份桶 COS_BACKUP_BUCKET');
  }
  return {
    cos: storage.cos,
    bucket: process.env.COS_BACKUP_BUCKET,
    region: process.env.COS_BACKUP_REGION || storage.region,
  };
}

async function prepareUpload(storage, { userId, scope, name, size, contentType, limit }) {
  if (typeof name !== 'string' || !name || name.length > 200 || /[\\/\\\\\x00-\x1f]/.test(name)) {
    throw new AppError('文件名无效', 400, 400);
  }
  if (!Number.isSafeInteger(size) || size <= 0 || size > limit) {
    throw new AppError('文件大小超出限制', 413, 413);
  }
  const id = randomUUID();
  const ticket = jwt.sign({ id, scope, name, size, contentType }, uploadKey(), {
    audience: AUDIENCE, subject: String(userId), expiresIn: UPLOAD_TTL, algorithm: 'HS256',
  });
  const uploadUrl = storage.cos.getObjectUrl({
    Bucket: storage.bucket, Region: storage.region, Key: `incoming/${id}`,
    Sign: true, Method: 'PUT', Expires: UPLOAD_TTL, Protocol: 'https:',
  });
  return { uploadUrl, uploadTicket: ticket };
}

async function readUpload(storage, req, scope) {
  let upload;
  try {
    upload = jwt.verify(req.body.uploadTicket, uploadKey(), {
      audience: AUDIENCE, subject: String(req.user.id), algorithms: ['HS256'],
    });
    if (upload.scope !== scope) throw new Error('scope');
  } catch {
    throw new AppError('上传凭证无效或已过期', 400, 400);
  }
  const source = {
    Bucket: storage.bucket, Region: storage.region, Key: `incoming/${upload.id}`,
  };
  try {
    const head = await storage.cos.headObject(source);
    if (Number(head.headers['content-length']) !== upload.size) {
      throw new AppError('上传文件大小不匹配', 400, 400);
    }
    return { ...upload, source, etag: head.headers.etag };
  } catch (error) {
    if (error.statusCode === 404) throw new AppError('上传文件不存在', 400, 400);
    throw error;
  }
}

async function finishUpload(storage, upload, key, { privateObject = false } = {}) {
  const source = upload.source;
  await storage.cos.putObjectCopy({
    Bucket: storage.bucket,
    Region: storage.region,
    Key: key,
    CopySource: `${source.Bucket}.cos.${source.Region}.myqcloud.com/${encodeURIComponent(source.Key).replace(/%2F/g, '/')}`,
    CopySourceIfMatch: upload.etag,
    MetadataDirective: 'Replaced',
    ContentType: upload.contentType,
    ...(privateObject ? { ACL: 'private', CacheControl: 'no-store' } : { CacheControl: 'public, max-age=31536000' }),
  });
  await storage.cos.deleteObject(source).catch((error) => {
    console.warn('[COS] 清理临时上传对象失败:', error.code || error.message);
  });
  const base = storage.url || `https://${storage.bucket}.cos.${storage.region}.myqcloud.com`;
  return `${base.replace(/\/+$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

module.exports = { getBackupCos, prepareUpload, readUpload, finishUpload };
