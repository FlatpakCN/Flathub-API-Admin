/**
 * Jumbotron 账号匹配绑定服务。
 *
 * 输入是账号中心用户列表的 JSON（管理接口 GET /api/admin/users 的返回，50 人一页，
 * 分页时 next 非空需要逐页复制），兼容整段粘贴、每行一个 JSON、多个 JSON 连写三种形态；
 * 也兼容后台流水线账号清单的 {subject,username,email} 行格式。
 *
 * 匹配规则（每个账号只绑一个业务用户，逐级回退，均要求唯一命中）：
 *   1. 邮箱命中（忽略大小写）
 *   2. 用户名命中（先精确，再忽略大小写）
 *   3. 无命中或命中多个 → 跳过并在报告列出
 * 任一侧已有绑定一律不动；命中但对方绑定了其他账号视为冲突跳过；
 * 非 active 状态的账号直接忽略（无法完成 OIDC 登录，绑定无意义）。
 */
const pool = require('../config/database');

const SUBJECT_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** 宽容解析：整段 JSON / JSONL / 多个 JSON 连写（含浏览器格式化后的缩进粘贴） */
function tryParseValues(raw) {
  try {
    return [JSON.parse(raw)];
  } catch {}
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  try {
    return lines.map((line) => JSON.parse(line));
  } catch {}
  const repaired = '[' + raw.replace(/}\s*{/g, '},{').replace(/\]\s*\[/g, '],[') + ']';
  return [JSON.parse(repaired)];
}

/**
 * 把粘贴内容解析为账号清单。
 * @returns {{accounts: Array<{subject:string,username:string,email:string}>, skippedState: number, incomplete: boolean}}
 */
function parseAccountEntries(raw) {
  const sink = { byId: new Map(), skippedState: 0, incomplete: false };
  const collect = (value) => {
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value.users)) {
      if (value.next) sink.incomplete = true;
      value.users.forEach(collect);
      return;
    }
    const subject = value.subject ?? value.id;
    if (typeof subject !== 'string' || !SUBJECT_PATTERN.test(subject)) return;
    if (value.state && value.state !== 'active') {
      sink.skippedState += 1;
      return;
    }
    sink.byId.set(subject, {
      subject,
      username: String(value.username ?? '').trim(),
      email: String(value.email ?? '').trim(),
    });
  };
  for (const value of tryParseValues(raw)) collect(value);
  return { accounts: [...sink.byId.values()], skippedState: sink.skippedState, incomplete: sink.incomplete };
}

/**
 * 执行匹配。apply=false 只出报告（dry-run），true 时写 jumbotron_identities。
 * 单事务完成：先读全量用户与现有绑定，再逐账号决策，逐行插入。
 */
async function matchJumbotronAccounts({ accounts, apply }) {
  return pool.transaction(async (db) => {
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

    const report = {
      apply: apply === true,
      total: accounts.length,
      counts: { bound: 0, unchanged: 0, noMatch: 0, ambiguous: 0, conflict: 0, autoDuplicates: 0 },
      bound: [],
      ambiguous: [],
      noMatch: [],
      conflicts: [],
      autoDuplicates: [],
    };

    for (const account of accounts) {
      if (boundBySubject.has(account.subject)) {
        report.counts.unchanged += 1;
        continue;
      }
      const emailHits = account.email ? (emailIndex.get(account.email.toLowerCase()) ?? []) : [];
      const nameHits = account.username
        ? (nameIndex.get(account.username) ?? nameLowerIndex.get(account.username.toLowerCase()) ?? [])
        : [];
      const rule = emailHits.length === 1 ? 'email' : (nameHits.length === 1 ? 'username' : '');
      const hits = emailHits.length === 1 ? emailHits : (nameHits.length === 1 ? nameHits : []);

      if (!rule) {
        const kind = emailHits.length > 1 || nameHits.length > 1 ? 'ambiguous' : 'noMatch';
        report.counts[kind] += 1;
        report[kind].push({
          subject: account.subject,
          username: account.username,
          email: account.email,
          emailUsers: emailHits.map((user) => user.id),
          nameUsers: nameHits.map((user) => user.id),
        });
        continue;
      }
      const user = hits[0];
      const existing = boundByUser.get(user.id);
      if (existing && existing !== account.subject) {
        report.counts.conflict += 1;
        report.conflicts.push({ subject: account.subject, userId: user.id, boundTo: existing });
        continue;
      }
      if (existing === account.subject) {
        report.counts.unchanged += 1;
        continue;
      }
      if (apply) {
        await db.query('INSERT INTO jumbotron_identities (subject,user_id) VALUES ($1,$2)', [account.subject, user.id]);
      }
      report.counts.bound += 1;
      report.bound.push({ subject: account.subject, userId: user.id, rule, username: account.username, email: account.email });
      boundByUser.set(user.id, account.subject);
      boundBySubject.set(account.subject, user.id);
    }

    // 已有人登录过 Jumbotron、按 subject 自动建了 jumbotron_<subject> 重复本地用户：
    // 绑定老用户后会出现双账号，仅报告待人工合并，不做处理。
    for (const account of accounts) {
      if (boundBySubject.has(account.subject)) continue;
      const auto = nameIndex.get('jumbotron_' + account.subject.replaceAll('-', ''));
      if (auto?.length) {
        report.counts.autoDuplicates += 1;
        report.autoDuplicates.push({ subject: account.subject, autoUserId: auto[0].id });
      }
    }
    return report;
  });
}

module.exports = { parseAccountEntries, matchJumbotronAccounts };
