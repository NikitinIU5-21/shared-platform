CREATE TABLE IF NOT EXISTS crm_pipeline_audit (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 pipeline_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 action varchar(24) NOT NULL CHECK (action IN ('pipeline.create','pipeline.update')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,pipeline_id,revision),
 FOREIGN KEY(application_id,workspace_id,pipeline_id) REFERENCES crm_pipelines(application_id,workspace_id,pipeline_id)
);
