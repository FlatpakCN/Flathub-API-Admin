/**
 * 备份数据诊断脚本
 * 检查备份文件中 JSONB 列是否存在可能导致恢复失败的数据
 *
 * 用法：
 *   1. 先解压备份文件
 *      tar -xzf /app/backups/backup_20260531_105710.tar.gz -C /tmp
 *   2. 运行本脚本
 *      node inspect_backup.js /tmp
 */

const fs = require('fs');
const path = require('path');

const tmpDir = process.argv[2];
if (!tmpDir) {
  console.error('用法: node inspect_backup.js <解压目录>');
  console.error('示例: node inspect_backup.js /tmp');
  process.exit(1);
}

// ============================================================
// 每张表的 JSONB 列定义
// ============================================================
const tables = [
  { name: 'apps_original',        jsonCols: ['metadata', 'keywords', 'urls'] },
  { name: 'apps_localized',       jsonCols: ['categories_zh', 'custom_tags', 'screenshots_zh'] },
  { name: 'collection_localized', jsonCols: ['app_ids'] },
  { name: 'app_picks_localized',  jsonCols: ['app_ids'] },
];

let totalIssues = 0;

console.log('=' .repeat(70));
console.log('备份数据 JSONB 列诊断报告');
console.log('=' .repeat(70));
console.log(`解压目录: ${tmpDir}\n`);

for (const { name, jsonCols } of tables) {
  const filePath = path.join(tmpDir, `${name}.json`);
  if (!fs.existsSync(filePath)) {
    console.log(`[${name}] ❌ 文件不存在: ${filePath}\n`);
    continue;
  }

  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (e) {
    console.log(`[${name}] ❌ JSON 解析失败: ${e.message}\n`);
    totalIssues++;
    continue;
  }

  console.log(`[${name}] 共 ${rows.length} 行，JSONB 列: ${jsonCols.join(', ')}`);
  let tableIssues = 0;

  const idKey = name === 'collection_localized' ? 'collection_type'
               : name === 'app_picks_localized' ? 'pick_type'
               : 'app_id';

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowId = row[idKey] ?? `行#${i}`;

    for (const col of jsonCols) {
      const v = row[col];

      if (v === null || v === undefined) {
        // SQL NULL 是合法的，没问题
        continue;
      }

      // ---- 诊断：裸字符串 (最可能引发错误) ----
      if (typeof v === 'string') {
        console.log(`  ⚠️  裸字符串  [${name}.${col}] ${idKey}=${rowId} 值="${trunc(v, 120)}"`);
        tableIssues++;
        totalIssues++;
        continue;
      }

      // ---- 诊断：数字/布尔值 (JSON 原始类型，在 JSONB 中也合法) ----
      if (typeof v === 'number') {
        console.log(`  ℹ️  数字值    [${name}.${col}] ${idKey}=${rowId} 值=${v}`);
        tableIssues++;
        totalIssues++;
        continue;
      }
      if (typeof v === 'boolean') {
        console.log(`  ℹ️  布尔值    [${name}.${col}] ${idKey}=${rowId} 值=${v}`);
        tableIssues++;
        totalIssues++;
        continue;
      }

      // ---- 正常：对象/数组 ----
      if (Array.isArray(v)) {
        // 数组中的元素如果是字符串，注意看示例
        // 这是正常的 JSONB 行为
        for (let j = 0; j < Math.min(v.length, 5); j++) {
          if (typeof v[j] === 'string' && v[j] === '') {
            console.log(`  ⚠️  数组中空字符串 [${name}.${col}[${j}]] ${idKey}=${rowId}`);
            tableIssues++;
            totalIssues++;
          }
        }
        continue;
      }
      if (typeof v === 'object') {
        // 对象是正常的
        continue;
      }
    }
  }

  if (tableIssues === 0) {
    console.log('  ✅ 无异常\n');
  } else {
    console.log(`  → 共 ${tableIssues} 个潜在问题\n`);
  }
}

// ============================================================
// 补充检查：JSON 文件本身是否损坏
// ============================================================
console.log('=' .repeat(70));
console.log('补充检查');
console.log('=' .repeat(70));

// 检查是否有意外的 NaN / undefined 等
for (const { name } of tables) {
  const filePath = path.join(tmpDir, `${name}.json`);
  if (!fs.existsSync(filePath)) continue;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    // 检查是否包含 JSON 不支持的 JS 值
    if (raw.includes(': NaN') || raw.includes(': Infinity') || raw.includes(': -Infinity')) {
      console.log(`[${name}] ❌ 包含非法 JSON 值 (NaN/Infinity)`);
      totalIssues++;
    }
  } catch {}
}

console.log(`\n诊断完成。`);

if (totalIssues > 0) {
  console.log(`发现 ${totalIssues} 个潜在问题。`);
} else {
  console.log('✅ 所有 JSONB 数据格式正确。');
}

function trunc(s, len) {
  if (s.length <= len) return s;
  return s.slice(0, len) + '...';
}
