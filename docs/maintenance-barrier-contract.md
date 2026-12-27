# Shared maintenance barrier contract

## Transaction-bound PHP/MySQL adapter

PdoMysqlMaintenanceBarrier is the PHP/MySQL implementation for CRM contact writes. It authorizes before opening a transaction, locks the provisioned (application_id, workspace_id) row with FOR SHARE NOWAIT, runs the callback on the same PDO connection, and commits or rolls back the complete operation. PdoContactStore participates in an existing transaction and writes its audit row before returning; it must not commit or roll back a transaction owned by the barrier.

The barrier and every store in the callback must share the exact same PDO connection. A separate lock connection is not supported. The scope row must be provisioned before enabling writes. Missing scope, lock contention, authorization failure, and transaction errors fail closed.

## Remaining production gates

- This PHP adapter currently implements MySQL only; PostgreSQL PHP parity remains open.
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

This checkpoint does NOT complete the contract. Every CRM writer and reminder worker must still be refactored to participate in the same barrier transaction; contention/fencing and migration/restore integration tests remain required. No live migration or deployment has occurred.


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

- **Notification queue atomicity:** the reminder callback runs inside the barrier transaction, but it must persist an outbox/queue record on that same PDO connection. The current `PdoNotificationQueueStore` owns a separate transaction and rejects nested transactions; it cannot be called from the reminder callback on the same PDO. A transaction-joining queue/outbox adapter or an equivalent same-connection outbox is required before claiming atomic reminder-to-queue delivery.
- **Migration/restore integration:** the PHP adapters provide transaction-bound exclusive leases, but this repository does not yet contain a PHP CRM migration runner or a PHP restore consumer wired to them. The existing Node CRM migration runner uses the Node barrier; the backup restore flow currently uses the recovery guard for retention coordination, not this CRM maintenance lease. Consumer-specific migration and restore paths must acquire the matching exclusive lease and execute protected database work on its transaction connection.
- **Fencing and lifecycle:** a separate process or connection must not continue protected writes after lease loss. Validate connection-loss behavior and backup/restore fencing in the actual consumer runtime before production.


### Notification queue transaction participation (2026-12-27 follow-up)

`PdoNotificationQueueStore` now joins an existing PDO transaction instead of rejecting it or attempting to open a nested transaction. When called standalone it retains its previous begin/commit/rollback behavior. This allows a CRM reminder callback to enqueue a notification using the same PDO connection while the maintenance barrier owns the outer transaction: the reminder ledger and notification job can commit or roll back together.

The MySQL queue integration test covers standalone behavior plus enqueue inside a real `PdoMysqlMaintenanceBarrier` shared transaction, asserting both successful commit and rollback after a callback failure. This does not make transport delivery itself transactional; only durable queue insertion is atomic with the CRM write. The worker continues to deliver asynchronously after commit.
