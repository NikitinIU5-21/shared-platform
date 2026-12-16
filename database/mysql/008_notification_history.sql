ALTER TABLE shared_notification_jobs
 ADD COLUMN owner_digest VARBINARY(64) NULL;
ALTER TABLE shared_notification_jobs
 ADD KEY shared_notification_jobs_history (application_id,owner_digest,created_at_ms,job_id);
ALTER TABLE shared_notification_jobs
 ADD CONSTRAINT shared_notification_jobs_owner_digest_check
 CHECK (owner_digest IS NULL OR (OCTET_LENGTH(owner_digest)=64 AND owner_digest REGEXP '^[a-f0-9]{64}$'));
ALTER TABLE shared_notification_jobs
 ADD KEY shared_notification_jobs_retention (application_id,status,updated_at_ms,job_id);
