CREATE TABLE shared_bot_lookup_rotations (
 application_id VARBINARY(256) NOT NULL,
 channel VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 bot_id VARBINARY(16) NOT NULL,
 source_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 target_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 state VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 phase VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 cursor_subject VARBINARY(256) NOT NULL DEFAULT '',
 total BIGINT NOT NULL,
 moved BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(application_id,channel,bot_id),
 CHECK(channel IN ('telegram','max') AND state IN ('running','done') AND phase IN ('bindings','attempts','complete')),
 CHECK(source_tag<>target_tag AND total>=0 AND moved>=0 AND moved<=total),
 CHECK(state<>'done' OR (phase='complete' AND moved=total))
) ENGINE=InnoDB;
