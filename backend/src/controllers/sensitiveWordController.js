/**
 * 敏感词管理控制器
 * 列表 / 新增（支持批量）/ 编辑 / 删除 / 重新导入预设词库 / 统计
 * 所有写操作完成后调用 sensitiveWordService.reload() 重建内存 Trie。
 */
const pool = require('../config/database');
const { updateAndRead } = require('../config/dbWrites');
const { success, paginate, fail } = require('../utils/response');
const sensitiveWordService = require('../services/sensitiveWordService');

const MAX_WORD_LENGTH = 100;

/** 归一化（与匹配逻辑一致），返回空表示无效词 */
function cleanWord(word) {
  const w = String(word || '').replace(/\s+/g, '').trim();
  if (!w || w.length > MAX_WORD_LENGTH) return '';
  // 过滤控制字符
  // eslint-disable-next-line no-control-regex
  return w.replace(/[\u0000-\u001f\u007f]/g, '');
}

/** GET /api/admin/sensitive-words - 词库列表（分页 + 筛选） */
async function list(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const category = req.query.category || '';
    const source = req.query.source || '';
    const enabled = req.query.enabled || '';
    const keyword = req.query.keyword || '';

    const conditions = [];
    const params = [];
    let idx = 1;
    if (category) {
      conditions.push(`category = $${idx++}`);
      params.push(category);
    }
    if (source) {
      conditions.push(`source = $${idx++}`);
      params.push(source);
    }
    if (enabled === 'true' || enabled === 'false') {
      conditions.push(`enabled = $${idx++}`);
      params.push(enabled === 'true');
    }
    if (keyword) {
      conditions.push(`LOWER(word) LIKE LOWER($${idx++})`);
      params.push(`%${keyword}%`);
    }
    const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(`SELECT COUNT(*) FROM sensitive_words ${where}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    const offset = (page - 1) * pageSize;
    params.push(pageSize, offset);
    const { rows } = await pool.query(
      `SELECT id, word, category, source, enabled, created_at, updated_at
       FROM sensitive_words ${where}
       ORDER BY id DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params
    );

    return paginate(res, rows, total, page, pageSize);
  } catch (err) {
    console.error('[SensitiveWord] list error:', err.message);
    return fail(res, '获取敏感词列表失败');
  }
}

/** POST /api/admin/sensitive-words - 新增（支持换行/逗号分隔批量） */
async function create(req, res) {
  try {
    const { words, category } = req.body || {};
    const rawList = String(words || '').split(/[\n,，;；]+/).map(cleanWord).filter(Boolean);
    if (rawList.length === 0) {
      return fail(res, '请输入有效的敏感词', 400, 400);
    }
    // 去重（大小写/全角归一化后同词只保留一个）
    const seen = new Set();
    const list = [];
    for (const w of rawList) {
      const key = sensitiveWordService.normalize(w);
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(w);
      }
    }

    const cat = String(category || '自定义').trim() || '自定义';
    const params = [];
    const tuples = list.map((w, idx) => {
      params.push(w, cat);
      const b = idx * 2;
      return `($${b + 1}, $${b + 2}, 'custom')`;
    });
    const result = await pool.query(
      `INSERT INTO sensitive_words (word, category, source)
       VALUES ${tuples.join(',')}
       ON DUPLICATE KEY UPDATE word = word`,
      params
    );
    const imported = result.rowCount || 0;
    await sensitiveWordService.reload();
    return success(res, { total: list.length, imported }, `已添加 ${imported} 个敏感词（${list.length - imported} 个已存在）`);
  } catch (err) {
    console.error('[SensitiveWord] create error:', err.message);
    return fail(res, '添加敏感词失败');
  }
}

