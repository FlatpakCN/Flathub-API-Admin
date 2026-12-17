CREATE TABLE IF NOT EXISTS app_download_daily (
  download_date DATE NOT NULL,
  app_id VARCHAR(255) NOT NULL,
  install_clicks BIGINT UNSIGNED NOT NULL DEFAULT 0,
  command_copies BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (download_date, app_id),
  KEY idx_app_download_daily_app (app_id, download_date),
  FOREIGN KEY (app_id) REFERENCES apps_original(app_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS app_download_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  app_id VARCHAR(255) NOT NULL,
  occurred_at DATETIME(3) NOT NULL,
  action ENUM('install', 'copy_command') NOT NULL,
  KEY idx_app_download_events_time (occurred_at, id),
  KEY idx_app_download_events_app (app_id, occurred_at, id),
  FOREIGN KEY (app_id) REFERENCES apps_original(app_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
