CREATE TABLE shared_export_archives (
 application_id VARBINARY(256) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 archive_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 envelope JSON NOT NULL,
 size_bytes INT NOT NULL,
 created_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,archive_id),
 KEY shared_export_archives_owner (application_id,subject_id),
 KEY shared_export_archives_expiry (application_id,expires_at),
 CONSTRAINT shared_export_archives_account FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (CHAR_LENGTH(archive_id)=64 AND size_bytes BETWEEN 1024 AND 8388608 AND created_at>=0 AND expires_at-created_at BETWEEN 60 AND 86400)
) ENGINE=InnoDB;
