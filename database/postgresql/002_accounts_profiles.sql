CREATE TABLE shared_auth_accounts (
  application_id varchar(256) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  login varchar(64) COLLATE "C",
  display_name varchar(160),
  password_hash varchar(255),
  status varchar(16) NOT NULL DEFAULT 'pending',
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (application_id, subject_id),
  UNIQUE (application_id, login),
  CHECK (length(application_id) BETWEEN 1 AND 256),
  CHECK (length(subject_id) BETWEEN 1 AND 256),
  CHECK (login IS NULL OR login ~ '^[a-z0-9._-]{3,64}$'),
  CHECK (status IN ('pending','active','disabled')),
  CHECK (password_hash IS NULL OR length(password_hash) BETWEEN 1 AND 255),
  CHECK (created_at >= 0 AND updated_at >= created_at)
);
CREATE INDEX shared_auth_accounts_status ON shared_auth_accounts (application_id, status);

CREATE TABLE shared_auth_profiles (
  application_id varchar(256) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  schema_version integer NOT NULL,
  profile_envelope jsonb NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (application_id, subject_id),
  FOREIGN KEY (application_id, subject_id) REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (schema_version BETWEEN 1 AND 1000),
  CHECK (updated_at >= 0),
  CHECK (jsonb_typeof(profile_envelope) = 'object')
);

CREATE TABLE shared_auth_contacts (
  application_id varchar(256) COLLATE "C" NOT NULL,
  contact_id varchar(36) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  channel varchar(16) COLLATE "C" NOT NULL,
  lookup_digest varchar(64) COLLATE "C" NOT NULL,
  contact_envelope jsonb NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  verified_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  PRIMARY KEY (application_id, contact_id),
  UNIQUE (application_id, channel, lookup_digest),
  FOREIGN KEY (application_id, subject_id) REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (channel IN ('email','phone','telegram','max')),
  CHECK (lookup_digest ~ '^[0-9a-f]{64}$'),
  CHECK (jsonb_typeof(contact_envelope) = 'object'),
  CHECK (verified_at IS NULL OR verified_at >= created_at),
  CHECK (created_at >= 0 AND updated_at >= created_at)
);
CREATE INDEX shared_auth_contacts_owner ON shared_auth_contacts (application_id, subject_id, channel, is_primary);
CREATE INDEX shared_auth_contacts_lookup ON shared_auth_contacts (application_id, channel, lookup_digest, verified_at);

CREATE TABLE shared_auth_external_identities (
  application_id varchar(256) COLLATE "C" NOT NULL,
  provider varchar(32) COLLATE "C" NOT NULL,
  provider_subject varchar(256) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  PRIMARY KEY (application_id, provider, provider_subject),
  UNIQUE (application_id, subject_id, provider),
  FOREIGN KEY (application_id, subject_id) REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (provider IN ('yandex','vk','google','apple')),
  CHECK (length(provider_subject) BETWEEN 1 AND 256),
  CHECK (created_at >= 0)
);
CREATE INDEX shared_auth_external_owner ON shared_auth_external_identities (application_id, subject_id);

CREATE TABLE shared_auth_password_resets (
  application_id varchar(256) COLLATE "C" NOT NULL,
  digest varchar(64) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  PRIMARY KEY (application_id, digest),
  UNIQUE (application_id, subject_id),
  FOREIGN KEY (application_id, subject_id) REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (digest ~ '^[0-9a-f]{64}$'),
  CHECK (created_at >= 0 AND expires_at > created_at AND expires_at - created_at <= 3600)
);
CREATE INDEX shared_auth_password_resets_expiry ON shared_auth_password_resets (application_id, expires_at);

CREATE TABLE shared_auth_invitations (
  application_id varchar(256) COLLATE "C" NOT NULL,
  digest varchar(64) COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  consumed_at bigint,
  PRIMARY KEY (application_id, digest),
  CHECK (digest ~ '^[0-9a-f]{64}$'),
  CHECK (created_at >= 0 AND expires_at > created_at),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);
CREATE INDEX shared_auth_invitations_expiry ON shared_auth_invitations (application_id, expires_at, consumed_at);

CREATE TABLE shared_auth_consents (
  application_id varchar(256) COLLATE "C" NOT NULL,
  subject_id varchar(256) COLLATE "C" NOT NULL,
  purpose varchar(64) COLLATE "C" NOT NULL,
  document_version varchar(64) COLLATE "C" NOT NULL,
  accepted_at bigint NOT NULL,
  withdrawn_at bigint,
  PRIMARY KEY (application_id, subject_id, purpose, document_version),
  FOREIGN KEY (application_id, subject_id) REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (length(purpose) BETWEEN 1 AND 64),
  CHECK (length(document_version) BETWEEN 1 AND 64),
  CHECK (accepted_at >= 0 AND (withdrawn_at IS NULL OR withdrawn_at >= accepted_at))
);
CREATE INDEX shared_auth_consents_owner ON shared_auth_consents (application_id, subject_id, purpose);
