#!/usr/bin/env node
const pool = require('../src/config/database');
const translations = require('../src/services/translateTaskService');

async function main() {
  const index = process.argv.indexOf('--max-minutes');
  const minutes = Number(index === -1 ? process.env.TRANSLATE_MAX_MINUTES : process.argv[index + 1]) || 330;
  const deadline = Date.now() + minutes * 60000;
  const { rows } = await pool.query("SELECT value FROM system_config WHERE `key` = 'deepseek_api_key'");
  if (!rows[0]?.value) throw new Error('DeepSeek API Key 未配置，请在后台 AI 配置中保存');

  const appIds = await translations.getUnlocalizedAppIds();
  if (!appIds.length) return console.log('[Translate] 没有需要翻译的应用');
  let job;
  try {
    job = await translations.startTranslateJob({ appIds, source: 'pipeline' });
  } catch (error) {
    if (error.code !== 'JOB_ALREADY_RUNNING') throw error;
    return console.log('[Translate]', error.message);
  }

  while (Date.now() < deadline && await translations.processTranslateBatch(job.jobId)) {
    const progress = await translations.getTranslateJobStatus(job.jobId);
    console.log(`[Translate] ${job.jobId} ${progress.processed}/${progress.total} (${progress.status})`);
    if (progress.status === 'completed' && progress.errorCount && !progress.successCount) {
      throw new Error('翻译全部失败，请检查后台 AI 配置');
    }
    if (progress.status === 'failed') throw new Error(progress.message);
    if (progress.status !== 'running') break;
  }
}

main().catch((error) => {
  console.error('[Translate]', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
