CREATE TABLE shared_backup_recovery_drills (
  sequence_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id varchar(256) COLLATE "C" NOT NULL,
  environment varchar(128) COLLATE "C" NOT NULL,
  backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
  drill_id varchar(64) COLLATE "C" NOT NULL UNIQUE CHECK(drill_id ~ '^[a-f0-9]{64}$'),
  manifest_id varchar(64) COLLATE "C" NOT NULL CHECK(manifest_id ~ '^[a-f0-9]{64}$'),
  policy_id varchar(64) COLLATE "C" NOT NULL CHECK(policy_id ~ '^[a-f0-9]{64}$'),
  required_checks text NOT NULL CHECK(octet_length(required_checks)<=8192),
  state varchar(7) NOT NULL CHECK(state IN ('running','passed','failed')),
  results text CHECK(octet_length(results)<=8192),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  FOREIGN KEY(application_id,environment,backup_id)
    REFERENCES shared_backup_catalog(application_id,environment,backup_id),
  CHECK((state='running' AND results IS NULL AND finished_at IS NULL) OR
    (state IN ('passed','failed') AND results IS NOT NULL AND finished_at IS NOT NULL AND finished_at>=started_at))
);
CREATE INDEX shared_backup_recovery_drills_latest ON shared_backup_recovery_drills
  (application_id,environment,backup_id,policy_id,sequence_id DESC);
