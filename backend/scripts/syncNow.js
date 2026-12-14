#!/usr/bin/env node
/**
 * 无头同步脚本：由 CNB 流水线定时任务调用（也可在服务器上手动运行）
 * 不启动 HTTP 服务，直接连接 MySQL 执行同步，适用于：
 *   - CNB 流水线定时任务（.cnb.yml 中 "crontab: ..." 事件）
 *   - CNB 流水线手动按钮（web_trigger 事件）
 *   - 服务器 crontab 等外部调度
 *
 * 用法：
 *   node scripts/syncNow.js [full|full-meta|incremental|meta|media|update|flatpark] [并发数]
 *
 * 示例：
 *   node scripts/syncNow.js                 # 默认增量同步
 *   node scripts/syncNow.js incremental 4   # 增量同步，4 并发
 *   node scripts/syncNow.js meta            # 仅同步 Meta 数据（收藏集/分类/关键词/开发者/App Picks）
 *   node scripts/syncNow.js full            # 全量同步（重新拉取所有应用，含媒体）
 *   node scripts/syncNow.js full-meta       # 全量同步但【跳过 LOGO/截图】：重新拉取所有应用
 *                                           #   文本元数据，保留库中已有媒体引用，不下载/不上传
 *                                           #   （别名：full-nomedia / full-no-media / fullmeta）
 *   node scripts/syncNow.js media           # 媒体补齐：仅重新同步 LOGO/截图缺失或
 *                                           #   仍停留在 /uploads 本地路径的应用，上传 COS
 *                                           #   （要求 COS 配置可用，否则直接失败）
 *   node scripts/syncNow.js update          # 更新所有已入库应用的文本元数据（含版本历史
 *                                           #   releases），不下载媒体、不刷新 Meta 缓存
 *                                           #   （别名：update-meta / refresh / releases）
 *   node scripts/syncNow.js flatpark --dry-run [--upstream-only]
 *   node scripts/syncNow.js flatpark [并发数] [--limit=N]
 *
 * 环境变量（优先级低于命令行参数）：
 *   SYNC_MODE           full | full-meta | incremental | meta | media | update | flatpark（默认 incremental）
 *                       full-meta 模式下 SYNC_MEDIA 被忽略（固定跳过媒体）
 *   SYNC_CONCURRENCY    并发线程数（默认 3）
 *   SYNC_MEDIA          1=强制下载 LOGO/截图；0=强制跳过；不设置=自动
 *                       （自动模式：COS 配置齐备时才下载媒体，见 decideSkipMedia）
 *   COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION / COS_URL
 *                       腾讯云 COS 配置（流水线密钥文件 Flathub-Sync.yml 注入；
 *                       配置齐备时媒体上传 COS 持久化，容器销毁不影响）
 *   FLATPAKREF_COS_BUCKET / FLATPAKREF_COS_REGION / FLATPAKREF_COS_URL
 *                       FlatPark .flatpakref 独立 COS 桶（SecretId/SecretKey 复用上面的 COS_*）
 *   DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD   数据库连接
 *   FLATHUB_API_BASE / FLATHUB_API_KEY                    Flathub API（可选）
 *
 * 退出码：
 *   0 = 成功（含「无新应用，无需同步」）
 *   1 = 失败（全部应用同步失败、media 模式 COS 不可用，或执行异常）
 */
const path = require('path');

// 先加载 backend/.env（不覆盖已存在的环境变量），无论从仓库根还是 backend 目录执行都能读到
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const config = require('../src/config');
const pool = require('../src/config/database');
const { fullSync, incrementalSync, updateExistingAppsSync } = require('../src/services/syncService');

const MODES = ['full', 'full-meta', 'incremental', 'meta', 'media', 'update', 'flatpark'];

// 兼容别名 → 规范模式名（大小写、下划线/中划线均可）
const MODE_ALIASES = {
  'full-nomedia': 'full-meta',
  'full-no-media': 'full-meta',
  'fullmeta': 'full-meta',
  'full-without-media': 'full-meta',
  'update-meta': 'update',
  'refresh': 'update',
  'refresh-meta': 'update',
  'releases': 'update',
};

