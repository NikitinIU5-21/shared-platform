CREATE TABLE shared_max_attempts (
 application_id varchar(256) COLLATE "C" NOT NULL,
 bot_id varchar(16) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 attempt_id varchar(64) COLLATE "C" NOT NULL,
 session_digest varchar(64) COLLATE "C" NOT NULL,
 issued_at bigint NOT NULL,
 expires_at bigint NOT NULL,
 window_started_at bigint NOT NULL,
 issue_count integer NOT NULL CHECK (issue_count BETWEEN 1 AND 5),
 attempts_left integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
 user_digest varchar(64) COLLATE "C",
 user_envelope jsonb,
 code_digest varchar(64) COLLATE "C",
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE (application_id,bot_id,attempt_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (issued_at >= window_started_at AND window_started_at >= 0 AND expires_at=issued_at+600),
 CHECK ((user_digest IS NULL AND user_envelope IS NULL AND code_digest IS NULL) OR (user_digest IS NOT NULL AND user_envelope IS NOT NULL AND code_digest IS NOT NULL))
);
CREATE TABLE shared_max_bindings (
 application_id varchar(256) COLLATE "C" NOT NULL,
 bot_id varchar(16) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 attempt_id varchar(64) COLLATE "C" NOT NULL,
 user_digest varchar(64) COLLATE "C" NOT NULL,
 user_envelope jsonb NOT NULL,
 linked_at bigint NOT NULL,
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE (application_id,bot_id,user_digest),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE
);
