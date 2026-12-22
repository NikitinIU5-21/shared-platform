CREATE TABLE IF NOT EXISTS crm_contact_points (
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 point_id varchar(128) COLLATE "C" NOT NULL,
 kind varchar(16) NOT NULL CHECK (kind IN ('email','phone','telegram','max','other','displayName')),
 envelope jsonb NOT NULL,
 verification_state varchar(16) NOT NULL DEFAULT 'unverified' CHECK (verification_state IN ('unverified','verified')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY(application_id,workspace_id,point_id),
 FOREIGN KEY(application_id,workspace_id,contact_id) REFERENCES crm_contacts(application_id,workspace_id,contact_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS crm_contact_points_contact_idx ON crm_contact_points(application_id,workspace_id,contact_id);
