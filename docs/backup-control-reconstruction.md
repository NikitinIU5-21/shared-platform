# Backup Control Reconstruction

Status: implementation step 1 — deterministic, non-mutating reconstruction planner. No database writes are performed.

## Contract

`createBackupControlReconstructionPlanner({codec, authorize, verifyLineage})` accepts an authenticated-encryption snapshot reference, exact application/environment scope, target schema version and actor. It opens the snapshot through the canonical v2 codec, checks schema compatibility, requires authorization and delegates chain validation to a trusted lineage verifier.

The output is a plan only: `executionSupported=false` and `requiresManualApproval=true`. The module has no database adapter and cannot write to PostgreSQL.

## Restore classification

- Catalog: only fully recorded rows with complete pin metadata and fully verified result evidence are eligible for catalog reconstruction. Reserved and pinned rows are quarantined.
- Holds: historical holds are preserved only when their lifecycle is internally consistent. Exactly one prior `hold-created` event is required; active holds must have no release event, while inactive holds require exactly one release event ordered after creation. Contradictory or duplicate transitions abort planning.
- Audit: immutable audit rows are preserved exactly as authenticated snapshot metadata.
- Capture schedule: configuration is retained, but restored as disabled and without a next-run timestamp.
- Recovery drills: outcomes remain historical; they are explicitly returned with `restoreVerified=false` and `eligibility=unknown`.

## Quarantine rules

- Delivery and passport jobs are not restored as runnable jobs. Their identifiers are reported for manual reconciliation.
- Retention intents are never reinserted by this planner. A prior unfinished deletion is reported as quarantined; no object deletion is resumed.
- No worker, scheduler, receiver or external storage operation is started.

## Required before an executor exists

1. A separate transactional PostgreSQL reconstruction adapter with a per-application maintenance fence.
2. Idempotent insert/conflict comparison for immutable audit and hold rows; conflicting IDs must abort.
3. Catalog restoration must verify each manifest reference and key identifier against the target application's trusted key/provider registry.
4. Existing active holds must never be weakened; conflicting hold history aborts reconstruction.
5. Delivery, passport and retention workers remain gated until explicit operator approval and a fresh recovery drill.
6. Restore into an isolated database first, compare row counts/digests, then perform application acceptance checks.

This stage deliberately does not implement a live importer or touch Dell, REG.RU, production databases or secrets.


## Snapshot completeness note

Snapshot v2 now carries the catalog pin reference, byte size, key identifier, eligible targets, and the complete verified target result metadata required to reconstruct the catalog row. Manifest/chunk bytes are not embedded in this control snapshot. Before any future executor writes the catalog, it must verify the referenced manifest and key/provider mapping against the target environment; the planner does not perform that external verification.
