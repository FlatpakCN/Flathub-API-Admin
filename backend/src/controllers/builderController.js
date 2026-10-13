/**
 * 应用构建控制器 —— pkg2flatpak 流水线的后台管理
 * 上传包到流水线专用 COS（pkg-store）、触发/重建流水线、查看构建状态与日志
 * 配置独立管理（builder_config），与镜像存储 cos_config / AI 配置完全隔离
 */
const fs = require('fs');
const path = require('path');
const {
  loadBuilderConfig, checkConfig, pkgCos, pkgBucket,
  cosGetJson, cosPutJson, cosGetText, cnbReadJson, cnbTrigger,
} = require('../utils/builderHelper');
const pool = require('../config/database');
const { success, fail } = require('../utils/response');

const STATE_FILE = 'state.json';
const INDEX_FILE = 'INDEX.json';

// 文件名约定探测（与 pkgctl 同构；真实元数据由流水线内 extract_meta 校正）
function probeFromFilename(filename) {
  const base = path.basename(filename);
  let m = base.match(/^(.+?)[-_]([0-9][^-]*?)[-_.](amd64|x86_64|aarch64|arm64|x86)\.(deb|rpm|AppImage)$/i);
  if (m) {
    const archMap = { amd64: 'x86_64', x86: 'x86_64', x86_64: 'x86_64', aarch64: 'aarch64', arm64: 'aarch64' };
    return { name: m[1].toLowerCase(), version: m[2], arch: archMap[m[3].toLowerCase()], format: m[4].toLowerCase() === 'appimage' ? 'appimage' : m[4].toLowerCase() };
  }
  m = base.match(/^(.+?)[-_]v?([0-9][^-]*?)\.(deb|rpm|AppImage)$/i);
  if (m) {
    return { name: m[1].toLowerCase(), version: m[2], arch: 'x86_64', format: m[3].toLowerCase() === 'appimage' ? 'appimage' : m[3].toLowerCase() };
  }
  const ext = base.toLowerCase().endsWith('.appimage') ? 'appimage'
    : base.toLowerCase().endsWith('.deb') ? 'deb' : 'rpm';
  return { name: base.replace(/\.[^.]+$/, '').toLowerCase(), version: '0.0.0', arch: 'x86_64', format: ext };
}

// GET /builder/config —— 读取配置（密钥脱敏）
async function getConfig(req, res, next) {
  try {
    const cfg = await loadBuilderConfig();
    const masked = { ...cfg };
    if (masked.cos_secret_key) masked.cos_secret_key = masked.cos_secret_key.slice(0, 4) + '****';
    if (masked.cnb_token) masked.cnb_token = masked.cnb_token.slice(0, 4) + '****';
    success(res, {
      config: masked,
      ready: !!(cfg.cos_secret_id && cfg.cos_secret_key && cfg.cos_region
        && cfg.bucket_pkgstore && cfg.cnb_repo && cfg.cnb_token),
    });
  } catch (e) { next(e); }
}

