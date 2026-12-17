ALTER TABLE shared_media_objects ADD CONSTRAINT shared_media_active_key UNIQUE (application_id,object_id,status);
CREATE TABLE shared_media_holds (
 application_id VARBINARY(256) NOT NULL,
 object_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 hold_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'active',
 created_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,object_id,hold_id),
 FOREIGN KEY (application_id,object_id,status) REFERENCES shared_media_objects(application_id,object_id,status),
 CHECK (CHAR_LENGTH(hold_id)=64 AND status='active' AND created_at>=0)
) ENGINE=InnoDB;
