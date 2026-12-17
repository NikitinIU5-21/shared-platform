ALTER TABLE shared_auth_contact_lookup_campaigns ADD COLUMN active_index varchar(8) COLLATE "C" NOT NULL DEFAULT 'source' CHECK (active_index IN ('source','target'));
