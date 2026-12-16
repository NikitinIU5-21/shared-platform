CREATE TABLE IF NOT EXISTS shared_auth_sessions (
  application_id VARBINARY(256) NOT NULL,
  digest VARBINARY(64) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, digest),
  INDEX shared_auth_sessions_subject (application_id, subject_id),
  INDEX shared_auth_sessions_expiry (application_id, expires_at),
  CHECK (OCTET_LENGTH(application_id) BETWEEN 1 AND 256),
  CHECK (OCTET_LENGTH(subject_id) BETWEEN 1 AND 256),
  CHECK (OCTET_LENGTH(digest) = 64),
  CHECK (created_at BETWEEN 0 AND 9007199254740991),
  CHECK (expires_at BETWEEN 0 AND 9007199254740991),
  CHECK (expires_at > created_at AND expires_at - created_at <= 2592000)
) ENGINE=InnoDB;
