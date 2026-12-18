# Backup Control Recovery Executor — Contract v1

Status: contract and deterministic execution-manifest preparation only. No database writes, worker startup, storage deletion, production restore or Dell deployment are implemented in this stage.

## Purpose

The reconstruction planner (PR #124) classifies authenticated snapshot metadata into restorable catalog/hold/audit records and quarantined delivery, passport and retention work. This document defines the next boundary: how a future executor may apply that plan safely.

The current implementation in `control-recovery-executor-contract.js` validates operator approval, binds it to the exact plan digest and source snapshot digest, requires a different isolated target environment, and emits an immutable operation manifest. It deliberately returns `executionSupported=false`.

## Public functions

- `createBackupControlRecoveryExecutionContract({authorize, verifyApproval})`: creates the preparation service.
- `prepare({plan, approval, actor, target, now})`: validates the planner output, checks target isolation, binds the approval to the plan/source/target, calls authorization and signature verification, then emits a deterministic ordered operation manifest.
- `assertBackupControlRecoveryExecutionRequest(request)`: validates the safety envelope immediately before any future adapter accepts it.

The approval must contain an opaque `approvalId`, `operatorRef`, exact `planDigest`, exact `sourceDigest`, exact `targetEnvironment`, `approvedAt` and `expiresAt`. Signature verification is delegated to a trusted verifier; a boolean field inside the approval object is never trusted.

## Future PostgreSQL adapter requirements

A real executor is a separate implementation and must not be added by simply toggling `executionSupported`.

1. Re-validate approval signature, expiry, actor authorization, source digest, plan digest and target identity immediately before opening the transaction.
2. Connect only to an explicitly isolated staging database. The source database is read-only.
3. Start one SERIALIZABLE transaction; acquire an application/environment maintenance lock and a stable advisory lock. Hold the lock through all metadata writes and receipt creation.
4. Require the exact schema version and required migrations. Refuse newer or unsupported schema versions.
5. Verify each manifest byte sequence against object ID and size, open it with the expected key purpose, and verify key/provider registry ownership before inserting catalog rows. Never reconstruct a catalog row from metadata alone.
6. For every primary key: insert if absent; if present, compare every immutable field. Exact match is idempotent; any mismatch aborts the whole transaction.
7. Audit rows are append-only. Insert missing events before inserting their hold rows; an existing event ID with different content aborts.
8. Preserve all active holds. Never release, reactivate, weaken or delete an existing hold during recovery. If snapshot and target histories conflict, abort and require manual reconciliation.
9. Insert eligible catalog records only. Quarantined reserved/pinned/incomplete rows remain outside the live catalog.
10. Restore capture schedule configuration only as disabled; clear active backup IDs, leases and lease deadlines. If the snapshot has no schedule, disable any target schedule rather than leaving it runnable.
11. Do not insert runnable delivery jobs, passport jobs or retention intents. Do not resume object deletion, external notifications, timers, schedulers or workers.
12. Write a unique recovery receipt keyed by application, target environment and snapshot ID, containing source digest, plan digest, approval ID, outcome and counts. Same snapshot+same digest returns the prior receipt; same snapshot+different digest is a hard conflict.
13. Before commit, verify row counts, canonical row digests, disabled schedule state, hold invariants and absence of runnable work. Any failure rolls back every metadata write and the receipt.
14. After commit, keep the target isolated. A fresh recovery drill and operator acceptance are required. Promotion to production is a separate change with separate approval and rollback plan.

## Operation order

1. Verify source lineage and approval binding.
2. Resolve and verify manifests and key/provider references.
3. Acquire target transaction and maintenance lock.
4. Compare existing catalog rows; insert only missing exact rows.
5. Compare/append immutable audit rows.
6. Insert missing holds while preserving stronger existing holds.
7. Disable schedule and clear leases.
8. Verify target invariants and write idempotency receipt.
9. Commit; otherwise roll back all writes.

## Explicit non-goals

- No live restore/import implementation in this stage.
- No connection to Dell, REG.RU or production databases.
- No restoration of delivery/passport workers or retention deletion.
- No automatic promotion from staging to production.
- No claim that a historical recovery drill proves current recoverability.

## Acceptance criteria for this contract stage

- Approval cannot be reused for a different plan, source digest or target environment.
- Expired, unsigned, unauthorized or production-targeted requests are rejected.
- The emitted manifest never contains an operation to resume workers, delete source objects or promote production.
- The preparation module has no database client and cannot perform writes.
- Tests cover digest binding, isolation, authorization, signature verification and fail-closed safety checks.
