CREATE TABLE IF NOT EXISTS crm_pipelines (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 title varchar(200) NOT NULL,
 active boolean NOT NULL,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(application_id,workspace_id,pipeline_id)
);
CREATE TABLE IF NOT EXISTS crm_pipeline_stages (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 title varchar(200) NOT NULL,
 position integer NOT NULL CHECK (position>=0),
 outcome varchar(8) NOT NULL CHECK (outcome IN ('open','won','lost')),
 active boolean NOT NULL,
 PRIMARY KEY(application_id,workspace_id,pipeline_id,stage_id),
 FOREIGN KEY(application_id,workspace_id,pipeline_id) REFERENCES crm_pipelines(application_id,workspace_id,pipeline_id)
);
CREATE TABLE IF NOT EXISTS crm_deals (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 deal_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 contact_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 updated_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,deal_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id),
 FOREIGN KEY(application_id,workspace_id,pipeline_id,stage_id) REFERENCES crm_pipeline_stages(application_id,workspace_id,pipeline_id,stage_id)
);
