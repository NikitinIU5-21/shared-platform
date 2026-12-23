-- Unnumbered module schema; integrate into consumer migration sequence before deployment.
CREATE TABLE calendar_resources (
 application_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 name VARCHAR(128) NOT NULL,
 availability_configured BOOLEAN NOT NULL DEFAULT FALSE,
 PRIMARY KEY(application_id,workspace_id,id)
) ENGINE=InnoDB;
CREATE TABLE calendar_availability (
 application_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 resource_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 starts_at DATETIME(3) NOT NULL,
 ends_at DATETIME(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,resource_id,starts_at,ends_at),
 FOREIGN KEY(application_id,workspace_id,resource_id) REFERENCES calendar_resources(application_id,workspace_id,id),
 CHECK(starts_at < ends_at)
) ENGINE=InnoDB;
CREATE TABLE calendar_bookings (
 application_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 resource_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
 contact_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin,
 starts_at DATETIME(3) NOT NULL,
 ends_at DATETIME(3) NOT NULL,
 status VARCHAR(16) NOT NULL,
 revision INTEGER NOT NULL,
 PRIMARY KEY(application_id,workspace_id,id),
 FOREIGN KEY(application_id,workspace_id,resource_id) REFERENCES calendar_resources(application_id,workspace_id,id),
 CHECK(starts_at < ends_at),
 CHECK(status IN ('active','cancelled')),
 CHECK(revision >= 1)
) ENGINE=InnoDB;
CREATE INDEX calendar_booking_conflicts ON calendar_bookings(application_id,workspace_id,resource_id,status,starts_at,ends_at);
-- All booking inserts and availability changes must lock the scoped resource row
-- with SELECT ... FOR UPDATE before checking availability and conflicts.
-- MySQL connections must use UTC and transactional InnoDB tables.
