CREATE TABLE shared_backup_health (
  application_id varchar(256) COLLATE "C" NOT NULL,
  environment varchar(128) COLLATE "C" NOT NULL,
  issues text NOT NULL DEFAULT '',
  checked_at timestamptz,
  PRIMARY KEY(application_id,environment)
);

CREATE TABLE shared_backup_alerts (
  sequence_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id varchar(256) COLLATE "C" NOT NULL,
  environment varchar(128) COLLATE "C" NOT NULL,
  event_id varchar(64) COLLATE "C" NOT NULL UNIQUE,
  issues text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(application_id,environment) REFERENCES shared_backup_health(application_id,environment)
);
CREATE INDEX shared_backup_alerts_pending ON shared_backup_alerts(application_id,environment,sequence_id);
