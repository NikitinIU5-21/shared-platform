CREATE TABLE IF NOT EXISTS crm_activities (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 activity_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 kind varchar(16) NOT NULL CHECK (kind IN ('call','meeting','message','note')),
 envelope jsonb NOT NULL,
 occurred_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,activity_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id)
);
