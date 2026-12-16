ALTER TABLE shared_notification_jobs
 ADD COLUMN owner_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE shared_notification_jobs
 ADD KEY shared_notification_jobs_history (application_id,owner_digest,created_at_ms,job_id);
ALTER TABLE shared_notification_jobs
 ADD CONSTRAINT shared_notification_jobs_owner_digest_check
 CHECK (owner_digest IS NULL OR owner_digest REGEXP '^[a-f0-9]{64}$');
ALTER TABLE shared_notification_jobs
 ADD KEY shared_notification_jobs_retention (application_id,status,updated_at_ms,job_id);
