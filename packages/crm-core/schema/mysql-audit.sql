CREATE TABLE IF NOT EXISTS crm_contact_audit (
 event_id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK(action IN ('contact.create','contact.update','contact.archive','contact.restore')),
 revision bigint unsigned NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY crm_audit_revision(application_id,workspace_id,contact_id,revision)
) ENGINE=InnoDB;
