-- Capacity expansion only. Does not encrypt existing rows.
-- Run under maintenance controls before enabling protected storage.
ALTER TABLE crm_contacts MODIFY COLUMN display_name varchar(8192) CHARACTER SET utf8mb4 NOT NULL;
