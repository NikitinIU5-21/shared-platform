CREATE TABLE shared_notification_holds (
 application_id varchar(256) COLLATE "C" NOT NULL,
 job_id varchar(64) COLLATE "C" NOT NULL,
 hold_id varchar(64) COLLATE "C" NOT NULL CHECK (hold_id ~ '^[a-f0-9]{64}$'),
 created_at bigint NOT NULL CHECK (created_at>=0),
 PRIMARY KEY (application_id,job_id,hold_id),
 FOREIGN KEY (application_id,job_id) REFERENCES shared_notification_jobs(application_id,job_id) ON DELETE RESTRICT
);
