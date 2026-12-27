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
