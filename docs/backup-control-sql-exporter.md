# Backup Control Catalog SQL Exporter

Status: experimental PostgreSQL runtime and metadata-source adapters; synthetic unit tests only. Not production-qualified.

This document freezes the boundary between the live SQL control plane and the encrypted canonical snapshot codec. It is intentionally storage-adapter neutral: the library must not assume Dell, REG.RU, a hostname, a single database server or a central control service.

## Responsibility

The exporter produces one complete, bounded, read-only, point-in-time control-catalog payload for exactly one `applicationId` and `environment`. It validates the source view and hands the normalized payload to `createBackupControlSnapshotCodec().seal()`. It does not publish ciphertext, advance a chain head or reconstruct a database.

Proposed public API:

```js
createPostgresBackupControlExporter({
  pool,
  codec,
  authorize,
  withMaintenanceBarrier,
  schemaRegistry,
  targetRegistry: { readSnapshot({applicationId,environment,actor}) },
  holdsReader,
  auditReader
})

exporter.export({
  applicationId,
  environment,
  snapshotId,
  generation,
  previousDigest,
  createdAt,
  actor
})
```

All dependencies are injected. `targetRegistry.readSnapshot({applicationId, environment, actor})` must return `{revision, targets}` from trusted server-side configuration, not from caller input or backup rows. The revision and sorted target roster are re-read before sealing and must remain identical. Every catalog, passport and retention target must belong to this exact registry snapshot. `maxSqlBytes` (default 16 MiB, hard maximum 64 MiB) bounds the aggregate byte size of returned SQL rows and supplemental reader rows; the row-count cap remains independent. This is a result-payload budget, not a PostgreSQL disk-I/O quota. `pool` supplies a dedicated PostgreSQL client for a read-only, repeatable-read transaction with a stable snapshot; `withMaintenanceBarrier` supplies a trusted, scope-specific barrier that excludes conflicting control-plane mutations for the complete export; `authorize` is checked before entry, after barrier acquisition, and before returning; `schemaRegistry` pins the exact supported schema version and migration set. A callback returning a boolean without actually holding the barrier for the callback lifetime is not a valid barrier implementation.

## Required capture protocol

1. Validate scope, snapshot ID, generation and predecessor digest. Reject unknown input fields.
2. Authorize the requested application/environment.
3. Acquire the application/environment maintenance barrier. The barrier must fence capture schedule changes, backup catalog writes, delivery and passport job enqueue/settlement, retention/retirement mutations, recovery-drill evidence, holds and relevant audit writes.
4. Open a read-only repeatable-read transaction and pin the supported schema/migration version.
5. Read every required table using deterministic ordering and bounded page/row limits. Do not use an unbounded `SELECT *`.
6. Validate row counts, field types, identifiers, timestamps, enum states, target rosters, foreign keys, manifest identity and cross-table invariants.
7. Convert operational rows to the codec's canonical v1 input. Active leases are represented as pending; lease tokens, owners and transient worker state are never exported.
8. Verify the source schema version did not change and all required collections were completely read. A row/page limit, missing table, unknown enum, unsupported schema, broken reference, or failed consistency check aborts the whole export.
9. Re-authorize, verify the live fence, seal the complete payload with the dedicated control-recovery cipher, verify the ciphertext digest, commit the read-only transaction, re-authorize and recheck the fence. Release the barrier before returning.
10. Return only the sealed ciphertext, digest, size and safe snapshot metadata. Never return plaintext row data to the caller.

If the barrier is lost, the transaction snapshot is invalidated, a query fails, or authorization changes at any stage, abort. Do not seal, publish or return a partial snapshot. The previous complete generation remains authoritative.

## Source inventory and mapping

The exporter must be implemented against the actual migrations and runtime stores, not guessed table names. The schema audit must cover at least:

