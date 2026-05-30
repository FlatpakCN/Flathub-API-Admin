-- ============================================================
-- 修复 system_config 表中被损坏的 COS 配置数据
-- 
-- 问题：cos_secret_id / cos_secret_key 被错误写入了整个 JSON 响应字符串
-- 来源：api.flatpak.cn 环境
-- 执行方式: psql -h <host> -U flathub -d flathub_admin -f fix_corrupted_config.sql
-- ============================================================

-- 修复前检查
SELECT key, LEFT(value, 80) AS value_preview
FROM system_config
WHERE key IN ('cos_secret_id', 'cos_secret_key', 'cos_bucket', 'cos_region', 'cos_url', 'cos_config')
ORDER BY key;

-- 重置被损坏的字段为空字符串
UPDATE system_config
SET value = ''
WHERE key IN ('cos_secret_id', 'cos_secret_key', 'cos_bucket', 'cos_region')
  AND length(value) > 200;

-- 修复 cos_config（如果有损坏）
UPDATE system_config
SET value = '{"secret_id":"","secret_key":"","bucket":"","region":"","cos_url":""}'
WHERE key = 'cos_config'
  AND length(value) > 500;

-- 修复后检查
SELECT key, LEFT(value, 80) AS value_preview
FROM system_config
WHERE key IN ('cos_secret_id', 'cos_secret_key', 'cos_bucket', 'cos_region', 'cos_url', 'cos_config')
ORDER BY key;
