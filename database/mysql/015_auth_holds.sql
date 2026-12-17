CREATE TABLE shared_auth_preservation_holds (
 application_id VARBINARY(256) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 hold_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 purpose VARBINARY(64) NULL,
 document_version VARBINARY(64) NULL,
 created_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,subject_id,hold_id),
 KEY shared_auth_holds_consent (application_id,subject_id,purpose,document_version),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE RESTRICT,
 FOREIGN KEY (application_id,subject_id,purpose,document_version) REFERENCES shared_auth_consents(application_id,subject_id,purpose,document_version) ON DELETE RESTRICT,
 CHECK (CHAR_LENGTH(hold_id)=64 AND created_at>=0),
 CHECK ((purpose IS NULL AND document_version IS NULL) OR (purpose IS NOT NULL AND document_version IS NOT NULL AND OCTET_LENGTH(purpose)>0 AND OCTET_LENGTH(document_version)>0))
) ENGINE=InnoDB;
