CREATE TABLE shared_notification_owner_rotations (
 application_id varchar(256) COLLATE "C" PRIMARY KEY,
 source_tag varchar(64) COLLATE "C" NOT NULL,
 target_tag varchar(64) COLLATE "C" NOT NULL,
 state varchar(8) NOT NULL CHECK(state IN ('staging','running','done')),
 jobs bigint NOT NULL DEFAULT 0, owned_jobs bigint NOT NULL DEFAULT 0, prefs bigint NOT NULL DEFAULT 0,
 moved_jobs bigint NOT NULL DEFAULT 0, moved_prefs bigint NOT NULL DEFAULT 0,
 CHECK(source_tag<>target_tag AND jobs>=owned_jobs AND owned_jobs>=moved_jobs AND moved_jobs>=0 AND prefs>=moved_prefs AND moved_prefs>=0)
);
CREATE TABLE shared_notification_owner_rotation_map (
 application_id varchar(256) COLLATE "C" NOT NULL REFERENCES shared_notification_owner_rotations(application_id) ON DELETE RESTRICT,
 source_digest varchar(64) COLLATE "C" NOT NULL,
 target_digest varchar(64) COLLATE "C" NOT NULL,
 PRIMARY KEY(application_id,source_digest), UNIQUE(application_id,target_digest), CHECK(source_digest<>target_digest)
);
