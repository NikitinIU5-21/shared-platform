CREATE TABLE shared_auth_contact_challenges (
  application_id VARBINARY(256) NOT NULL,
  contact_id VARBINARY(36) NOT NULL,
  challenge_id VARBINARY(64) NOT NULL,
  lookup_digest VARBINARY(64) NOT NULL,
  code_digest VARBINARY(64) NOT NULL,
  issued_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  window_started_at BIGINT NOT NULL,
  send_count INT NOT NULL CHECK (send_count BETWEEN 1 AND 5),
  attempts_left INT NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
  PRIMARY KEY (application_id, contact_id),
  FOREIGN KEY (application_id, contact_id) REFERENCES shared_auth_contacts(application_id, contact_id) ON DELETE CASCADE,
  CHECK (OCTET_LENGTH(challenge_id)=64 AND OCTET_LENGTH(lookup_digest)=64 AND OCTET_LENGTH(code_digest)=64),
  CHECK (issued_at >= window_started_at AND window_started_at >= 0 AND expires_at=issued_at+600)
) ENGINE=InnoDB;
