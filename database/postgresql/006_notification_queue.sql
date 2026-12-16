CREATE TABLE shared_notification_jobs (
 application_id varchar(256) COLLATE "C" NOT NULL,
 job_id varchar(64) COLLATE "C" NOT NULL,
 idempotency_digest varchar(64) COLLATE "C" NOT NULL,
 channel varchar(16) COLLATE "C" NOT NULL CHECK (channel IN ('email','phone','telegram','max','webpush')),
 kind varchar(32) COLLATE "C" NOT NULL CHECK (kind IN ('password_changed','reminder','system')),
 rate_key varchar(64) COLLATE "C" NOT NULL,
 min_interval_ms integer NOT NULL CHECK (min_interval_ms BETWEEN 0 AND 60000),
 payload_envelope jsonb NOT NULL,
 status varchar(16) COLLATE "C" NOT NULL CHECK (status IN ('queued','processing','retry','sent','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
 max_attempts integer NOT NULL CHECK (max_attempts BETWEEN 1 AND 10),
 available_at_ms bigint NOT NULL CHECK (available_at_ms >= 0),
 lease_token varchar(64) COLLATE "C",
 lease_until_ms bigint,
 last_error_code varchar(64) COLLATE "C",
 created_at_ms bigint NOT NULL CHECK (created_at_ms >= 0),
 updated_at_ms bigint NOT NULL CHECK (updated_at_ms >= 0),
 sent_at_ms bigint,
 PRIMARY KEY (application_id,job_id),
 UNIQUE (application_id,idempotency_digest),
 CHECK (attempts <= max_attempts),
 CHECK ((status='processing' AND lease_token IS NOT NULL AND lease_until_ms IS NOT NULL) OR (status<>'processing' AND lease_token IS NULL AND lease_until_ms IS NULL)),
 CHECK ((status='sent' AND sent_at_ms IS NOT NULL) OR (status<>'sent' AND sent_at_ms IS NULL))
);
CREATE INDEX shared_notification_jobs_claim ON shared_notification_jobs(application_id,status,available_at_ms,created_at_ms);
CREATE INDEX shared_notification_jobs_lease ON shared_notification_jobs(application_id,status,lease_until_ms);
CREATE TABLE shared_notification_rate_limits (
 application_id varchar(256) COLLATE "C" NOT NULL,
 rate_key varchar(64) COLLATE "C" NOT NULL,
 next_allowed_at_ms bigint NOT NULL CHECK (next_allowed_at_ms >= 0),
 PRIMARY KEY (application_id,rate_key)
);
