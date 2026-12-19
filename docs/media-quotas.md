# Media quota accounting

Quota scope is application ID plus owner ID. Count reserved and committed objects, including objects pending deletion. Charge normalized plaintext bytes, not encrypted storage overhead; physical storage and backup capacity are separate limits.

A durable adapter must serialize all mutations for the same scope using a database transaction and a locked scope row. A reservation is keyed by scope and object ID. Reserve checks count and bytes atomically; commit adjusts the reserved size within the limit and is idempotent for the same committed size. A committed object cannot be resized through commit. Release is idempotent, but the caller must confirm deletion or absence before releasing. Unknown write outcomes must retain the reservation until reconciliation. No automatic expiration may release a possibly stored object.

Use server-owned limits, not client inputs. Limits can be reduced below current usage; reject new reservations without deleting existing objects. A deployment must bootstrap existing metadata under a write barrier before enforcing quotas. PostgreSQL and MySQL adapters must share the same semantics, including binary identity comparison. The in-memory implementation is a single-process test fixture only.

Integration order: authorize, normalize image, reserve exact normalized size, write encrypted object, persist metadata, commit reservation. On uncertain persistence, retain quota until reconciliation. Deletion releases only after confirmed object and metadata deletion. Quota errors must not expose another owner's usage.

Initial Node in-memory implementation passed CI 50474147287. Durable storage, lifecycle integration, PHP parity and recovery tests remain open.

### Durable quota adapters update

PostgreSQL and MySQL Node.js quota stores now use per-scope transaction locks so concurrent reservations are serialized. MySQL uses InnoDB, binary identifier collation and a dedicated schema migration. Both database concurrency tests run against disposable CI databases. The in-memory adapter remains test-only. PHP PDO parity, lifecycle integration with MediaService, quota reconciliation after uncertain writes, and production migration/backfill are still open.

PHP PDO quota parity is now implemented for MySQL and PostgreSQL with the same reserve/commit/release/usage contract. The CI database job installs both Node drivers together, applies repeatable schema migrations, exercises Node concurrency against both engines, and checks PHP PDO semantics against both. Awaiting CI confirmation; PHP concurrency stress and lifecycle wiring remain outstanding.
