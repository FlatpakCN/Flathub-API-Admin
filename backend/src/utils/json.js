/**
 * JSON 安全解析工具
 */
function parseJson(val) {
  if (!val) return null;
  if (typeof val === 'string') return JSON.parse(val);
  return val;
}

module.exports = { parseJson };
