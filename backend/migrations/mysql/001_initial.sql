CREATE TABLE IF NOT EXISTS apps_original (
  app_id VARCHAR(255) PRIMARY KEY,
  name_en VARCHAR(255),
  summary_en TEXT,
  description_en LONGTEXT,
  developer_name VARCHAR(255),
  project_license VARCHAR(255),
  type VARCHAR(50),
  categories JSON,
  screenshots JSON,
  releases JSON,
  metadata JSON,
  keywords JSON,
  urls JSON,
  is_free_license BOOLEAN,
  is_mobile_friendly BOOLEAN,
  is_eol BOOLEAN,
  synced_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_apps_original_synced (synced_at),
  KEY idx_apps_original_created (created_at),
  KEY idx_apps_original_type (type)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS apps_localized (
  app_id VARCHAR(255) PRIMARY KEY,
  name_zh VARCHAR(255),
  summary_zh TEXT,
  description_zh LONGTEXT,
  categories_zh JSON,
  custom_tags JSON,
  is_recommended BOOLEAN DEFAULT false,
  is_hidden BOOLEAN DEFAULT false,
  admin_note TEXT,
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  screenshots_zh JSON,
  FOREIGN KEY (app_id) REFERENCES apps_original(app_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS sync_logs (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  task_name VARCHAR(100),
  status VARCHAR(20),
  message TEXT,
  duration INT,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS translation_jobs (
  job_id VARCHAR(64) PRIMARY KEY,
  source VARCHAR(20) NOT NULL DEFAULT 'admin-batch',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  total INT NOT NULL DEFAULT 0,
  processed INT NOT NULL DEFAULT 0,
  success_count INT NOT NULL DEFAULT 0,
  error_count INT NOT NULL DEFAULT 0,
  errors JSON,
  message TEXT,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  finished_at DATETIME(3),
  active_slot TINYINT GENERATED ALWAYS AS (
    CASE WHEN status IN ('pending', 'running') THEN 1 ELSE NULL END
  ) STORED,
  UNIQUE KEY uq_translation_jobs_active_slot (active_slot),
  KEY idx_translation_jobs_created_at (created_at),
  KEY idx_translation_jobs_active (status, updated_at),
  lease_token CHAR(36) NULL,
  lease_until DATETIME(3) NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS system_config (
  `key` VARCHAR(100) PRIMARY KEY,
  value TEXT,
  remark TEXT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_cache (
  collection_type VARCHAR(50) PRIMARY KEY,
  raw_data JSON,
  synced_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS app_picks (
  pick_type VARCHAR(20) PRIMARY KEY,
  app_id VARCHAR(255),
  date_info JSON,
  synced_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS api_cache (
  cache_key VARCHAR(255) PRIMARY KEY,
  raw_data JSON,
  synced_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_localized (
  collection_type VARCHAR(50) PRIMARY KEY,
  name_zh VARCHAR(255),
  description_zh LONGTEXT,
  app_ids JSON,
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS app_picks_localized (
  pick_type VARCHAR(20) PRIMARY KEY,
  title_zh VARCHAR(255),
  subtitle_zh VARCHAR(255),
  description_zh LONGTEXT,
  app_ids JSON,
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS meta_localized (
  type VARCHAR(20) NOT NULL,
  `key` VARCHAR(255) NOT NULL,
  name_zh VARCHAR(255),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (type, `key`)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS users (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(100),
  email VARCHAR(255),
  role_id INTEGER,
  is_super_admin BOOLEAN DEFAULT false,
  status VARCHAR(20) DEFAULT 'active',
  logto_sub VARCHAR(255),
  last_login_at DATETIME(3),
  last_login_ip VARCHAR(45),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  avatar VARCHAR(500),
  UNIQUE KEY uq_users_logto_sub (logto_sub)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS roles (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL,
  description TEXT,
  is_system BOOLEAN DEFAULT false,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS permissions (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(100) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  group_name VARCHAR(100),
  description TEXT,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS role_permissions (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  role_id INTEGER NOT NULL,
  permission_id INTEGER NOT NULL,
  UNIQUE(role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS operation_logs (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INTEGER,
  username VARCHAR(100),
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(50),
  target_id VARCHAR(255),
  detail TEXT,
  ip VARCHAR(45),
  user_agent TEXT,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS user_operations (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(100) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  is_system BOOLEAN DEFAULT false,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS backup_tasks (
  id VARCHAR(36) PRIMARY KEY,
  type VARCHAR(20) NOT NULL DEFAULT 'backup',
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  task_data JSON,
  result JSON,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_backup_tasks_active (status, updated_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS comments (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  target_type VARCHAR(30) NOT NULL,
  target_key VARCHAR(255) NOT NULL,
  user_id INTEGER NOT NULL,
  parent_id INTEGER,
  content TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'visible',
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_comments_target (target_type, target_key),
  KEY idx_comments_user (user_id),
  KEY idx_comments_parent (parent_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS app_view_daily (
  app_id VARCHAR(255) NOT NULL,
  view_date DATE NOT NULL,
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, view_date),
  KEY idx_app_view_daily_date (view_date),
  FOREIGN KEY (app_id) REFERENCES apps_original(app_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS notifications (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  type VARCHAR(20) NOT NULL DEFAULT 'reply',
  comment_id INTEGER NOT NULL,
  actor_id INTEGER,
  target_type VARCHAR(30) NOT NULL DEFAULT '',
  target_key VARCHAR(255) NOT NULL DEFAULT '',
  excerpt VARCHAR(200) NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_notifications_user_time (user_id, created_at),
  KEY idx_notifications_user_unread (user_id, is_read),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS sensitive_words (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  word VARCHAR(100) UNIQUE NOT NULL,
  category VARCHAR(50) DEFAULT '自定义',
  source VARCHAR(20) NOT NULL DEFAULT 'custom',
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_sensitive_words_category (category),
  KEY idx_sensitive_words_enabled (enabled)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS user_collections (
  id CHAR(36) PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(500),
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_user_collections_user (user_id, updated_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS user_collection_apps (
  collection_id CHAR(36) NOT NULL,
  app_id VARCHAR(255) NOT NULL,
  added_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (collection_id, app_id),
  KEY idx_user_collection_apps_app (app_id),
  FOREIGN KEY (collection_id) REFERENCES user_collections(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS user_favorites (
  user_id INTEGER NOT NULL,
  target_type VARCHAR(20) NOT NULL,
  target_id VARCHAR(255) NOT NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, target_type, target_id),
  KEY idx_user_favorites_target (target_type, target_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS collection_view_daily (
  collection_id CHAR(36) NOT NULL,
  view_date DATE NOT NULL,
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, view_date),
  KEY idx_collection_view_daily_date (view_date),
  FOREIGN KEY (collection_id) REFERENCES user_collections(id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS translation_job_items (
  job_id VARCHAR(64) NOT NULL,
  app_id VARCHAR(255) NOT NULL,
  position INT NOT NULL,
  PRIMARY KEY (job_id, position),
  FOREIGN KEY (job_id) REFERENCES translation_jobs(job_id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key CHAR(64) PRIMARY KEY,
  hits INT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  KEY idx_api_rate_limits_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=ascii;

CREATE TABLE IF NOT EXISTS daily_view_visitors (
  target_type VARCHAR(12) NOT NULL,
  target_id VARCHAR(255) NOT NULL,
  view_date DATE NOT NULL,
  visitor CHAR(64) NOT NULL,
  PRIMARY KEY (target_type, target_id, view_date, visitor),
  KEY idx_daily_view_visitors_date (view_date)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
