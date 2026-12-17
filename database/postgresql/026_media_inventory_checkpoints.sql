CREATE TABLE shared_media_inventory_checkpoints (
 application_id varchar(256) COLLATE "C" NOT NULL,
 campaign_id varchar(64) COLLATE "C" NOT NULL,
 key_id varchar(128) COLLATE "C" NOT NULL,
 fence_id varchar(128) COLLATE "C" NOT NULL,
 revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991),
 progress jsonb NOT NULL CHECK(jsonb_typeof(progress)='object'),
 PRIMARY KEY(application_id,campaign_id)
);
