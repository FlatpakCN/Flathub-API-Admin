/**
 * 敏感词服务
 *
 * 数据来源：
 *   1. 预设词库：konsheng/Sensitive-lexicon（backend/data/sensitive-lexicon/*.txt，每行一词）
 *      首次启动自动导入（system_config 标记防重复），重复导入不覆盖已有记录
 *   2. 管理员自定义词：通过 /api/admin/sensitive-words 接口维护
 *
 * 匹配算法：DFA（确定有限自动机 / Trie 字典树）
 *   - 词库加载进内存构建 Trie，匹配复杂度 O(文本长度 × 最大词长)，与词库规模无关
 *   - 归一化：NFKC（全角→半角）+ 小写 + 去零宽字符
 *   - 抗干扰：匹配时允许跳过少量分隔符（空格/星号/点等），可识别「法*轮」类变体
 *   - 词库变更后调用 reload() 重建 Trie，无需重启进程
 *
 * 容错：Trie 未加载或查询异常时放行（fail-open），避免阻塞正常评论。
 */
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');

// 词库目录（相对本服务文件：src/services → backend/data/sensitive-lexicon）
const LEXICON_DIR = path.resolve(__dirname, '../../data/sensitive-lexicon');
// 首次导入标记（写入 system_config，避免每次重启重复导入）
const IMPORT_FLAG_KEY = 'sensitive_words_imported_at';

