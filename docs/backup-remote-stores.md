# Remote backup storage

Node hosts can inject either adapter into createBackupStorageRouter or startBackupReceiver. PHP hosts can use the existing ReceiverBackupStorage via the secured receiver. Direct PHP drivers are outside this module. Encrypt before publication. Keep the receiver private and use separate credentials and grants for each scope. Never expose the loopback server directly.

```js
import {createS3BackupStorage,createSftpBackupStorage} from '@nikitiniu5-21/backup-core/remote-stores';
import {PutObjectCommand,GetObjectCommand} from '@aws-sdk/client-s3';

const targets = {
  bucket: createS3BackupStorage({client,PutObjectCommand,GetObjectCommand,bucket:'my-backup-bucket'}),
  archive: createSftpBackupStorage({sftp,rootDir:'/private/backups'})
};
```

The host supplies configured clients and owns their lifetime. Both use the same opaque scope hash as the filesystem store. Reads check size and SHA-256. A duplicate succeeds only after matching the stored bytes. Keep router read-back enabled for newly stored data. A successful transfer does not verify restore.

## S3

Use a trusted HTTPS endpoint with certificate validation, restricted GetObject and PutObject permissions and conditional create enforced by storage policy. The backend must honor If-None-Match * atomically. Test that property on a disposable prefix before deployment. An incompatible endpoint can overwrite data. A 412 triggers verification, other failures go to caller retry. Prefix is a single alphanumeric, underscore or hyphen component (default backups). The request timeout defaults to 30 seconds. Configure SDK connection and socket timeouts as well. See [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html).

## SFTP

Use an authenticated ssh2 SFTP session with a pinned host key, connection deadlines and a watchdog that tears down stalled sessions. Provision a private directory on a trusted filesystem with exclusive creation and the [OpenSSH hardlink extension](https://github.com/mscdex/ssh2/blob/master/SFTP.md). Use absolute paths with alphanumeric, underscore or hyphen components. Disallow untrusted writers and symlinks. The adapter closes an exclusive temporary file before linking it to the final name. No overwrite fallback. Inspect abandoned .upload- files after interrupted sessions. Server-side durability, retention and protection against privileged deletion require separate controls.

CI uses local OpenSSH and AWS SDK v3 against a loopback HTTP fixture with disposable credentials. No live cloud provider or production deployment is exercised.
