-- 用户收藏集（"我的"页面；支持手动升级旧库，首次启动 initDatabase 也会自动执行）
-- 收藏集归登录用户所有：id 全局唯一（UUID），名称允许重复

CREATE TABLE IF NOT EXISTS user_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(500),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_collections_user
  ON user_collections (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS user_collection_apps (
  collection_id UUID NOT NULL REFERENCES user_collections(id) ON DELETE CASCADE,
  app_id VARCHAR(255) NOT NULL,
  added_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (collection_id, app_id)
);
