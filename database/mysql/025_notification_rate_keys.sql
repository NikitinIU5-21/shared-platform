CREATE TABLE shared_notification_rate_keys (
 application_id VARBINARY(256) PRIMARY KEY,
 active_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 CHECK(CHAR_LENGTH(active_tag)=64)
) ENGINE=InnoDB;
