CREATE TABLE shared_backup_catalog (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
 state varchar(8) NOT NULL CHECK(state IN ('reserved','pinned','recorded')),
 targets text NOT NULL,
 pin text,
 result text,
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(application_id,environment,backup_id),
 CHECK((state='reserved' AND pin IS NULL AND result IS NULL) OR (state='pinned' AND pin IS NOT NULL AND result IS NULL) OR (state='recorded' AND pin IS NOT NULL AND result IS NOT NULL))
);
