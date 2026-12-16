ALTER TABLE shared_notification_jobs
 ADD COLUMN owner_digest varchar(64) COLLATE "C";
ALTER TABLE shared_notification_jobs
 ADD CONSTRAINT shared_notification_jobs_owner_digest_check
 CHECK (owner_digest IS NULL OR owner_digest ~ '^[a-f0-9]{64}$');
CREATE INDEX shared_notification_jobs_history
 ON shared_notification_jobs(application_id,owner_digest,created_at_ms DESC,job_id DESC)
 WHERE owner_digest IS NOT NULL;
CREATE INDEX shared_notification_jobs_retention
 ON shared_notification_jobs(application_id,status,updated_at_ms,job_id);
