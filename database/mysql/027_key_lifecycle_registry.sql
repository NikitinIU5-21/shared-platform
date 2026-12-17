CREATE TABLE shared_key_lifecycle_registry (
 application_id VARBINARY(256) NOT NULL,
 environment VARBINARY(128) NOT NULL,
 purpose VARBINARY(128) NOT NULL,
 revision BIGINT NOT NULL DEFAULT 0,
 registry JSON NOT NULL,
 PRIMARY KEY(application_id,environment,purpose),
 CHECK(revision BETWEEN 0 AND 9007199254740991)
) ENGINE=InnoDB;
