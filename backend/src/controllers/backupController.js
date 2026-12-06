const { createReadStream } = require('node:fs');
const { unlink } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { Writable } = require('node:stream');
const { gunzipSync, constants } = require('node:zlib');
const { success, fail } = require('../utils/response');
const { AppError } = require('../utils/errorHandler');
const { getBackupCos, prepareUpload, readUpload, finishUpload } = require('../utils/cosUploads');
const { readBackupArchive } = require('../services/backupArchive');
const tasks = require('../services/backupTaskManager');

async function createBackupTask(_req, res, next) {
  try {
    const taskId = await tasks.createTaskRecord('backup');
    return success(res, { taskId, type: 'backup' }, '备份任务已提交');
  } catch (error) {
    return next(error);
  }
}

async function createRestoreTask(req, res, next) {
  try {
    const { filename } = req.body;
    if (!filename) return fail(res, '请指定要恢复的备份文件', 400);
    if (!tasks.validFilename(filename)) return fail(res, '非法的备份文件名', 403);
    const object = await tasks.headBackup(filename);
    const taskId = await tasks.createTaskRecord('restore', { filename, etag: object.headers?.etag });
    return success(res, { taskId, type: 'restore' }, '恢复任务已提交');
  } catch (error) {
    if (error.statusCode === 404) return fail(res, '备份文件不存在', 404);
    return next(error);
  }
}

async function listBackupTasks(_req, res, next) {
  try {
    return success(res, await tasks.listTasks());
  } catch (error) {
    return next(error);
  }
}

async function getBackupTask(req, res, next) {
  try {
    const task = await tasks.getTask(req.params.id);
    if (!task) return fail(res, '任务不存在', 404);
    return success(res, task);
  } catch (error) {
    return next(error);
  }
}

async function deleteBackupTask(req, res, next) {
  try {
    if (!(await tasks.deleteTask(req.params.id))) {
      return fail(res, '任务正在执行，完成后可删除记录', 409, 409);
    }
    return success(res, null, '任务记录已删除');
  } catch (error) {
    return next(error);
  }
}

async function listBackups(_req, res, next) {
  try {
    return success(res, await tasks.listBackups());
  } catch (error) {
    return next(error);
  }
}

async function downloadBackup(req, res, next) {
  const { filename } = req.params;
  if (!tasks.validFilename(filename)) return fail(res, '非法的文件路径', 403);
  try {
    await tasks.headBackup(filename);
    const { cos, bucket, region } = await getBackupCos();
    const downloadUrl = cos.getObjectUrl({
      Bucket: bucket, Region: region, Key: tasks.backupKey(filename), Method: 'GET',
      Sign: true, Expires: 300, Protocol: 'https:',
      Query: { 'response-content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename) },
    });
    if (req.query.signed === '1') return success(res, { url: downloadUrl });
    return res.redirect(302, downloadUrl);
  } catch (error) {
    if (error.statusCode === 404) return fail(res, '文件不存在', 404);
    return next(error);
  }
}

async function deleteBackup(req, res, next) {
  const { filename } = req.params;
  if (!tasks.validFilename(filename)) return fail(res, '非法的文件路径', 403);
  try {
    await tasks.headBackup(filename);
    const { cos, bucket, region } = await getBackupCos();
    await cos.deleteObject({ Bucket: bucket, Region: region, Key: tasks.backupKey(filename) });
    return success(res, null, '备份文件已删除');
  } catch (error) {
    if (error.statusCode === 404) return fail(res, '文件不存在', 404);
    return next(error);
  }
}

async function uniqueBackupName(filename, id) {
  try {
    await tasks.headBackup(filename);
    return filename.slice(0, -7).slice(0, 150) + '_' + id + '.tar.gz';
  } catch (error) {
    if (error.statusCode === 404) return filename;
    throw error;
  }
}

async function checkTarPrefix(storage, upload) {
  const chunks = [];
  await storage.cos.getObject({
    ...upload.source, Range: 'bytes=0-65535', IfMatch: upload.etag,
    Output: new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    }),
  });
  try {
    const prefix = gunzipSync(Buffer.concat(chunks), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 16 * 1024 * 1024 });
    if (prefix.subarray(257, 262).toString('ascii') === 'ustar') return;
  } catch {
    // The error below is also used for an invalid gzip stream.
  }
  throw new AppError('无效的备份文件', 400, 400);
}

async function uploadBackup(req, res, next) {
  try {
    if (req.query.prepare === '1') {
      const { name, size } = req.body;
      if (!tasks.validFilename(name)) return fail(res, '仅支持 .tar.gz 格式的备份文件', 400);
      const storage = await getBackupCos();
      return success(res, await prepareUpload(storage, {
        userId: req.user.id, scope: 'backup', name, size, contentType: 'application/gzip',
        limit: tasks.MAX_BACKUP_BYTES,
      }));
    }
    if (req.body?.uploadTicket) {
      const storage = await getBackupCos();
      const upload = await readUpload(storage, req, 'backup');
      await checkTarPrefix(storage, upload);
      const filename = await uniqueBackupName(upload.name, upload.id);
      await finishUpload(storage, upload, tasks.backupKey(filename), { privateObject: true });
      return success(res, { filename }, '备份上传成功');
    }

    if (!req.file) return fail(res, '请上传备份文件', 400);
    const original = req.file.originalname;
    if (!tasks.validFilename(original)) return fail(res, '仅支持 .tar.gz 格式的备份文件', 400);
    try {
      await readBackupArchive(createReadStream(req.file.path));
    } catch (error) {
      return fail(res, error.message, 400);
    }
    const filename = await uniqueBackupName(original, randomUUID());
    const { cos, bucket, region } = await getBackupCos();
    await cos.uploadFile({
      Bucket: bucket, Region: region, Key: tasks.backupKey(filename),
      FilePath: req.file.path, ACL: 'private', ContentType: 'application/gzip',
    });
    return success(res, { filename }, '备份上传成功');
  } catch (error) {
    return next(error);
  } finally {
    if (req.file?.path) await unlink(req.file.path).catch(() => {});
  }
}

module.exports = {
  createBackupTask, createRestoreTask, listBackupTasks, getBackupTask, deleteBackupTask,
  listBackups, downloadBackup, deleteBackup, uploadBackup,
};
