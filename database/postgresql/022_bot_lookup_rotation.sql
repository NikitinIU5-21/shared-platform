CREATE TABLE shared_bot_lookup_rotations (
 application_id varchar(256) COLLATE "C" NOT NULL,
 channel varchar(16) COLLATE "C" NOT NULL CHECK(channel IN ('telegram','max')),
 bot_id varchar(16) COLLATE "C" NOT NULL,
 source_tag varchar(64) COLLATE "C" NOT NULL,
 target_tag varchar(64) COLLATE "C" NOT NULL,
 state varchar(8) NOT NULL CHECK(state IN ('running','done')),
 phase varchar(8) NOT NULL CHECK(phase IN ('bindings','attempts','complete')),
 cursor_subject varchar(256) COLLATE "C" NOT NULL DEFAULT '',
 total bigint NOT NULL CHECK(total>=0),
 moved bigint NOT NULL DEFAULT 0 CHECK(moved>=0 AND moved<=total),
 PRIMARY KEY(application_id,channel,bot_id),
 CHECK(source_tag<>target_tag),
 CHECK(state<>'done' OR (phase='complete' AND moved=total))
);
