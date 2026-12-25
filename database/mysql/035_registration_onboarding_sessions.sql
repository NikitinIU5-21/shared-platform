CREATE TABLE IF NOT EXISTS shared_auth_onboarding_sessions (
    application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    credential_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    subject_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    revoked_at BIGINT UNSIGNED NULL,
    PRIMARY KEY (application_id, credential_digest),
    KEY onboarding_subject (application_id, subject_id),
    KEY onboarding_expiry (application_id, expires_at),
    CHECK (expires_at > created_at)
) ENGINE=InnoDB;
