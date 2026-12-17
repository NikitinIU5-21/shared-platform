ALTER TABLE shared_auth_deletion_requests ADD CONSTRAINT shared_auth_deletion_request_key UNIQUE(application_id,subject_id,request_id);
CREATE TABLE shared_auth_deletion_progress (
 application_id varchar(256) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 request_id varchar(64) COLLATE "C" NOT NULL,
 plan_hash varchar(64) COLLATE "C" NOT NULL CHECK (plan_hash ~ '^[a-f0-9]{64}$'),
 step_count integer NOT NULL CHECK (step_count BETWEEN 1 AND 32),
 step_index integer NOT NULL DEFAULT 0 CHECK (step_index>=0 AND step_index<=step_count),
 lease_token varchar(64) COLLATE "C" CHECK (lease_token ~ '^[a-f0-9]{64}$'),
 lease_until bigint NOT NULL DEFAULT 0 CHECK (lease_until>=0),
 retry_after bigint NOT NULL DEFAULT 0 CHECK (retry_after>=0),
 attempts bigint NOT NULL DEFAULT 0 CHECK (attempts>=0),
 PRIMARY KEY (application_id,subject_id),
 FOREIGN KEY (application_id,subject_id,request_id) REFERENCES shared_auth_deletion_requests(application_id,subject_id,request_id) ON DELETE CASCADE,
 CHECK ((lease_token IS NULL AND lease_until=0) OR (lease_token IS NOT NULL AND lease_until>0 AND step_index<step_count))
);
