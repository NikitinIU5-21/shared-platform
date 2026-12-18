# Bounded snapshot completion checkpoints (Node/PostgreSQL)

Apply migration 038 after the backup catalog and snapshot delivery jobs. This optional completion coordinator replaces the original one-shot verification for a configured app/environment. The original coordinator and PHP behavior remain unchanged.

```js
import {createPostgresCheckpointedBackupCoordinator}
  from '@nikitiniu5-21/backup-core/postgres-completion-coordinator';
import {createBackupDeliveryRunner} from '@nikitiniu5-21/backup-core/delivery-runner';

const coordinator = createPostgresCheckpointedBackupCoordinator({
  pool, router, manifestCodec, chunkCodec, authorize,
  profileId: configuredStorageProfileHash,
  batchSize: 8
});
const tick = createBackupDeliveryRunner({jobs,catalog,chunkWorker,coordinator,authorize});
await tick({applicationId,environment,actor,leaseSeconds:300,progressDelaySeconds:1});
```

The example assumes host-configured pool, immutable storage bindings, codecs, jobs and retry worker. profileId must be a trusted stable 64-character lowercase hex identifier for the exact target bindings and verification protocol (not a credential). Never silently reuse a profile ID after changing storage namespaces, keys, or the validation protocol. A mismatched checkpoint fails closed; maintain the original binding or capture a new backup with a new ID. Do not edit checkpoints to skip reads.

## Progress and fencing

- The pinned authenticated manifest is opened on each invocation. All intended targets must be present in the pin. The migration stores one compact cursor per snapshot: exact manifest ID, profile, ordered target names, chunk count, completed target count and next chunk ordinal. It does not store plaintext or remote credentials.
- Each invocation verifies at most batchSize logical objects (1–64, default 8). Data readbacks are checked for exact size, SHA-256, AES-GCM authentication with the original scope/stream/index and plaintext size. The worker zeroes temporary plaintext after validation. The manifest is published and read back only after every chunk at that target passed; even a zero-chunk snapshot must publish the manifest to each target.
- The coordinator processes targets in manifest/catalog order. A successful contiguous prefix is saved even if a later object in the same batch fails. Progress returns the completed targets and next chunk cursor; pending retries use the normal retry delay. A crash before committing can repeat at most the uncommitted batch; after commit the next tick resumes at the stored position. The updated delivery runner passes the active lease token and uses the short progress delay for an exact-manifest progress result.
- Each checkpoint write locks the delivery-job SQL row, checks the exact active lease and manifest, then compares the stored cursor with the starting cursor before advancing. Remote I/O is outside the SQL transaction. Lost leases or concurrent stale updates cannot advance the cursor. A lost lease cannot revoke a remote immutable write already in flight; exact replay is safe. Configure host deadlines comfortably inside the lease duration.
- The final immutable catalog result is recorded in the same short lease-fenced SQL transaction, only when every target's manifest was verified. The delivery runner then settles the job. A crash after catalog recording but before settlement needs no new scan. Keep checkpoints as historical metadata with their catalog entries; a future approved cleanup policy may address old checkpoint rows.

This is historical, incremental proof of delivery, not a simultaneous full-storage scan or a successful restore. A previously verified object can become unavailable if a backend fails, an administrator changes storage, or immutability is violated. Use qualified immutable storage with stable target bindings, independent credentials, no unauthorized writers/deletion, and the same verification profile throughout each snapshot. Recovery still reauthenticates every object and runs separate application acceptance checks. For deployments that require a single fresh scan, retain the original one-shot coordinator or perform a separate recovery drill. Never silently mix completion coordinators for a scope. Retention continues to require completed data delivery, independent recovery evidence and holds.

Authorization: backup_snapshot_complete (scope and each target), backup_snapshot_checkpoint (scope), existing backup_catalog_read / backup_catalog_record and backup router actions. Only trusted host workers receive active leases and checkpoint access. Host timers and storage deadlines remain deployment tasks.

CI exercises real PostgreSQL checkpoint persistence with authenticated synthetic objects, interrupted lease, expired stale worker during read, corruption, per-target manifest ordering, and the existing runner. It does not deploy live infrastructure or qualify a real remote backend.
