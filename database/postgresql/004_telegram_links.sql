CREATE TABLE shared_telegram_attempts (
 application_id varchar(256) COLLATE "C" NOT NULL,
 bot_id varchar(16) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 attempt_id varchar(64) COLLATE "C" NOT NULL,
 session_digest varchar(64) COLLATE "C" NOT NULL,
 issued_at BIGINT NOT NULL,
 expires_at BIGINT NOT NULL,
 window_started_at BIGINT NOT NULL,
 issue_count INT NOT NULL CHECK (issue_count BETWEEN 1 AND 5),
 attempts_left INT NOT NULL CHECK (attempts_left BETWEEN 0 AND 5),
 chat_digest varchar(64) COLLATE "C",
 chat_envelope jsonb,
 code_digest varchar(64) COLLATE "C",
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE (application_id,bot_id,attempt_id),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE,
 CHECK (issued_at >= window_started_at AND window_started_at >= 0 AND expires_at=issued_at+600),
 CHECK ((chat_digest IS NULL AND chat_envelope IS NULL AND code_digest IS NULL) OR (chat_digest IS NOT NULL AND chat_envelope IS NOT NULL AND code_digest IS NOT NULL))
);
CREATE TABLE shared_telegram_bindings (
 application_id varchar(256) COLLATE "C" NOT NULL,
 bot_id varchar(16) COLLATE "C" NOT NULL,
 subject_id varchar(256) COLLATE "C" NOT NULL,
 attempt_id varchar(64) COLLATE "C" NOT NULL,
 chat_digest varchar(64) COLLATE "C" NOT NULL,
 chat_envelope jsonb NOT NULL,
 linked_at BIGINT NOT NULL,
 PRIMARY KEY (application_id,bot_id,subject_id),
 UNIQUE (application_id,bot_id,chat_digest),
 FOREIGN KEY (application_id,subject_id) REFERENCES shared_auth_accounts(application_id,subject_id) ON DELETE CASCADE
);
