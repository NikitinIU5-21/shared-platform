-- Recovery drill evidence is append-only, with exactly one allowed terminal transition.
-- Identity, scope, policy, manifest and start time cannot be rewritten after insertion.
CREATE OR REPLACE FUNCTION shared_backup_guard_recovery_drill()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR TG_OP='TRUNCATE' THEN
    RAISE EXCEPTION 'backup recovery drill history is append-only' USING ERRCODE='55000';
  END IF;

  IF TG_OP='INSERT' THEN
    IF NEW.state IS DISTINCT FROM 'running'
      OR NEW.results IS NOT NULL
      OR NEW.finished_at IS NOT NULL
      OR NEW.started_at > clock_timestamp() THEN
      RAISE EXCEPTION 'recovery drill must begin as a current running attempt' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.state IS DISTINCT FROM 'running'
    OR NEW.state NOT IN ('passed','failed')
    OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.environment IS DISTINCT FROM OLD.environment
    OR NEW.backup_id IS DISTINCT FROM OLD.backup_id
    OR NEW.drill_id IS DISTINCT FROM OLD.drill_id
    OR NEW.manifest_id IS DISTINCT FROM OLD.manifest_id
    OR NEW.policy_id IS DISTINCT FROM OLD.policy_id
    OR NEW.required_checks IS DISTINCT FROM OLD.required_checks
    OR NEW.started_at IS DISTINCT FROM OLD.started_at
    OR NEW.results IS NULL
    OR NEW.finished_at IS NULL
    OR NEW.finished_at < NEW.started_at
    OR NEW.finished_at > clock_timestamp() THEN
    RAISE EXCEPTION 'recovery drill permits one immutable terminal transition only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shared_backup_recovery_drills_guard ON shared_backup_recovery_drills;
CREATE TRIGGER shared_backup_recovery_drills_guard
  BEFORE INSERT OR UPDATE OR DELETE ON shared_backup_recovery_drills
  FOR EACH ROW EXECUTE FUNCTION shared_backup_guard_recovery_drill();

CREATE OR REPLACE FUNCTION shared_backup_reject_recovery_drill_truncate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'backup recovery drill history cannot be truncated' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS shared_backup_recovery_drills_no_truncate ON shared_backup_recovery_drills;
CREATE TRIGGER shared_backup_recovery_drills_no_truncate
  BEFORE TRUNCATE ON shared_backup_recovery_drills
  FOR EACH STATEMENT EXECUTE FUNCTION shared_backup_reject_recovery_drill_truncate();

REVOKE DELETE, TRUNCATE ON shared_backup_recovery_drills FROM PUBLIC;
