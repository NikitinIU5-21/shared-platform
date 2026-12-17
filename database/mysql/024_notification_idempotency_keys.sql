CREATE TABLE shared_notification_idempotency_keys (
 application_id VARBINARY(256) PRIMARY KEY,
 active_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 previous_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
 CHECK(CHAR_LENGTH(active_tag)=64 AND (previous_tag IS NULL OR (CHAR_LENGTH(previous_tag)=64 AND previous_tag<>active_tag)))
) ENGINE=InnoDB;
ALTER TABLE shared_notification_jobs ADD COLUMN idempotency_key_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL, ADD CONSTRAINT shared_notification_idem_tag CHECK(idempotency_key_tag IS NULL OR CHAR_LENGTH(idempotency_key_tag)=64), ADD INDEX shared_notification_jobs_idem_tag(application_id,idempotency_key_tag);
