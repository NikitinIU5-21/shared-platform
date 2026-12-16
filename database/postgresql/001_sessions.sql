CREATE TABLE IF NOT EXISTS shared_auth_sessions (
  application_id varchar(256) COLLATE "C" NOT NULL,
  digest varchar(64) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  created_at bigint NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  expires_at bigint NOT NULL CHECK (expires_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (application_id, digest),
  CHECK (length(application_id) BETWEEN 1 AND 256),
  CHECK (length(subject_id) BETWEEN 1 AND 256),
  CHECK (digest ~ '^[0-9a-f]{64}$'),
  CHECK (expires_at > created_at AND expires_at - created_at <= 2592000)
);
CREATE INDEX IF NOT EXISTS shared_auth_sessions_subject ON shared_auth_sessions (application_id, subject_id);
CREATE INDEX IF NOT EXISTS shared_auth_sessions_expiry ON shared_auth_sessions (application_id, expires_at);
