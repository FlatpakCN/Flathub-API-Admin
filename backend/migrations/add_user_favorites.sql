-- 账户收藏（收藏应用 / 收藏别人的收藏集；支持手动升级旧库，首次启动 initDatabase 也会自动执行）
-- target_type: 'app'（target_id 存 app_id）| 'collection'（target_id 存收藏集 UUID）

CREATE TABLE IF NOT EXISTS user_favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type VARCHAR(20) NOT NULL,
  target_id VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (user_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_user_favorites_target
  ON user_favorites (target_type, target_id);