/**
 * 解析模式字符串，返回规范模式名；无法识别时返回 null
 */
function normalizeMode(raw) {
  const v = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!v) return null;
  if (MODES.includes(v)) return v;
  return MODE_ALIASES[v] || null;
}

function parseArgs(argv) {
  const [command, ...args] = argv.slice(2);
  const mode = normalizeMode(command) || normalizeMode(process.env.SYNC_MODE) || 'incremental';
  if ((command && !normalizeMode(command)) || (mode !== 'flatpark' && args.some(arg => arg.startsWith('--')))) {
    throw new Error('同步模式或参数无效');
  }
  const concurrency = parseInt(argv[3], 10) || parseInt(process.env.SYNC_CONCURRENCY, 10) || config.SYNC_CONCURRENCY || 3;
  const options = { dryRun: false, upstreamOnly: false, limit: null };
  if (mode === 'flatpark') {
    for (const [index, arg] of args.entries()) {
      if (arg === '--dry-run') options.dryRun = true;
      else if (arg === '--upstream-only') options.upstreamOnly = true;
      else if (/^--limit=[1-9]\d*$/.test(arg) && Number.isSafeInteger(Number(arg.slice(8)))) options.limit = Number(arg.slice(8));
      else if (index !== 0 || !/^[1-9]\d*$/.test(arg)) throw new Error(`FlatPark 参数无效: ${arg}`);
    }
    if (options.upstreamOnly && !options.dryRun) throw new Error('--upstream-only 需要配合 --dry-run 使用');
    if (options.limit !== null && options.dryRun) throw new Error('--limit 仅用于限制实际写入');
  }
  return { mode, concurrency, ...options };
}

function modeLabel(mode) {
  switch (mode) {
    case 'full': return '全量';
    case 'full-meta': return '全量（不含媒体）';
    case 'meta': return '仅 Meta';
    case 'media': return '媒体补齐';
    case 'update': return '更新元数据（含版本历史）';
    default: return '增量';
  }
}

/**
 * COS 配置是否可用（四项必填齐备）
 */
async function cosConfigUsable() {
  try {
    const cosHelper = require('../src/utils/cosHelper');
    const cosConfig = await cosHelper.loadCosConfig();
    return !!(cosConfig && cosConfig.secret_id && cosConfig.secret_key && cosConfig.bucket && cosConfig.region);
  } catch {
    return false;
  }
}

/**
 * 决定是否跳过媒体下载
 * SYNC_MEDIA=1 → 下载；SYNC_MEDIA=0 → 跳过；未设置 → 自动
 * 自动模式：COS 配置（环境变量 COS_* 或数据库 system_config）四项齐备且连通性探测通过
 * 才下载媒体，否则跳过 —— 流水线容器是临时的，未配置/不可用的 COS 会让媒体落进
 * /uploads 本地路径并随容器销毁，同时污染 apps_original.metadata。
 */
async function decideSkipMedia() {
  if (process.env.SYNC_MEDIA === '1') return false;
  if (process.env.SYNC_MEDIA === '0') return true;
  if (!(await cosConfigUsable())) return true;
  // 配置齐备但连通性探测失败 → 同样跳过（并已在 probeCos 中打印 ⚠ 原因）
  return !(await probeCos());
}

/**
 * 探测 COS 连通性并输出诊断信息
 * - 校验 SecretId 格式（腾讯云 SecretId 以 AKID 开头）
 * - headBucket 真实连通性探测（8 秒超时）
 * @returns {boolean} 连通性是否 OK
 */
