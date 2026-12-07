/**
 * 按用户名/邮箱匹配并绑定 Jumbotron 账号（命令行入口，与后台「用户账号 → Jumbotron 账号匹配绑定」共用逻辑）。
 * 匹配规则与报告结构见 src/services/jumbotronMatch.js。
 *
 * 输入：账号中心账号清单 JSONL（每行 {"subject":"<uuid>","username":"…","email":"…"}），
 * 可通过环境变量 JUMBOTRON_ACCOUNTS_JSONL 或文件参数提供。
 *
 * 用法：npm run match:jumbotron -- [accounts.jsonl] [--apply]
 * 默认 dry-run 只输出报告；加 --apply 才写库。
 */
const fs = require('node:fs');
const { parseAccountEntries, matchJumbotronAccounts } = require('../src/services/jumbotronMatch');
const pool = require('../src/config/database');

function loadRaw(file) {
  const fromEnv = (!file && process.env.JUMBOTRON_ACCOUNTS_JSONL) || '';
  const raw = fromEnv || (file ? fs.readFileSync(file, 'utf8') : '');
  if (!raw.trim()) throw new Error('缺少账号清单：通过 JUMBOTRON_ACCOUNTS_JSONL 环境变量或文件参数提供');
  return raw;
}

async function main() {
  const [file, argument, ...extra] = process.argv.slice(2);
  if ((argument && argument !== '--apply') || extra.length) {
    throw new Error('用法 npm run match:jumbotron -- [accounts.jsonl] [--apply]');
  }
  const { accounts, skippedState, incomplete } = parseAccountEntries(loadRaw(file));
  if (!accounts.length) throw new Error('清单里没有可匹配的账号');
  const report = await matchJumbotronAccounts({ accounts, apply: argument === '--apply' });
  process.stdout.write(JSON.stringify({ ...report, parse: { skippedState, incomplete } }, null, 2) + '\n');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
