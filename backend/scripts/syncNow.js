#!/usr/bin/env node
/**
 * 无头同步脚本：由 CNB 流水线定时任务调用（也可在服务器上手动运行）
 * 不启动 HTTP 服务，直接连接 PostgreSQL 执行同步，适用于：
 *   - CNB 流水线定时任务（.cnb.yml 中 "crontab: ..." 事件）
 *   - CNB 流水线手动按钮（web_trigger 事件）
 *   - 服务器 crontab 等外部调度
 *
 * 用法：
 *   node scripts/syncNow.js [full|incremental|meta] [并发数]
 *
 * 示例：
 *   node scripts/syncNow.js                 # 默认增量同步
 *   node scripts/syncNow.js incremental 4   # 增量同步，4 并发
 *   node scripts/syncNow.js meta            # 仅同步 Meta 数据（收藏集/分类/关键词/开发者/App Picks）
 *   node scripts/syncNow.js full            # 全量同步
 *
 * 环境变量（优先级低于命令行参数）：
 *   SYNC_MODE           full | incremental | meta（默认 incremental）
 *   SYNC_CONCURRENCY    并发线程数（默认 3）
 *   SYNC_MEDIA          1=强制下载 LOGO/截图；0=强制跳过；不设置=自动
 *                       （自动模式：COS 配置齐备时才下载媒体，见 decideSkipMedia）
 *   COS_SECRET_ID / COS_SECRET_KEY / COS_BUCKET / COS_REGION / COS_URL
 *                       腾讯云 COS 配置（流水线密钥文件 Flathub-Sync.yml 注入；
 *                       配置齐备时媒体上传 COS 持久化，容器销毁不影响）
 *   DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD   数据库连接
 *   FLATHUB_API_BASE / FLATHUB_API_KEY                    Flathub API（可选）
 *
 * 退出码：
 *   0 = 成功（含「无新应用，无需同步」）
 *   1 = 失败（全部应用同步失败，或执行异常）
 */
const path = require('path');

// 先加载 backend/.env（不覆盖已存在的环境变量），无论从仓库根还是 backend 目录执行都能读到
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const config = require('../src/config');
const pool = require('../src/config/database');
const { initDatabase } = require('../src/config/dbInit');
const { fullSync, incrementalSync } = require('../src/services/syncService');

const MODES = ['full', 'incremental', 'meta'];

function parseArgs(argv) {
  const modeArg = (argv[2] || '').toLowerCase();
  const mode = MODES.includes(modeArg) ? modeArg : (process.env.SYNC_MODE || 'incremental');
  const concurrency = parseInt(argv[3], 10) || parseInt(process.env.SYNC_CONCURRENCY, 10) || config.SYNC_CONCURRENCY || 3;
  return { mode, concurrency };
}

/**
 * 决定是否跳过媒体下载
 * SYNC_MEDIA=1 → 下载；SYNC_MEDIA=0 → 跳过；未设置 → 自动
 * 自动模式：COS 配置（环境变量 COS_* 或数据库 system_config）四项齐备才下载媒体，
 * 否则跳过 —— 流水线容器是临时的，未配置 COS 时本地媒体文件会随容器销毁，
 * 且会在 apps_original.metadata 中留下失效的 /uploads/... 路径。
 */
async function decideSkipMedia() {
  if (process.env.SYNC_MEDIA === '1') return false;
  if (process.env.SYNC_MEDIA === '0') return true;
  try {
    const cosHelper = require('../src/utils/cosHelper');
    const cosConfig = await cosHelper.loadCosConfig();
    const usable = cosConfig
      && cosConfig.secret_id && cosConfig.secret_key
      && cosConfig.bucket && cosConfig.region;
    return !usable;
  } catch {
    return true;
  }
}

async function main() {
  const { mode, concurrency } = parseArgs(process.argv);

  console.log('========================================');
  console.log('  Flathub 元数据同步（流水线模式）');
  console.log(`  模式: ${mode}（${mode === 'full' ? '全量' : mode === 'meta' ? '仅 Meta' : '增量'}）`);
  console.log(`  并发: ${concurrency}`);
  console.log(`  Flathub API: ${config.FLATHUB_API_BASE}`);
  console.log(`  数据库: ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME}`);
  console.log('========================================');

  // 1. 确保数据库表存在（幂等；全新数据库也能直接跑）
  await initDatabase();

  // 2. 媒体策略
  const skipMedia = mode === 'meta' ? true : await decideSkipMedia();
  console.log(`[Sync] 媒体下载: ${skipMedia ? '跳过（SYNC_MEDIA 未开启或未配置 COS）' : '开启（下载 LOGO/截图）'}`);

  // 3. 执行同步
  let result;
  const start = Date.now();
  if (mode === 'full') {
    result = await fullSync(concurrency, 'all', null, { skipMedia });
  } else if (mode === 'meta') {
    // 仅同步 Meta 数据：收藏集 / 分类 / 关键词 / 开发者 / App Picks
    result = await fullSync(concurrency, 'all', { skipApps: true }, { skipMedia: true });
  } else {
    result = await incrementalSync(concurrency, 'all', null, { skipMedia });
  }
  const duration = Math.round((Date.now() - start) / 1000);

  console.log('');
  console.log(`[Sync] 执行完成，耗时 ${duration}s`);
  console.log(`[Sync] 成功: ${result.success}, 失败: ${result.failed}, 总计: ${result.total}`);

  // 4. 判定退出码：全部失败视为流水线失败
  const failed = result.aborted || (result.failed > 0 && result.success === 0);
  if (failed) {
    console.error('[Sync] ✘ 同步失败（全部应用同步失败或已被中止），流水线将标记为失败');
    return 1;
  }
  console.log('[Sync] ✔ 同步成功');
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
