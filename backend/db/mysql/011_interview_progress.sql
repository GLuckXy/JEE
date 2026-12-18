CREATE TABLE IF NOT EXISTS rp_mastery (
  user_id VARCHAR(36) NOT NULL,
  item_id VARCHAR(48) NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
CREATE TABLE IF NOT EXISTS fi_scope (
  session_id VARCHAR(36) PRIMARY KEY,
  mode VARCHAR(16) NOT NULL,
  effective_ms BIGINT,
  answered INT,
  FOREIGN KEY (session_id) REFERENCES fi_session(session_id)
);
CREATE TABLE IF NOT EXISTS rp_revision (
  report_id VARCHAR(36) NOT NULL,
  revision INT NOT NULL,
  recorded_at BIGINT NOT NULL,
  payload LONGTEXT NOT NULL,
  PRIMARY KEY (report_id, revision),
  FOREIGN KEY (report_id) REFERENCES rp_report(id)
);
