/**
 * 备份数据诊断脚本
 * 检查备份文件中 JSONB 列是否存在可能导致恢复失败的数据
 *
 * 运行方式（在 docker 容器内）：
 *   node src/scripts/inspect_backup.js /app/backups/<文件名>.tar.gz
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// ============================================================
// 每张表的 JSONB 列定义
// ============================================================
const TABLES = [
  { name: 'apps_original',        jsonCols: ['metadata', 'keywords', 'urls'] },
  { name: 'apps_localized',       jsonCols: ['categories_zh', 'custom_tags', 'screenshots_zh'] },
  { name: 'collection_localized', jsonCols: ['app_ids'] },
  { name: 'app_picks_localized',  jsonCols: ['app_ids'] },
];

function trunc(s, len) {
  if (!s || s.length <= len) return s;
  return s.slice(0, len) + '...';
}

function getRowId(name, row) {
  if (name === 'collection_localized') return row.collection_type;
  if (name === 'app_picks_localized')  return row.pick_type;
  return row.app_id;
}

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('用法: node src/scripts/inspect_backup.js <备份文件.tar.gz>');
    console.error('示例: node src/scripts/inspect_backup.js /app/backups/backup_20260531_105710.tar.gz');
    process.exit(1);
  }

  const backupFile = path.resolve(arg);
  if (!fs.existsSync(backupFile)) {
    console.error(`❌ 文件不存在: ${backupFile}`);
    process.exit(1);
  }

  // 解压到临时目录
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk_inspect_'));
  console.log(`临时目录: ${tmpDir}\n`);

  try {
    const { execFileSync } = require('child_process');
    execFileSync('tar', ['-xzf', backupFile, '-C', tmpDir], { stdio: 'pipe', timeout: 60000 });
  } catch (e) {
    console.error('❌ 解压失败:', e.message);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(1);
  }

  let totalIssues = 0;

  console.log('='.repeat(70));
  console.log('  JSONB 列数据诊断报告');
  console.log('='.repeat(70));
  console.log(`备份文件: ${path.basename(backupFile)}\n`);

  for (const { name, jsonCols } of TABLES) {
    const filePath = path.join(tmpDir, `${name}.json`);
    if (!fs.existsSync(filePath)) {
      console.log(`[${name}] 文件不存在，跳过\n`);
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

    console.log(`[${name}] ${rows.length} 行`);
    console.log(`        JSONB 列: ${jsonCols.join(', ')}`);
    let tableIssues = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowId = getRowId(name, row) ?? `行#${i}`;

      for (const col of jsonCols) {
        const v = row[col];

        if (v === null || v === undefined) continue; // SQL NULL 合法

        if (typeof v === 'string') {
          console.log(`  ⚠️  裸字符串  [${name}.${col}] ${rowId} = "${trunc(v, 120)}"`);
          tableIssues++;
          totalIssues++;
          continue;
        }

        if (typeof v === 'number') {
          console.log(`  ℹ️  数字值    [${name}.${col}] ${rowId} = ${v}`);
          tableIssues++;
          totalIssues++;
          continue;
        }

        if (typeof v === 'boolean') {
          console.log(`  ℹ️  布尔值    [${name}.${col}] ${rowId} = ${v}`);
          tableIssues++;
          totalIssues++;
          continue;
        }

        // 数组：检查空字符串元素
        if (Array.isArray(v)) {
          for (let j = 0; j < v.length; j++) {
            if (typeof v[j] === 'string' && v[j] === '') {
              console.log(`  ⚠️  数组空串  [${name}.${col}[${j}]] ${rowId}`);
              tableIssues++;
              totalIssues++;
            }
          }
          continue;
        }

        // 对象 → 正常
        if (typeof v === 'object') continue;

        // 未知类型
        console.log(`  ❓ 未知类型  [${name}.${col}] ${rowId} type=${typeof v}`);
        tableIssues++;
        totalIssues++;
      }
    }

    if (tableIssues === 0) {
      console.log('  ✅ 正常\n');
    } else {
      console.log(`  → ${tableIssues} 个问题\n`);
    }
  }

  // 清理
  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log('='.repeat(70));
  if (totalIssues > 0) {
    console.log(`🔴 发现 ${totalIssues} 个潜在问题，需要处理。`);
  } else {
    console.log('✅ 所有 JSONB 数据格式正确。');
  }
}

main().catch(e => {
  console.error('脚本执行出错:', e);
  process.exit(1);
});
