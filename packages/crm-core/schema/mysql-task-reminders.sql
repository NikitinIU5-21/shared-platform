CREATE TABLE IF NOT EXISTS crm_task_reminders (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_revision bigint NOT NULL CHECK (task_revision BETWEEN 1 AND 9007199254740991),
 assignee_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 scheduled_at datetime(3) NOT NULL,
 state varchar(16) NOT NULL CHECK (state IN ('pending','queued','cancelled')),
 queued_at datetime(3),
 PRIMARY KEY(application_id,workspace_id,task_id,task_revision),
 FOREIGN KEY(application_id,workspace_id,task_id) REFERENCES crm_tasks(application_id,workspace_id,task_id),
 CHECK ((state='queued' AND queued_at IS NOT NULL) OR (state<>'queued' AND queued_at IS NULL))
);
