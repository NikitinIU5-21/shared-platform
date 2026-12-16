CREATE TABLE shared_notification_preferences (
 application_id varchar(256) COLLATE "C" NOT NULL,
 owner_digest varchar(64) COLLATE "C" NOT NULL CHECK (owner_digest ~ '^[a-f0-9]{64}$'),
 preference_key varchar(32) COLLATE "C" NOT NULL CHECK (preference_key IN ('channel:email','channel:phone','channel:telegram','channel:max','channel:webpush','kind:reminder','kind:system')),
 enabled boolean NOT NULL,
 PRIMARY KEY (application_id,owner_digest,preference_key)
);
