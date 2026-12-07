const { parseAccountEntries, matchJumbotronAccounts } = require('../services/jumbotronMatch');
const { success, fail } = require('../utils/response');

const MAX_RAW_LENGTH = 2 * 1024 * 1024;

function exportUrl() {
  const issuer = process.env.JUMBOTRON_ISSUER || 'https://auth.jumbotron.cn';
  return issuer.replace(/\/+$/, '') + '/api/admin/users';
}

module.exports = {
  /** 账号中心用户列表地址，供前端生成「复制清单」入口 */
  matchInfo(req, res) {
    return success(res, { exportUrl: exportUrl() });
  },

  /**
   * POST /api/admin/jumbotron/match
   * body: { raw: 粘贴的账号中心用户列表 JSON, apply: true 时写库，否则 dry-run }
   */
  async match(req, res) {
    const { raw, apply } = req.body ?? {};
    if (typeof raw !== 'string' || !raw.trim()) return fail(res, '请粘贴账号中心的用户列表 JSON', 400, 'empty_raw');
    if (raw.length > MAX_RAW_LENGTH) return fail(res, '粘贴内容过大，请分批匹配', 413, 'raw_too_large');
    let parsed;
    try {
      parsed = parseAccountEntries(raw);
    } catch (error) {
      return fail(res, '解析失败：' + error.message, 400, 'invalid_raw');
    }
    const { accounts, skippedState, incomplete } = parsed;
    if (!accounts.length) {
      return fail(res, '没有可匹配的账号：需要包含 id（UUID）、username、email 的 active 用户', 400, 'no_accounts');
    }
    try {
      const report = await matchJumbotronAccounts({ accounts, apply: apply === true });
      console.log('[JumbotronMatch] apply=%s total=%d bound=%d ambiguous=%d noMatch=%d conflict=%d',
        report.apply, report.total, report.counts.bound, report.counts.ambiguous, report.counts.noMatch, report.counts.conflict);
      return success(res, { ...report, parse: { skippedState, incomplete } });
    } catch (error) {
      console.error('[JumbotronMatch] error:', error.message);
      return fail(res, '匹配失败', 500, 'match_failed');
    }
  },
};
