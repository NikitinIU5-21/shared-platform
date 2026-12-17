ALTER TABLE shared_media_objects ADD COLUMN rotation_target_key_id varchar(128) COLLATE "C";
ALTER TABLE shared_media_objects ADD CONSTRAINT shared_media_rotation_target CHECK (rotation_target_key_id IS NULL OR (length(rotation_target_key_id) BETWEEN 1 AND 128 AND rotation_target_key_id<>key_id));
CREATE INDEX shared_media_rotation_source ON shared_media_objects(application_id,key_id,object_id);
