CREATE TABLE IF NOT EXISTS jumbotron_identities (
  subject CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jumbotron_login_requests (
  browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  state CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  nonce CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verifier CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  return_path VARCHAR(2048) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  INDEX (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS jumbotron_web_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id INT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  INDEX (expires_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
