CREATE TABLE shared_notification_rate_keys (
 application_id varchar(256) COLLATE "C" PRIMARY KEY,
 active_tag varchar(64) COLLATE "C" NOT NULL CHECK(active_tag ~ '^[a-f0-9]{64}$')
);
