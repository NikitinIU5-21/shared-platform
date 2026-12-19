
# Media quota accounting

Quota scope is application ID plus owner ID. Count reserved and committed objects, including objects pending deletion. Charge normalized plaintext bytes, not encrypted storage overhead; physical storage and backup capacity are separate limits.

A durable adapter must serialize all mutations for the same scope using a database transaction and a locked scope row. A reservation is keyed by scope and object ID. Reserve checks count and bytes atomically; commit adjusts the reserved size within the limit and is idempotent for the same committed size. A committed object cannot be resized through commit. Release is idempotent, but the caller must confirm deletion or absence before releasing. Unknown write outcomes must retain the reservation until reconciliation. No automatic expiration may release a possibly stored object.

Use server-owned limits, not client inputs. Limits can be reduced below current usage; reject new reservations without deleting existing objects. A deployment must bootstrap existing metadata under a write barrier before enforcing quotas. PostgreSQL and MySQL adapters share binary identifier semantics. The in-memory implementation is a single-process test fixture only.

## MediaService lifecycle

When a quota service is injected, MediaService verifies that its application ID matches the media application. Upload flow is: authorize, normalize image, reserve exact normalized size, encrypt and write object, commit quota, then persist metadata. If the object write returns a definite failure, release the reservation. If the write outcome is uncertain, retain the reservation for reconciliation. If a later step fails, delete the object first and release quota only after deletion is confirmed; otherwise retain the charge.

Deletion flow is: authorize, mark metadata deleting (honouring preservation holds), delete the object, release quota, then remove the metadata tombstone. If quota release or metadata deletion fails, the deleting tombstone remains so a retry can safely finish; object deletion and quota release are idempotent. Quota errors do not disclose another owner's usage.

## Verification

- Node PostgreSQL and MySQL stores use per-scope transaction locks; concurrent reservations are tested against disposable CI databases.
- PHP PDO adapter implements the same reserve/commit/release/usage contract for MySQL and PostgreSQL.
- Node MediaService lifecycle tests cover quota enforcement, deletion release, definite write failure cleanup, cross-application isolation and uncertain write retention. All five jobs in CI run 50475577420 passed (Node 22, Node 24, PHP interop, database integration and remote-backup).
- In-memory adapter tests assert commit idempotency and reject conflicting retries.
- No production migration, existing-object backfill, automatic reconciliation worker, PHP MediaService lifecycle integration or PHP concurrency stress is approved yet.
