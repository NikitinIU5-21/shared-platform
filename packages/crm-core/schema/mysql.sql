CREATE TABLE IF NOT EXISTS crm_contacts (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 display_name varchar(8192) CHARACTER SET utf8mb4 NOT NULL,
 status varchar(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK (status IN ('active','archived')),
 revision bigint unsigned NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at datetime(3) NOT NULL,
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id)
) ENGINE=InnoDB;
