/**
 * JSON 安全解析工具
 */
function parseJson(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch (e) {
      // 数据损坏时返回 null 而不是让接口 500（调用方已有 || 空值兜底）
      console.error('[Json] JSON 解析失败（返回 null）:', e.message);
      return null;
    }
  }
  return val;
}

module.exports = { parseJson };
