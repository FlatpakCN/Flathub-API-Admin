#!/usr/bin/env node
/**
 * 无头翻译脚本：由 CNB 流水线调用（同步完成后自动翻译），也可服务器手动运行
 * 不启动 HTTP 服务，直接连数据库执行 AI 翻译，任务进度写入 translation_jobs 表，
 * 后台"翻译日志"页面可实时查看（source = pipeline）。
 *
 * 用法：
 *   node scripts/translateNow.js [--max-minutes N]
 *
 * 参数：
 *   --max-minutes N   任务最长运行分钟数（到时优雅取消，未完成的应用下次继续；默认 330 即 5.5 小时）
 *
 * 环境变量：
 *   DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD   数据库连接
 *
 * DeepSeek 配置：直接读取数据库 system_config 中的 deepseek_* 配置
 * （与后台"系统配置 → AI 配置"页面同一份，无需在密钥仓库重复配置）
 *
 * 退出码：
 *   0 = 成功（含"没有需要翻译的应用"/"已有任务运行中，跳过"）
 *   1 = 失败（DeepSeek 未配置、数据库异常、超过一半应用翻译失败）
 */
const path = require('path');

// 先加载 backend/.env（不覆盖已存在的环境变量），无论从仓库根还是 backend 目录执行都能读到
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const pool = require('../src/config/database');
const { initDatabase } = require('../src/config/dbInit');
const translateTaskService = require('../src/services/translateTaskService');

/**
 * 解析 --max-minutes 参数
 */
function parseMaxMinutes(argv) {
  const idx = argv.indexOf('--max-minutes');
  if (idx !== -1 && argv[idx + 1]) {
    const v = parseInt(argv[idx + 1], 10);
    if (v > 0) return v;
  }
  return parseInt(process.env.TRANSLATE_MAX_MINUTES, 10) || 330;
}

/**
 * DeepSeek 配置可用性检查（数据库 system_config）
 */
async function deepseekConfigured() {
  try {
    const { rows } = await pool.query(
      `SELECT value FROM system_config WHERE key = 'deepseek_api_key'`
    );
    return !!(rows[0] && rows[0].value);
  } catch {
    return false;
  }
}

async function main() {
  const maxMinutes = parseMaxMinutes(process.argv);

  console.log('========================================');
  console.log('  Flathub AI 自动翻译（流水线模式）');
  console.log(`  最长运行: ${maxMinutes} 分钟`);
  console.log(`  DeepSeek 配置: 数据库 system_config（后台"系统配置 → AI 配置"）`);
  console.log('========================================');

  // 1. 确保数据库表存在（幂等）
  await initDatabase();

  // 2. 回收僵尸任务（上次容器被销毁遗留的 running 记录）
  await translateTaskService.recoverStaleJobs();

  // 3. DeepSeek 配置检查（数据库）
  if (!(await deepseekConfigured())) {
    console.error('[Translate] ✘ DeepSeek API Key 未配置：请在后台"系统配置 → AI 配置"中保存后重试。');
    return 1;
  }

  // 4. 已有运行中的翻译任务则跳过（避免并发任务重复翻译同一应用）
  const running = await translateTaskService.findRunningJob();
  if (running) {
    console.log(`[Translate] 已有翻译任务运行中（${running.source} ${running.job_id}），本次跳过。可在后台"翻译日志"页面查看进度。`);
    return 0;
  }

  // 5. 查询未汉化应用
  const appIds = await translateTaskService.getUnlocalizedAppIds();
  if (appIds.length === 0) {
    console.log('[Translate] ✔ 没有需要翻译的应用（全部已汉化）');
    return 0;
  }
  console.log(`[Translate] 待翻译应用: ${appIds.length} 个（${translateTaskService.TRANSLATE_BATCH_SIZE}条/批）`);

  // 6. 提交任务并前台等待完成（进度已由 service 每批落库，后台页面可见）
  let jobDone = null;
  const finished = new Promise((resolve) => { jobDone = resolve; });

  let jobInfo;
  try {
    jobInfo = await translateTaskService.startTranslateJob({
      appIds,
      source: 'pipeline',
      onFinish: jobDone,
    });
  } catch (e) {
    if (e.code === 'JOB_ALREADY_RUNNING') {
      console.log(`[Translate] 已有翻译任务运行中，本次跳过: ${e.message}`);
      return 0;
    }
    console.error('[Translate] ✘ 启动翻译任务失败:', e.message);
    return 1;
  }
  console.log(`[Translate] 任务已启动: ${jobInfo.jobId}（进度可在后台"翻译日志"页面查看）`);

  // 7. 超时守护：到 maxMinutes 优雅取消（单条兜底重试完成后停止）
  const timer = setTimeout(async () => {
    console.warn(`[Translate] ⏰ 已达最长运行时间 ${maxMinutes} 分钟，正在优雅停止（未完成的应用下次运行时继续）`);
    try {
      await translateTaskService.cancelTranslateJob(jobInfo.jobId);
    } catch (e) {
      console.error('[Translate] 取消任务失败:', e.message);
      jobDone();
    }
  }, maxMinutes * 60 * 1000);

  const start = Date.now();
  await finished;
  clearTimeout(timer);

  // 8. 读取最终结果，决定退出码
  const result = await translateTaskService.getTranslateJobStatus(jobInfo.jobId);
  const durationMin = ((Date.now() - start) / 60000).toFixed(1);
  console.log('');
  console.log(`[Translate] 任务结束（${result.status}），耗时 ${durationMin} 分钟`);
  console.log(`[Translate] 进度: ${result.processed}/${result.total}，成功: ${result.successCount}，失败: ${result.errorCount}`);

  // 超过一半失败视为失败（AI 配置错误 / 网络不可达等）
  if (result.status === 'failed' || (result.errorCount > 0 && result.successCount === 0)) {
    console.error('[Translate] ✘ 翻译全部失败，请检查后台"系统配置 → AI 配置"中的 DeepSeek 配置');
    return 1;
  }
  console.log('[Translate] ✔ 翻译任务完成');
  return 0;
}

main()
  .then((code) => {
    return pool.end().then(() => {
      process.exit(code);
    });
  })
  .catch((err) => {
    console.error('[Translate] ✘ 执行异常:', err.message || err);
    return pool.end().then(() => {
      process.exit(1);
    });
  });
