-- 用户表增加 Logto 绑定字段（支持 Logto OIDC 单点登录）
-- 首次启动 initDatabase 也会自动执行；本文件供手动升级旧库使用

ALTER TABLE users ADD COLUMN IF NOT EXISTS logto_sub VARCHAR(255);

-- 一个 Logto 身份（sub）最多绑定一个本地用户
CREATE UNIQUE INDEX IF NOT EXISTS users_logto_sub_uidx
  ON users (logto_sub) WHERE logto_sub IS NOT NULL;
