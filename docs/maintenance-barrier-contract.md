# Shared maintenance barrier contract

## Transaction-bound PHP/MySQL adapter

PdoMysqlMaintenanceBarrier is the PHP/MySQL implementation for CRM contact writes. It authorizes before opening a transaction, locks the provisioned (application_id, workspace_id) row with FOR SHARE NOWAIT, runs the callback on the same PDO connection, and commits or rolls back the complete operation. PdoContactStore participates in an existing transaction and writes its audit row before returning; it must not commit or roll back a transaction owned by the barrier.

The barrier and every store in the callback must share the exact same PDO connection. A separate lock connection is not supported. The scope row must be provisioned before enabling writes. Missing scope, lock contention, authorization failure, and transaction errors fail closed.

## Initial PHP/MySQL checkpoint (superseded by the implementation checkpoints below)

- At the initial checkpoint the adapter implemented MySQL only; PostgreSQL PHP parity has since been implemented.
- Provisioning the scope row during workspace creation and lifecycle changes is not yet integrated.
- All product writers and maintenance workers must use the same canonical scope and lock namespace before migrations/restores can rely on the barrier.
- The adapter does not authorize CRM operations; the CRM service must authorize before invoking the barrier.
- No production deployment or real data in contract tests.


## PHP adapter implementation checkpoint (2026-12-27)

PHP adapters now expose transaction-scoped shared and exclusive operations for both supported database engines:
- MySQL 8/InnoDB uses the provisioned `shared_maintenance_scope` row with `FOR SHARE NOWAIT` for writers and `FOR UPDATE NOWAIT` for exclusive maintenance.
- PostgreSQL uses transaction-scoped shared/exclusive advisory locks keyed by the canonical application/workspace scope.
- Both adapters authorize before opening the transaction and require all work to use the same PDO connection.

Numbered CRM and barrier scope migrations are present for both engines: MySQL 038/039 and PostgreSQL 039/040. Synthetic PHP database tests exercise shared/exclusive callback transactions, authorization denial, and rollback on both engines.

This checkpoint did not yet complete the contract. Subsequent checkpoints document writer and reminder transaction participation and contention tests; consumer migration/restore integration remains required. No live migration or deployment has occurred.


### PHP CRM transaction participation (2026-12-27 follow-up)

All PHP CRM PDO write stores now support joining an already-open transaction without committing or rolling it back themselves: contacts, contact points, account links, assignments, pipelines/deals, activities, tasks, and task-reminder dispatch. When called without an outer transaction, each store retains its existing self-managed transaction behavior.

The MySQL/PostgreSQL PHP database integration test now invokes representative writes from these store families inside `withSharedTransaction`. This verifies the PDO stores use the barrier's connection and do not attempt nested independent transactions.

Consumer integration remains required: application code must provision the exact application/workspace scope and wrap each protected mutation or reminder-dispatch unit in the appropriate barrier callback using the same PDO connection. The stores do not silently create scope rows or acquire locks on their own.


### Scope provisioning API (2026-12-27 follow-up)

`PdoMaintenanceScopeProvisioner` provides idempotent scope creation for both MySQL and PostgreSQL. It accepts the PDO connection used by the workspace lifecycle and joins an existing transaction; when called standalone it owns its short transaction. A workspace-creation flow should call `provision(applicationId, workspaceId)` in the same transaction that creates the workspace, before protected writes are enabled. Provisioning is intentionally additive: there is no delete API, because a scope row must not be removed while any writer could hold or acquire its lease.

The PHP integration test checks repeated provisioning and rollback participation, and opens a second PDO connection to verify shared/shared coexistence and that shared/exclusive and exclusive/shared combinations fail immediately on both database engines.


### Writer and worker participation audit (2026-12-27)

The PHP CRM database integration suite now invokes each write operation through `withSharedTransaction` on both MySQL and PostgreSQL: contact create/update/archive/restore; contact-point insert/update; account-link insert; assignment set/unset; pipeline create/update; deal create/move; activity insert; task create/update/complete; and due-reminder dispatch. Audit-collision tests verify that the barrier transaction rolls back the corresponding entity mutation. A reminder-dispatch failure fixture writes a probe row using the same PDO connection and then throws; the test verifies that both the probe row and reminder-ledger transition roll back.

Consumer wiring is not present in this repository: it does not own a product workspace-creation lifecycle. Each consumer must call `PdoMaintenanceScopeProvisioner::provision(applicationId, workspaceId)` on the same PDO transaction that creates its workspace, before allowing protected writes.

### Explicit remaining production gates

- **Notification queue atomicity:** a transaction-joining queue adapter was required; `PdoNotificationQueueStore` now provides transaction participation as described below. The consumer must still use the same PDO for the reminder ledger and durable enqueue.
- **Migration/restore integration:** the PHP adapters provide transaction-bound exclusive leases, but this repository does not yet contain a PHP CRM migration runner or a PHP restore consumer wired to them. The existing Node CRM migration runner uses the Node barrier; the backup restore flow currently uses the recovery guard for retention coordination, not this CRM maintenance lease. Consumer-specific migration and restore paths must acquire the matching exclusive lease and execute protected database work on its transaction connection.
- **Fencing and lifecycle:** a separate process or connection must not continue protected writes after lease loss. Validate connection-loss behavior and backup/restore fencing in the actual consumer runtime before production.


