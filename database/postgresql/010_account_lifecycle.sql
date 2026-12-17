CREATE TABLE shared_auth_deletion_requests (
 application_id varchar(256) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 request_id varchar(64) COLLATE "C" NOT NULL CHECK (request_id ~ '^[a-f0-9]{64}$'),
 requested_at bigint NOT NULL CHECK (requested_at>=0),
 PRIMARY KEY (application_id,subject_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE
);
