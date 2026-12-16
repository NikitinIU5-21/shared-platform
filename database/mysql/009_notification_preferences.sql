CREATE TABLE shared_notification_preferences (
 application_id VARBINARY(256) NOT NULL,
 owner_digest VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 preference_key VARBINARY(32) NOT NULL,
 enabled TINYINT NOT NULL,
 PRIMARY KEY (application_id,owner_digest,preference_key),
 CHECK (CHAR_LENGTH(owner_digest)=64),
 CHECK (preference_key IN ('channel:email','channel:phone','channel:telegram','channel:max','channel:webpush','kind:reminder','kind:system')),
 CHECK (enabled IN (0,1))
) ENGINE=InnoDB;
