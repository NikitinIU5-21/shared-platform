BEGIN;
CREATE TABLE IF NOT EXISTS shared_media_quota_scopes (
 application_id varchar(256) COLLATE "C" NOT NULL,
 owner_id varchar(256) COLLATE "C" NOT NULL,
 PRIMARY KEY(application_id,owner_id)
);
CREATE TABLE IF NOT EXISTS shared_media_quota_entries (
 application_id varchar(256) COLLATE "C" NOT NULL,
 owner_id varchar(256) COLLATE "C" NOT NULL,
 object_id varchar(256) COLLATE "C" NOT NULL,
 size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 9007199254740991),
 state varchar(16) NOT NULL CHECK(state IN ('reserved','committed')),
 PRIMARY KEY(application_id,owner_id,object_id),
 FOREIGN KEY(application_id,owner_id) REFERENCES shared_media_quota_scopes(application_id,owner_id)
);
COMMIT;
