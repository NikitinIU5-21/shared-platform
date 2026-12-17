CREATE INDEX shared_backup_catalog_history_idx ON shared_backup_catalog(application_id,environment,created_at DESC,backup_id DESC);
CREATE INDEX shared_backup_catalog_state_idx ON shared_backup_catalog(application_id,environment,state,created_at DESC,backup_id DESC);