async function probeCos() {
  try {
    const cosHelper = require('../src/utils/cosHelper');
    const cfg = await cosHelper.loadCosConfig();
    if (!cfg) {
      console.log('[Sync] COS: 未配置（无 COS_* 环境变量，且数据库 system_config 无 cos_config）');
      return false;
    }
    const fromEnv = ['COS_SECRET_ID', 'COS_SECRET_KEY', 'COS_BUCKET', 'COS_REGION', 'COS_URL']
      .some(k => process.env[k]);
    const mask = s => (s ? String(s).slice(0, 4) + '***' : '(空)');
    const secretId = cfg.secret_id || '';
    if (secretId && !secretId.startsWith('AKID')) {
      console.warn(`[Sync] COS: ⚠ SecretId 格式异常（腾讯云 SecretId 应以 AKID 开头，当前: ${mask(secretId)}）——上传必然失败，请检查密钥文件 COS_SECRET_ID`);
      return false;
    }
    console.log(`[Sync] COS: 来源=${fromEnv ? '环境变量(密钥文件)' : '数据库'} bucket=${cfg.bucket || '(空)'} region=${cfg.region || '(空)'} SecretId=${mask(secretId)}`);
    const { cos, bucket, region } = await cosHelper.getCos();
    // 真实连通性探测（headBucket），8 秒超时；失败会走 catch 打印 ⚠
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('COS 探测超时(8s)')), 8000);
      cos.headBucket({ Bucket: bucket, Region: region }, (err) => {
        clearTimeout(timer);
        if (err) reject(new Error(err.message || err.code || 'headBucket 失败'));
        else resolve();
      });
    });
    console.log('[Sync] COS 连通性: ✔ OK（headBucket 成功）');
    return true;
  } catch (err) {
    console.warn(`[Sync] COS 连通性: ⚠ 检查失败（${err.message || err}）——本次将跳过媒体下载，避免写入失效的 /uploads 路径；请检查 COS_* 配置（SecretId 应以 AKID 开头）`);
    return false;
  }
}

/**
 * 输出当前媒体落库统计（COS URL / 本地路径 / 缺失）
 */
async function printMediaStats() {
  try {
    const r = await pool.query(`
      SELECT
        COUNT(CASE WHEN NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') LIKE 'http%' THEN 1 END) AS cos_logo,
        COUNT(CASE WHEN NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') LIKE '/uploads/%' THEN 1 END) AS local_logo,
        COUNT(CASE WHEN NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') IS NULL OR NULLIF(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$._localLogo')), 'null') = '' THEN 1 END) AS no_logo,
        COUNT(CASE WHEN JSON_TYPE(JSON_EXTRACT(metadata, '$._localScreenshots')) = 'ARRAY' AND JSON_LENGTH(JSON_EXTRACT(metadata, '$._localScreenshots')) > 0 THEN 1 END) AS has_ss
      FROM apps_original`);
    const x = r.rows[0];
    console.log(`[Sync] 媒体统计: LOGO→COS: ${x.cos_logo} | LOGO→本地(/uploads): ${x.local_logo} | LOGO缺失: ${x.no_logo} | 有截图: ${x.has_ss}`);
  } catch (err) {
    console.warn(`[Sync] 媒体统计查询失败: ${err.message}`);
  }
}

