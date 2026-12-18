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
- Store adapters must implement idempotent removeVerified for scoped object IDs and sizes. The supplied adapter requires a trusted exclusive POSIX directory and checks content before unlinking. No remote removal adapter ships here.

The ledger records intent before removing the manifest and its chunks. An interrupted operation can leave a partially deleted snapshot. Exclude every ledger entry, including unfinished ones, from recovery choices. The historical catalog and delivery jobs retain their original states. Inspect shared_backup_retention directly for current retirement status. A retry accepts already absent objects, checks policy again and transactionally removes verified spool rows on completion. Paused attempts require investigation. Preserve ledger and catalog records to prevent ID reuse. Unfinished captures, remote credentials, recovery passports, orphan cleanup and production rollout are outside this worker.
