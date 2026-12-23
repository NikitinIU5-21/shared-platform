CREATE TABLE IF NOT EXISTS crm_account_links (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 account_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 evidence_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 linked_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id),
 UNIQUE(application_id,workspace_id,account_id),
 UNIQUE(application_id,evidence_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id) ON DELETE RESTRICT
);
