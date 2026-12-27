-- Shared maintenance barrier scope registry (PostgreSQL).
-- Provision one row for each application/workspace before enabling protected writes.
-- Never delete or replace a scope row while writers may use it.
CREATE TABLE IF NOT EXISTS shared_maintenance_scope (
 application_id VARCHAR(128) NOT NULL,
 workspace_id VARCHAR(128) NOT NULL,
 PRIMARY KEY (application_id, workspace_id)
);
