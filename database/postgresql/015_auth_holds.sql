CREATE TABLE shared_auth_preservation_holds (
 application_id varchar(256) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 hold_id varchar(64) COLLATE "C" NOT NULL CHECK (hold_id ~ '^[a-f0-9]{64}$'),
 purpose varchar(64) COLLATE "C",
 document_version varchar(64) COLLATE "C",
 created_at bigint NOT NULL CHECK (created_at>=0),
 PRIMARY KEY (application_id,subject_id,hold_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE RESTRICT,
 FOREIGN KEY (application_id,subject_id,purpose,document_version) REFERENCES shared_auth_consents(application_id,subject_id,purpose,document_version) ON DELETE RESTRICT,
 CHECK ((purpose IS NULL AND document_version IS NULL) OR (purpose IS NOT NULL AND document_version IS NOT NULL AND length(purpose)>0 AND length(document_version)>0))
);
CREATE INDEX shared_auth_holds_consent ON shared_auth_preservation_holds(application_id,subject_id,purpose,document_version);