- backup catalog: reserved/pinned/recorded state, target roster, manifest identity, timestamps and result metadata;
- delivery jobs: manifest binding, pending/leased/completed/blocked state, attempts and next-attempt time;
- passport jobs: immutable passport digest, target roster, verified target checkpoints, attempts, retry time and terminal state;
- capture schedules: revision, profile, enabled flag, interval and next run; exported configuration is historical and MUST be restored disabled;
- retention intents and retirement records: every unfinished and finished intent, manifest binding, target roster and timestamps;
- recovery-drill evidence: policy identity, required checks, outcome and timestamps; outcomes are historical only;
- preservation holds: stable hold identity, backup reference, reason code, creation time and active state;
- bounded audit references: event identity/type/time and non-sensitive actor reference only;
- independent passport replica roster/version and retirement-witness roster/key identifiers, if these are persisted in the supported schema.

For each source table, the implementation PR must include a migration-to-field mapping table with exact migration filenames, source columns, nullability, normalization and destination codec fields. The exporter must fail closed if a required table or column is absent. It must not infer that a missing table means an empty collection.

## Data minimization and forbidden fields

Never export plaintext user data, passwords, contact values, API/provider credentials, bearer/session/reset tokens, encryption keys, key material, filesystem paths, raw exception text, SQL connection strings, worker lease tokens, lease owners or arbitrary application secrets.

Actor references must be stable, non-secret, bounded identifiers or null. Do not export free-form audit messages. Reject unexpected fields rather than serializing source rows wholesale.

## Completeness and safety invariants

- Every row belongs to the exact application/environment scope.
- Every referenced backup exists in the exported catalog and is not merely reserved when a child record requires a pinned/recorded parent.
- Every child manifest ID matches its parent catalog manifest ID.
- Target lists are bounded, unique and drawn from a trusted configured target registry whose revision is pinned and rechecked for the duration of export.
- Aggregate returned SQL-row bytes and supplemental reader bytes have a hard budget; exceeding it aborts the export without truncation.
- Passport verified-target checkpoints are a subset of the pinned target roster and preserve the source ordering contract required by the passport job store.
- Retention, holds and retirement state are captured consistently before any future reconstruction can be considered.
- Schedule state is captured as history, but the reconstruction layer always disables schedules.
- Recovery drills remain historical and never become fresh restore or retention evidence.
- All collections have explicit hard bounds. Exceeding any bound aborts; truncation is forbidden.
- The exporter does not certify object availability, restore eligibility, successful application recovery or retention safety.

## Test matrix required before implementation is complete

Use disposable PostgreSQL databases and synthetic rows only:

- empty valid scope and fully populated scope;
- exact row/byte bounds and one-over-bound rejection;
- missing table/column and unsupported migration version;
- duplicate IDs, broken foreign keys, mismatched manifests and unknown states;
- cross-application/environment row leakage;
- concurrent catalog/job/schedule/retention mutation blocked by the maintenance barrier;
- barrier acquisition failure, lease expiry/barrier loss and transaction failure;
- interruption between pages, query timeout and connection loss;
- authorization revoked at each checkpoint;
- schedule, hold, retirement and historical drill evidence included without unsafe promotion;
- secret/lease/owner fields excluded from output;
- canonical codec round-trip and Node/PHP compatibility vectors;
- proof that no ciphertext publication or chain-head mutation occurs inside exporter.

## Delivery sequence

1. Audit and record the exact migrations and runtime stores for the supported schema range.
2. Implement the source adapter and maintenance-barrier contract.
3. Implement bounded, deterministic SQL reads and canonical mapping.
4. Add exhaustive row/relationship validation and fail-closed behavior.
5. Add PostgreSQL concurrency/fault-injection tests using disposable databases.
6. Add Node/PHP parity vectors and update the master plan only after CI evidence is available.

The exporter is not complete until the source mapping, runtime code, tests and CI evidence exist. A design document or green codec test alone is not exporter completion.


## Verified PostgreSQL migration mapping (2026-12-19)

The migration files were inspected directly under `database/postgresql`. The original supported Backup Control Catalog schema was migration 038; this PR proposes supplemental migration 039:

