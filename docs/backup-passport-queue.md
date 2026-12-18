# Durable recovery passport delivery queue (Node/PostgreSQL)

Apply migration 037 after the backup catalog, data delivery jobs and retention ledger. Passport delivery remains separate from data delivery and from restore verification.

```js
import {createPostgresPassportJobs} from '@nikitiniu5-21/backup-core/postgres-passport-jobs';
import {createPassportDeliveryRunner} from '@nikitiniu5-21/backup-core/passport-delivery-runner';
import {createPostgresBackupRecoveryGuard} from '@nikitiniu5-21/backup-core/postgres-recovery-guard';

const jobs = createPostgresPassportJobs({pool,catalog,passport,authorize});
const tick = createPassportDeliveryRunner({
  jobs, distributor, authorize,
  withRecoveryGuard: createPostgresBackupRecoveryGuard({pool,authorize})
});
// Host timer, fixed trusted per-app passport storage roster:
await jobs.enqueueNext({applicationId,environment,actor,targets:['local','offsite'],mode:'new',maxAttempts:10});
await tick({applicationId,environment,actor,leaseSeconds:300,retryDelaySeconds:60});
```

The example requires trusted configured catalog, recovery codec, distributor and storage adapters. Use independently protected recovery keys and scoped private immutable stores; the SQL table contains only ciphertext and bounded metadata, never plaintext recovery keys. A separate local/remote passport copy is still needed for loss of the control database. Use a session-affine PostgreSQL pool with spare connections for callbacks; the enqueue transaction and publication guard share the retention lock. Host timer and network deadlines are required. No central service.

## Queue and recovery after interruption

- enqueue accepts a completed, fully verified data delivery with its authentic recorded catalog manifest and no retirement entry. The configured ordered replica targets, retry budget, original scoped encrypted passport and SHA-256 digest are pinned once within the transaction. Concurrent or repeated enqueue cannot replace them. The backup ID and manifest stay immutable.
- mode='new' is for a trusted never-published passport only. For a manually published historical passport use mode='adopt' with the exact original passportBytes; it is authenticated against the catalog and pinned without resealing. Before enabling automatic enqueueNext, adopt all existing manually published passports under a host maintenance fence (resolve any conflict rather than picking a new ciphertext). Do not reconstruct a lost queue for already published IDs by blindly resealing; recover the original bytes from trusted replicas.
- enqueueNext reconciles one completed data job with no passport job, excluding known retirement entries. Calling it from the host timer closes the process-crash gap between data completion and queue insertion; it requires explicit mode='new'. Multiple callers may see busy; retry on the next host tick. Use fixed trusted configuration, not client parameters.
- One worker tick claims one target from one backup, authenticates the pinned bytes against the scope, gets a time-bounded lease and holds the PostgreSQL retention/recovery guard during publication. It reuses the existing distributor's exact immutable put/readback protocol. Completion checkpoints are ordered; verified targets are not repeatedly sent during normal retries. A crash after publication and before settlement replays the same bytes. Lease loss prevents stale settlement, not an already in-flight immutable write.
- Per-target default retry limit is 10 (1–100); expired claims count toward it. A failure delays the same target, and an exhausted job becomes blocked, including a crashed final lease (swept a bounded one per claim). Explicit authorized requeue of a blocked unretired job resets only the current target's attempt budget, preserving ciphertext, successful checkpoints and cumulative attempt count. Investigate configuration, authorization, conflicts and corruption before requeue. No automatic reseal or destructive conflict repair.
- jobs.read and jobs.list return metadata, not passport bytes or lease tokens. list supports state (pending/leased/completed/blocked), a backup-ID cursor and at most 100 results per page. Monitor blocked/pending jobs and age independently; a retired job is excluded from further claims and its historical row is preserved. No retry loop or monitoring daemon starts automatically.

The verified-target checkpoints establish historic successful publication, not that every replica remains currently available. Re-read independent stores during recovery as required. Job completion is not a successful application restore. For deployments requiring every passport replica before retirement, include jobs.isComplete({applicationId,environment,backupId,manifestId,actor}) in the trusted canExpire gate alongside holds, dependencies and independent recovery evidence. Keep permanent retirement markers and do not remove SQL/passport history without a separate approved retention design.

Authorize backup_passport_job_enqueue, backup_passport_job_reconcile, backup_passport_job_claim, backup_passport_job_active, backup_passport_job_settle, backup_passport_job_read, backup_passport_job_list, backup_passport_job_requeue, and backup_passport_job_run; use the existing catalog, recovery guard, codec and distributor authorization actions. Queue settlement is a trusted host-worker function, never an exposed public endpoint.

Tests use actual PostgreSQL transactions and two disposable private filesystem passport stores, simulate an interrupted publication, lease expiry, partial delivery, exhausted retries, manual adoption and exact-byte retry. Synthetic data-delivery fixtures are separate from real dump/restore tests. Real deployment, durable external scheduling and host-specific monitoring remain to be configured.
