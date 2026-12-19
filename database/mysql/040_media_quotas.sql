CREATE TABLE IF NOT EXISTS shared_media_quota_scopes (
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 owner_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 PRIMARY KEY(application_id,owner_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS shared_media_quota_entries (
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 owner_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 object_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 size_bytes BIGINT UNSIGNED NOT NULL,
 state VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 PRIMARY KEY(application_id,owner_id,object_id),
 CONSTRAINT chk_media_quota_size CHECK(size_bytes BETWEEN 1 AND 9007199254740991),
 CONSTRAINT chk_media_quota_state CHECK(state IN ('reserved','committed')),
 CONSTRAINT fk_media_quota_scope FOREIGN KEY(application_id,owner_id)
 REFERENCES shared_media_quota_scopes(application_id,owner_id)
) ENGINE=InnoDB;
