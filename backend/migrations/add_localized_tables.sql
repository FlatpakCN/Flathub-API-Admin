-- 为 collection_cache 添加本地化数据表
CREATE TABLE IF NOT EXISTS collection_localized (
  collection_type VARCHAR(50) PRIMARY KEY REFERENCES collection_cache(collection_type),
  name_zh VARCHAR(255),
  description_zh TEXT,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_collection_localized_name_zh ON collection_localized(name_zh);

-- 为 app_picks 添加本地化数据表
CREATE TABLE IF NOT EXISTS app_picks_localized (
  pick_type VARCHAR(20) PRIMARY KEY REFERENCES app_picks(pick_type),
  title_zh VARCHAR(255),
  subtitle_zh VARCHAR(255),
  description_zh TEXT,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_app_picks_localized_title_zh ON app_picks_localized(title_zh);
