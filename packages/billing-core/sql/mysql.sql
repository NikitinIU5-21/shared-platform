-- Consumer-owned schema. Serialize mutations by locking the workspace row.
CREATE TABLE billing_scope (
 application_id VARCHAR(128) NOT NULL, workspace_id VARCHAR(128) NOT NULL,
 PRIMARY KEY(application_id,workspace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE billing_service (
 application_id VARCHAR(128) NOT NULL, workspace_id VARCHAR(128) NOT NULL,
 id VARCHAR(36) NOT NULL, name VARCHAR(128) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,id),
 FOREIGN KEY(application_id,workspace_id) REFERENCES billing_scope(application_id,workspace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE billing_price (
 application_id VARCHAR(128) NOT NULL, workspace_id VARCHAR(128) NOT NULL,
 id VARCHAR(36) NOT NULL, service_id VARCHAR(36) NOT NULL,
 amount BIGINT NOT NULL CHECK(amount BETWEEN 0 AND 9007199254740991), currency CHAR(3) NOT NULL,
 PRIMARY KEY(application_id,workspace_id,id),
 FOREIGN KEY(application_id,workspace_id,service_id) REFERENCES billing_service(application_id,workspace_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE TABLE billing_operation (
 application_id VARCHAR(128) NOT NULL, workspace_id VARCHAR(128) NOT NULL,
 sequence_no BIGINT NOT NULL CHECK(sequence_no > 0), id VARCHAR(36) NOT NULL,
 idempotency_key VARCHAR(128) NOT NULL, actor_id VARCHAR(128) NOT NULL,
 contact_id VARCHAR(128) NOT NULL, kind VARCHAR(16) NOT NULL CHECK(kind IN ('charge','payment','refund','package','lesson')),
 payload TEXT NOT NULL,
 PRIMARY KEY(application_id,workspace_id,id),
 UNIQUE(application_id,workspace_id,idempotency_key),
 UNIQUE(application_id,workspace_id,sequence_no),
 FOREIGN KEY(application_id,workspace_id) REFERENCES billing_scope(application_id,workspace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
CREATE INDEX billing_history_idx ON billing_operation(application_id,workspace_id,contact_id,sequence_no);
