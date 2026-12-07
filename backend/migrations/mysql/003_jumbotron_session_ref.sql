SET @add_session_ref = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jumbotron_web_sessions' AND COLUMN_NAME = 'auth_session_ref'),
  'SELECT 1',
  'ALTER TABLE jumbotron_web_sessions ADD COLUMN auth_session_ref VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER user_id'
);
PREPARE add_session_ref FROM @add_session_ref;
EXECUTE add_session_ref;
DEALLOCATE PREPARE add_session_ref;
