SET @app_source_ddl = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apps_original' AND COLUMN_NAME = 'source'),
  'SELECT 1',
  'ALTER TABLE apps_original ADD COLUMN source VARCHAR(16) NOT NULL DEFAULT ''flathub'', ADD COLUMN source_available BOOLEAN NOT NULL DEFAULT true, ADD INDEX idx_apps_original_source (source, source_available)'
);
PREPARE app_source_migration FROM @app_source_ddl;
EXECUTE app_source_migration;
DEALLOCATE PREPARE app_source_migration;
