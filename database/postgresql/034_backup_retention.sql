CREATE TABLE shared_backup_retention (
  application_id varchar(256) COLLATE "C" NOT NULL,
  environment varchar(128) COLLATE "C" NOT NULL,
  backup_id varchar(64) COLLATE "C" NOT NULL,
  manifest_id varchar(64) COLLATE "C" NOT NULL,
  targets text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  PRIMARY KEY(application_id, environment, backup_id),
  FOREIGN KEY(application_id, environment, backup_id)
    REFERENCES shared_backup_catalog(application_id, environment, backup_id)
);
