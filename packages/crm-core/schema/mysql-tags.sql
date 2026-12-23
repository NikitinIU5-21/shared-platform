CREATE TABLE IF NOT EXISTS crm_tags (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 tag_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 label varchar(100) NOT NULL,
 status varchar(16) NOT NULL CHECK (status IN ('active','archived')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at datetime(3) NOT NULL,
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,tag_id)
);
CREATE TABLE IF NOT EXISTS crm_contact_tags (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 tag_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 assigned_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id,tag_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,tag_id) REFERENCES crm_tags(application_id,workspace_id,tag_id)
);
CREATE TABLE IF NOT EXISTS crm_tag_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 event_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 tag_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(32) NOT NULL CHECK (action IN ('tag.create','tag.update','tag.archive','tag.assign','tag.remove')),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,event_id)
);
