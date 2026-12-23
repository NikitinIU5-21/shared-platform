# Shared maintenance barrier contract

Proposed integration contract; not a deployed implementation.

- Scope: applicationId and workspaceId. All writers and maintenance workers must use the same canonical scope and lock namespace.
- `withShared(scope, work)` holds a shared lease for the complete write transaction and rejects when exclusive maintenance is active.
- `acquireExclusive({...scope,purpose})` returns a lease with `assertHeld()` and `release()`. Exclusive acquisition must fail while shared writers are active. Release must run in finally.
- Authorization precedes acquisition. Lease loss fails closed. Connection loss and transaction fencing must be tested before production use; a separate advisory-lock connection alone does not guarantee fencing of writes on another connection.
- CRM migration requires exclusive access; contact writes require shared access. Other product writers must participate before migration or restore is enabled.
- Recovery Guard protects backup retention and is not a substitute for this contract.
- PostgreSQL and MySQL adapters must preserve equivalent semantics; no production deployment or real data in contract tests.
