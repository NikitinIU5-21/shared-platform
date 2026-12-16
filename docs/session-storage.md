# v0.3 — database session adapters

Experimental adapters: PHP PDO MySQL (native prepared statements and exception mode) and Node.js PostgreSQL (injected node-postgres-compatible query client). Applications retain separate databases. SQL migrations in database/ are applied explicitly, once, to a dedicated database after review; no automatic migration or alteration of existing sessions. Test only on disposable databases.

The composite primary key scopes digests to applications. Binary/case-sensitive identifiers preserve case, and the token is never persisted. Parameters are bound, not interpolated. Revocation deletes a session. Additional server-side operations revoke all sessions for a subject within one application and purge expired rows within one application. Schedule cleanup separately with appropriate scope, permissions and batch limits for large deployments. Account-wide revocation does not block new sign-ins or cancel requests already in flight; applications must enforce disabled accounts and coordinate with password changes.

Runtime DB accounts should have only required SELECT/INSERT/DELETE permissions for this table. Migration credentials remain separate. Use TLS where appropriate, strict SQL mode, UTC epoch seconds, no SQL parameter logging with sensitive data. DB connectivity errors must fail closed. Adapters accept trusted server-side records; use SessionService for issuance and verification.

CI integration uses temporary PostgreSQL 16 and MySQL 8.4 services and synthetic data. Production versions, migration from existing applications, HTTP cookies, CSRF, account status checks, registration, OAuth and independent security review remain integration gates. No packages published yet.
