CREATE TABLE IF NOT EXISTS shared_maintenance_scope (
 application_id VARCHAR(128) NOT NULL,
 workspace_id VARCHAR(128) NOT NULL,
 PRIMARY KEY (application_id, workspace_id)
);
