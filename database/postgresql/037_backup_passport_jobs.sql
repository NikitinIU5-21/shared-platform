CREATE TABLE shared_backup_passport_jobs (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
 manifest_id varchar(64) COLLATE "C" NOT NULL CHECK(manifest_id ~ '^[a-f0-9]{64}$'),
 passport_digest varchar(64) COLLATE "C" NOT NULL CHECK(passport_digest ~ '^[a-f0-9]{64}$'),
 passport_bytes bytea NOT NULL CHECK(octet_length(passport_bytes) BETWEEN 35 AND 16384),
 targets text[] NOT NULL CHECK(cardinality(targets) BETWEEN 1 AND 32),
 verified_targets text[] NOT NULL DEFAULT '{}' CHECK(verified_targets <@ targets),
 state varchar(9) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','completed','blocked')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 max_attempts integer NOT NULL CHECK(max_attempts BETWEEN 1 AND 100),
 total_attempts integer NOT NULL DEFAULT 0 CHECK(total_attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 lease_token varchar(64) COLLATE "C",
 lease_until timestamptz,
 CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL)),
 CHECK((state='completed')=(cardinality(verified_targets)=cardinality(targets))),
 PRIMARY KEY(application_id,environment,backup_id),
 FOREIGN KEY(application_id,environment,backup_id) REFERENCES shared_backup_catalog(application_id,environment,backup_id)
);
CREATE INDEX shared_backup_passport_jobs_due_idx ON shared_backup_passport_jobs(application_id,environment,state,next_attempt_at,backup_id);