// PUT /builder/config —— 保存到 system_config（builder_config，独立键）
async function saveConfig(req, res, next) {
  try {
    const incoming = req.body || {};
    const current = await loadBuilderConfig();
    const merged = { ...current };
    for (const k of ['cos_secret_id', 'cos_secret_key', 'cos_region', 'bucket_pkgstore',
      'bucket_dl', 'cnb_repo', 'cnb_token', 'cnb_branch']) {
      // 脱敏值（含 ****）不覆盖原值
      if (incoming[k] && !String(incoming[k]).includes('****')) merged[k] = incoming[k];
    }
    if (merged.cos_secret_key && merged.cos_secret_key.includes('****')) {
      return fail(res, '密钥为脱敏占位符且原值缺失，请重新输入完整密钥', 400, 400);
    }
    await pool.query(
      `INSERT INTO system_config (key, value, remark) VALUES ('builder_config', $1, '应用构建（pkg2flatpak 流水线）独立配置')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(merged)]
    );
    success(res, null, '已保存。注意：环境变量 BUILDER_* 优先于本配置');
  } catch (e) { next(e); }
}

// ── INDEX.json 读-改-写互斥 ──
// upload（中转）与 finalize（直传）并发更新 INDEX.json 时，后写者会用旧快照覆盖前写者
// （丢条目、rev 回跳）。进程内串行化即可（单实例部署）。
let indexWriteChain = Promise.resolve();
function withIndexWrite(task) {
  const run = indexWriteChain.then(task, task);
  indexWriteChain = run.then(() => {}, () => {});
  return run;
}

// POST /builder/upload —— 上传包 → COS pkg-store → 更新 INDEX → 触发流水线
async function upload(req, res, next) {
  try {
    if (!req.file) return fail(res, '未收到文件', 400, 400);
    const cfg = checkConfig(await loadBuilderConfig());
    const probe = probeFromFilename(req.file.originalname);
    const key = `${probe.name}@${probe.version}+${probe.format}+${probe.arch}`;
    // 与 presign/下游接口同一套字符白名单：probeFromFilename 放行任意字符，
    // 含中文/空格的文件名会生成下游 rebuild/logs 等接口全都拒收的 key（传得上来、永远管不了）
    if (!/^[A-Za-z0-9@._+-]+$/.test(key)) {
      fs.unlink(req.file.path, () => {});
      return fail(res, '文件名仅限字母数字及 ._-+@（不支持中文/空格）', 400, 400);
    }
    const cosPath = `packages/${probe.name}/${probe.version}/${path.basename(req.file.originalname)}`;

    try {
      // 大文件分片上传（multer 已落盘到临时目录）
      await new Promise((resolve, reject) => {
        pkgCos(cfg).sliceUploadFile({
          ...pkgBucket(cfg),
          Key: cosPath,
          FilePath: req.file.path,
          SliceSize: 8 * 1024 * 1024,
          onProgress: (d) => {
            if (d.percent && Math.floor(d.percent) % 25 === 0) {
              console.log(`[builder] 上传 ${req.file.originalname}: ${Math.floor(d.percent)}%`);
            }
          },
        }, (err) => (err ? reject(err) : resolve()));
      });
    } finally {
      // 失败路径也要清掉临时文件（单文件可达 2GB，泄漏会耗尽磁盘）
      fs.unlink(req.file.path, () => {});
    }

    const index = await withIndexWrite(async () => {
      const idx = (await cosGetJson(cfg, INDEX_FILE)) || { rev: 0, packages: [] };
      idx.rev = (idx.rev || 0) + 1;
      idx.updated_at = new Date().toISOString();
      idx.packages = (idx.packages || []).filter((p) => p.key !== key);
      idx.packages.push({
        key, name: probe.name, version: probe.version, arch: probe.arch,
        format: probe.format, sha256: 'pending', size: req.file.size, path: cosPath,
        uploaded_at: idx.updated_at, uploaded_by: req.user?.username || 'admin',
        note: req.body?.note || '',
      });
      await cosPutJson(cfg, INDEX_FILE, idx);
      return idx;
    });

    // 触发流水线
    const trigger = await cnbTrigger(cfg, key, false);
    const msg = trigger.ok ? `上传成功，${trigger.message}` : `上传成功，但触发失败: ${trigger.message}`;
    success(res, {
      message: msg, key, cos_path: cosPath, size: req.file.size,
      index_rev: index.rev, trigger_ok: trigger.ok,
    }, msg);
  } catch (e) { next(e); }
}

// GET /builder/apps —— INDEX × state 合并视图
async function listApps(req, res, next) {
  try {
    const cfg = await loadBuilderConfig();
    checkConfig(cfg);
    const index = (await cosGetJson(cfg, INDEX_FILE)) || { packages: [] };
    let state = { built: {}, failed: {} };
    try {
      state = (await cnbReadJson(cfg, STATE_FILE)) || state;
    } catch (e) {
      if (e.cnbAuthFailed) return res.status(400).json({ code: 400, message: 'CNB 访问令牌已过期或无效——请到「应用构建 → 构建配置」更新令牌（当前无法读取构建状态）' });
      throw e;
    }
    const apps = (index.packages || []).map((p) => {
      const built = state.built?.[p.key];
      const failed = state.failed?.[p.key];
      return {
        key: p.key, name: p.name, version: p.version, arch: p.arch, format: p.format,
        path: p.path, size: p.size, uploaded_at: p.uploaded_at, uploaded_by: p.uploaded_by,
        status: built ? built.status || 'built'
          : failed ? 'failed' : 'pending',
        smoke: built?.smoke || null,
        app_id: built?.app_id || null,
        manifest: built?.manifest || null,
        built_at: built?.built_at || null,
        fail_reason: failed?.reason || null,
        fail_attempts: failed?.attempts || 0,
      };
    });
    success(res, { apps, index_rev: index.rev || 0 });
  } catch (e) { next(e); }
}

// POST /builder/rebuild { key }
async function rebuild(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const { key } = req.body || {};
    if (!key || !/^[A-Za-z0-9@._+-]+$/.test(key)) {
      return fail(res, '无效的 key', 400, 400);
    }
    const r = await cnbTrigger(cfg, key, true);
    if (r.ok) success(res, r);
    else fail(res, r.message, 500, -1);
  } catch (e) { next(e); }
}

// GET /builder/logs?key=... —— 构建日志（COS logs/<key>.log）
async function getLog(req, res, next) {
  try {
    const cfg = await loadBuilderConfig();
    checkConfig(cfg);
    const key = String(req.query.key || '');
    if (!/^[A-Za-z0-9@._+-]+$/.test(key)) return fail(res, '无效的 key', 400, 400);
    const text = await cosGetText(cfg, `logs/${key}.log`);
    success(res, { exists: !!text, log: text || '' });
  } catch (e) { next(e); }
}

// GET /builder/manifest?key=... —— 已归档 manifest 内容
async function getManifest(req, res, next) {
  try {
    const cfg = await loadBuilderConfig();
    checkConfig(cfg);
    const { key } = req.query;
    const state = (await cnbReadJson(cfg, STATE_FILE)) || {};
    const mf = state.built?.[key]?.manifest;
    if (!mf) return fail(res, '该构建尚无归档 manifest', 404, 404);
    const content = await cnbReadJson(cfg, mf);
    if (!content) return fail(res, 'manifest 读取失败', 404, 404);
    success(res, { path: mf, manifest: content });
  } catch (e) { next(e); }
}

// 项目统一响应形状 {code:0,message:'ok',data}——前端拦截器按 code!==0 判错（裸 JSON 会被误杀）
const ok = (res, data) => res.json({ code: 0, message: 'ok', data: data ?? null });

// POST /admin/builder/presign {filename, size} —— 签发 COS 预签名直传凭证
// 浏览器拿凭证后直连 COS PUT（大包流量不过服务器）
async function presign(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const filename = String(req.body?.filename || '');
    const size = Number(req.body?.size || 0);
    if (!filename || !/^[A-Za-z0-9@._+-]+$/.test(filename)) {
      return res.status(400).json({ code: 400, message: '文件名仅限字母数字及 ._-+（不支持中文/空格）' });
    }
    if (!/\.(deb|rpm|appimage)$/i.test(filename)) {
      return res.status(400).json({ code: 400, message: '仅支持 .deb / .rpm / .AppImage' });
    }
    if (size <= 0 || size > 2 * 1024 * 1024 * 1024) {
      return res.status(400).json({ code: 400, message: '文件大小超出限制（≤2GB）' });
    }
    const probe = probeFromFilename(filename);
    const key = `packages/${probe.name}/${probe.version}/${filename}`;
    const url = await new Promise((resolve, reject) => {
      pkgCos(cfg).getObjectUrl({
        ...pkgBucket(cfg),
        Key: key,
        Sign: true,
        Method: 'PUT',
        Expires: 3600,
        // 注意：不要把 Content-Length 放进签名——浏览器 XHR 禁止手动设置该头（自动管理），
        // 签名含它必然 403 SignatureDoesNotMatch（实测）
      }, (err, data) => (err ? reject(err) : resolve(data.Url)));
    });
    ok(res, {
      key, upload_url: url, expires_in: 3600,
      probe: { name: probe.name, version: probe.version, arch: probe.arch, format: probe.format },
    });
  } catch (e) { next(e); }
}

// POST /admin/builder/finalize {key, filename, size} —— 直传完成后的记账：
// 校验对象真实存在 → 更新 INDEX → 触发流水线（与中转上传完全同一终态）
async function finalizeUpload(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const key_path = String(req.body?.key || '');
    const filename = String(req.body?.filename || '');
    const size = Number(req.body?.size || 0);
    const note = String(req.body?.note || '');
    if (!key_path.startsWith('packages/') || key_path.includes('..')) {
      return res.status(400).json({ code: 400, message: '非法对象路径' });
    }
    // 校验对象确实已上传（HEAD）
    const exists = await new Promise((resolve) => {
      pkgCos(cfg).headObject({ ...pkgBucket(cfg), Key: key_path }, (err) => resolve(!err));
    });
    if (!exists) return res.status(400).json({ code: 400, message: 'COS 上未找到该对象（直传未完成？）' });
    const probe = probeFromFilename(filename || key_path.split('/').pop());
    const bkey = `${probe.name}@${probe.version}+${probe.format}+${probe.arch}`;
    // 与 upload 同一套 key 白名单 + 同一把 INDEX 写锁（两条上传路径同一终态）
    if (!/^[A-Za-z0-9@._+-]+$/.test(bkey)) {
      return res.status(400).json({ code: 400, message: '文件名仅限字母数字及 ._-+@（不支持中文/空格）' });
    }
    const index = await withIndexWrite(async () => {
      const idx = (await cosGetJson(cfg, INDEX_FILE)) || { rev: 0, packages: [] };
      idx.rev = (idx.rev || 0) + 1;
      idx.updated_at = new Date().toISOString();
      idx.packages = (idx.packages || []).filter((p) => p.key !== bkey);
      idx.packages.push({
        key: bkey, name: probe.name, version: probe.version, arch: probe.arch,
        format: probe.format, sha256: 'pending', size, path: key_path,
        uploaded_at: idx.updated_at, uploaded_by: req.user?.username || 'admin',
        note,
      });
      await cosPutJson(cfg, INDEX_FILE, idx);
      return idx;
    });
    const trigger = await cnbTrigger(cfg, bkey, false);
    ok(res, {
      message: trigger.ok ? `直传完成，${trigger.message}` : `直传完成，但触发失败: ${trigger.message}`,
      key: bkey, cos_path: key_path, index_rev: index.rev, trigger_ok: trigger.ok,
    });
  } catch (e) { next(e); }
}

module.exports = {
  getConfig, saveConfig, upload, listApps, rebuild, getLog, getManifest,
  presign, finalizeUpload,
};
