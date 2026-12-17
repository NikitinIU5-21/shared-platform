CREATE TABLE shared_backup_delivery_jobs (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
 manifest_id varchar(64) COLLATE "C" NOT NULL CHECK(manifest_id ~ '^[a-f0-9]{64}$'),
 state varchar(9) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','completed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 lease_token varchar(64) COLLATE "C",
 lease_until timestamptz,
 CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
 PRIMARY KEY(application_id,environment,backup_id)
);
CREATE INDEX shared_backup_delivery_jobs_due_idx ON shared_backup_delivery_jobs(application_id,environment,state,next_attempt_at,backup_id);
