# Backup retention for PostgreSQL and local POSIX storage

Apply migration 034 after the catalog, retry spool and delivery jobs. Give only a trusted maintenance process the filesystem remover. The ordinary filesystem adapter still exposes only put and get.

```js
import {createPostgresBackupRetention} from '@nikitiniu5-21/backup-core/postgres-retention';
import {createFilesystemBackupRemover} from '@nikitiniu5-21/backup-core/filesystem-store';

const tick = createPostgresBackupRetention({
  pool, manifestCodec, authorize, canExpire, restoreVerified,
  stores: {disk: createFilesystemBackupRemover({rootDir})}
});
const preview = await tick({applicationId,environment,actor,keepLast,keepDays});
```

A host timer supplies policy from trusted configuration on every call. Preview is the default. Explicit apply=true re-evaluates current policy and expires at most one snapshot. Preview does not reserve a candidate. Use a session-affine PostgreSQL pool, with capacity for host callbacks. The worker takes a session advisory lock per application and environment. Serialize policy changes, holds, restore operations and other writers with maintenance at the host. A callback check cannot revoke a filesystem operation already in flight.

- keepLast is 1–999 per exact combination of target names and authenticated stream IDs and kinds. Use new IDs when source meaning changes. Keep target bindings stable. Count by catalog creation time, with backup ID breaking ties.
- keepDays is 1–36500 periods of 24 hours after catalog result recording. Both age and count must permit removal. Only completed delivery jobs with fully verified catalog results qualify. More than 1000 outstanding completed snapshots in a scope fails closed.
- authorize requires backup_retention_preview or backup_retention_apply plus backup_catalog_read. Enforce scope and target authorization. canExpire must explicitly allow the candidate after checking holds and external dependencies including passports. restoreVerified must explicitly confirm current recovery evidence for the newest protected backup and its exact manifest ID. Deny missing or outdated evidence. Delivery history alone is insufficient.
- Store adapters must implement idempotent removeVerified for scoped object IDs and sizes. The supplied adapter requires a trusted exclusive POSIX directory and checks content before unlinking. See below for remote removal prerequisites.

The ledger records intent before removing the manifest and its chunks. An interrupted operation can leave a partially deleted snapshot. Exclude every ledger entry, including unfinished ones, from recovery choices. The historical catalog and delivery jobs retain their original states. Inspect shared_backup_retention directly for current retirement status. A retry accepts already absent objects, checks policy again and transactionally removes verified spool rows on completion. Paused attempts require investigation. Preserve ledger and catalog records to prevent ID reuse. Unfinished captures, remote credentials, recovery passports, orphan cleanup and production rollout are outside this worker.

## Remote maintenance

Import createS3BackupRemover and createSftpBackupRemover from the remote-stores subpath. Pass these privileged adapters to the retention worker under the exact original target names. Keep credentials and deletion permissions separate from publication. Regular storage adapters expose only get and put. Use the same bucket, prefix or SFTP root throughout the lifetime of a target. Confirm the binding before enabling apply, since a wrong empty namespace can look like already removed data.

```js
const stores = {
  bucket: createS3BackupRemover({client,GetObjectCommand,DeleteObjectCommand,
    bucket:'my-backup-bucket',prefix:'backups',unversionedConditionalDelete:true}),
  archive: createSftpBackupRemover({sftp,rootDir:'/private/backups',exclusiveAccess:true})
};
```

These flags are explicit host assertions. Verify a disposable prefix before enabling them. Each remover checks size and SHA-256, then confirms absence. Retry transport failures with the same scope through the retention ledger.

- S3 requires an unversioned bucket and an endpoint that enforces [conditional deletes](https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObject.html). The worker rejects version IDs and missing or unsupported ETags, checks that the SDK serialized If-Match, and propagates conflicts. Only a NoSuchKey 404 counts as absent. Configure scoped permissions for GET, DELETE and missing-key visibility. Never enable on versioned or versioning-suspended buckets.
- OpenSSH SFTP requires a dedicated canonical directory with pinned host identity and host-enforced exclusion of writers for the entire maintenance window. The adapter checks regular file status and attributes again before path-based unlink. Protocol-level atomic compare-and-delete is unavailable here. A missing root, permissions error or ambiguous failure aborts the operation. Set channel deadlines at the host.
- CI uses local OpenSSH and an AWS SDK v3 HTTP fixture. Qualify actual remote targets before deployment.

Use [durable recovery drill evidence](backup-recovery-runbook.md) for the restoreVerified callback. The worker rechecks current evidence and holds before each object removal and final settlement. Evidence must remain valid throughout the operation.

For independent disaster recovery, enable the opt-in retirementWitness parameter only after completing the [independent retirement witness rollout and historical backfill](backup-retirement-witness.md). No physical object removal starts until every configured witness replica confirms the permanent marker. The legacy SQL-only mode does not provide independent eligibility evidence.
