CREATE TABLE shared_rate_limit_buckets (
 application_id VARCHAR(256) COLLATE "C" NOT NULL,
 bucket_digest CHAR(64) COLLATE "C" NOT NULL,
 window_start BIGINT NOT NULL CHECK (window_start>=0),
 hit_count INTEGER NOT NULL CHECK (hit_count BETWEEN 1 AND 1000001),
 expires_at BIGINT NOT NULL CHECK (expires_at>window_start),
 PRIMARY KEY (application_id,bucket_digest,window_start)
);
CREATE INDEX shared_rate_limit_expiry ON shared_rate_limit_buckets(expires_at);
CREATE TABLE shared_audit_events (
 application_id VARCHAR(256) COLLATE "C" NOT NULL,
 event_id CHAR(32) COLLATE "C" NOT NULL CHECK (event_id ~ '^[a-f0-9]{32}$'),
 occurred_at BIGINT NOT NULL CHECK (occurred_at>=0),
 action_code VARCHAR(64) COLLATE "C" NOT NULL,
 outcome VARCHAR(16) COLLATE "C" NOT NULL CHECK (outcome IN ('success','failure','denied')),
 event_json JSONB NOT NULL,
 PRIMARY KEY (application_id,event_id)
);
CREATE INDEX shared_audit_events_by_time ON shared_audit_events(application_id,occurred_at);
