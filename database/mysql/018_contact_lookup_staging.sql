CREATE TABLE shared_auth_contact_lookup_campaigns (
 application_id VARBINARY(256) PRIMARY KEY,
 source_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 target_tag VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 CHECK (CHAR_LENGTH(source_tag)=64 AND CHAR_LENGTH(target_tag)=64 AND source_tag<>target_tag)
) ENGINE=InnoDB;
CREATE TABLE shared_auth_contact_lookup_shadow (
 application_id VARBINARY(256) NOT NULL,
 contact_id VARBINARY(36) NOT NULL,
 channel VARCHAR(16) NOT NULL,
 source_digest VARBINARY(64) NOT NULL,
 target_digest VARBINARY(64) NOT NULL,
 PRIMARY KEY(application_id,contact_id),
 UNIQUE KEY shared_auth_contact_shadow_lookup(application_id,channel,target_digest),
 FOREIGN KEY(application_id,contact_id) REFERENCES shared_auth_contacts(application_id,contact_id) ON DELETE CASCADE,
 FOREIGN KEY(application_id) REFERENCES shared_auth_contact_lookup_campaigns(application_id) ON DELETE RESTRICT,
 CHECK (channel IN ('email','phone','telegram','max') AND OCTET_LENGTH(source_digest)=64 AND OCTET_LENGTH(target_digest)=64)
) ENGINE=InnoDB;
