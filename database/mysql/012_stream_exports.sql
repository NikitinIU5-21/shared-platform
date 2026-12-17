CREATE TABLE shared_stream_exports (
 application_id VARBINARY(256) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 archive_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 state VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'building',
 chunk_count INT NOT NULL DEFAULT 0,
 size_bytes INT NOT NULL DEFAULT 0,
 seal JSON NULL,
 created_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,archive_id),
 KEY shared_stream_exports_owner (application_id,subject_id),
 KEY shared_stream_exports_expiry (application_id,expires_at),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (CHAR_LENGTH(archive_id)=64 AND chunk_count BETWEEN 0 AND 256 AND size_bytes BETWEEN 0 AND 268435456 AND created_at>=0 AND expires_at-created_at BETWEEN 60 AND 86400),
 CHECK ((state='building' AND seal IS NULL) OR (state='ready' AND seal IS NOT NULL AND chunk_count>0))
) ENGINE=InnoDB;
CREATE TABLE shared_stream_export_chunks (
 application_id VARBINARY(256) NOT NULL,
 archive_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 chunk_index INT NOT NULL,
 size_bytes INT NOT NULL,
 envelope JSON NOT NULL,
 PRIMARY KEY (application_id,archive_id,chunk_index),
 FOREIGN KEY (application_id,archive_id) REFERENCES shared_stream_exports(application_id,archive_id) ON DELETE CASCADE,
 CHECK (chunk_index BETWEEN 0 AND 255 AND size_bytes BETWEEN 1 AND 1048576)
) ENGINE=InnoDB;
