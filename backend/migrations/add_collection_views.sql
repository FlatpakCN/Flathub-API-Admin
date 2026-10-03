-- 应用集访问计数（按日聚合；支持手动升级旧库，首次启动 initDatabase 也会自动执行）
-- 详情页每次访问 +1，为"相关应用集 / 热门应用集"排序提供数据

CREATE TABLE IF NOT EXISTS collection_view_daily (
  collection_id UUID NOT NULL REFERENCES user_collections(id) ON DELETE CASCADE,
  view_date DATE NOT NULL,
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, view_date)
);

CREATE INDEX IF NOT EXISTS idx_collection_view_daily_date
  ON collection_view_daily (view_date);
