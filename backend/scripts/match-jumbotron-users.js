/**
 * 按用户名/邮箱匹配并绑定 Jumbotron 账号（jumbotron_identities）。
 *
 * 输入：账号中心的账号清单 JSONL，每行 {"subject":"<uuid>","username":"…","email":"…"}。
 *   来源（在能访问账号中心库的终端或腾讯云 MySQL 控制台执行）：
 *     SELECT JSON_OBJECT('subject', id, 'username', COALESCE(username,''), 'email', COALESCE(email,''))
 *     FROM accounts WHERE state='active';
 *   数据通过环境变量 JUMBOTRON_ACCOUNTS_JSONL（整个 JSONL 文本）或命令行文件参数提供。
 *
 * 匹配规则（每个账号只绑一个用户，逐级回退）：
 *   1. 邮箱唯一命中 → 绑定
 *   2. 用户名唯一命中（先精确，再忽略大小写）→ 绑定
 *   3. 无命中或命中多个 → 跳过并在报告中列出
 * 已有绑定（任一侧）一律不动；auto 重复用户仅报告不处理。
 *
 * 用法：npm run match:jumbotron -- [accounts.jsonl] [--apply]
 * 默认 dry-run 只输出报告；加 --apply 才写库。
 */
const fs = require('node:fs');
const pool = require('../src/config/database');

const subjectPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function loadAccounts(file) {
  const text = (!file && process.env.JUMBOTRON_ACCOUNTS_JSONL) || '';
  const source = text || (file ? fs.readFileSync(file, 'utf8') : '');
  if (!source.trim()) throw new Error('缺少账号清单：通过 JUMBOTRON_ACCOUNTS_JSONL 环境变量或文件参数提供');
  return source.split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    const account = JSON.parse(line);
    if (!subjectPattern.test(account.subject)) throw new Error(`第 ${index + 1} 行 subject 不是 UUID`);
    return [{ subject: account.subject, username: String(account.username ?? '').trim(), email: String(account.email ?? '').trim() }];
  });
}

async function main() {
  const [file, argument, ...extra] = process.argv.slice(2);
  if ((argument && argument !== '--apply') || extra.length) {
    throw new Error('用法 npm run match:jumbotron -- [accounts.jsonl] [--apply]');
  }
  const accounts = loadAccounts(file);
  const apply = argument === '--apply';

  const report = await pool.transaction(async (db) => {
    const { rows: users } = await db.query('SELECT id, username, email FROM users');
    const { rows: identities } = await db.query('SELECT subject, user_id FROM jumbotron_identities');
    const boundByUser = new Map(identities.map((row) => [row.user_id, row.subject]));
    const boundBySubject = new Map(identities.map((row) => [row.subject, row.user_id]));

    const emailIndex = new Map();
    const nameIndex = new Map();
    const nameLowerIndex = new Map();
    for (const user of users) {
      const email = String(user.email ?? '').trim().toLowerCase();
      if (email) emailIndex.set(email, [...(emailIndex.get(email) ?? []), user]);
      const name = String(user.username ?? '');
      if (name) nameIndex.set(name, [...(nameIndex.get(name) ?? []), user]);
      const lower = name.toLowerCase();
      if (lower) nameLowerIndex.set(lower, [...(nameLowerIndex.get(lower) ?? []), user]);
    }

    const counts = { apply, bound: 0, unchanged: 0, noMatch: 0, ambiguous: 0, conflict: 0, autoDuplicates: 0 };
    const ambiguous = [];
    const noMatch = [];
    const conflicts = [];
    const autoDuplicates = [];

    for (const account of accounts) {
      if (boundBySubject.has(account.subject)) { ++counts.unchanged; continue; }

      const emailHits = account.email ? (emailIndex.get(account.email.toLowerCase()) ?? []) : [];
      const nameHits = account.username ? (nameIndex.get(account.username) ?? nameLowerIndex.get(account.username.toLowerCase()) ?? []) : [];
      const hits = emailHits.length === 1 ? emailHits : (nameHits.length === 1 ? nameHits : []);

      if (!hits.length) {
        const reason = emailHits.length > 1 || nameHits.length > 1 ? 'ambiguous' : 'noMatch';
        ++counts[reason];
        (reason === 'ambiguous' ? ambiguous : noMatch).push({
          subject: account.subject, username: account.username, email: account.email,
          emailUsers: emailHits.map((user) => user.id), nameUsers: nameHits.map((user) => user.id),
        });
        continue;
      }
      const user = hits[0];
      const existing = boundByUser.get(user.id);
      if (existing && existing !== account.subject) {
        ++counts.conflict;
        conflicts.push({ subject: account.subject, userId: user.id, boundTo: existing });
        continue;
      }
      if (existing === account.subject) { ++counts.unchanged; continue; }
      if (apply) await db.query('INSERT INTO jumbotron_identities (subject,user_id) VALUES ($1,$2)', [account.subject, user.id]);
      ++counts.bound;
      boundByUser.set(user.id, account.subject);
      boundBySubject.set(account.subject, user.id);
    }

    // 已有人通过 Jumbotron 登录、按 subject 自动建了 jumbotron_<subject> 本地用户，
    // 而其账号又能匹配到另一条老用户：绑定后会出现双账号，这里仅报告待人工合并。
    for (const account of accounts) {
      if (boundBySubject.has(account.subject)) continue;
      const autoName = 'jumbotron_' + account.subject.replaceAll('-', '');
      const auto = nameIndex.get(autoName);
      if (auto?.length) { ++counts.autoDuplicates; autoDuplicates.push({ subject: account.subject, autoUserId: auto[0].id }); }
    }
    return { counts, ambiguous, noMatch, conflicts, autoDuplicates };
  });

  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
