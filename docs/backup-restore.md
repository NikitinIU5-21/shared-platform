# Recovering an application snapshot

Node/POSIX recovery stages every stream of a selected backup into a new private directory. It uses an independently authenticated recovery passport and the data keys for the manifest and every chunk. The original source databases, source files, delivery jobs, spool and catalog contents are not required. The host still needs the target bindings, trusted keys and an expected stream profile.

```js
import {createBackupRestore} from '@nikitiniu5-21/backup-core/restore';
import {createPostgresBackupRecoveryGuard} from '@nikitiniu5-21/backup-core/postgres-recovery-guard';

const restore = createBackupRestore({
  router, passportCodec, manifestCodec, chunkCodec, authorize,
  withRecoveryGuard: createPostgresBackupRecoveryGuard({pool, authorize}),
  stagingRoot: '/private/recovery',
  expectedStreams: [
    {streamId: '1'.repeat(64), kind: 'postgresql'},
    {streamId: '2'.repeat(64), kind: 'mysql'},
    {streamId: '3'.repeat(64), kind: 'files'},
    {streamId: '4'.repeat(64), kind: 'configuration'}
  ]
});
const staged = await restore({applicationId,environment,backupId,actor,passportBytes});
```

Use a dedicated service UID and a canonical, existing mode 0700 directory on a trusted filesystem with enough space. Default maximum plaintext size is 1 GiB. Keep storage deadlines bounded at the host. Output files use mode 0600 and stream IDs as names. The manifest must match the exact expected set of stream IDs and kinds. A returned staged result contains paths, sizes, plaintext SHA-256 digests and the used target names. Each object must match the authenticated reference and decryption context. Try only historically complete targets from the passport, in passport order, and fall back per object. A target that was complete in the past may be unavailable today.

Authorize backup_restore_stage, backup_passport_open and backup_fetch; the PostgreSQL guard additionally requires backup_recovery_guard. Check exact application, environment, backup and target scope. The guard uses the same session-scoped advisory lock as PostgreSQL retention. It rejects every retirement-ledger entry, including unfinished entries, and checks its database connection during reads. Use a session-affine pool with spare connections for callbacks. Keep other operators and storage writers outside the maintenance window. A lost session cannot maintain a lock.

For disaster recovery when the control database is unavailable, supply a trusted host withRecoveryGuard(scope, fn). It must hold a maintenance barrier against retirement, establish that the exact backup remains eligible from independent evidence, call fn with an asynchronous assertActive function, and hold the barrier until fn returns. Never bypass known retirement records. If eligibility or exclusive maintenance cannot be established, stop. The PostgreSQL implementation deliberately fails when the ledger cannot be queried. The recovery passport alone establishes historical delivery, not current eligibility.

Failures abort staging and remove the private partial output when the root remains safe. A process kill or unsafe root can leave plaintext artifacts. Use encrypted scratch storage, restrictive filesystem access and a bounded host cleanup policy. Do not serve the scratch directory over HTTP. Remove the staged output after the isolated recovery test or authorized import. Normal filesystem deletion is not guaranteed secure erasure on all storage media.

## Isolated import and acceptance

A staged result has restoreVerified=false. Configure clean, disposable target databases and extraction directories; never automatically overwrite a running application. Import PostgreSQL custom dumps with pg_restore and MySQL SQL dumps with a compatible mysql client, using restricted credentials. Extract authenticated tar streams into separate empty directories with a PAX-aware reader in an isolated environment. Treat even authenticated dumped SQL and archived contents as potentially executable or hostile. Ensure the sandbox has no production credentials, network permissions or access to existing files. Provision expected roles, storage permissions and application release separately. Run schema, row, file, configuration and application smoke checks before accepting a restore. Record independent, current recovery evidence bound to the exact manifest for retention. Production cutover and rollback remain deployment-specific.

CI extends the existing real-engine restore test: one scheduled capture includes both engine dumps plus photo and configuration streams, delivers to two local targets, seals a recovery passport, simulates primary failure, stages from the mirror, restores into separate disposable databases and directories, and checks content. It also checks lock exclusion and retired-passport rejection. Unit tests cover corruption, missing chunks, invalid passports, wrong scope, stream mismatch, byte budgets and partial-output cleanup.

See the [recovery runbook and durable drill evidence](backup-recovery-runbook.md) for recording current application acceptance and connecting it to retention.

Use the [independent recovery catalog](backup-independent-catalog.md) to discover and authenticate passport candidates from local or S3 replicas without the original control database. This does not substitute for the retirement eligibility guard.


## Independent staged integrity verification

After staging, independently re-read every plaintext stream before handing it to an isolated import process:

```js
import {verifyBackupRestoreStage} from '@nikitiniu5-21/backup-core/recovery-integrity';
const integrity = await verifyBackupRestoreStage({
  staged,
  stagingRoot: '/private/recovery',
  expectedStreams
});
// integrity.integrityVerified is true; integrity.restoreVerified remains false.
```

The verifier requires the exact expected stream set, a canonical private 0700 staging directory, regular 0600 files owned by the service UID, exact byte counts and independently recomputed plaintext SHA-256 digests. It rejects missing/extra files, path substitutions, symlinks, permission changes and file mutation during verification. The result is immutable evidence for the staged bytes only. It does not import SQL, extract archives, validate application semantics or prove that a database restore has succeeded. Keep the staging directory private and continue with isolated import and application acceptance checks.