async function main() {
  const { mode, concurrency, dryRun, upstreamOnly, limit } = parseArgs(process.argv);
  if (mode === 'flatpark') {
    const { syncFlatpark } = require('../src/services/flatparkSync');
    const skipMedia = dryRun || await decideSkipMedia();
    const result = await syncFlatpark({ dryRun, upstreamOnly, limit, skipMedia, concurrency });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  console.log('========================================');
  console.log('  Flathub 元数据同步（流水线模式）');
  console.log(`  模式: ${mode}（${modeLabel(mode)}）`);
  console.log(`  并发: ${concurrency}`);
  console.log(`  Flathub API: ${config.FLATHUB_API_BASE}`);
  console.log(`  数据库: ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME}`);
  console.log('========================================');

  // 数据库结构由独立迁移命令创建。
  // 媒体策略
  let skipMedia;
  if (mode === 'full-meta') {
    // 全量但固定跳过媒体：只刷新所有应用的文本元数据，保留库中已有 LOGO/截图引用
    skipMedia = true;
    if (process.env.SYNC_MEDIA === '1') {
      console.warn('[Sync] ⚠ 已忽略 SYNC_MEDIA=1：full-meta 模式固定跳过 LOGO/截图下载');
    }
  } else if (mode === 'meta') {
    skipMedia = true;
  } else if (mode === 'update') {
    // 元数据更新模式：只刷新文本元数据（含版本历史），完全不下载媒体
    skipMedia = true;
  } else if (mode === 'media') {
    // media 模式目的就是把媒体落到 COS；配置或连通性不达标直接失败，避免白下载
    if (!(await cosConfigUsable())) {
      console.error('[Sync] ✘ media 模式要求 COS 配置可用（COS_SECRET_ID/COS_SECRET_KEY/COS_BUCKET/COS_REGION 四项必填），否则下载的媒体会随容器销毁。请检查密钥文件 Flathub-Sync.yml 中的 COS_* 配置。');
      return 1;
    }
    if (!(await probeCos())) {
      console.error('[Sync] ✘ media 模式在 COS 连通性检查失败时中止，避免产生失效的 /uploads 路径。请修复 COS 配置后重试（SecretId 应以 AKID 开头）。');
      return 1;
    }
    skipMedia = false;
  } else if (process.env.SYNC_MEDIA === '1') {
    // 显式强制下载：仍输出诊断，但不阻断（用户明确要求）
    skipMedia = false;
    await probeCos();
  } else {
    skipMedia = await decideSkipMedia();
  }
  console.log(`[Sync] 媒体下载: ${skipMedia
    ? (mode === 'full-meta'
      ? '跳过（full-meta 模式：仅更新文本元数据，保留已有 LOGO/截图引用）'
      : '跳过（COS 未配置/不可用，或 SYNC_MEDIA=0）')
    : '开启（下载 LOGO/截图并上传 COS）'}`);

  // 3. 执行同步
  const results = [];
  const start = Date.now();
  if (mode === 'full') {
    results.push(await fullSync(concurrency, 'all', null, { skipMedia }));
  } else if (mode === 'full-meta') {
    // 全量刷新文本元数据，跳过 LOGO/截图（不动 COS、不产生 /uploads 路径）
    results.push(await fullSync(concurrency, 'all', null, { skipMedia: true }));
  } else if (mode === 'meta') {
    // 仅同步 Meta 数据：收藏集 / 分类 / 关键词 / 开发者 / App Picks
    results.push(await fullSync(concurrency, 'all', { skipApps: true }, { skipMedia: true }));
  } else if (mode === 'media') {
    // 两轮：先补 LOGO，再补截图（均只处理缺失或停留在 /uploads 本地路径的应用）
    console.log('');
    console.log('[Sync] ◉ 第 1/2 轮：补齐 LOGO');
    results.push(await fullSync(concurrency, 'logo', null, { skipMedia: false }));
    console.log('');
    console.log('[Sync] ◉ 第 2/2 轮：补齐截图');
    results.push(await fullSync(concurrency, 'screenshot', null, { skipMedia: false }));
  } else if (mode === 'update') {
    // 更新所有已入库应用的文本元数据（含版本历史），不下载媒体、不刷新 Meta 缓存
    results.push(await updateExistingAppsSync(concurrency));
  } else {
    results.push(await incrementalSync(concurrency, 'all', null, { skipMedia }));
  }
  const duration = Math.round((Date.now() - start) / 1000);

  console.log('');
  console.log(`[Sync] 执行完成，耗时 ${duration}s`);
  for (const result of results) {
    console.log(`[Sync] 成功: ${result.success}, 失败: ${result.failed}, 总计: ${result.total}`);
  }
  await printMediaStats();

  // 4. 判定退出码：任一阶段全部失败视为流水线失败
  const failed = results.some((result) => result.aborted ||
    (result.failed > 0 && result.success === 0) || (result.meta?.failed > 0 && result.meta.success === 0));
  if (failed) {
    console.error('[Sync] ✘ 同步失败（应用或元数据阶段全部失败，或任务已中止），流水线将标记为失败');
    return 1;
  }
  if (results.some((result) => result.failed > 0 || result.meta?.failed > 0)) {
    console.warn('[Sync] ⚠ 同步部分失败，请查看失败项目和最后成功时间');
  } else {
    console.log('[Sync] ✔ 同步成功');
  }
  return 0;
}

main()
  .then((code) => {
    return pool.end().then(() => {
      process.exit(code);
    });
  })
  .catch((err) => {
    console.error('[Sync] ✘ 同步异常:', err.message || err);
    return pool.end().then(() => {
      process.exit(1);
    });
  });
