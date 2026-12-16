CREATE TABLE shared_media_objects (
  application_id varchar(256) COLLATE "C" NOT NULL,
  object_id varchar(36) COLLATE "C" NOT NULL,
  owner_id varchar(256) COLLATE "C" NOT NULL,
  mime_type varchar(32) COLLATE "C" NOT NULL,
  size_bytes bigint NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  key_id varchar(128) COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  status varchar(16) COLLATE "C" NOT NULL DEFAULT 'active',
  PRIMARY KEY (application_id, object_id),
  CHECK (length(application_id) BETWEEN 1 AND 256),
  CHECK (object_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  CHECK (length(owner_id) BETWEEN 1 AND 256),
  CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  CHECK (size_bytes BETWEEN 1 AND 10485760),
  CHECK (width BETWEEN 1 AND 20000 AND height BETWEEN 1 AND 20000 AND width::bigint * height::bigint <= 100000000),
  CHECK (length(key_id) BETWEEN 1 AND 128),
  CHECK (created_at >= 0),
  CHECK (status IN ('active','deleting'))
);
CREATE INDEX shared_media_objects_owner ON shared_media_objects (application_id, owner_id, created_at DESC);
