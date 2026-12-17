const pool = require('../config/database');
const { success, fail } = require('../utils/response');

const periods = ['day', 'week', 'month', 'quarter', 'year'];
const appName = 'COALESCE(l.name_zh, o.name_en, o.app_id)';
const dateText = (date) => date.toISOString().slice(0, 10);

function periodBounds(date, period) {
  const day = new Date(`${date}T00:00:00Z`);
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth();
  if (period === 'day') return { from: date, to: date };
  if (period === 'week') {
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
    const from = dateText(day);
    day.setUTCDate(day.getUTCDate() + 6);
    return { from, to: dateText(day) };
  }
  const span = { month: 1, quarter: 3, year: 12 }[period];
  const firstMonth = Math.floor(month / span) * span;
  return {
    from: dateText(new Date(Date.UTC(year, firstMonth, 1))),
    to: dateText(new Date(Date.UTC(year, firstMonth + span, 0))),
  };
}

function selection(query) {
  const today = dateText(new Date(Date.now() + 8 * 60 * 60 * 1000));
  const { period = 'week', date = today } = query;
  if (period === 'all') return { period, today, from: null, to: null };
  const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00Z`) : null;
  if (!periods.includes(period) || !parsed || !Number.isFinite(parsed.getTime()) ||
      parsed.getUTCFullYear() < 1000 || dateText(parsed) !== date || date > today) return null;

  const { from, to } = periodBounds(date, period);
  return { period, today, from, to: to > today ? today : to };
}

function fillTrend(rows, { from, to }, bucket) {
  if (!from && !rows.length) return [];
  const byDate = new Map(rows.map(row => [row.date, row]));
  const start = from || rows[0].date;
  const end = to || rows.at(-1).date;
  const cursor = new Date(`${start}T00:00:00Z`);
  const result = [];
  for (let date = dateText(cursor); date <= end; date = dateText(cursor)) {
    const row = byDate.get(date);
    result.push({ date, installClicks: Number(row?.install_clicks || 0), commandCopies: Number(row?.command_copies || 0) });
    if (bucket === 'year') cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else if (bucket === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

async function getSummary(req, res) {
  const range = selection(req.query);
  if (!range) return fail(res, '无效的统计周期或日期', 400, 400);
  const { period, today, from, to } = range;
  const starts = periods.map(item => periodBounds(today, item).from);
  const firstDay = starts.reduce((first, date) => date < first ? date : first);
  const bucket = period === 'all' ? 'year' : ['quarter', 'year'].includes(period) ? 'month' : 'day';
  const dateFormat = { day: '%Y-%m-%d', month: '%Y-%m-01', year: '%Y-01-01' }[bucket];
  const where = from ? 'WHERE d.download_date BETWEEN $1 AND $2' : '';
  const rangeParams = from ? [from, to] : [];

  try {
    const data = await pool.transaction(async (db) => {
      const { rows: [current] } = await db.query(`
        SELECT ${periods.map((item, i) => `
          SUM(CASE WHEN download_date >= $${i + 1}
            THEN install_clicks + command_copies ELSE 0 END) AS \`${item}\``).join(',')},
          (SELECT SUM(download_count) FROM app_download_total) AS lifetime
        FROM app_download_daily
        WHERE download_date BETWEEN $6 AND $7
      `, [...starts, firstDay, today]);

      const { rows: trendRows } = await db.query(`
        SELECT DATE_FORMAT(d.download_date, '${dateFormat}') AS date,
          SUM(d.install_clicks) AS install_clicks, SUM(d.command_copies) AS command_copies
        FROM app_download_daily d ${where}
        GROUP BY date ORDER BY date
      `, rangeParams);

      const { rows: ranked } = await db.query(`
        SELECT r.app_id AS appId, ${appName} AS appName, r.downloads
        FROM (${from ? `
          SELECT d.app_id, SUM(d.install_clicks + d.command_copies) AS downloads
          FROM app_download_daily d ${where} GROUP BY d.app_id
        ` : `
          SELECT app_id, download_count AS downloads FROM app_download_total
        `} ORDER BY downloads DESC, app_id LIMIT 10) r
        JOIN apps_original o ON o.app_id = r.app_id
        LEFT JOIN apps_localized l ON l.app_id = r.app_id
        ORDER BY r.downloads DESC, r.app_id
      `, rangeParams);

      const trend = fillTrend(trendRows, range, bucket);
      const installClicks = trend.reduce((total, row) => total + row.installClicks, 0);
      const commandCopies = trend.reduce((total, row) => total + row.commandCopies, 0);
      const lifetime = Number(current.lifetime || 0);
      return {
        range: { from, to, bucket },
        totals: { lifetime, ...Object.fromEntries(periods.map(item => [item, Number(current[item] || 0)])) },
        selected: { downloads: from ? installClicks + commandCopies : lifetime, installClicks, commandCopies },
        trend,
        ranking: ranked.map(row => ({ ...row, downloads: Number(row.downloads) })),
      };
    });

    return success(res, data);
  } catch (error) {
    console.error('[Downloads] 汇总查询失败:', error.message);
    return fail(res, '加载下载汇总失败');
  }
}

async function getDetails(req, res) {
  const range = selection(req.query);
  const { view = 'daily', appId, keyword = '', page: pageValue = '1', pageSize: sizeValue = '20' } = req.query;
  const page = Number(pageValue);
  const pageSize = Number(sizeValue);
  if (!range || !['daily', 'events'].includes(view) ||
      (appId !== undefined && (typeof appId !== 'string' || !appId || appId.length > 255)) ||
      typeof keyword !== 'string' || keyword.length > 255 ||
      !Number.isSafeInteger(page) || page < 1 || page > 100000 ||
      !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return fail(res, '无效的下载明细筛选条件', 400, 400);
  }

  const { from, to } = range;
  const events = view === 'events';
  const params = from ? [from, to] : [];
  const conditions = [];
  if (from) conditions.push(events
    ? 'd.occurred_at >= DATE_SUB(CAST($1 AS DATETIME), INTERVAL 8 HOUR) AND d.occurred_at < DATE_ADD(CAST($2 AS DATETIME), INTERVAL 16 HOUR)'
    : 'd.download_date BETWEEN $1 AND $2');
  if (appId) conditions.push(`d.app_id = $${params.push(appId)}`);
  if (keyword.trim()) {
    const bind = `$${params.push(keyword.trim())}`;
    conditions.push(`(INSTR(LOWER(d.app_id), LOWER(${bind})) > 0 OR INSTR(LOWER(${appName}), LOWER(${bind})) > 0)`);
  }
  const filter = `
    FROM ${events ? 'app_download_events' : 'app_download_daily'} d
    JOIN apps_original o ON o.app_id = d.app_id
    LEFT JOIN apps_localized l ON l.app_id = d.app_id
    ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
  `;
  const columns = events
    ? `CAST(d.id AS CHAR) AS id, d.action,
       DATE_FORMAT(DATE_ADD(d.occurred_at, INTERVAL 8 HOUR), '%Y-%m-%d %H:%i:%s') AS occurredAt`
    : `DATE_FORMAT(d.download_date, '%Y-%m-%d') AS date,
       d.install_clicks AS installClicks, d.command_copies AS commandCopies`;
  const orderBy = events ? 'd.occurred_at DESC, d.id DESC' : 'd.download_date DESC, d.app_id DESC';

  try {
    const data = await pool.transaction(async (db) => {
      const { rows: [count] } = await db.query(`SELECT COUNT(*) AS total ${filter}`, params);
      const { rows } = await db.query(`
        SELECT d.app_id AS appId, ${appName} AS appName, ${columns}
        ${filter}
        ORDER BY ${orderBy}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `, [...params, pageSize, (page - 1) * pageSize]);
      return {
        page, pageSize, total: Number(count.total),
        list: events ? rows : rows.map(row => {
          const installClicks = Number(row.installClicks);
          const commandCopies = Number(row.commandCopies);
          return { ...row, installClicks, commandCopies, downloads: installClicks + commandCopies };
        }),
      };
    });
    return success(res, data);
  } catch (error) {
    console.error('[Downloads] 明细查询失败:', error.message);
    return fail(res, '加载下载明细失败');
  }
}

module.exports = { getSummary, getDetails };
