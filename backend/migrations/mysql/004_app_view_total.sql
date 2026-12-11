-- 应用总访问量预聚合表：热门排行直接读这张表，避免每次对 app_view_daily 全表分组
CREATE TABLE IF NOT EXISTS app_view_total (
  app_id VARCHAR(255) NOT NULL PRIMARY KEY,
  views BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB;

-- 用按日明细回填历史数据；以明细汇总结果为准，可重复执行
INSERT INTO app_view_total (app_id, views)
SELECT app_id, SUM(count) AS views
FROM app_view_daily
GROUP BY app_id
ON DUPLICATE KEY UPDATE views = VALUES(views);
