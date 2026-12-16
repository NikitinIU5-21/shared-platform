CREATE TABLE shared_auth_accounts (
  application_id VARBINARY(256) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  login VARBINARY(64) NULL,
  display_name VARCHAR(160) NULL,
  password_hash VARCHAR(255) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, subject_id),
  UNIQUE KEY shared_auth_accounts_login (application_id, login),
  KEY shared_auth_accounts_status (application_id, status),
  CHECK (OCTET_LENGTH(application_id) BETWEEN 1 AND 256),
  CHECK (OCTET_LENGTH(subject_id) BETWEEN 1 AND 256),
  CHECK (login IS NULL OR (OCTET_LENGTH(login) BETWEEN 3 AND 64 AND login = LOWER(login))),
  CHECK (status IN ('pending','active','disabled')),
  CHECK (password_hash IS NULL OR OCTET_LENGTH(password_hash) BETWEEN 1 AND 255),
  CHECK (created_at >= 0 AND updated_at >= created_at)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_profiles (
  application_id VARBINARY(256) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  schema_version INT NOT NULL,
  profile_envelope JSON NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, subject_id),
  CONSTRAINT shared_auth_profiles_account FOREIGN KEY (application_id, subject_id)
    REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (schema_version BETWEEN 1 AND 1000),
  CHECK (updated_at >= 0)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_contacts (
  application_id VARBINARY(256) NOT NULL,
  contact_id VARBINARY(36) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  channel VARCHAR(16) NOT NULL,
  lookup_digest VARBINARY(64) NOT NULL,
  contact_envelope JSON NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, contact_id),
  UNIQUE KEY shared_auth_contacts_lookup (application_id, channel, lookup_digest),
  KEY shared_auth_contacts_owner (application_id, subject_id, channel, is_primary),
  KEY shared_auth_contacts_verified (application_id, channel, lookup_digest, verified_at),
  CONSTRAINT shared_auth_contacts_account FOREIGN KEY (application_id, subject_id)
    REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (channel IN ('email','phone','telegram','max')),
  CHECK (OCTET_LENGTH(lookup_digest) = 64),
  CHECK (verified_at IS NULL OR verified_at >= created_at),
  CHECK (created_at >= 0 AND updated_at >= created_at)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_external_identities (
  application_id VARBINARY(256) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  provider_subject VARBINARY(256) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, provider, provider_subject),
  UNIQUE KEY shared_auth_external_owner_provider (application_id, subject_id, provider),
  KEY shared_auth_external_owner (application_id, subject_id),
  CONSTRAINT shared_auth_external_account FOREIGN KEY (application_id, subject_id)
    REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (provider IN ('yandex','vk','google','apple')),
  CHECK (OCTET_LENGTH(provider_subject) BETWEEN 1 AND 256),
  CHECK (created_at >= 0)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_password_resets (
  application_id VARBINARY(256) NOT NULL,
  digest VARBINARY(64) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (application_id, digest),
  UNIQUE KEY shared_auth_password_resets_subject (application_id, subject_id),
  KEY shared_auth_password_resets_expiry (application_id, expires_at),
  CONSTRAINT shared_auth_password_resets_account FOREIGN KEY (application_id, subject_id)
    REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (OCTET_LENGTH(digest) = 64),
  CHECK (created_at >= 0 AND expires_at > created_at AND expires_at - created_at <= 3600)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_invitations (
  application_id VARBINARY(256) NOT NULL,
  digest VARBINARY(64) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT NULL,
  PRIMARY KEY (application_id, digest),
  KEY shared_auth_invitations_expiry (application_id, expires_at, consumed_at),
  CHECK (OCTET_LENGTH(digest) = 64),
  CHECK (created_at >= 0 AND expires_at > created_at),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at)
) ENGINE=InnoDB;

CREATE TABLE shared_auth_consents (
  application_id VARBINARY(256) NOT NULL,
  subject_id VARBINARY(256) NOT NULL,
  purpose VARBINARY(64) NOT NULL,
  document_version VARBINARY(64) NOT NULL,
  accepted_at BIGINT NOT NULL,
  withdrawn_at BIGINT NULL,
  PRIMARY KEY (application_id, subject_id, purpose, document_version),
  KEY shared_auth_consents_owner (application_id, subject_id, purpose),
  CONSTRAINT shared_auth_consents_account FOREIGN KEY (application_id, subject_id)
    REFERENCES shared_auth_accounts(application_id, subject_id) ON DELETE CASCADE,
  CHECK (OCTET_LENGTH(purpose) BETWEEN 1 AND 64),
  CHECK (OCTET_LENGTH(document_version) BETWEEN 1 AND 64),
  CHECK (accepted_at >= 0 AND (withdrawn_at IS NULL OR withdrawn_at >= accepted_at))
) ENGINE=InnoDB;
