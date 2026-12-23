CREATE TABLE IF NOT EXISTS crm_task_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 task_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(24) NOT NULL CHECK (action IN ('task.create','task.update','task.complete','task.cancel')),
 status varchar(16) NOT NULL CHECK (status IN ('open','completed','cancelled')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,task_id,revision),
 FOREIGN KEY(application_id,workspace_id,task_id) REFERENCES crm_tasks(application_id,workspace_id,task_id),
 CHECK ((action='task.create' AND revision=1 AND status='open') OR (revision>1 AND ((action='task.update' AND status='open') OR (action='task.complete' AND status='completed') OR (action='task.cancel' AND status='cancelled'))))
);
