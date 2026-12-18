CREATE TABLE shared_backup_completion_checkpoints (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
 manifest_id varchar(64) COLLATE "C" NOT NULL CHECK(manifest_id ~ '^[a-f0-9]{64}$'),
 profile_id varchar(64) COLLATE "C" NOT NULL CHECK(profile_id ~ '^[a-f0-9]{64}$'),
 targets text[] NOT NULL CHECK(cardinality(targets) BETWEEN 1 AND 32),
 chunk_count integer NOT NULL CHECK(chunk_count BETWEEN 0 AND 8192),
 target_index integer NOT NULL DEFAULT 0 CHECK(target_index>=0 AND target_index<=cardinality(targets)),
 next_chunk integer NOT NULL DEFAULT 0 CHECK(next_chunk>=0 AND next_chunk<=chunk_count),
 CHECK(target_index<cardinality(targets) OR next_chunk=0),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(application_id,environment,backup_id),
 FOREIGN KEY(application_id,environment,backup_id) REFERENCES shared_backup_catalog(application_id,environment,backup_id)
);
