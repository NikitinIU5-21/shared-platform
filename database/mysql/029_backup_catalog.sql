CREATE TABLE shared_backup_catalog (
 application_id VARBINARY(256) NOT NULL,
 environment VARBINARY(128) NOT NULL,
 backup_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 state VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 targets TEXT NOT NULL,
 pin MEDIUMTEXT,
 result TEXT,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(application_id,environment,backup_id),
 CHECK(CHAR_LENGTH(backup_id)=64),
 CHECK((state='reserved' AND pin IS NULL AND result IS NULL) OR (state='pinned' AND pin IS NOT NULL AND result IS NULL) OR (state='recorded' AND pin IS NOT NULL AND result IS NOT NULL))
) ENGINE=InnoDB;