| Migration | Table | Export mapping |
|---|---|---|
| 029 | `shared_backup_catalog` | `backup_id`, `state`, JSON `targets`, `pin.reference.objectId` as `manifestId`, timestamps |
| 031 | `shared_backup_retry_spool` | Deliberately excluded from the canonical v1 snapshot: it contains encrypted retry payload bytes, chunk/object details and active lease tokens. Retry work is reconstructed from immutable catalog/object evidence, not replayed verbatim. |
| 032 | `shared_backup_delivery_jobs` | `backup_id`, `manifest_id`, `state`, `attempts`, `next_attempt_at`; `leased` is normalized to `pending`; lease token/expiry omitted |
| 033 | `shared_backup_capture_schedules` | `revision`, `profile_id`, `enabled`, `interval_seconds`, `next_run_at`; active backup and lease state omitted |
| 034 | `shared_backup_retention` | `backup_id`, `manifest_id`, `targets`, `started_at`, `finished_at` |
| 035 | `shared_backup_health`, `shared_backup_alerts` | Operational health and alert delivery history are not canonical recovery state; intentionally excluded |
| 036 | `shared_backup_recovery_drills` | `backup_id`, `drill_id`, `manifest_id`, `policy_id`, `required_checks`, `state`, start/finish times; results are not promoted to current proof |
| 037 | `shared_backup_passport_jobs` | `backup_id`, `manifest_id`, `passport_digest`, `targets`, `verified_targets`, `state`, attempt counters and retry time; `leased` normalized to `pending`; passport bytes and lease credentials omitted |
| 039 | `shared_backup_preservation_holds`, `shared_backup_control_audit` | Explicit bounded metadata-only sources; holds do not yet enforce retention, and audit writer policy is not implemented. |
| 038 | `shared_backup_completion_checkpoints` | Deliberately excluded from snapshot payload: checkpoint cursors are transient progress, not independent evidence. Recovery re-verifies immutable objects and creates fresh checkpoints. |

The PostgreSQL exporter accepts schema versions 38 (host-supplied complete supplemental readers) and 39 (built-in readers). It issues explicit, scope-filtered, ordered queries with a hard row cap; a potentially truncated result aborts. It uses a read-only repeatable-read transaction while a trusted injected maintenance barrier is held.

### Deliberate schema gaps and compatibility

- Migrations 029–038 do **not** create a backup preservation-holds table or a backup-specific append-only audit table. The exporter therefore requires explicit transaction-bound `holdsReader` and `auditReader` adapters. These must prove complete scope coverage and return an empty array only when the source has been checked and is genuinely empty. Missing sources must throw; they must never silently become empty.
- The MySQL migration directory currently contains Backup migrations only through 033. It does not yet contain PostgreSQL-equivalent migrations 034–038. This implementation is PostgreSQL-only and must not advertise MySQL parity until those migrations and integration tests exist.
- Migration 030 is an index-only migration; it does not change the snapshot data shape.
- Migration 031 retry spool rows are not copied because their payload includes operational ciphertext and lease metadata. The independent snapshot stores enough immutable object and job identity to reconcile delivery safely.
- Health/alerts and completion cursors are intentionally omitted. They can be rebuilt or re-evaluated and must not be mistaken for independent restore evidence.

The runtime implementation and tests are the first PostgreSQL implementation slice, not production qualification. The built-in adapters below are implemented; an exact trusted schema registry, disposable PostgreSQL concurrency/failure tests, and host writer/retention integration remain required before use.


## Iteration: adapters and hardening (2026-12-19)

```js
import {createPostgresBackupControlExporter}
  from '@nikitiniu5-21/backup-core/postgres-control-exporter';
import {createPostgresControlMaintenanceBarrier,readPostgresPreservationHolds,readPostgresControlAudit}
  from '@nikitiniu5-21/backup-core/postgres-control-adapters';

const exporter = createPostgresBackupControlExporter({
  pool, codec, authorize, schemaRegistry,
  withMaintenanceBarrier: createPostgresControlMaintenanceBarrier({pool}),
  targetRegistry,
  holdsReader: readPostgresPreservationHolds,
  auditReader: readPostgresControlAudit
});
```