// 匹配时可跳过的干扰字符（最大连续跳过 2 个）
const SKIP_RE = /[\s*·•.,，。_\-—~～+＊=＝|｜/\\@＠#＃$％%^&*!！?？;；:：'"“”‘’<>《》【】\[\]()（）\u200b-\u200f\u2060\ufeff]/;
const MAX_SKIP = 2;
// 单词最大长度（超出不入库，防异常数据）
const MAX_WORD_LENGTH = 100;
// 每批插入行数
const BATCH_SIZE = 500;

// ============ 内存 Trie（DFA） ============
let trieRoot = null;          // Trie 根节点
let loadedWordCount = 0;      // 已加载词数
let loadedAt = null;          // 加载时间

function createNode() {
  return { children: new Map(), word: null, category: null };
}

/** 文本/词归一化：去零宽字符 → NFKC 全角转半角 → 小写 → 去空白 */
function normalize(text) {
  return String(text || '')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

/** 向 Trie 插入一个（已归一化的）词 */
function insertWord(root, normWord, category) {
  let node = root;
  for (const ch of normWord) {
    let next = node.children.get(ch);
    if (!next) {
      next = createNode();
      node.children.set(ch, next);
    }
    node = next;
  }
  node.word = normWord;
  node.category = category || null;
}

/**
 * 检测文本是否命中敏感词
 * @param {string} text 待检测文本
 * @returns {{hit: boolean, word: string|null, category: string|null}} 命中详情（word 不对外暴露）
 */
function checkText(text) {
  if (!trieRoot || loadedWordCount === 0) {
    return { hit: false, word: null, category: null };
  }
  const norm = normalize(text);
  if (!norm) return { hit: false, word: null, category: null };

  const chars = [...norm];
  for (let i = 0; i < chars.length; i++) {
    let node = trieRoot;
    let j = i;
    let skips = 0;
    while (j < chars.length) {
      const ch = chars[j];
      const next = node.children.get(ch);
      if (next) {
        node = next;
        j++;
        if (node.word !== null) {
          return { hit: true, word: node.word, category: node.category };
        }
      } else if (skips < MAX_SKIP && SKIP_RE.test(ch) && j > i) {
        // 干扰字符：不消耗 Trie 状态，跳过继续匹配（仅词中间位置）
        j++;
        skips++;
      } else {
        break;
      }
    }
  }
  return { hit: false, word: null, category: null };
}

// ============ 词库加载 ============

/** 从数据库加载启用中的敏感词，重建 Trie */
async function reload() {
  const { rows } = await pool.query(
    `SELECT word, category FROM sensitive_words WHERE enabled = true`
  );
  const root = createNode();
  const seen = new Set();
  let count = 0;
  for (const row of rows) {
    const norm = normalize(row.word);
    if (!norm || norm.length > MAX_WORD_LENGTH || seen.has(norm)) continue;
    seen.add(norm);
    insertWord(root, norm, row.category);
    count++;
  }
  trieRoot = root;
  loadedWordCount = count;
  loadedAt = new Date();
  console.log(`[SensitiveWord] 敏感词 Trie 已加载：${count} 词`);
}

let refreshing;
async function ensureLoaded() {
  if (loadedAt && Date.now() - loadedAt.getTime() < 30000) return;
  if (!refreshing) {
    refreshing = reload().catch((err) => {
      console.error('[SensitiveWord] 词库加载失败:', err.message);
    }).finally(() => { refreshing = undefined; });
  }
  await refreshing;
}

// ============ 预设词库导入 ============

/** 读取词库目录下全部 txt 文件 → [{ word, category }]（去重、过滤非法行） */
function readPresetFiles() {
  if (!fs.existsSync(LEXICON_DIR)) {
    console.warn(`[SensitiveWord] 词库目录不存在：${LEXICON_DIR}`);
    return [];
  }
  const files = fs.readdirSync(LEXICON_DIR).filter((f) => f.toLowerCase().endsWith('.txt'));
  const map = new Map(); // 归一化词 → { word, category }
  for (const file of files) {
    const category = file.replace(/\.txt$/i, '');
    const raw = fs.readFileSync(path.join(LEXICON_DIR, file), 'utf8');
    for (let line of raw.split(/\r?\n/)) {
      line = line.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      // 词内空白折叠为空（「法 轮」与「法轮」视为同一词）
      const word = line.replace(/\s+/g, '');
      if (!word || word.length > MAX_WORD_LENGTH) continue;
      const key = normalize(word);
      if (!key || map.has(key)) continue;
      map.set(key, { word, category });
    }
  }
  return [...map.values()];
}

/** 批量插入（ON CONFLICT DO NOTHING：不覆盖已有词的启停状态/分类） */
async function insertPresetWords(words) {
  let imported = 0;
  for (let i = 0; i < words.length; i += BATCH_SIZE) {
    const batch = words.slice(i, i + BATCH_SIZE);
    const params = [];
    const tuples = batch.map((w, idx) => {
      params.push(w.word, w.category, 'preset');
      const b = idx * 3;
      return `($${b + 1}, $${b + 2}, $${b + 3})`;
    });
    const result = await pool.query(
      `INSERT INTO sensitive_words (word, category, source)
       VALUES ${tuples.join(',')}
       ON DUPLICATE KEY UPDATE word = word`,
      params
    );
    imported += result.rowCount || 0;
  }
  return imported;
}

/**
 * 导入预设词库（可重复调用；已存在的词不受影响）
 * @returns {{total: number, imported: number}}
 */
async function importPresetWords() {
  const words = readPresetFiles();
  if (words.length === 0) {
    return { total: 0, imported: 0 };
  }
  const imported = await insertPresetWords(words);
  console.log(`[SensitiveWord] 预设词库导入完成：共 ${words.length} 词，新增 ${imported} 词`);
  return { total: words.length, imported };
}

// ============ 初始化 ============

/**
 * 服务初始化（app 启动时调用）：
 * 首次启动自动导入预设词库（system_config 标记），随后加载 Trie。
 * 任何失败仅打日志，不阻断服务启动（评论过滤 fail-open）。
 */
async function init() {
  try {
    // 首次导入（幂等：标记存在则跳过；管理端「重新导入」走 importPresetWords）
    const flag = await pool.query(`SELECT value FROM system_config WHERE \`key\` = $1`, [IMPORT_FLAG_KEY]);
    if (flag.rows.length === 0) {
      const result = await importPresetWords();
      // 词库文件缺失（total=0）时不写标记：待文件就位后重启或用管理端「重新导入」补齐
      if (result.total > 0) {
        await pool.query(
          `INSERT INTO system_config (\`key\`, value, remark) VALUES ($1, $2, $3)
           ON DUPLICATE KEY UPDATE value = $2`,
          [IMPORT_FLAG_KEY, new Date().toISOString(), '敏感词预设词库首次导入时间']
        );
      }
    }
    await reload();
  } catch (err) {
    console.error('[SensitiveWord] 初始化失败（评论过滤暂不可用，不影响其他功能）:', err.message);
  }
}

/**
 * 清空词库（预设 + 自定义全部删除），并清除首次导入标记
 * （清空后若词库文件仍在位，重启服务会自动重新导入；也可用管理端「重新导入」）
 * @returns {number} 删除的词数
 */
async function clearAll() {
  const result = await pool.query('DELETE FROM sensitive_words');
  await pool.query('DELETE FROM system_config WHERE `key` = $1', [IMPORT_FLAG_KEY]);
  await reload();
  return result.rowCount || 0;
}

/** 服务可用状态（管理端展示用） */
function getStatus() {
  return {
    loaded: trieRoot !== null,
    wordCount: loadedWordCount,
    loadedAt,
  };
}

module.exports = {
  checkText,
  ensureLoaded,
  reload,
  importPresetWords,
  readPresetFiles,
  init,
  clearAll,
  getStatus,
  normalize,
};
