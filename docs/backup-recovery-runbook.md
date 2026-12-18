# Backup recovery and acceptance runbook (block 19)

This shared-platform runbook describes a controlled recovery drill and the production decision gates. Each application needs its own approved profile, isolation boundary and authorization rules. A successful shared-platform CI run does not approve any live application cutover.

## 1. Prepare each application before an incident

Record the application/environment and release identifier, the exact source stream IDs and kinds, all target names and immutable storage bindings, the schedule, retention policy, maximum acceptable data loss (RPO), and maximum recovery duration (RTO). Define application-specific checks for restored data and behavior. Assign the owner who can approve an emergency cutover and the operator who can run isolated drills. Use separate credentials for capture, delivery, recovery and retention.

Keep independent copies of encrypted recovery passports, the retirement ledger or equivalent current eligibility evidence, and data and recovery key backups. Keep their decryption credentials independently recoverable and separated from the backups. Do not copy secrets into Git. Ensure that a lost application database and failed primary storage do not also remove the only means to locate and decrypt its backups. Verify the recovery tool and database engine versions against the intended release.

## 2. Respond to an incident

1. Identify the affected application, environment, incident start and suspected corruption window. Preserve the current data and relevant logs when possible.
2. Pause conflicting retention, capture/delivery and application writes as required. Keep healthy independent applications running. Determine whether the control database and retirement ledger are readable. Use an independent maintenance barrier and eligibility evidence if they are unavailable.
3. Choose a completed, currently eligible snapshot before the relevant incident window. Verify its encrypted passport, exact manifest reference, target mapping and required stream profile. If the newest copy is unusable, consider an older eligible copy and document the expected data loss. Never select a retiring or retired snapshot.
4. Restore to a new private staging directory using [the recovery API](backup-restore.md). Verify every chunk. Read alternate approved targets if needed. If a necessary key or object is missing, stop that attempt and select another eligible snapshot. Never silently omit a stream.
5. Create fresh isolated databases and extraction directories using the target release and compatible database client tools. Isolation must prevent restored SQL or content from reaching production services and credentials. Import database dumps, extract file and configuration archives, then provision independently stored deployment secrets and required permissions. Disable real notifications, billing, integrations, background jobs and external outbound traffic while testing.
6. Run schema and data checks, verify file counts and content, confirm expected configuration and test application sign-in (using synthetic or isolated test accounts), core read/write operation and other application-specific invariants. Test rollback and repeatability. Record actual acceptance results and elapsed time. Treat any missing required check as a failed or incomplete attempt.
7. For a live incident, choose whether to approve an isolated recovered environment for cutover. Compare the restored point with RPO and elapsed time with RTO. Obtain the application's pre-authorized operator decision. Preserve the pre-cutover environment and a tested route back; switch at the application's documented deployment boundary. Validate traffic and critical operations before enabling writes or background jobs. If acceptance fails, stop and follow the application rollback procedure. No generic library function changes live routing or overwrites an existing database.
8. Remove private staging artifacts and disposable environments through the host cleanup policy. Review outstanding alerts and queues before resuming the configured schedule. Store the recovery report, including actual loss, time, unresolved issues and corrective actions. Exclude credentials and personal data from shared reports.

## 3. Record current evidence for retention

Apply PostgreSQL migrations 036 and 041 after catalog, delivery jobs and retention. Migration 041 makes drill history append-only: an attempt must be inserted as `running`, may transition once to `passed` or `failed`, and its scope, manifest, policy, required checks and start time cannot be rewritten. Deletes and truncation are rejected. The freshness predicate also rejects future start/completion timestamps and inverted intervals. Bind an immutable policy ID (64 lowercase hexadecimal characters) to the application release/profile, expected streams, target bindings and required checks. A policy change must update the configured policy under the same maintenance barrier. Never reuse an ID for changed meaning.

```js
import {createPostgresBackupRecoveryEvidence} from '@nikitiniu5-21/backup-core/postgres-recovery-evidence';

const requiredChecks = ['stream-integrity','isolated-import','application-smoke','application-data'];
const evidence = createPostgresBackupRecoveryEvidence({
  pool, manifestCodec, authorize, applicationId, environment,
  policyId, requiredChecks, maxAgeSeconds: 604800
});
const attempt = await evidence.begin({applicationId,environment,backupId,actor});
// Run the isolated drill on this exact manifest, then submit actual check outcomes.
await evidence.finish({
  applicationId,environment,backupId,actor,
  drillId: attempt.drillId, manifestId: attempt.manifestId,
  results: verifiedCheckResults
});
// Pass evidence.isVerified as the retention worker's restoreVerified callback.
```

Every required check must have an explicit boolean result. The baseline requires stream-integrity, isolated-import and application-smoke; specify additional checks for the application's data and release. A trusted verifier alone may submit results. The library stores attested outcomes; it cannot establish that an external verifier genuinely ran or that a live application is functioning. Never set passed flags from delivery metadata or successful staging alone. Keep real supporting evidence in the operator's private audit system. The CI fixture policy is not production evidence.

