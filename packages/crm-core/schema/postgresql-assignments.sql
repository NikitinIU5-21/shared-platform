CREATE TABLE IF NOT EXISTS crm_staff_memberships (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 staff_id varchar(128) COLLATE "C" NOT NULL,
 active boolean NOT NULL,
 PRIMARY KEY(application_id,workspace_id,staff_id)
);
CREATE TABLE IF NOT EXISTS crm_contact_assignments (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 assignee_id varchar(128) COLLATE "C",
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 updated_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,assignee_id) REFERENCES crm_staff_memberships(application_id,workspace_id,staff_id)
);
CREATE TABLE IF NOT EXISTS crm_assignment_audit (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 assignee_id varchar(128) COLLATE "C",
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,contact_id,revision)
);
