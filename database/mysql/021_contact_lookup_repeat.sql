ALTER TABLE shared_auth_contact_lookup_campaigns ADD COLUMN require_key_tag BOOLEAN NOT NULL DEFAULT FALSE, ADD CONSTRAINT shared_contact_require_key_tag CHECK (require_key_tag IN (0,1));
