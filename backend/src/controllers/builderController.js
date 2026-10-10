/**
 * 应用构建控制器 —— pkg2flatpak 流水线的后台管理
 * 上传包到流水线专用 COS（pkg-store）、触发/重建流水线、查看构建状态与日志
 * 配置独立管理（builder_config），与镜像存储 cos_config / AI 配置完全隔离
 */
const fs = require('fs');
const path = require('path');
const {
  loadBuilderConfig, checkConfig, pkgCos, pkgBucket, dlBucket,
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

// ── 事务包装：收录/字段保存要写 apps_original + apps_localized（+ screenshots）多条语句，
// 半途失败会留下"半收录"状态（有行无本地化/字段存了截图没存），必须原子提交
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// POST /builder/upload —— 上传包 → COS pkg-store → 更新 INDEX → 触发流水线
async function upload(req, res, next) {
  try {
    if (!req.file) return fail(res, '未收到文件', 400, 400);
    const cfg = checkConfig(await loadBuilderConfig());
    const probe = probeFromFilename(req.file.originalname);
    const key = `${probe.name}@${probe.version}+${probe.format}+${probe.arch}`;
    // 与 presign/下游接口同一套字符白名单：probeFromFilename 放行任意字符，
    // 含中文/空格的文件名会生成下游 rebuild/enroll/saveFields 全都拒收的 key（传得上来、永远管不了）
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
    const enrolled = new Set(
      (await pool.query(
        `SELECT app_id, metadata->>'_origin' AS origin FROM apps_original WHERE metadata->>'_origin' = 'builder'`
      ).catch((e) => {
        console.error('[builder/listApps] 查询已收录应用失败:', e.message);
        return { rows: [] };
      })).rows.map((r) => r.app_id)
    );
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
        enrolled: built ? enrolled.has(built.app_id) : false,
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

const FLATPAKREF_DIR = path.resolve(__dirname, '../../uploads/builder-flatpakref');
const FLATPAKREF_KEY = (app_id) => `repo/appstream/${app_id}.flatpakref`;

// GET /api/v2/builder/flatpakref/:app_id —— 公开：实时代理 COS 中的 flatpakref（下载）
async function publicFlatpakref(req, res, next) {
  try {
    const app_id = String(req.params.app_id || '');
    if (!/^[A-Za-z0-9._-]+$/.test(app_id)) return res.status(400).json({ code: 400, message: '无效 app_id' });
    const cfg = await loadBuilderConfig();
    if (!cfg.cos_secret_id || !cfg.bucket_pkgstore) {
      return res.status(404).json({ code: 404, message: '构建服务未配置' });
    }
    const text = await cosGetText(cfg, FLATPAKREF_KEY(app_id));
    if (!text) return res.status(404).json({ code: 404, message: 'flatpakref 不存在（应用未构建或未发布）' });
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${app_id}.flatpakref"`);
    res.set('Cache-Control', 'public, max-age=300');
    res.send(text);
  } catch (e) { next(e); }
}

// POST /admin/builder/sync-flatpakref —— 管理：把 COS 中全部 flatpakref 同步落盘到
// uploads/builder-flatpakref/（静态目录，域名就绪前后台都能稳定服务）
async function syncFlatpakref(req, res, next) {
  try {
    const cfg = await loadBuilderConfig();
    checkConfig(cfg);
    const state = (await cnbReadJson(cfg, STATE_FILE)) || { built: {} };
    fs.mkdirSync(FLATPAKREF_DIR, { recursive: true });
    const synced = [];
    for (const [key, v] of Object.entries(state.built || {})) {
      if (!v.app_id || !['built', 'tested'].includes(v.status)) continue;
      // app_id 来自流水线产物，落盘前仍按路径段白名单防御（对照 publicFlatpakref）
      if (!/^[A-Za-z0-9._-]+$/.test(v.app_id)) continue;
      const text = await cosGetText(cfg, FLATPAKREF_KEY(v.app_id));
      if (!text) continue;
      fs.writeFileSync(path.join(FLATPAKREF_DIR, `${v.app_id}.flatpakref`), text);
      synced.push(v.app_id);
    }
    success(res, { apps: synced }, `已同步 ${synced.length} 个 flatpakref`);
  } catch (e) { next(e); }
}

// ── 自建应用收录与字段管理（写入 apps_original/apps_localized，metadata._origin='builder'）
// 收录后自动获得：公共目录/搜索/点击统计/分类/应用集/收藏 全套能力；字段补充在「构建管理」页内完成

/**
 * categories 归一为字符串数组（分类查询按 jsonb 数组展开，存标量会让分类页 500）：
 * 数组 → 滤掉非字符串/空项；字符串 → 按逗号/分号拆分；其余 → null（COALESCE 不动已有值）
 */
function normalizeCategories(c) {
  if (Array.isArray(c)) return c.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
  if (typeof c === 'string' && c.trim()) return c.split(/[,;，；]/).map((s) => s.trim()).filter(Boolean);
  return null;
}

// db 默认用连接池；事务场景（enroll/saveFields）传入 withTransaction 的 client 复用同一连接
async function upsertBuilderApp(cfg, b, fields = {}, db = pool) {
  const meta = {
    _origin: 'builder',
    _build_key: b.build_key || null,
    _build_smoke: b.smoke || null,
    _localLogo: `https://dl.flatpak.cn/icons/${b.app_id}.png`,
  };
  // normalizeCategories 返回 null 表示"不动已有值"，须传 SQL NULL 让 COALESCE 生效；
  // JSON.stringify(null) 会变成 jsonb 'null'（非 SQL NULL），反而覆盖旧分类
  const categoriesJson = (() => {
    const cats = normalizeCategories(fields.categories);
    return cats ? JSON.stringify(cats) : null;
  })();
  await db.query(
    `INSERT INTO apps_original
       (app_id, name_en, summary_en, description_en, categories, metadata, type)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'desktop-application')
     ON CONFLICT (app_id) DO UPDATE SET
       metadata  = apps_original.metadata || EXCLUDED.metadata,
       name_en        = COALESCE(EXCLUDED.name_en, apps_original.name_en),
       summary_en     = COALESCE(EXCLUDED.summary_en, apps_original.summary_en),
       description_en = COALESCE(EXCLUDED.description_en, apps_original.description_en),
       categories     = COALESCE(EXCLUDED.categories, apps_original.categories),
       synced_at = NOW()`,
    [b.app_id, fields.name_en || null, fields.summary_en || null,
     fields.description_en || null,
     categoriesJson,
     JSON.stringify(meta)]
  );
  await db.query(
    `INSERT INTO apps_localized (app_id, name_zh, summary_zh, categories_zh)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (app_id) DO UPDATE SET
       name_zh       = COALESCE(EXCLUDED.name_zh, apps_localized.name_zh),
       summary_zh    = COALESCE(EXCLUDED.summary_zh, apps_localized.summary_zh),
       categories_zh = COALESCE(EXCLUDED.categories_zh, apps_localized.categories_zh)`,
    [b.app_id, fields.name_zh || null, fields.summary_zh || null,
     categoriesJson]
  );
}

// POST /admin/builder/enroll {key, fields?} —— 收录（幂等，重复调用安全）
async function enroll(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const { key, fields: fieldsRaw } = req.body || {};
    if (!key || !/^[A-Za-z0-9@._+-]+$/.test(key)) return fail(res, '无效的 key', 400, 400);
    const built = (await cnbReadJson(cfg, STATE_FILE))?.built?.[key];
    if (!built?.app_id) return fail(res, '该构建尚未产出 manifest（status=manifest/tested 才可收录）', 404, 404);
    const fields = fieldsRaw && typeof fieldsRaw === 'object' ? fieldsRaw : {};
    await withTransaction((client) =>
      upsertBuilderApp(cfg, { app_id: built.app_id, build_key: key, smoke: built.smoke }, fields, client));
    success(res, { app_id: built.app_id }, `已收录 ${built.app_id} 到应用库`);
  } catch (e) { next(e); }
}

// GET /admin/builder/app-fields?key= —— 读已收录字段（编辑表单回填）
async function getFields(req, res, next) {
  try {
    const key = String(req.query.key || '');
    const cfg = checkConfig(await loadBuilderConfig());
    const built = (await cnbReadJson(cfg, STATE_FILE))?.built?.[key];
    if (!built?.app_id) return fail(res, '未收录', 404, 404);
    const { rows } = await pool.query(
      `SELECT o.name_en, o.summary_en, o.description_en, o.categories, o.screenshots,
              l.name_zh, l.summary_zh, l.categories_zh
       FROM apps_original o LEFT JOIN apps_localized l ON o.app_id = l.app_id
       WHERE o.app_id = $1`, [built.app_id]);
    const pipeline_shots = await pipelineScreenshots(cfg, built.app_id);
    success(res, {
      app_id: built.app_id,
      fields: rows[0] || {},
      pipeline_screenshots: pipeline_shots,
      saved_screenshots: ((rows[0] || {}).screenshots || []).map((x) => x.sizes?.[0]?.src).filter(Boolean),
    });
  } catch (e) { next(e); }
}

// PUT /admin/builder/app-fields {key, fields:{name_zh,name_en,summary_zh,summary_en,description_en,categories[]}}
// 未收录则自动收录
async function saveFields(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const { key } = req.body || {};
    const fields = (req.body || {}).fields || {};
    if (!key || !/^[A-Za-z0-9@._+-]+$/.test(key)) return fail(res, '无效的 key', 400, 400);
    const built = (await cnbReadJson(cfg, STATE_FILE))?.built?.[key];
    if (!built?.app_id) return fail(res, '该 key 无构建记录', 404, 404);
    // screenshots 为弹窗提交的完整列表（已存 + 流水线 + 新传）；空数组 = 清空。
    // captions 与 screenshots 下标对齐：先按原下标配对再过滤空项，
    // 否则过滤后取 captions[i] 会整体前移错配到别的截图
    const shotsInput = Array.isArray(fields.screenshots)
      ? fields.screenshots
          .map((src, i) => ({ src, caption: fields.screenshot_captions?.[i] || '' }))
          .filter((x) => typeof x.src === 'string' && x.src)
          .slice(0, 6)
      : null;
    // 与 upsertBuilderApp 同一事务：字段与截图要么都保存、都不保存，
    // 避免出现"中文已存但截图没存"的半状态
    await withTransaction(async (client) => {
      await upsertBuilderApp(cfg, { app_id: built.app_id, build_key: key, smoke: built.smoke }, fields, client);
      if (shotsInput) {
        const shots = shotsInput.map((x, i) => ({
          sizes: [{ src: x.src, scale: '1x', width: '1280', height: '720' }],
          caption: x.caption,
          default: i === 0,
        }));
        // 详情接口（appService.buildAppDetail）只读 metadata._localScreenshots，
        // screenshots 列仅供弹窗回填 —— 两处必须同步写入
        await client.query(
          `UPDATE apps_original
              SET screenshots = $1::jsonb,
                  metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
                  synced_at = NOW()
            WHERE app_id = $3`,
          [JSON.stringify(shots), JSON.stringify({ _localScreenshots: shots }), built.app_id]
        );
      }
    });
    success(res, null, `字段已保存（${built.app_id}）`);
  } catch (e) { next(e); }
}

// 截图探测：自建应用截图统一存 dl 桶（流水线冒烟截图 / 后台手动上传同一路径）
function cosHead(cfg, key) {
  return new Promise((resolve) => {
    pkgCos(cfg).headObject({ ...dlBucket(cfg), Key: key }, (err) => resolve(!err));
  });
}

async function pipelineScreenshots(cfg, app_id) {
  const found = [];
  // 探测 1..6：流水线冒烟图(-1) + 后台手动上传的其余 5 张都在 dl 桶同一路径
  for (let i = 1; i <= 6; i++) {
    const key = `screenshots/${app_id}-${i}.png`;
    if (await cosHead(cfg, key)) {
      found.push(`https://dl.flatpak.cn/screenshots/${app_id}-${i}.png`);
    }
  }
  return found;
}

// POST /admin/builder/screenshots（multipart: app_id + files[]）—— 手动上传应用截图到 dl 桶
async function uploadScreenshots(req, res, next) {
  try {
    const cfg = checkConfig(await loadBuilderConfig());
    const app_id = String(req.body?.app_id || '');
    if (!/^[A-Za-z0-9._-]+$/.test(app_id)) return fail(res, '无效 app_id', 400, 400);
    if (!req.files?.length) return fail(res, '未收到截图文件', 400, 400);
    const urls = [];
    let n = 1;
    const existing = [];
    for (let i = 1; i <= 6; i++) {
      if (await cosHead(cfg, `screenshots/${app_id}-${i}.png`)) existing.push(i);
    }
    try {
      for (const file of req.files) {
        while (existing.includes(n)) n++;
        if (n > 6) break;
        const Key = `screenshots/${app_id}-${n}.png`;
        await new Promise((resolve, reject) => {
          pkgCos(cfg).putObject({ ...dlBucket(cfg), Key, Body: fs.readFileSync(file.path), ACL: 'public-read' },
            (err) => (err ? reject(err) : resolve()));
        });
        urls.push(`https://dl.flatpak.cn/screenshots/${app_id}-${n}.png`);
        existing.push(n);
        n++;
      }
    } finally {
      // 任意文件上传失败也要清掉全部临时文件（成功路径本就删除，失败泄漏难察觉）
      for (const file of req.files) fs.unlink(file.path, () => {});
    }
    success(res, { urls }, `已上传 ${urls.length} 张截图`);
  } catch (e) { next(e); }
}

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

// GET /api/v2/builder/apps —— 公开：tested 应用列表（供 apps.flatpak.cn 前台展示）
// 结果缓存 60s：本接口每个请求都要读 COS + 同步执行 git 操作（阻塞事件循环），
// 不缓存时高频刷新可拖垮整个服务；CNB 故障时优先回退上次缓存（宁可旧数据不可空列表）
const PUBLIC_LIST_TTL_MS = 60 * 1000;
let publicListCache = { data: null, expiresAt: 0 };

async function publicList(req, res, next) {
  try {
    if (publicListCache.data && publicListCache.expiresAt > Date.now()) {
      return ok(res, publicListCache.data);
    }
    const cfg = await loadBuilderConfig();
    if (!cfg.cos_secret_id || !cfg.bucket_pkgstore || !cfg.cnb_repo) {
      return ok(res, { apps: [] });
    }
    const index = (await cosGetJson(cfg, INDEX_FILE)) || { packages: [] };
    let state = { built: {} };
    try {
      state = (await cnbReadJson(cfg, STATE_FILE)) || state;
    } catch (e) {
      console.error('[builder/publicList] 读取 state 失败:',
        e.cnbAuthFailed ? 'CNB 令牌失效（请到后台构建配置更新）' : e.message);
      if (publicListCache.data) return ok(res, publicListCache.data);
      return ok(res, { apps: [] });
    }
    // 仅发布已收录应用（收录 = apps_original 中 metadata._origin='builder'）；未收录的构建不对外展示。
    // 同时取库里保存的名称/简介/开发者/分类/推荐（管理员在「收录/字段」弹窗里填的），
    // 令自建卡片与普通应用卡片信息一致；INDEX.json 的 p.name 只是安装包文件名，仅作缺省回退
    const enrolledRows = (await pool.query(
      `SELECT o.app_id, o.name_en, o.summary_en, o.developer_name, o.categories,
              l.name_zh, l.summary_zh, l.categories_zh, l.is_recommended
         FROM apps_original o
         LEFT JOIN apps_localized l ON o.app_id = l.app_id
        WHERE o.metadata->>'_origin' = 'builder'`
    ).catch((e) => {
      console.error('[builder/publicList] 查询已收录应用失败:', e.message);
      return { rows: [] };
    })).rows;
    const enrolled = new Map(enrolledRows.map((r) => [r.app_id, r]));
    const dlBase = process.env.BUILDER_DL_BASE || 'https://dl.flatpak.cn';
    const apps = (index.packages || [])
      .map((p) => ({ p, b: state.built?.[p.key] }))
      .filter(({ b }) => b && (b.status === 'built' || b.status === 'tested'))
      .filter(({ b }) => enrolled.has(b.app_id))
      .map(({ p, b }) => {
        const e = enrolled.get(b.app_id) || {};
        return {
          app_id: b.app_id,
          name: e.name_zh || e.name_en || p.name,
          summary: e.summary_zh || e.summary_en || '',
          developer_name: e.developer_name || '',
          categories: e.categories_zh || e.categories || [],
          is_recommended: !!e.is_recommended,
          version: p.version,
          arch: p.arch,
          format: p.format,
          built_at: b.built_at || null,
          smoke: b.smoke || null,
          flatpakref_url: dlBase + '/flatpakref/' + b.app_id + '.flatpakref',
          screenshots: [1, 2, 3].map((i) => dlBase + '/screenshots/' + b.app_id + '-' + i + '.png'),
          flatpakref_local_url: '/uploads/builder-flatpakref/' + b.app_id + '.flatpakref',
        };
      });
    const payload = { apps, updated_at: new Date().toISOString() };
    publicListCache = { data: payload, expiresAt: Date.now() + PUBLIC_LIST_TTL_MS };
    ok(res, payload);
  } catch (e) { next(e); }
}

module.exports = {
  getConfig, saveConfig, upload, listApps, rebuild, getLog, getManifest,
  publicList, publicFlatpakref, syncFlatpakref, enroll, getFields, saveFields, uploadScreenshots,
  presign, finalizeUpload,
};
