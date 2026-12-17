CREATE TABLE shared_backup_retry_spool (
 job_id varchar(64) COLLATE "C" PRIMARY KEY CHECK(job_id ~ '^[a-f0-9]{64}$'),
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL,
 target varchar(64) COLLATE "C" NOT NULL,
 stream_id varchar(64) COLLATE "C" NOT NULL,
 chunk_index bigint NOT NULL CHECK(chunk_index BETWEEN 0 AND 4294967295),
 object_id varchar(64) COLLATE "C" NOT NULL,
 key_id varchar(128) COLLATE "C" NOT NULL,
 size integer NOT NULL CHECK(size BETWEEN 35 AND 4194304),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext)=size),
 state varchar(8) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','verified')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 lease_token varchar(64) COLLATE "C",
 lease_until timestamptz,
 CHECK((state='leased' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (state<>'leased' AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE INDEX shared_backup_retry_due_idx ON shared_backup_retry_spool(application_id,environment,backup_id,target,state,next_attempt_at,job_id);
