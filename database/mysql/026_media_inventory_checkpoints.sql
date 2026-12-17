CREATE TABLE shared_media_inventory_checkpoints (
 application_id VARBINARY(256) NOT NULL,
 campaign_id VARBINARY(64) NOT NULL,
 key_id VARBINARY(128) NOT NULL,
 fence_id VARBINARY(128) NOT NULL,
 revision BIGINT NOT NULL DEFAULT 0,
 progress JSON NOT NULL,
 PRIMARY KEY(application_id,campaign_id),
 CHECK(revision BETWEEN 0 AND 9007199254740991)
) ENGINE=InnoDB;
