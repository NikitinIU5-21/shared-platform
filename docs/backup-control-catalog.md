# Independent Backup Control Catalog (design contract)

Status: design specification for the implementation-only Backup Core phase. No live deployment is implied.

## Purpose

The per-application SQL database is the mutable control plane for backup capture, delivery, retention and recovery evidence. Losing it must not make independently stored encrypted backup data undiscoverable or cause an unsafe replay of old work.

This component is distinct from:
- the immutable encrypted data chunks;
- the authenticated recovery passport, which locates a historical manifest;
- the retirement witness, which provides independent negative eligibility evidence;
- the ordinary SQL catalog, which is the live operational state.

The independent control catalog is a versioned, encrypted, immutable recovery snapshot of the minimum metadata required to reconstruct a safe control plane after loss of the primary database.

## Snapshot format and scope

Each snapshot is bound to exactly one application and environment and contains:
- format/version and schema compatibility identifiers;
- snapshot ID, monotonically increasing generation, creation time, previous snapshot digest and current snapshot digest;
- source application/environment identifiers and immutable storage-profile IDs;
- backup catalog rows: backup ID, state, authenticated manifest reference/digest, target IDs and creation/update timestamps;
- delivery and passport job summaries/checkpoints, with lease tokens and transient worker ownership removed;
- capture schedule configuration and profile revision, with schedules always restored disabled;
- retention policy identifiers, retention intent rows and all unfinished/finished retirement records;
- recovery-drill policy and historical outcomes, explicitly marked historical and requiring fresh verification before they can authorize retention;
- independent passport replica roster/version and retirement-witness roster/key identifiers (identifiers only, never key material);
- bounded operator audit events needed to explain state transitions and recovery decisions.

Never include plaintext user data, backup keys, bearer tokens, provider credentials, local filesystem paths, raw exception text, active lease tokens, or arbitrary application secrets. The snapshot itself is encrypted and authenticated with a dedicated control-recovery key distinct from data-encryption and retirement-witness keys. Node and PHP must share a versioned codec and cross-language test vectors.

A snapshot is a complete consistent point-in-time image for one scope, not a stream of unrelated row exports. Capture it under a trusted maintenance barrier that excludes conflicting catalog mutations, retention, schedule changes, delivery settlement and passport queue changes. Use database-consistent snapshot semantics and a pinned schema version. If the barrier or transaction snapshot is lost, abort; never publish a partial snapshot as complete.

## Publication and chain rules

1. Build the canonical bounded payload from a consistent database snapshot.
2. Validate every row, scope, foreign-key relationship, state transition and count before encoding.
3. Encrypt/authenticate the payload and bind app, environment, format, generation, snapshot ID and predecessor digest as authenticated context.
4. Publish identical ciphertext bytes to a fixed trusted roster of independent immutable stores using conditional create and exact read-back verification.
5. Advance the independently stored chain head only after every required replica has verified the same ciphertext. A partial publication remains an incomplete candidate and must not replace the previous head.
6. Retain prior complete generations according to a separately approved control-snapshot retention policy. Never overwrite or silently reseal an existing snapshot ID.

A recovery reader discovers chain heads from independent stores, verifies the full authenticated chain and rejects forks, conflicting ciphertext, generation rollback, missing required replicas, malformed scope or unknown schema versions. It must not choose the newest timestamp or highest generation from one untrusted replica without chain verification.

## Safe reconstruction semantics

Reconstruction is not a byte-for-byte replay of operational state. It creates a new isolated recovery database and classifies every record before activation.

- **Catalog reserved/pinned:** restore as incomplete/quarantined. Never treat as delivered; do not resume encryption with a new payload under the old backup ID.
- **Catalog recorded:** re-open the authenticated manifest, validate scope and profile, then re-read and authenticate the referenced chunks from independent targets. Only verified objects can be marked historically present; this is still not application restore verification.
- **Delivery/passport jobs:** discard leases and worker ownership. Rebuild as non-runnable reconciliation candidates. Requeue only after immutable object identity, retirement state, target bindings and idempotency are checked.
- **Capture schedules:** restore disabled. An operator must revalidate source/target profile and explicitly enable with a new revision.
- **Retention:** restore all retirement intents and holds before any writer is enabled. Any unfinished or ambiguous deletion intent excludes that backup from recovery selection. Never infer absence of a retirement record from an incomplete snapshot.
- **Recovery drills:** retain as historical audit only. All evidence is stale after control-plane reconstruction until a new isolated drill passes under the current policy.
- **Retirement witnesses:** independently query the exact fixed roster and verify coverage/fence. The control snapshot cannot replace independent witness evidence.
- **Unknown or inconsistent state:** quarantine and fail closed. No automatic deletion, schedule activation, delivery replay or product cutover.

The reconstruction API must emit a signed/append-only recovery report containing snapshot chain identity, row counts, rejected/quarantined records, replica verification results, restored schema version and explicit operator decisions. It must not enable retention or capture as a side effect.

## Required library surface

Planned Node and PHP APIs (names provisional until implementation):

- `createBackupControlSnapshot({database,codec,stores,authorize,withMaintenanceBarrier})`
- `createBackupControlSnapshotReader({stores,codec,authorize})`
- `createBackupControlCatalogRecovery({snapshotReader,databaseMigrations,validators,authorize})`
- `snapshot({applicationId,environment,actor})`
- `listSnapshots({applicationId,environment,after,limit,actor})`
- `inspectSnapshot({applicationId,environment,snapshotId,actor})`
- `reconstruct({applicationId,environment,snapshotId,actor,destination})`

All storage adapters are injected contracts. The library must not hardcode Dell, REG.RU, S3, SFTP, a hostname or a central service. A caller supplies the approved fixed replica roster. Authorization is mandatory at scope and per target.

## Implementation milestones

1. Freeze the canonical schema and state classification for migrations 029–038.
2. Define Node/PHP canonical encoding, encryption context, size bounds and cross-language vectors.
3. Implement a read-only consistent exporter and exhaustive row-count/relationship validation.
4. Implement immutable multi-replica publication, chain-head advancement and conflict handling.
5. Implement discovery, chain verification, pagination and fork/rollback detection.
6. Implement isolated reconstruction with safe state downgrades and quarantine report.
7. Add PostgreSQL/MySQL synthetic integration tests for concurrent mutations, barrier loss, partial writes, missing/corrupt replicas, forked chains, schema mismatch and interrupted reconstruction.
8. Add an operator recovery runbook and compatibility/migration policy.

## Explicit non-goals in this phase

No live Dell installation, public endpoint, real S3/SFTP account, TLS tunnel, production secrets, real user data, live retention, automated failover or production cutover. Synthetic stores and disposable databases are sufficient to complete and test the software contract.