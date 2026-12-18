-- Metadata-only supplemental snapshot sources. Host authorization and
-- retention enforcement must be implemented before enabling hold mutations.
CREATE TABLE shared_backup_preservation_holds (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 backup_id varchar(64) COLLATE "C" NOT NULL CHECK(backup_id ~ '^[a-f0-9]{64}$'),
 hold_id varchar(64) COLLATE "C" NOT NULL CHECK(hold_id ~ '^[a-f0-9]{64}$'),
 reason_code varchar(96) COLLATE "C" NOT NULL CHECK(reason_code ~ '^[!-~]+$'),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(application_id,environment,hold_id),
 FOREIGN KEY(application_id,environment,backup_id) REFERENCES shared_backup_catalog(application_id,environment,backup_id)
);
CREATE TABLE shared_backup_control_audit (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 event_id varchar(64) COLLATE "C" NOT NULL CHECK(event_id ~ '^[a-f0-9]{64}$'),
 event_type varchar(96) COLLATE "C" NOT NULL CHECK(event_type ~ '^[!-~]+$'),
 occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 actor_ref varchar(64) COLLATE "C" CHECK(actor_ref ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(application_id,environment,event_id)
);
