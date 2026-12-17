CREATE TABLE shared_notification_owner_rotations (
 application_id VARBINARY(256) PRIMARY KEY,
 source_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 target_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 state VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 jobs BIGINT NOT NULL DEFAULT 0, owned_jobs BIGINT NOT NULL DEFAULT 0, prefs BIGINT NOT NULL DEFAULT 0,
 moved_jobs BIGINT NOT NULL DEFAULT 0, moved_prefs BIGINT NOT NULL DEFAULT 0,
 CHECK(state IN ('staging','running','done') AND source_tag<>target_tag AND jobs>=owned_jobs AND owned_jobs>=moved_jobs AND moved_jobs>=0 AND prefs>=moved_prefs AND moved_prefs>=0)
) ENGINE=InnoDB;
CREATE TABLE shared_notification_owner_rotation_map (
 application_id VARBINARY(256) NOT NULL,
 source_digest VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 target_digest VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 PRIMARY KEY(application_id,source_digest), UNIQUE KEY shared_notification_owner_target(application_id,target_digest),
 FOREIGN KEY(application_id) REFERENCES shared_notification_owner_rotations(application_id) ON DELETE RESTRICT,
 CHECK(source_digest<>target_digest)
) ENGINE=InnoDB;
