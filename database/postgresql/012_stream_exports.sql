CREATE TABLE shared_stream_exports (
 application_id varchar(256) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 archive_id varchar(64) COLLATE "C" NOT NULL CHECK (archive_id ~ '^[a-f0-9]{64}$'),
 state varchar(8) NOT NULL DEFAULT 'building' CHECK (state IN ('building','ready')),
 chunk_count integer NOT NULL DEFAULT 0 CHECK (chunk_count BETWEEN 0 AND 256),
 size_bytes integer NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 268435456),
 seal jsonb,
 created_at bigint NOT NULL CHECK (created_at>=0),
 expires_at bigint NOT NULL CHECK (expires_at-created_at BETWEEN 60 AND 86400),
 PRIMARY KEY (application_id,archive_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK ((state='building' AND seal IS NULL) OR (state='ready' AND seal IS NOT NULL AND chunk_count>0))
);
CREATE INDEX shared_stream_exports_owner ON shared_stream_exports(application_id,subject_id);
CREATE INDEX shared_stream_exports_expiry ON shared_stream_exports(application_id,expires_at);
CREATE TABLE shared_stream_export_chunks (
 application_id varchar(256) COLLATE "C" NOT NULL,
 archive_id varchar(64) COLLATE "C" NOT NULL,
 chunk_index integer NOT NULL CHECK (chunk_index BETWEEN 0 AND 255),
 size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 1048576),
 envelope jsonb NOT NULL,
 PRIMARY KEY (application_id,archive_id,chunk_index),
 FOREIGN KEY (application_id,archive_id) REFERENCES shared_stream_exports(application_id,archive_id) ON DELETE CASCADE
);
