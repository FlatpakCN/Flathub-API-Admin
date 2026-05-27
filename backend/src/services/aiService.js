/**
 * AI 智能翻译服务
 * 使用 DeepSeek API 对应用元数据进行汉化（名称、摘要、描述）
 */
const pool = require('../config/database');

/**
 * 从 system_config 表读取 DeepSeek 配置
 */
async function getDeepSeekConfig() {
  const { rows } = await pool.query(
    `SELECT key, value FROM system_config WHERE key LIKE 'deepseek_%'`
  );
  const config = {};
  for (const row of rows) {
    config[row.key] = row.value;
  }
  return config;
}

/**
 * 调用 DeepSeek API 进行翻译
 * @param {object} appData - { app_id, name_en, summary_en, description_en }
 * @returns {object} { summary_zh, description_zh }
 */
async function translateAppData(appData) {
  const config = await getDeepSeekConfig();
  const apiKey = config.deepseek_api_key;
  const apiBase = config.deepseek_api_base || 'https://api.deepseek.com';
  const model = config.deepseek_model || 'deepseek-chat';

  if (!apiKey) {
    throw new Error('DeepSeek API Key 未配置，请先在系统配置中设置');
  }

  const systemPrompt = `你是一个 Flathub 应用商店的中文本地化助手。你的任务是将应用的英文元数据翻译成中文。

规则：
1. **摘要翻译**：将英文摘要翻译成简洁通顺的中文简介（20 字以内）。
2. **描述翻译**：将英文描述翻译成自然流畅的中文描述。保留 HTML 标签结构（如果有），不要修改链接和特殊格式。
3. 只返回 JSON 格式，不要包含任何额外说明。
4. JSON 格式：{ "summary_zh": "中文摘要", "description_zh": "中文描述" }`;

  const userContent = `请翻译以下应用数据：
App ID: ${appData.app_id}
英文名称: ${appData.name_en}
英文摘要: ${appData.summary_en}
英文描述: ${appData.description_en}`;

  // 兼容 base URL 已经包含 /v1 路径的情况（如 https://xxx.com/v1）
  const base = apiBase.replace(/\/+$/, '').replace(/\/v1$/, '');
  const url = `${base}/v1/chat/completions`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.3,
      max_tokens: 4096,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`DeepSeek API 请求失败 (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();

  if (!content) {
    throw new Error('DeepSeek API 返回为空');
  }

  // 尝试从返回内容中提取 JSON（可能包含 markdown 代码块）
  let jsonStr = content;
  const jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) {
    jsonStr = jsonMatch[1].trim();
  }

  try {
    const result = JSON.parse(jsonStr);
    return {
      summary_zh: result.summary_zh || '',
      description_zh: result.description_zh || '',
    };
  } catch (e) {
    throw new Error(`解析 AI 返回结果失败: ${e.message}\n返回内容: ${content}`);
  }
}

module.exports = {
  translateAppData,
};
