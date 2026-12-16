CREATE TABLE shared_auth_contact_challenges (
  application_id varchar(256) COLLATE "C" NOT NULL,
  contact_id varchar(36) COLLATE "C" NOT NULL,
  challenge_id varchar(64) COLLATE "C" NOT NULL,
  lookup_digest varchar(64) COLLATE "C" NOT NULL,
  code_digest varchar(64) COLLATE "C" NOT NULL,
  issued_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  window_started_at bigint NOT NULL,
  send_count integer NOT NULL CHECK (send_count BETWEEN 1 AND 5),
  attempts_left integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
  PRIMARY KEY (application_id, contact_id),
  FOREIGN KEY (application_id, contact_id) REFERENCES shared_auth_contacts(application_id, contact_id) ON DELETE CASCADE,
  CHECK (challenge_id ~ '^[0-9a-f]{64}$' AND lookup_digest ~ '^[0-9a-f]{64}$' AND code_digest ~ '^[0-9a-f]{64}$'),
  CHECK (issued_at >= window_started_at AND window_started_at >= 0 AND expires_at = issued_at + 600)
);
