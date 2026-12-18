-- Immutable control-audit evidence and transactionally enforced preservation holds.
ALTER TABLE shared_backup_control_audit ADD COLUMN IF NOT EXISTS subject_id varchar(64) COLLATE "C"
  CHECK(subject_id IS NULL OR subject_id ~ '^[a-f0-9]{64}$');

CREATE OR REPLACE FUNCTION shared_backup_reject_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'backup control audit is append-only' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS shared_backup_control_audit_no_change ON shared_backup_control_audit;
CREATE TRIGGER shared_backup_control_audit_no_change
  BEFORE UPDATE OR DELETE ON shared_backup_control_audit
  FOR EACH ROW EXECUTE FUNCTION shared_backup_reject_audit_mutation();
DROP TRIGGER IF EXISTS shared_backup_control_audit_no_truncate ON shared_backup_control_audit;
CREATE TRIGGER shared_backup_control_audit_no_truncate
  BEFORE TRUNCATE ON shared_backup_control_audit
  FOR EACH STATEMENT EXECUTE FUNCTION shared_backup_reject_audit_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON shared_backup_control_audit FROM PUBLIC;

CREATE OR REPLACE FUNCTION shared_backup_guard_hold_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_state text;
BEGIN
  SELECT state INTO parent_state FROM shared_backup_catalog
   WHERE application_id=NEW.application_id AND environment=NEW.environment AND backup_id=NEW.backup_id
   FOR UPDATE;
  IF parent_state IS DISTINCT FROM 'recorded' THEN
    RAISE EXCEPTION 'only recorded backups can have preservation holds' USING ERRCODE='55000';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.active IS DISTINCT FROM true OR EXISTS(
      SELECT 1 FROM shared_backup_retention
       WHERE application_id=NEW.application_id AND environment=NEW.environment
         AND backup_id=NEW.backup_id AND started_at IS NOT NULL
    ) OR NOT EXISTS(
      SELECT 1 FROM shared_backup_control_audit
       WHERE application_id=NEW.application_id AND environment=NEW.environment
         AND event_type='hold-created' AND subject_id=NEW.hold_id
    ) THEN
      RAISE EXCEPTION 'preservation hold creation requires an audited, not-yet-retained backup' USING ERRCODE='55000';
    END IF;
  ELSE
    IF OLD.application_id IS DISTINCT FROM NEW.application_id
      OR OLD.environment IS DISTINCT FROM NEW.environment
      OR OLD.backup_id IS DISTINCT FROM NEW.backup_id
      OR OLD.hold_id IS DISTINCT FROM NEW.hold_id
      OR OLD.reason_code IS DISTINCT FROM NEW.reason_code
      OR OLD.created_at IS DISTINCT FROM NEW.created_at
      OR OLD.active IS DISTINCT FROM true OR NEW.active IS DISTINCT FROM false
      OR NOT EXISTS(
        SELECT 1 FROM shared_backup_control_audit
         WHERE application_id=OLD.application_id AND environment=OLD.environment
           AND event_type='hold-released' AND subject_id=OLD.hold_id
      ) THEN
      RAISE EXCEPTION 'preservation hold updates require an audited release transition' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS shared_backup_preservation_holds_guard ON shared_backup_preservation_holds;
CREATE TRIGGER shared_backup_preservation_holds_guard
  BEFORE INSERT OR UPDATE ON shared_backup_preservation_holds
  FOR EACH ROW EXECUTE FUNCTION shared_backup_guard_hold_mutation();
CREATE OR REPLACE FUNCTION shared_backup_reject_hold_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'preservation holds are historical and cannot be deleted' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS shared_backup_preservation_holds_no_delete ON shared_backup_preservation_holds;
CREATE TRIGGER shared_backup_preservation_holds_no_delete
  BEFORE DELETE ON shared_backup_preservation_holds
  FOR EACH ROW EXECUTE FUNCTION shared_backup_reject_hold_delete();

CREATE OR REPLACE FUNCTION shared_backup_guard_retention_start()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_state text;
BEGIN
  SELECT state INTO parent_state FROM shared_backup_catalog
   WHERE application_id=NEW.application_id AND environment=NEW.environment AND backup_id=NEW.backup_id
   FOR UPDATE;
  IF parent_state IS DISTINCT FROM 'recorded' OR EXISTS(
    SELECT 1 FROM shared_backup_preservation_holds
     WHERE application_id=NEW.application_id AND environment=NEW.environment
       AND backup_id=NEW.backup_id AND active=true
  ) THEN
    RAISE EXCEPTION 'retention blocked by missing backup or active preservation hold' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS shared_backup_retention_hold_guard ON shared_backup_retention;
CREATE TRIGGER shared_backup_retention_hold_guard
  BEFORE INSERT OR UPDATE OF started_at ON shared_backup_retention
  FOR EACH ROW EXECUTE FUNCTION shared_backup_guard_retention_start();