### Notification queue transaction participation (2026-12-27 follow-up)

`PdoNotificationQueueStore` now joins an existing PDO transaction instead of rejecting it or attempting to open a nested transaction. When called standalone it retains its previous begin/commit/rollback behavior. This allows a CRM reminder callback to enqueue a notification using the same PDO connection while the maintenance barrier owns the outer transaction: the reminder ledger and notification job can commit or roll back together.

The MySQL queue integration test covers standalone behavior plus enqueue inside a real `PdoMysqlMaintenanceBarrier` shared transaction, asserting both successful commit and rollback after a callback failure. This does not make transport delivery itself transactional; only durable queue insertion is atomic with the CRM write. The worker continues to deliver asynchronously after commit.


### PDO connection-loss checkpoint (2026-12-27)

The PHP CRM database integration suite terminates a dedicated synthetic session after the contact row and audit are written inside each shared/exclusive barrier callback. It waits for the server session to disappear, verifies the adapter fails rather than reporting a successful commit, reacquires an exclusive lease on an independent connection, and checks that neither the contact nor audit row survived. All four combinations (MySQL/PostgreSQL × shared/exclusive) passed in [CI run 52092612542](https://github.com/NikitinIU5-21/shared-platform/actions/runs/52092612542) at commit `2963661494a5ff80baab84357e8f6136a5436e67`.

This test covers a known pre-commit disconnect only. It does not resolve an ambiguous commit outcome when the server committed but the client lost the response; consumers must reconcile the write via their idempotency/revision contract and must discard the broken PDO. A callback must never commit, roll back, reconnect, automatically repeat protected work on another connection, or issue commands that end the outer transaction.

In particular, MySQL implicit-commit DDL cannot be fenced by the transaction-scoped row lock across the entire migration. Restore work on another connection or in another process is likewise outside the transaction lease. Do not wrap either operation in this adapter and claim migration/restore safety; a separate fail-closed maintenance coordination and fencing design, including recovery after interrupted work, is required and must be tested before production.

The current MyVocalDiary main has no CRM workspace lifecycle; its existing migration executor is a synthetic-CI-only fixture. Product wiring and production installation validation remain open. No live migration or deployment was performed.


### Authorization action integrity

Both PHP PDO adapters derive the action passed to the authorizer from the invoked method (`maintenance.shared` or `maintenance.exclusive`), overriding any caller-supplied `action` in the scope. Authorization must succeed before opening the transaction or invoking the work callback. The integration suite tests both allowed and denied operations with forged action fields on MySQL and PostgreSQL. This is separate from application-level CRM authorization and does not complete the migration/restore or consumer gates.


### Data-only CRM migration: exclusive transaction runner

The earlier Node runner expected the synthetic `acquireExclusive/assertHeld` port, incompatible with the SQL barriers. It now requires `withExclusiveTransaction`, builds a MySQL or PostgreSQL migration store from the exact connection supplied to that callback, and performs paginated reads, encrypted-name verification, revision/value CAS and the matching audit insert before the barrier commits the batch. The PHP counterpart `PdoDisplayNameMigration` constructs the database-specific barrier and uses its own PDO for the same actions. Each batch is bounded to 1–100 records, covers archived and active records, verifies already-migrated rows without rewriting, and returns a cursor only after success. No plaintext is written to audit. Denied/contended leases and any failed row/audit insert abort the entire batch. The tests use synthetic fixtures and intentionally force a later audit collision to validate whole-batch rollback.

Use the Node runner with `{barrier,engine:'mysql'|'postgresql',scope:{applicationId,workspaceId,actorId},codec,after,limit}`. Use PHP `new PdoDisplayNameMigration($pdo,$displayNameCodec,$authorize)` and `runBatch($scope,$after,$limit)`. The host must authorize the actual maintenance action and authenticated actor, provision the scope, ensure every competing writer participates, and provide its approved display-name codec/key policy. These are internal DML migration building blocks, not a MySQL DDL runner or authorization to mutate live data. Schema migration, restore/cutover coordination, consumer lifecycle and consumer installation remain separate release gates.


### Single-host maintenance admission checkpoint

For implicit-commit DDL and restore/cutover, a separate PHP Linux filesystem gate is implemented as an opt-in application-wide admission layer with persistent closed state, explicit provision/recovery/reopening, and shared/exclusive host locks. See [maintenance-gate.md](maintenance-gate.md) for the contract, scope, synthetic tests and remaining consumer requirements. The gate is not yet installed in a consumer and is not a distributed or production restore mechanism. CI for this checkpoint must pass before any integration.
