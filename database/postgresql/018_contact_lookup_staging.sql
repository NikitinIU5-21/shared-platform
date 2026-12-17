CREATE TABLE shared_auth_contact_lookup_campaigns (
 application_id varchar(256) COLLATE "C" PRIMARY KEY,
 source_tag varchar(64) COLLATE "C" NOT NULL CHECK (source_tag ~ '^[a-f0-9]{64}$'),
 target_tag varchar(64) COLLATE "C" NOT NULL CHECK (target_tag ~ '^[a-f0-9]{64}$'),
 CHECK (source_tag<>target_tag)
);
CREATE TABLE shared_auth_contact_lookup_shadow (
 application_id varchar(256) COLLATE "C" NOT NULL,
 contact_id varchar(36) COLLATE "C" NOT NULL,
 channel varchar(16) COLLATE "C" NOT NULL CHECK (channel IN ('email','phone','telegram','max')),
 source_digest varchar(64) COLLATE "C" NOT NULL CHECK (source_digest ~ '^[a-f0-9]{64}$'),
 target_digest varchar(64) COLLATE "C" NOT NULL CHECK (target_digest ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(application_id,contact_id),
 UNIQUE(application_id,channel,target_digest),
 FOREIGN KEY(application_id,contact_id) REFERENCES shared_auth_contacts(application_id,contact_id) ON DELETE CASCADE,
 FOREIGN KEY(application_id) REFERENCES shared_auth_contact_lookup_campaigns(application_id) ON DELETE RESTRICT
);
