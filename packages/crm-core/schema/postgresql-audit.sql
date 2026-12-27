CREATE TABLE IF NOT EXISTS crm_contact_audit (
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 application_id varchar(128) COLLATE "C" NOT NULL,
 workspace_id varchar(128) COLLATE "C" NOT NULL,
 contact_id varchar(128) COLLATE "C" NOT NULL,
 actor_id varchar(128) COLLATE "C" NOT NULL,
 action varchar(32) NOT NULL CHECK(action IN ('contact.create','contact.update','contact.archive','contact.restore')),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(application_id,workspace_id,contact_id,revision)
);