- Built-in readers target migration 039, use explicit columns, exact scope and limit-plus-one rejection. Missing tables and mismatched scope fail closed.
- The supplied barrier uses a **separate connection**, transaction-level `SHARE MODE NOWAIT` table locks and live checks of all lock relations via `pg_locks`. It blocks SQL writes to the listed tables across **all scopes**, not just the requested scope. The pool must support two concurrent clients on the same database/schema with a trusted fixed search path. Do not silently substitute an advisory lock that existing writers ignore.
- The barrier is deliberately conservative; it cannot fence external storage writes, external application side effects, unknown tables, or security-definer code that bypasses these assumptions. It must not be used as evidence of full host maintenance readiness.
- Catalog SQL projects only manifest reference/target/result metadata rather than pulling the encrypted manifest bytes. Exact row caps are accepted; a limit-plus-one result is rejected. An overall SQL byte budget and registry-based target validation remain open.
- Passport verification checkpoints retain original roster order and must match its prefix. Snapshot v1 is still draft; this changes canonical encoding for previously unordered passport rosters. Earlier draft snapshots may be rejected. No snapshot produced here can be resumed directly without reconstruction and fresh verification.
- Migration 039 defines metadata sources only. It does **not** make holds enforce retention or implement append-only audit writer authorization. Do not apply it to a live database yet.
- Synthetic unit tests cover scope leakage, exact/overflow limits, missing sources, authorization revocation, maintenance lock failure/loss, and codec validation. Disposable PostgreSQL integration applies migrations 029, 031–039, verifies encrypted export/open and proves concurrent catalog writes are fenced. The test passed in GitHub Actions run #306 on head `ebf2c5b728c60477d852d09a48cf87aafcbc371a`; all five CI jobs passed. Node/PHP codec vectors and retention/audit enforcement remain unverified. Target-registry validation and aggregate SQL result-byte budget are implemented in the follow-up slice; CI evidence is pending.


## Iteration: real PostgreSQL integration test

`interop/postgres-backup-control-exporter.test.mjs` runs in the existing disposable PostgreSQL CI job. It applies migrations 029, 031–039 with synthetic-only rows, exports and opens a complete encrypted control snapshot, verifies the Audit and Preservation Holds readers, and proves a concurrent catalog writer is rejected while the SHARE maintenance fence is held. The test uses an ephemeral in-memory AES-GCM key and unique synthetic application scope; it does not publish ciphertext or mutate chain heads. The database-integration job passed on PR head `ebf2c5b728c60477d852d09a48cf87aafcbc371a` in GitHub Actions run #306. This qualifies the adapter against a disposable PostgreSQL database and synthetic rows only; it does not qualify production use.

**Backup Control SQL Exporter — fault-injection verification (2026-12-19):** GitHub Actions run [50441141390](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441141390) passed on `d067d7187bc357d15f6baad679d629396e63d5c4`. Synthetic unit tests cover SQL read failure, failed COMMIT and failed ROLLBACK, including client release/discard and rejection of failed exports. These tests use mocked SQL connections; real connection-loss behavior and Node/PHP parity remain unqualified. PR #122 remains draft; no production deployment.

**Disposable PostgreSQL fault tests (2026-12-19):** CI runs [50441328630](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441328630) and [50441397874](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441397874) passed. The integration test closes the test-owned exporter client and independently rolls back the barrier transaction; both cases reject export before sealing, and subsequent writer/fence acquisition succeeds. This is not a physical network partition test or production qualification. Node/PHP parity remains open.


### PHP control snapshot interoperability (2026-12-19)

Experimental PHP v1 wire validators, canonical encode/decode, seal/open and SHA-256 scope checks are implemented. Synthetic adapter CI passed in run 50443027841. The experimental OpenSSL AES-256-GCM adapter matches the disposable Node fixture (12-byte random IV, 16-byte tag, ciphertext; canonical scope AAD). Dedicated key provisioning remains caller-owned. Bidirectional encrypted interoperability tests now exercise all seven collections and schedule; all five CI jobs passed in run 50443459813. No production qualification, live restore, host deployment or retention/audit enforcement is implied.
