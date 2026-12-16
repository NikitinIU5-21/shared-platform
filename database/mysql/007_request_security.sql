CREATE TABLE shared_rate_limit_buckets (
 application_id VARBINARY(256) NOT NULL,
 bucket_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 window_start BIGINT UNSIGNED NOT NULL,
 hit_count INT UNSIGNED NOT NULL,
 expires_at BIGINT UNSIGNED NOT NULL,
 PRIMARY KEY (application_id,bucket_digest,window_start),
 KEY shared_rate_limit_expiry (expires_at),
 CHECK (hit_count BETWEEN 1 AND 1000001),
 CHECK (expires_at>window_start)
) ENGINE=InnoDB;
CREATE TABLE shared_audit_events (
 application_id VARBINARY(256) NOT NULL,
 event_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 occurred_at BIGINT UNSIGNED NOT NULL,
 action_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 outcome VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 event_json JSON NOT NULL,
 PRIMARY KEY (application_id,event_id),
 KEY shared_audit_events_by_time (application_id,occurred_at),
 CHECK (CHAR_LENGTH(event_id)=32),
 CHECK (outcome IN ('success','failure','denied'))
) ENGINE=InnoDB;
