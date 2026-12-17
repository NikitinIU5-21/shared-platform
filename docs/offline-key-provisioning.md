# Offline key provisioning

The offline Node CLI creates one random 32-byte AES key compatible with both Node and PHP local file resolvers. It is not a server endpoint, application worker, key registry writer or deployment action.

Before use, stop and drain the application and workers. A trusted operator prepares a canonical absolute private directory outside the web root, repository and CI workspace, on a local filesystem supporting hard links and file/directory fsync. Directory must be owned by the intended runtime UID and temporarily mode 0700. Use the same UID for provisioning, with a trusted immutable ancestor hierarchy. The operator must prevent concurrent directory mutation; do not run the tool on attacker-controlled paths, NFS, shared writable directories or live production storage without a reviewed procedure.

Example with fictitious identifiers:

    node tools/provision-local-key.mjs /srv/private/example-keys example test media key-001

Arguments are identifiers only, never key bytes. The operator must choose a new unique ID and verify the actual lifecycle registry before use. The tool uses a cryptographic random generator, exclusive temporary file, mode 0400 and fsync before publishing via a no-replace hard link. It then removes its temporary link and fsyncs the directory. Existing files or symlinks are never overwritten. Output is a fixed success/failure message; key bytes are never printed.

After success, verify the key through the local resolver, establish and test a protected backup, then separately stage the ID in the lifecycle registry. Restore the directory to a read-only runtime mount and activate only through a reviewed maintenance workflow. Never stage or activate on an ambiguous error. A crash may leave a .provision-* file, or both names linked (runtime resolver rejects link count >1). Stop all workers; inspect ownership, permissions, inode/link identity and durability offline before cleaning up. Never delete or replace the published name automatically. An existing ID is not a successful retry and is never regenerated; recover the original key or use a new ID. This tool cannot prove absence of concurrent writers or registry references and does not encrypt keys at rest.

No key backup/export, key rotation orchestration, actual retirement, PHP executable, central vault or production changes are included. Node is needed only for offline provisioning, not the PHP runtime.
