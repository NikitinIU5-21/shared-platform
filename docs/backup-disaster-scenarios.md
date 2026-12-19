# Synthetic disaster scenarios — phase 1

The test suite composes the actual certificate, retention adapter and preservation guard with in-memory dependencies. No external storage, database or physical deletion is used.

| Fault | Expected outcome |
|---|---|
| Evidence database unavailable | Block |
| Active preservation hold | Hold |
| Eligibility denied | Block |
| Certificate expired | Block |
| Signature corrupted | Block |
| Certificate missing | Block |
| Healthy control | Simulated deletion |

The fixture records decisions in an in-memory audit array; this is not durable PostgreSQL audit evidence. The simulated deletion increments a counter only. These tests do not establish transactional concurrency, retirement witness correctness or disaster recovery readiness.

Next phases: real isolated CI database concurrency, replica loss, manifest corruption, encryption-key loss, interrupted restore and retry, durable audit and retirement witness integration.

## Phase 2 — restore faults
The existing real restore composition fixture now also corrupts the stored manifest, withdraws the data key, and retries after restoring dependencies. It asserts empty staging after failures and exact recovered bytes on retry. Primary replica outage and guard interruption are already exercised by this fixture. This is not a process-kill or live database recovery test.

## Phase 3 — PostgreSQL concurrency
Tests exercise recovery versus retention exclusion, duplicate recovery denial, interruption retry and retired backup denial. Durable disaster audit remains pending.

## Phase 4 — durable audit adapter
Use createPostgresBackupDisasterAudit with migration 040 and an authorized pool. Supply a stable attempt ID for retries of the same event, a new ID for a new attempt. Only fixed outcome codes and opaque identifiers are stored. Duplicate events are verified, not overwritten. This adapter is not yet wired into recovery or retention orchestration; database outages prevent recording and require caller retry. Unit tests use a fake pool.

## Phase 5 — PostgreSQL audit integration
The isolated retention integration fixture exercises concurrent duplicate inserts, actor conflict, distinct outcomes and attempts, and reads persisted rows. Automatic orchestration remains pending. Audit rows are append-only and retained in the disposable CI database.

## Phase 6 — audited recovery wrapper
The optional createAuditedBackupRecovery wrapper records started before invoking restore, rejects duplicate attempt starts, records failed or staged, and never claims verified recovery. A failed final audit requires reconciliation of the attempt and any staged files before retrying with a new attempt ID. The wrapper does not automatically clean successfully staged files or integrate retention; those remain caller responsibilities. No atomic transaction spans filesystem and audit database.

## Phase 7 — retention audit hook
Optional recordAudit on createPostgresBackupRetention records a selected apply candidate before the preservation guard and records completed, blocked or failed. Supply a unique attemptId for each reconciled apply attempt. Preview, idle and busy without a selected candidate are not logged. Use a separate audit pool with available connections while the retention lock is held. A final audit failure does not roll back physical deletion or the durable retirement ledger. Reconcile before retry. Recovery and retention must use distinct attempt IDs. Integration tests remain pending.
