/**
 * 通知服务（评论回复 / @提及）
 * 评论发表成功后调用 createNotifications：
 *   1. 一级回复 → 通知父评论作者（type=reply，排除自己）
 *   2. @提及   → 按昵称（display_name）/ 用户名（username）匹配并通知（type=mention，
 *                去重、排除自己与已通知者）
 * 全程 try/catch 静默失败，绝不阻塞评论发表主流程。
 */
const pool = require('../config/database');

/** @提及昵称最大长度 */
const MAX_MENTION_LENGTH = 40;

/** 单条评论最多产生的提及通知数（防刷） */
const MAX_MENTIONS_PER_COMMENT = 10;

/** 从评论内容提取 @提及昵称（@ 后跟非空白 / 非 @ / 非常见标点的 1~40 个字符），去重 */
function extractMentions(content) {
  const re = /@([^\s@，。、,;；!?！？~～]{1,40})/g;
  const names = new Set();
  let m;
  while ((m = re.exec(content)) !== null) {
    const name = m[1].trim();
    if (name) names.add(name);
    if (names.size >= MAX_MENTIONS_PER_COMMENT * 2) break;
  }
  return [...names];
}

/** 通知摘要：压缩空白并截断 */
function buildExcerpt(content, max = 200) {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 创建通知（回复 + @提及）
 * @param {{commentId:number, actorId:number, targetType:string, targetKey:string,
 *          content:string, parentId:number|null}} p
 */
async function createNotifications({ commentId, actorId, targetType, targetKey, content, parentId }) {
  try {
    const notified = new Set([actorId]);
    const pending = []; // { userId, type }

    // 1) 回复通知：通知父评论作者
    if (parentId) {
      const { rows } = await pool.query(
        `SELECT user_id FROM comments WHERE id = $1 AND status = 'visible' LIMIT 1`,
        [parentId]
      );
      const parentAuthorId = rows[0]?.user_id;
      if (parentAuthorId && !notified.has(parentAuthorId)) {
        notified.add(parentAuthorId);
        pending.push({ userId: parentAuthorId, type: 'reply' });
      }
    }

    // 2) @提及通知：按昵称（display_name）或用户名（username）匹配
    const names = extractMentions(content);
    if (names.length > 0) {
      const { rows } = await pool.query(
        `SELECT id FROM users
         WHERE (display_name = ANY($1::text[]) OR username = ANY($1::text[]))
           AND id <> $2
         LIMIT ${MAX_MENTIONS_PER_COMMENT + 1}`,
        [names, actorId]
      );
      for (const row of rows) {
        if (pending.length >= MAX_MENTIONS_PER_COMMENT) break;
        if (!notified.has(row.id)) {
          notified.add(row.id);
          pending.push({ userId: row.id, type: 'mention' });
        }
      }
    }

    if (pending.length === 0) return;

    const excerpt = buildExcerpt(content);
    const values = [];
    const params = [];
    pending.forEach((p, i) => {
      const b = i * 7;
      values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
      params.push(p.userId, p.type, commentId, actorId, targetType, targetKey, excerpt);
    });
    await pool.query(
      `INSERT INTO notifications (user_id, type, comment_id, actor_id, target_type, target_key, excerpt)
       VALUES ${values.join(', ')}`,
      params
    );
    console.log(`[Notification] 评论 #${commentId} 生成 ${pending.length} 条通知`);
  } catch (err) {
    // 通知失败不影响评论发表
    console.error('[Notification] createNotifications error:', err.message);
  }
}

module.exports = { createNotifications, extractMentions };
