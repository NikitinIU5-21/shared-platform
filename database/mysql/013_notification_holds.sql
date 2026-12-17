CREATE TABLE shared_notification_holds (
 application_id VARBINARY(256) NOT NULL,
 job_id VARBINARY(64) NOT NULL,
 hold_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 created_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,job_id,hold_id),
 FOREIGN KEY (application_id,job_id) REFERENCES shared_notification_jobs(application_id,job_id) ON DELETE RESTRICT,
 CHECK (CHAR_LENGTH(hold_id)=64 AND created_at>=0)
) ENGINE=InnoDB;
