CREATE TABLE IF NOT EXISTS shared_auth_telegram_phone_proofs (
 application_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 bot_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 challenge_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 binding_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 phone_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 chat_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 proved_at BIGINT UNSIGNED NULL,
 consumed_at BIGINT UNSIGNED NULL,
 PRIMARY KEY(application_id,bot_id,challenge_digest),
 KEY telegram_phone_expiry(application_id,expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS shared_auth_telegram_phone_updates (
 application_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 bot_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 update_id BIGINT UNSIGNED NOT NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY(application_id,bot_id,update_id),
 KEY telegram_update_expiry(application_id,bot_id,expires_at)
) ENGINE=InnoDB;
