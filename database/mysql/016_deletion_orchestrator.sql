ALTER TABLE shared_auth_deletion_requests ADD CONSTRAINT shared_auth_deletion_request_key UNIQUE(application_id,subject_id,request_id);
CREATE TABLE shared_auth_deletion_progress (
 application_id VARBINARY(256) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 plan_hash VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 step_count INT NOT NULL,
 step_index INT NOT NULL DEFAULT 0,
 lease_token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
 lease_until BIGINT NOT NULL DEFAULT 0,
 retry_after BIGINT NOT NULL DEFAULT 0,
 attempts BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY (application_id,subject_id),
 FOREIGN KEY (application_id,subject_id,request_id) REFERENCES shared_auth_deletion_requests(application_id,subject_id,request_id) ON DELETE CASCADE,
 CHECK (CHAR_LENGTH(plan_hash)=64 AND step_count BETWEEN 1 AND 32 AND step_index BETWEEN 0 AND step_count AND attempts>=0 AND retry_after>=0),
 CHECK ((lease_token IS NULL AND lease_until=0) OR (CHAR_LENGTH(lease_token)=64 AND lease_until>0 AND step_index<step_count))
) ENGINE=InnoDB;
