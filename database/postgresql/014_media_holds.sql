ALTER TABLE shared_media_objects ADD CONSTRAINT shared_media_active_key UNIQUE (application_id,object_id,status);
CREATE TABLE shared_media_holds (
 application_id varchar(256) COLLATE "C" NOT NULL,
 object_id varchar(36) COLLATE "C" NOT NULL,
 hold_id varchar(64) COLLATE "C" NOT NULL CHECK (hold_id ~ '^[a-f0-9]{64}$'),
 status varchar(16) COLLATE "C" NOT NULL DEFAULT 'active' CHECK (status='active'),
 created_at bigint NOT NULL CHECK (created_at>=0),
 PRIMARY KEY (application_id,object_id,hold_id),
 FOREIGN KEY (application_id,object_id,status) REFERENCES shared_media_objects(application_id,object_id,status)
);