Authorize backup_recovery_drill_begin, backup_recovery_drill_finish, backup_recovery_drill_read and backup_catalog_read. Separate operator/verification authorization from normal application access. Start a drill before staging so a new running drill invalidates the older proof. This also fails closed if the process crashes before completion. Only the latest attempt for the current immutable policy can finish. Failed results and stale or missing proofs cannot permit deletion. Freshness uses the database clock and age from drill start, default seven days (configure for the application's recovery objectives). A manifest mismatch or any retirement record blocks evidence. The short evidence writes share the scope retention lock; read-only evidence checks may be called while retention holds it. Use a session-affine pool with spare connections.

The append-only attempt history (with one terminal update per completed attempt) stores scoped IDs, check IDs, booleans and timestamps only. No raw dump, plaintext digest, path, exception details, credentials or application data are recorded. The recovery drill result API is for trusted internal use. Retain the audit history per operator policy. If eligibility or current evidence cannot be verified, keep deletion disabled.

## 4. Recovery certification and retention gate

A recovery certificate is an HMAC-authenticated, time-bounded attestation binding the current successful drill to the exact application/environment, backup, manifest, immutable policy and application release digest. Issue it only after `evidence.read()` reports a fresh passed drill with every required check explicitly passed. The release digest must identify the exact immutable build artifact; a human-readable release label alone is insufficient. Keep the signing key outside the repository and separate from backup encryption keys. Rotate keys with explicit key IDs and preserve verification capability for certificates still within their validity window.

`createBackupRecoveryCertificate` returns a signed payload; persist it in an independently protected operator audit store. Its `isCurrent` method verifies both the certificate signature/expiry/scope and the live recovery evidence again. Supply that method as the retention worker's `restoreVerified` callback, and keep `canExpire` independently responsible for eligibility, holds, and legal/policy constraints. A certificate never overrides an active preservation hold, retirement state, a failed freshness check, or a missing current evidence record. The certificate is not proof that production cutover occurred and does not authorize cutover.

```js
import {createBackupRecoveryCertificate} from '@nikitiniu5-21/backup-core/recovery-certificate';
const certificates = createBackupRecoveryCertificate({evidence, signingKey, keyId:'recovery-key-v1', ttlSeconds:86400});
const certificate = await certificates.issue({
  applicationId, environment, backupId, manifestId,
  releaseId, releaseDigest, actor
});
// Retention re-checks both signature validity and the live evidence.
const restoreVerified = input => certificates.isCurrent(certificate, input);
```

The certificate signing key is not a data-encryption key. Never commit it, print it in CI, or place it in a snapshot. Synthetic CI certificates are not operational approvals.

## 5. Certified retention integration

Use `createBackupRecoveryRetentionGate` to adapt the signed certificate verifier to the existing PostgreSQL retention callbacks. `loadCertificate` must read the independently stored certificate by exact application/environment/backup scope; `resolveRelease` must return the currently approved immutable release ID and digest. The adapter fails closed on missing certificates, authorization errors, storage failures, release mismatch, stale evidence or policy denial. Keep `canExpire` as a separate policy decision; a valid certificate is not sufficient eligibility by itself.

```js
import {createBackupRecoveryRetentionGate} from '@nikitiniu5-21/backup-core/recovery-retention-gate';
import {withPostgresPreservationGuard} from '@nikitiniu5-21/backup-core/postgres-control-adapters';
const gate = createBackupRecoveryRetentionGate({certificates,loadCertificate,resolveRelease,authorize,canExpire});
const retention = createPostgresBackupRetention({
  pool,manifestCodec,authorize,
  restoreVerified: gate.restoreVerified,
  canExpire: gate.canExpire,
  preservationGuard: withPostgresPreservationGuard,
  stores,retirementWitness
});
```

`withPostgresPreservationGuard` remains mandatory and must be passed unchanged: it takes the catalog parent row lock, checks active holds in the same transaction, and only then permits the deletion intent to proceed. Do not replace it with an earlier, non-transactional hold lookup. The retention worker independently checks retirement witnesses before physical deletion. This adapter does not weaken those gates or execute a deletion itself.

## 6. Final acceptance checklist

- [ ] Exact application release/profile, source set, credentials and target bindings independently confirmed.
- [ ] Capture, encrypted multi-target delivery, independent passport and key recovery qualified on actual configured infrastructure.
- [ ] Scope-isolated scheduler and external health monitoring running, including a simulated storage outage and alert delivery.
- [ ] Independent control database/ledger recovery tested; stale and retired passports rejected.
- [ ] Full restore into disposable databases and directories validated, including loss of the primary target.
- [ ] Application-level acceptance checks pass, evidence recorded against exact manifest and current policy; operator meets agreed RPO/RTO.
- [ ] Retention preview reviewed and holds verified. Apply enabled only as part of approved per-application rollout.
- [ ] Emergency cutover, rollback and plaintext cleanup procedures personally exercised by the responsible operator.

Shared-platform tests cover synthetic capture, alternate-target recovery, import of both SQL engine fixtures, file/configuration contents, evidence freshness and retention checks. They do not execute the above production acceptance checklist. Track each application's rollout separately.

If the original SQL catalog is unavailable, the [independent recovery catalog](backup-independent-catalog.md) can discover and authenticate historical passport candidates from surviving local/S3 replicas. Record missing replicas or conflicts; independently establish retirement eligibility and the exclusive maintenance barrier before import.
