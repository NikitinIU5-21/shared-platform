CREATE TABLE shared_backup_delivery_jobs (
 application_id VARBINARY(256) NOT NULL,
 environment VARBINARY(128) NOT NULL,
 backup_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 manifest_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 state VARCHAR(9) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','completed')),
 attempts INT NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 lease_token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
 lease_until TIMESTAMP(6) NULL,
 CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
 PRIMARY KEY(application_id,environment,backup_id),
 INDEX shared_backup_delivery_jobs_due_idx(application_id,environment,state,next_attempt_at,backup_id)
) ENGINE=InnoDB;
