CREATE TABLE IF NOT EXISTS crm_contacts (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 display_name varchar(8192) NOT NULL,
 status varchar(16) NOT NULL CHECK (status IN ('active','archived')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id)
);
