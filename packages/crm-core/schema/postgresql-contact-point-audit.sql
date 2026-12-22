CREATE TABLE IF NOT EXISTS crm_contact_point_audit (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 point_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 action varchar(32) NOT NULL CHECK (action IN ('contactPoint.create','contactPoint.update','contactPoint.verify')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 occurred_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,point_id,revision)
);
