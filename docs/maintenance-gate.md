# Single-host PHP maintenance admission gate

## Scope and limitations

The transaction-bound Maintenance Barrier remains the per-workspace mechanism for CRM writers and exclusive **DML** migration batches. MySQL implicit-commit DDL cannot be guarded by that row lock across its full execution. A live restore or cutover may also span independent connections and processes.

The separate `SharedPlatform\MaintenanceBarrier\FilesystemMaintenanceGate` protects admission to a single application on one Linux host. It is an opt-in component for process-based PHP deployments, not a distributed lock, not a database credential boundary and not a backup importer. It uses advisory `flock`; every entrypoint using the affected database, including requests, webhooks, background jobs and administrative writers, must cooperate on the same local filesystem and inode. Verify local-filesystem lock semantics and all entrypoints on the target host before enabling it. An uncooperative process or direct database client is not stopped by this gate. Multi-host deployments require a separately designed distributed admission protocol.

Use a dedicated canonical mode-0700 directory outside the web root, deployment release trees and every backup/restore replacement set. Use separate roots for environments; files are application-scoped by SHA-256 of the opaque application ID. Keep the lock and state files (0600, regular single-link files) on a trusted local filesystem. Do not rotate, delete, rename, copy over or otherwise replace these files or their directory. No automatic initialization on a missing or malformed state. The product must fail closed on missing/corrupt control files, errors and lock contention.

## Operations

Construct `new FilesystemMaintenanceGate($privateGateDirectory, $applicationId, $authorize)`. The host authorizer must verify an authenticated operator, intended application/environment and actual action, approval digest and purpose; simply supplying a digest is not approval. The operation ID is 32 lowercase hex characters, the approval digest 64 lowercase hex characters (for example a verified Preview evidence digest). The authorization actions are:

- `maintenance.gate.provision`: explicit first installation. Starts **closed**. A lock marker is written only after the initial closed state is synced; orphaned or incomplete installations fail closed. No reinitialization if either control file exists.
- `maintenance.gate.begin`: exclusive maintenance with purpose `ddl` or `restore`, only from open state.
- `maintenance.gate.recover`: operator-authorized work for the exact recorded closed operation, not an automatic retry.
- `maintenance.gate.reopen`: independently authorized reopening, after a trusted verification callback returns exactly true.

`withRuntime($work)`: acquire a shared nonblocking file lock, check open state, then execute the entire database operation (including commit or rollback) before releasing the file handle. Entry points map gate refusal to a generic maintenance/unavailable response; workers defer safely. Do not expose maintenance details or approval digests to public endpoints. Avoid nested gate acquisition and acquire the application gate **before** any per-workspace barrier or DB connection with active transactions.

`withMaintenance($operationId,$purpose,$approvalDigest,$work)`: acquire exclusive nonblocking lock; confirm open state; write, flush and fsync a closed state before calling work. Other requests/workers cannot enter; after the owner dies or leaves, the persisted state still refuses work. **Successful completion also leaves it closed**. A failed operation must never automatically reopen, even if some DDL statements have already committed. No automatic restore or replay.

`withRecovery($operationId,$approvalDigest,$work)` enters recovery only for the matching closed operation. Its trusted authorization policy must independently approve recovery and confirm the interrupted operation's actual outcome, journal and any remaining external workers before repair. The method leaves the gate closed.

`reopen($operationId,$approvalDigest,$verify)` holds the exclusive lock, verifies the same recorded operation and separately authorizes reopening. The verification callback runs under the lock and must verify schema/journal, database connectivity, expected application version and smoke checks, including absence of outstanding maintenance activity; it must return exactly true. Only then is open state persisted. The gate is not an approval journal: the consumer must also bind/consume Preview approval against the correct plan and baseline, and prevent replay.

The stored state is deliberately overwritten under the stable lock and synced; a torn/empty/malformed state is denied. A storage or control-path integrity failure requires operator recovery and independent admission blocking; do not infer open from absent or unreadable files. Process-crash tests do not establish resilience to arbitrary filesystem loss, host corruption or power-loss durability of the filesystem itself.

## DDL and backup restore integration

For MyVocalDiary on REG.RU, keep the deployment lock and approved Preview/Apply workflow; this gate is a distinct application-admission layer. Before any DDL, the installed runtime and all relevant workers must already participate in the gate. The approved maintenance operation closes the gate, takes a verified backup and runs the journaled DDL with the existing deployment connection lock. Reinspect the journal and actual schema after any interrupted operation. The gate does not make MySQL DDL atomic; it prevents cooperating runtime work from observing intermediate schema and stays closed for recovery.

Stage and import backup material into an isolated disposable target database and extraction directory, never overwrite a running app. Verify manifests, schema, data integrity, compatibility and smoke tests there. Production cutover and rollback need a separately approved consumer-specific plan and the closed application gate; control files must be excluded from any restore. Do not grant the restore process access to production credentials or control files.

The platform CI exercises real process contention, shared concurrency, forced process termination after closed state persistence, explicit recovery/reopening, application isolation and corrupt/missing file rejection. The synthetic MySQL CI case executes actual implicitly committing DDL, deliberately fails, verifies the gate remains closed, recovers the fixture and explicitly reopens. These checks do not prove that the current MyVocalDiary entrypoints are wired, nor authorize a production DDL or restore. Consumer installation validation and an independently verified isolated restore/cutover remain release gates.


### Isolated restore/cutover integration fixture

The existing authenticated backup recovery drill imports both MySQL and PostgreSQL dumps from staged streams into `dump_check`, distinct from the `dump_source` databases. A synthetic PHP consumer uses a disposable route pointer and the separate filesystem gate to simulate a failed cutover, reject runtime while closed, explicitly recover routing to the source, then perform a separately approved switch to the restored targets and reopen only after database identity and content checks. The source remains untouched, and backup recovery evidence requires the new `gate-cutover` check. This validates the staged-restore/admission contract in CI only; it is not a production deployment/cutover implementation, an isolated credential boundary, or authorization for production restore.
