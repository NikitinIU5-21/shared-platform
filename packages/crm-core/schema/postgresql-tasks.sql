CREATE TABLE IF NOT EXISTS crm_tasks (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 task_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 assignee_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 envelope jsonb NOT NULL,
 status varchar(16) NOT NULL CHECK (status IN ('open','completed','cancelled')),
 due_at timestamptz NOT NULL,
 reminder_at timestamptz,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,task_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,assignee_id) REFERENCES crm_staff_memberships(application_id,workspace_id,staff_id),
 CHECK (reminder_at IS NULL OR reminder_at <= due_at)
);
