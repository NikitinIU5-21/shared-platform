CREATE TABLE shared_auth_deletion_requests (
 application_id VARBINARY(256) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 requested_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,subject_id),
 CONSTRAINT shared_auth_deletion_account FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (CHAR_LENGTH(request_id)=64 AND requested_at>=0)
) ENGINE=InnoDB;
