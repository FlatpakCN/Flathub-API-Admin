/**
 * AI 智能翻译服务
 * 使用 DeepSeek API 对应用元数据进行汉化（名称、摘要、描述）
 */
const pool = require('../config/database');

/**
 * 从 system_config 表读取 DeepSeek 配置
 * 后台"系统配置 → AI 配置"页面保存，HTTP 服务与流水线脚本共用同一份配置
 */
async function getDeepSeekConfig() {
  const { rows } = await pool.query(
    `SELECT \`key\`, value FROM system_config WHERE \`key\` LIKE 'deepseek_%'`
  );
  const config = {};
  for (const row of rows) {
    config[row.key] = row.value;
  }
  return config;
}

/**
 * 从 AI 返回内容中提取 JSON 字符串
 * 依次尝试：markdown 代码块 → 首尾大括号截取 → 原文
 */
function extractJsonString(content) {
  let jsonStr = content;
  const codeBlockMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    jsonStr = codeBlockMatch[1].trim();
  } else if (jsonStr.includes('{')) {
    // 内容前后混有说明文字时，截取第一个 { 到最后一个 } 之间的部分
    const start = jsonStr.indexOf('{');
    const end = jsonStr.lastIndexOf('}');
    if (start !== -1 && end > start) {
      jsonStr = jsonStr.slice(start, end + 1);
    }
  }
  return jsonStr;
}

/**
 * 检测 AI 输出是否因 max_tokens 被截断（截断的 JSON 无法解析，需明确报错）
 */
function assertNotTruncated(data) {
  const finishReason = data.choices?.[0]?.finish_reason;
  if (finishReason === 'length') {
    throw new Error('AI 输出因长度限制被截断（finish_reason=length），请减少单次翻译数量或缩短描述');
  }
}

/**
 * 调用 DeepSeek API 进行翻译
 * @param {object} appData - { app_id, name_en, summary_en, description_en }
 * @param {number} retryCount - 内部重试计数（调用方无需传入）
 * @returns {object} { summary_zh, description_zh }
 */
async function translateAppData(appData, retryCount = 0) {
  const MAX_RETRIES = 3;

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
    signal: AbortSignal.timeout(20000),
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

  // 429 限流 / 5xx 服务端错误：自动重试（指数退避）
  if ((response.status === 429 || response.status >= 500) && retryCount < MAX_RETRIES) {
    const wait = Math.pow(2, retryCount + 1) * 1000 + Math.random() * 1000;
    console.log(`[AIService] ${response.status}，第 ${retryCount + 1} 次重试，等待 ${(wait / 1000).toFixed(1)} 秒`);
    await new Promise(resolve => setTimeout(resolve, wait));
    return translateAppData(appData, retryCount + 1);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`DeepSeek API 请求失败 (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();

  if (!content) {
    throw new Error('DeepSeek API 返回为空');
  }

  assertNotTruncated(data);

  try {
    const result = JSON.parse(extractJsonString(content));
    return {
      summary_zh: result.summary_zh || '',
      description_zh: result.description_zh || '',
    };
  } catch (e) {
    throw new Error(`解析 AI 返回结果失败: ${e.message}\n返回内容: ${content}`);
  }
}

/**
 * 批量翻译多个应用的元数据（单次 API 调用）
 * @param {Array} appsArray - [{ app_id, name_en, summary_en, description_en }, ...]
 * @param {number} retryCount - 内部重试计数（调用方无需传入）
 * @returns {Array} [{ app_id, summary_zh, description_zh }, ...]
 */
async function translateBatchAppData(appsArray, retryCount = 0) {
  const MAX_RETRIES = 3;

  const config = await getDeepSeekConfig();
  const apiKey = config.deepseek_api_key;
  const apiBase = config.deepseek_api_base || 'https://api.deepseek.com';
  const model = config.deepseek_model || 'deepseek-chat';

  if (!apiKey) {
    throw new Error('DeepSeek API Key 未配置，请先在系统配置中设置');
  }

  const systemPrompt = `你是一个 Flathub 应用商店的中文本地化助手。你的任务是将一批应用的英文元数据翻译成中文。

规则：
1. **摘要翻译**：将英文摘要翻译成简洁通顺的中文简介（20 字以内）。
2. **描述翻译**：将英文描述翻译成自然流畅的中文描述。保留 HTML 标签结构（如果有），不要修改链接和特殊格式。
3. 只返回 JSON 格式，不要包含任何额外说明。
4. JSON 格式（key 为 app_id）：{ "com.example.app1": { "summary_zh": "中文摘要1", "description_zh": "中文描述1" }, "com.example.app2": { "summary_zh": "中文摘要2", "description_zh": "中文描述2" } }`;

  const numberedList = appsArray.map((app, i) =>
    `${i + 1}. App ID: ${app.app_id}\n   英文名称: ${app.name_en}\n   英文摘要: ${app.summary_en}\n   英文描述: ${app.description_en}`
  ).join('\n\n');

  const userContent = `请翻译以下 ${appsArray.length} 个应用数据（按 app_id 键名返回 JSON 对象）：\n\n${numberedList}`;

  // 兼容 base URL 已经包含 /v1 路径的情况（如 https://xxx.com/v1）
  const base = apiBase.replace(/\/+$/, '').replace(/\/v1$/, '');
  const url = `${base}/v1/chat/completions`;

  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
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
      max_tokens: 8192,
    }),
  });

  // 429 限流 / 5xx 服务端错误：自动重试（指数退避）
  if ((response.status === 429 || response.status >= 500) && retryCount < MAX_RETRIES) {
    const wait = Math.pow(2, retryCount + 1) * 1000 + Math.random() * 1000;
    console.log(`[AIService] 批量翻译 ${response.status}，第 ${retryCount + 1} 次重试，等待 ${(wait / 1000).toFixed(1)} 秒`);
    await new Promise(resolve => setTimeout(resolve, wait));
    return translateBatchAppData(appsArray, retryCount + 1);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`DeepSeek API 批量请求失败 (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();

  if (!content) {
    throw new Error('DeepSeek API 批量翻译返回为空');
  }

  assertNotTruncated(data);

  let parsed;
  try {
    parsed = JSON.parse(extractJsonString(content));
  } catch (e) {
    throw new Error(`解析 AI 批量翻译结果失败: ${e.message}\n返回内容: ${content}`);
  }

  // 为每个输入 app 组装结果，缺失的用空字符串填充（由调用方检测并单条重试）
  return appsArray.map(app => ({
    app_id: app.app_id,
    summary_zh: parsed[app.app_id]?.summary_zh || '',
    description_zh: parsed[app.app_id]?.description_zh || '',
  }));
}

module.exports = {
  translateAppData,
  translateBatchAppData,
};
