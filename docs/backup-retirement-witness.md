# Independent retirement witnesses (Node/PostgreSQL)

This opt-in protocol protects independent recovery after loss of the control database. A permanent authenticated marker prohibits selecting a retired/retiring backup. It does not duplicate all mutable catalog metadata.

```js
import {createBackupRetirementWitness,createIndependentBackupRecoveryGuard}
  from '@nikitiniu5-21/backup-core/retirement-witness';
import {createS3RetirementStore} from '@nikitiniu5-21/backup-core/s3-retirement-store';
import {createPostgresRetirementReplication} from '@nikitiniu5-21/backup-core/postgres-retirement-replication';

const witness = createBackupRetirementWitness({
  stores: {offsiteA, offsiteB}, key: independentWitnessKey, authorize
});
const replicate = createPostgresRetirementReplication({
  pool, witness, authorize, assertMaintenance
});
// Under a continuous host maintenance barrier, page from null to completion.
let after = null;
do {
  const page = await replicate({applicationId,environment,actor,after,limit:25});
  after = page.nextAfter;
} while (after !== null);
const withRecoveryGuard = createIndependentBackupRecoveryGuard({
  witness, authorize, withMaintenanceBarrier, assertCoverage
});
```

The two named stores are separately configured S3 retirement stores, each with a qualified independent bucket/backend, client, PutObjectCommand, GetObjectCommand and authorization. Fixed roster of 2–32 replicas; do not silently omit unavailable replicas. Use separate private immutable namespaces and credentials, qualified strong consistency, no overwrite/delete/lifecycle expiry, and TLS validation. A lookup returns null only for an exact NoSuchKey 404, never an ambiguous error. A conditional create and exact 68-byte readback are required. The SRT1 marker binds app/environment/backup ID and manifest ID with a domain-separated HMAC-SHA256. It is not secret data encryption; namespace hashes and manifest ID are metadata. Provision an independent 32-byte key securely; preserve it and the exact roster and namespace bindings independently of the primary server. Never generate a new key on retry, reuse a backup ID, rotate the witness key in place, or remove marker objects. A future key/roster migration must preserve complete historical coverage. Do not log keys or credentials.

## Rollout and historical coverage

1. Disable every retention writer throughout migration and recovery. Independently validate the immutable bucket bindings and exact missing-key semantics using test objects. Authorize backup_retirement_replicate and establish the continuous host maintenance fence.
2. Run the bounded PostgreSQL replication helper starting at null and follow every returned nextAfter through null, including unfinished and finished local retirement rows. Each call locks the scope with the same advisory lock as retention. If any replica does not verify, the page fails; repeat from the same cursor. Record proof of a full successful walk independently from the database, including scope, roster, bindings, key identity and fence. A returned page alone is not proof of total coverage. Reconcile any other historical deletion paths separately; do not certify absent or missing history.
3. Configure every retention worker with the same retirementWitness option before enabling apply, and enforce the configuration at the host. The default legacy worker without this option still only protects the SQL ledger; it must not be used in an independently recoverable deployment. The worker preserves SQL intent and then replicates the marker before any physical deletion. If publication fails, deletion pauses. A crash before any marker was written may leave local intent but cannot have removed objects under this protocol; if a surviving SQL ledger shows intent, always honor it. A partial marker permanently blocks recovery even if policy changes. Do not delete it to roll back intent.
4. Only then assertCoverage can report true for this scope. It must verify the independent coverage record, exact fixed roster, namespace/key custody, correct active writer protocol and absence of any known local retirement/other destructive action. If coverage is uncertain or the historical SQL ledger was already lost before migration, return false. Do not enable this guard merely because the buckets currently look empty.

## Guard

withMaintenanceBarrier is supplied by the responsible host and must keep all retention writers and conflicting maintenance/restore actions excluded until the callback returns, including during primary database failure. It passes an async assertion which fails if exclusivity is lost. The independent recovery guard rechecks that barrier, authorization, coverage and every witness replica before and after the restore callback and whenever assertActive is called. Any authenticated marker in any replica blocks restore. Any missing response, corrupt marker, uncertain coverage or unavailable required replica blocks restore too. Only all authoritative negative lookups can pass, and only under the trusted barrier and coverage assertions. No remote lock service or automated disaster failover is provided. Restore still independently verifies the passport and all data and application acceptance.

Authorization actions: backup_retirement_witness_record and backup_retirement_witness_inspect (target null); backup_retirement_witness_write and backup_retirement_witness_read (exact target); backup_retirement_marker_write and backup_retirement_marker_read (store scope); backup_independent_recovery_guard; backup_retirement_replicate. Scope and actor are host-trusted. Store readback during put is part of the store write action.

Tests use Node mock replicas, actual AWS SDK loopback HTTP and PostgreSQL synthetic retention workflows. No real storage or live deployment has been qualified. Replication of mutable schedules, holds, drill history and delivery/job catalog, automated coverage attestation and host maintenance implementation remain separate deployment tasks.
