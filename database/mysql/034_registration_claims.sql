-- Pending proof does not reserve ownership of a contact.
CREATE TABLE IF NOT EXISTS shared_auth_registration_claims (
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 claim_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 credential_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 channel ENUM('email','phone') NOT NULL,
 destination_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 destination_envelope JSON NOT NULL,
 code_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 attempts_remaining TINYINT UNSIGNED NOT NULL DEFAULT 5,
 consumed_at BIGINT UNSIGNED NULL,
 PRIMARY KEY (application_id, claim_id),
 KEY registration_claim_expiry (application_id, expires_at),
 CHECK (attempts_remaining <= 5)
) ENGINE=InnoDB;
