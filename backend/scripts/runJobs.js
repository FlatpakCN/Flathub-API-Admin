const pool = require('../src/config/database');
const { DB_CONNECTION_LIMIT } = require('../src/config');
const translations = require('../src/services/translateTaskService');
const { runNextBackup } = require('../src/services/backupWorker');

async function main() {
  if (DB_CONNECTION_LIMIT < 2) throw new Error('任务执行器需要至少两个 MySQL 连接');
  const deadline = Date.now() + 4 * 60 * 1000;
  let firstFailure;
  try {
    await runNextBackup();
  } catch (error) {
    firstFailure = error;
  }
  while (Date.now() < deadline) {
    const job = await translations.findRunningJob();
    if (!job || !(await translations.processTranslateBatch(job.job_id))) break;
    console.log(`[Jobs] 完成翻译批次 ${job.job_id}`);
  }
  await pool.query('DELETE FROM api_rate_limits WHERE expires_at <= $1 LIMIT 5000', [Date.now()]);
  await pool.query('DELETE FROM daily_view_visitors WHERE view_date < CURRENT_DATE LIMIT 5000');
  if (firstFailure) throw firstFailure;
}

main().catch((error) => {
  console.error('[Jobs]', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
