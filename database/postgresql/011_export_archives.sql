CREATE TABLE shared_export_archives (
 application_id varchar(256) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 archive_id varchar(64) COLLATE "C" NOT NULL CHECK (archive_id ~ '^[a-f0-9]{64}$'),
 envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object'),
 size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1024 AND 8388608),
 created_at bigint NOT NULL CHECK (created_at>=0),
 expires_at bigint NOT NULL CHECK (expires_at-created_at BETWEEN 60 AND 86400),
 PRIMARY KEY (application_id,archive_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE
);
CREATE INDEX shared_export_archives_owner ON shared_export_archives(application_id,subject_id);
CREATE INDEX shared_export_archives_expiry ON shared_export_archives(application_id,expires_at);
