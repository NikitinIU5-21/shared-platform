ALTER TABLE shared_media_objects ADD COLUMN rotation_target_key_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
 ADD CONSTRAINT shared_media_rotation_target CHECK (rotation_target_key_id IS NULL OR (OCTET_LENGTH(rotation_target_key_id) BETWEEN 1 AND 128 AND rotation_target_key_id<>key_id)),
 ADD KEY shared_media_rotation_source(application_id,key_id,object_id);
