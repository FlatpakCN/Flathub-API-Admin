const fs = require('node:fs');
const readline = require('node:readline');
const pool = require('../src/config/database');

const subjectPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function main() {
  const [file, argument, ...extra] = process.argv.slice(2);
  if (!file || (argument && argument !== '--apply') || extra.length) {
    throw new Error('用法 npm run bind:jumbotron -- <映射文件.jsonl> [--apply]');
  }
  const changes = await pool.transaction(async (db) => {
    const counts = { mapped: 0, unchanged: 0, withoutFlatpakUser: 0 };
    const input = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    let lineNumber = 0;
    const sources = new Set();
    const accounts = new Set();
    for await (const line of input) {
      ++lineNumber;
      if (!line.trim()) continue;
      const { sourceId, accountId } = JSON.parse(line);
      if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 255 ||
          typeof accountId !== 'string' || !subjectPattern.test(accountId)) {
        throw new Error(`第 ${lineNumber} 行映射格式错误`);
      }
      if (sources.has(sourceId) || accounts.has(accountId)) {
        throw new Error(`第 ${lineNumber} 行存在重复映射`);
      }
      sources.add(sourceId);
      accounts.add(accountId);
      const { rows: [user] } = await db.query('SELECT id FROM users WHERE logto_sub=$1 FOR UPDATE', [sourceId]);
      if (!user) {
        ++counts.withoutFlatpakUser;
        continue;
      }
      const { rows } = await db.query('SELECT subject,user_id FROM jumbotron_identities WHERE user_id=$1 OR subject=$2 FOR UPDATE',
        [user.id, accountId]);
      if (rows.some((identity) => identity.user_id !== user.id || identity.subject !== accountId)) {
        throw new Error(`第 ${lineNumber} 行与已有身份绑定冲突`);
      }
      if (rows.length) {
        ++counts.unchanged;
        continue;
      }
      if (argument === '--apply') {
        await db.query('INSERT INTO jumbotron_identities (subject,user_id) VALUES ($1,$2)', [accountId, user.id]);
      }
      ++counts.mapped;
    }
    return counts;
  });
  process.stdout.write(JSON.stringify({ dryRun: argument !== '--apply', ...changes }) + '\n');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
