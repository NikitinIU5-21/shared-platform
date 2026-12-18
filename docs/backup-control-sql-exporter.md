# Backup Control Catalog SQL Exporter

Status: implementation contract — exporter runtime is not yet implemented.

This document freezes the boundary between the live SQL control plane and the encrypted canonical snapshot codec. It is intentionally storage-adapter neutral: the library must not assume Dell, REG.RU, a hostname, a single database server or a central control service.

## Responsibility

The exporter produces one complete, bounded, read-only, point-in-time control-catalog payload for exactly one `applicationId` and `environment`. It validates the source view and hands the normalized payload to `createBackupControlSnapshotCodec().seal()`. It does not publish ciphertext, advance a chain head or reconstruct a database.

Proposed public API:

```js
createBackupControlSqlExporter({
  database,
  codec,
  authorize,
  withMaintenanceBarrier,
  schemaRegistry
})

exporter.export({
  applicationId,
  environment,
  snapshotId,
  generation,
  previousDigest,
  actor
})
```

All dependencies are injected. `database` supplies a read-only, repeatable-read transaction with a stable snapshot; `withMaintenanceBarrier` supplies a trusted, scope-specific barrier that excludes conflicting control-plane mutations for the complete export; `authorize` is checked before entry, after barrier acquisition, and before returning; `schemaRegistry` pins the exact supported schema version and migration set. A callback returning a boolean without actually holding the barrier for the callback lifetime is not a valid barrier implementation.

## Required capture protocol

1. Validate scope, snapshot ID, generation and predecessor digest. Reject unknown input fields.
2. Authorize the requested application/environment.
3. Acquire the application/environment maintenance barrier. The barrier must fence capture schedule changes, backup catalog writes, delivery and passport job enqueue/settlement, retention/retirement mutations, recovery-drill evidence, holds and relevant audit writes.
4. Open a read-only repeatable-read transaction and pin the supported schema/migration version.
5. Read every required table using deterministic ordering and bounded page/row limits. Do not use an unbounded `SELECT *`.
6. Validate row counts, field types, identifiers, timestamps, enum states, target rosters, foreign keys, manifest identity and cross-table invariants.
7. Convert operational rows to the codec's canonical v1 input. Active leases are represented as pending; lease tokens, owners and transient worker state are never exported.
8. Verify the source schema version did not change and all required collections were completely read. A row/page limit, missing table, unknown enum, unsupported schema, broken reference, or failed consistency check aborts the whole export.
9. Commit/close the read-only transaction, release the barrier, re-authorize, then seal the complete payload with the dedicated control-recovery cipher.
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
- Target lists are bounded, unique and drawn from the trusted configured target registry.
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
