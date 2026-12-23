-- Unnumbered module schema; integrate into consumer migration sequence before deployment.
CREATE TABLE calendar_resources (
 application_id VARCHAR(128) COLLATE "C" NOT NULL,
 workspace_id VARCHAR(128) COLLATE "C" NOT NULL,
 id VARCHAR(128) COLLATE "C" NOT NULL,
 name VARCHAR(128) NOT NULL,
 availability_configured BOOLEAN NOT NULL DEFAULT FALSE,
 PRIMARY KEY(application_id,workspace_id,id)
);
CREATE TABLE calendar_availability (
 application_id VARCHAR(128) COLLATE "C" NOT NULL,
 workspace_id VARCHAR(128) COLLATE "C" NOT NULL,
 resource_id VARCHAR(128) COLLATE "C" NOT NULL,
 starts_at TIMESTAMPTZ NOT NULL,
 ends_at TIMESTAMPTZ NOT NULL,
 PRIMARY KEY(application_id,workspace_id,resource_id,starts_at,ends_at),
 FOREIGN KEY(application_id,workspace_id,resource_id) REFERENCES calendar_resources(application_id,workspace_id,id),
 CHECK(starts_at < ends_at)
);
CREATE TABLE calendar_bookings (
 application_id VARCHAR(128) COLLATE "C" NOT NULL,
 workspace_id VARCHAR(128) COLLATE "C" NOT NULL,
 id VARCHAR(128) COLLATE "C" NOT NULL,
 resource_id VARCHAR(128) COLLATE "C" NOT NULL,
 contact_id VARCHAR(128) COLLATE "C",
 starts_at TIMESTAMPTZ NOT NULL,
 ends_at TIMESTAMPTZ NOT NULL,
 status VARCHAR(16) NOT NULL,
 revision INTEGER NOT NULL,
 PRIMARY KEY(application_id,workspace_id,id),
 FOREIGN KEY(application_id,workspace_id,resource_id) REFERENCES calendar_resources(application_id,workspace_id,id),
 CHECK(starts_at < ends_at),
 CHECK(status IN ('active','cancelled')),
 CHECK(revision >= 1)
);
CREATE INDEX calendar_booking_conflicts ON calendar_bookings(application_id,workspace_id,resource_id,status,starts_at,ends_at);
-- All booking inserts and availability changes must lock the scoped resource row
-- with SELECT ... FOR UPDATE before checking availability and conflicts.
-- MySQL connections must use UTC and transactional InnoDB tables.
