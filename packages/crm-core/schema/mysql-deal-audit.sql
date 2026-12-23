CREATE TABLE IF NOT EXISTS crm_deal_audit (
 application_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 workspace_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 deal_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 pipeline_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 actor_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 previous_stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin,
 stage_id varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 action varchar(16) NOT NULL CHECK (action IN ('deal.create','deal.move')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at datetime(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,deal_id,revision),
 FOREIGN KEY(application_id,workspace_id,deal_id) REFERENCES crm_deals(application_id,workspace_id,deal_id),
 CHECK ((action='deal.create' AND previous_stage_id IS NULL AND revision=1) OR (action='deal.move' AND previous_stage_id IS NOT NULL AND revision>1))
);