/** PUT /api/admin/sensitive-words/:id - 编辑（词 / 分类 / 启停） */
async function update(req, res) {
  try {
    const { id } = req.params;
    const { word, category, enabled } = req.body || {};

    const sets = [];
    const params = [];
    let idx = 1;
    if (word !== undefined) {
      const w = cleanWord(word);
      if (!w) return fail(res, '敏感词无效', 400, 400);
      sets.push(`word = $${idx++}`);
      params.push(w);
    }
    if (category !== undefined) {
      const c = String(category || '').trim();
      if (!c) return fail(res, '分类无效', 400, 400);
      sets.push(`category = $${idx++}`);
      params.push(c);
    }
    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') return fail(res, 'enabled 参数无效', 400, 400);
      sets.push(`enabled = $${idx++}`);
      params.push(enabled);
    }
    if (sets.length === 0) {
      return fail(res, '没有需要更新的字段', 400, 400);
    }
    sets.push(`updated_at = NOW()`);
    params.push(id);

    try {
      const { rows } = await updateAndRead('sensitive_words', 'id, word, category, source, enabled, updated_at', id,
        `UPDATE sensitive_words SET ${sets.join(', ')} WHERE id = $${idx}`,
        params
      );
      if (rows.length === 0) {
        return fail(res, '敏感词不存在', 404, 404);
      }
      await sensitiveWordService.reload();
      return success(res, rows[0], '已更新');
    } catch (dbErr) {
      if (dbErr.code === 'ER_DUP_ENTRY') {
        return fail(res, '该敏感词已存在', 400, 400);
      }
      throw dbErr;
    }
  } catch (err) {
    console.error('[SensitiveWord] update error:', err.message);
    return fail(res, '更新敏感词失败');
  }
}

/** DELETE /api/admin/sensitive-words/:id - 删除 */
async function remove(req, res) {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM sensitive_words WHERE id = $1', [id]);
    if (result.rowCount === 0) {
      return fail(res, '敏感词不存在', 404, 404);
    }
    await sensitiveWordService.reload();
    return success(res, null, '已删除');
  } catch (err) {
    console.error('[SensitiveWord] remove error:', err.message);
    return fail(res, '删除敏感词失败');
  }
}

/** POST /api/admin/sensitive-words/import - 重新导入预设词库（补齐缺失词，不影响已有词） */
async function importPreset(req, res) {
  try {
    const result = await sensitiveWordService.importPresetWords();
    await sensitiveWordService.reload();
    return success(res, result, `预设词库导入完成：词库共 ${result.total} 词，本次新增 ${result.imported} 词`);
  } catch (err) {
    console.error('[SensitiveWord] importPreset error:', err.message);
    return fail(res, '导入预设词库失败');
  }
}

/** POST /api/admin/sensitive-words/clear - 清空词库（预设 + 自定义全部删除） */
async function clearAll(req, res) {
  try {
    const deleted = await sensitiveWordService.clearAll();
    return success(res, { deleted }, `已清空词库（共删除 ${deleted} 词），如需恢复请重新导入`);
  } catch (err) {
    console.error('[SensitiveWord] clearAll error:', err.message);
    return fail(res, '清空词库失败');
  }
}

/** GET /api/admin/sensitive-words/stats - 统计（总数/启停/来源/分类） */
async function stats(req, res) {
  try {
    const { rows: summary } = await pool.query(`
      SELECT COUNT(*) AS total,
             COUNT(CASE WHEN enabled THEN 1 END) AS enabled,
             COUNT(CASE WHEN source = 'preset' THEN 1 END) AS preset,
             COUNT(CASE WHEN source = 'custom' THEN 1 END) AS custom
      FROM sensitive_words
    `);
    const { rows: categories } = await pool.query(`
      SELECT category, COUNT(*) AS count, COUNT(CASE WHEN enabled THEN 1 END) AS enabled
      FROM sensitive_words
      GROUP BY category
      ORDER BY count DESC
    `);
    return success(res, {
      ...summary[0],
      engine: sensitiveWordService.getStatus(),
      categories,
    });
  } catch (err) {
    console.error('[SensitiveWord] stats error:', err.message);
    return fail(res, '获取敏感词统计失败');
  }
}

/** POST /api/admin/sensitive-words/test - 匹配测试（管理端调试试） */
async function test(req, res) {
  try {
    const text = String((req.body || {}).text || '');
    if (!text.trim()) {
      return fail(res, '请输入待检测文本', 400, 400);
    }
    await sensitiveWordService.ensureLoaded();
    const result = sensitiveWordService.checkText(text.slice(0, 2000));
    return success(res, { hit: result.hit, category: result.category }, result.hit ? '命中敏感词' : '未命中');
  } catch (err) {
    console.error('[SensitiveWord] test error:', err.message);
    return fail(res, '检测失败');
  }
}

module.exports = { list, create, update, remove, importPreset, clearAll, stats, test };
