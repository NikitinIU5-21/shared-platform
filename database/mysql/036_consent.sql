CREATE TABLE shared_consent_documents (
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 required_for_registration BOOLEAN NOT NULL DEFAULT FALSE,
 current_version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
 PRIMARY KEY (application_id, document_type)
) ENGINE=InnoDB;
CREATE TABLE shared_consent_document_versions (
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 published_at BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY (application_id, document_type, document_version),
 FOREIGN KEY (application_id, document_type) REFERENCES shared_consent_documents(application_id, document_type)
) ENGINE=InnoDB;
ALTER TABLE shared_consent_documents ADD CONSTRAINT fk_consent_current_version
 FOREIGN KEY (application_id, document_type, current_version)
 REFERENCES shared_consent_document_versions(application_id, document_type, document_version);
CREATE TABLE shared_consent_events (
 event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 application_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 subject_id VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 document_version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 event_type ENUM('accepted','withdrawn') NOT NULL,
 occurred_at BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY (event_id),
 INDEX idx_consent_subject (application_id, subject_id, document_type, event_id),
 FOREIGN KEY (application_id, document_type, document_version)
 REFERENCES shared_consent_document_versions(application_id, document_type, document_version)
) ENGINE=InnoDB;
