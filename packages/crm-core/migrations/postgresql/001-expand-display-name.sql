-- Capacity expansion only. Does not encrypt existing rows.
-- Run under maintenance controls before enabling protected storage.
ALTER TABLE crm_contacts ALTER COLUMN display_name TYPE varchar(8192);
