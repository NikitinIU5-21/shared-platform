# Independent recovery catalog (Node)

Recovery passport replicas constitute an independent discovery index, not a copy of the mutable SQL catalog or retirement ledger. The primary control database, source files, delivery jobs and spool are not required to discover or authenticate historic backup candidates.

## S3 storage

```js
import {S3Client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command} from '@aws-sdk/client-s3';
import {createS3PassportStore} from '@nikitiniu5-21/backup-core/s3-passport-store';
import {createIndependentRecoveryCatalog} from '@nikitiniu5-21/backup-core/recovery-catalog';

const remote = createS3PassportStore({
  client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command,
  bucket: 'recovery-passports', prefix: 'app-backup-passports', authorize
});
const catalog = createIndependentRecoveryCatalog({
  stores: {offsite: remote, local: localPassportStore}, passport, authorize
});
const page = await catalog.list({applicationId,environment,actor,limit:25});
const candidate = await catalog.inspect({applicationId,environment,backupId,actor});
```

The example assumes the host has configured the AWS SDK client, local passport store, recovery-purpose codec and authorizer. The S3 adapter stores opaque SBK1 ciphertext at a deterministic scope-hashed namespace and backup-ID key. Limit is 16 KiB per object. Only conditional create (If-None-Match: *) and exact readback are accepted; retry the original ciphertext. Never overwrite, regenerate, or delete passport objects through this adapter. Use the existing passport distributor to publish identical authenticated ciphertext to independent destinations. A successful write is not a restore verification.

Requires a general-purpose bucket with strongly consistent conditional creation and lexicographic ListObjectsV2 including StartAfter and KeyCount; directory buckets are unsupported. Qualify the actual backend including conditional collisions, listing and failure behavior before use. Enforce TLS and certificate verification, separate scoped recovery credentials, private buckets, no public listing, no delete permissions on ordinary writers, and object immutability outside this code. Host owns SDK retries, network configuration and timeouts (default per request 30 seconds). S3 listing exposes opaque namespace hashes and backup IDs to authorized operators; do not log passport bytes or keys.

## Discovery

The configured replicas are a fixed trusted roster (1–32). list returns sorted, deduplicated candidate IDs and a keyset nextAfter cursor (default 25, max 100). A short page from one replica bounds the shared cursor so candidates are not skipped. Each selected replica must be available and authorized to list; otherwise abort the page and retry from the same cursor. During an incident an operator may explicitly construct a new catalog using only known surviving authorized replicas; restart its traversal from null and record the missing replicas. Pagination is not a snapshot of concurrent writes. Backup IDs are random opaque IDs, not chronological ordering or proof of recency.

inspect checks every selected replica for the exact ID. It authenticates the ciphertext in the application/environment/backup scope using the independent recovery key. Reports distinguish unavailable, unverified and authenticated replicas. It returns an authenticated historical passport and its exact bytes if at least one replica authenticates and all authenticated ciphertext agrees. A conflicting authenticated ciphertext returns conflict without selecting either version. Failed authentication is not proof of absence. Do not automatically reconcile conflicts or reseal passports. The host must independently verify the data and recoverability.

Authorize backup_recovery_catalog_list and backup_recovery_catalog_inspect (scope-wide, target null), plus backup_recovery_catalog_list_replica and backup_recovery_catalog_inspect_replica (specific replica). The store requires backup_passport_store, backup_passport_fetch, backup_passport_list; the codec requires backup_passport_open. Scope and actor must be trusted, not public user input. Store-level read checks during put are part of the store action, while the distributor separately requires verification and fetch grants.

## Recovery gate

All inventory entries have restoreVerified=false. An authenticated passport returns eligibility=unknown: it proves only historic delivery. Never rebuild a live SQL delivery job or enable deletion using this inventory. A surviving independently trusted retirement ledger/maintenance barrier must establish eligibility before staging via the existing restore module; without that evidence stop. Current copy status, timestamps, hold state, schedules and drill history are not replicated here. Recovery from the mutable control catalog itself and deployment-specific backend qualification remain future work.

Tests cover exact ciphertext publication, conditional S3 requests through the actual AWS SDK loopback fixture, independent scoped discovery, pagination, missing replicas, conflicting authenticated passports, corruption and authorization. They do not connect to a real remote bucket.

An opt-in [independent retirement witness protocol](backup-retirement-witness.md) can establish negative retirement evidence without the SQL ledger, but only after complete historical backfill and under independently maintained coverage and exclusive maintenance barriers. Do not reuse the passport discovery roster as a substitute for the fixed witness roster.

For Node/PostgreSQL, the [durable passport queue](backup-passport-queue.md) pins the original authenticated bytes, reconciles completed data jobs, checkpoints replica delivery, and supports bounded retries. Use adoption for previously published passports; never reseal them during migration.
