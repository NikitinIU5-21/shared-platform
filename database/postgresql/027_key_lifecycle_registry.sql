CREATE TABLE shared_key_lifecycle_registry (
 application_id varchar(256) COLLATE "C" NOT NULL,
 environment varchar(128) COLLATE "C" NOT NULL,
 purpose varchar(128) COLLATE "C" NOT NULL,
 revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991),
 registry jsonb NOT NULL CHECK(jsonb_typeof(registry)='array'),
 PRIMARY KEY(application_id,environment,purpose)
);
