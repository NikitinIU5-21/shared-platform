CREATE TABLE shared_notification_idempotency_keys (
 application_id varchar(256) COLLATE "C" PRIMARY KEY,
 active_tag varchar(64) COLLATE "C" NOT NULL CHECK(active_tag ~ '^[a-f0-9]{64}$'),
 previous_tag varchar(64) COLLATE "C" CHECK(previous_tag ~ '^[a-f0-9]{64}$'),
 CHECK(previous_tag IS NULL OR previous_tag<>active_tag)
);
ALTER TABLE shared_notification_jobs ADD COLUMN idempotency_key_tag varchar(64) COLLATE "C" CHECK(idempotency_key_tag ~ '^[a-f0-9]{64}$');
CREATE INDEX shared_notification_jobs_idem_tag ON shared_notification_jobs(application_id,idempotency_key_tag);
