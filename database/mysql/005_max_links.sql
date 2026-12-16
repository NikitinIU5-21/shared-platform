CREATE TABLE shared_max_attempts (
 application_id VARBINARY(256) NOT NULL,
 bot_id VARBINARY(16) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 attempt_id VARBINARY(64) NOT NULL,
 session_digest VARBINARY(64) NOT NULL,
 issued_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL,
 window_started_at BIGINT NOT NULL,
 issue_count INT NOT NULL CHECK (issue_count BETWEEN 1 AND 5),
 attempts_left INT NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
 user_digest VARBINARY(64),
 user_envelope JSON,
 code_digest VARBINARY(64),
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE KEY shared_max_attempts_id (application_id,bot_id,attempt_id),
 CONSTRAINT shared_max_attempts_account FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (issued_at >= window_started_at AND window_started_at >= 0 AND expires_at=issued_at+600),
 CHECK ((user_digest IS NULL AND user_envelope IS NULL AND code_digest IS NULL) OR (user_digest IS NOT NULL AND user_envelope IS NOT NULL AND code_digest IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE shared_max_bindings (
 application_id VARBINARY(256) NOT NULL,
 bot_id VARBINARY(16) NOT NULL,
 subject_id VARBINARY(256) NOT NULL,
 attempt_id VARBINARY(64) NOT NULL,
 user_digest VARBINARY(64) NOT NULL,
 user_envelope JSON NOT NULL,
 linked_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE KEY shared_max_bindings_user (application_id,bot_id,user_digest),
 CONSTRAINT shared_max_bindings_account FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE
) ENGINE=InnoDB;
