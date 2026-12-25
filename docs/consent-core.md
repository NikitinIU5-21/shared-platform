# Consent Core (PHP/MySQL)

Migration: database/mysql/036_consent.sql. Composer namespace: SharedPlatform\\Consent.

Trusted product administrators publish document type, version, SHA-256 of exact published bytes and registration requirement through DocumentRegistry. Store and serve immutable document bytes in the product. Publishing an existing version with different bytes is rejected. Publication may select an older existing version; restrict administrative access and audit this operation in the product.

ConsentService::acceptRegistration must run inside the same PDO transaction as account creation, using the trusted Auth Core product callback. Pass explicit accepted=true and exact displayed version for each choice. On any exception roll back the entire transaction. Never trust a client digest or subject identifier. All operations are scoped by application ID. Registry locks serialize publication, acceptance and withdrawal. Retry deadlocks only by retrying the complete transaction.

Withdrawal requires a trusted authorized subject and caller transaction. Status reports current-version acceptance; history is paginated. Product determines lawful basis, whether reconsent is necessary, access consequences, and separate direct marketing opt-in. Do not equate withdrawal with account deletion.

Before production: integrate subject export/deletion, retention and backup inventory; verify document publication and operator details, authorization, HTTP/CSRF controls, and audit administrative actions. No real personal data before these gates. MyVocalDiary is the first consumer; no MySportDiary migration in this PR.

Tests: php/consent-core/tests/mysql.php on an empty disposable MySQL database. CI workflow Consent MySQL. Concurrent lock tests use two PDO connections. Node/PostgreSQL parity is deferred.

## Lifecycle primitives (2026-12-25)
ConsentLifecycle exports ascending event-id pages with immutable document digest, erases bounded batches only in a caller transaction with strict-true policy callback, and verifies absence of subject events. The caller must enforce a durable write barrier and legal retention; these methods do not freeze accounts, handle backups or certify complete deletion. Tests cover pagination, rollback and isolation. PR #159; CI pending at this checkpoint.

## Auth lifecycle adapter
ConsentService now requires migration 002 and an existing account; acceptance locks the account and permits pending/active only. Withdrawal locks the account and permits disabled accounts until final erasure. ConsentDeletionStep::definition() supplies the consent-events orchestrator step, with a disabled-account lock, bounded transaction and strict host policy. The host must serialize finalization with withdrawal, verify legal retention/holds and enforce a durable barrier. No automatic final erasure or backup cleanup.

For final erasure construct PdoAccountLifecycleStore with ConsentDeletionStep::finalEraseGuard() on the same PDO. The guard performs a current locking read under the account lock; without this explicit wiring the legacy store does not check new consent events. Integration smoke passed at 8e5f95c (51799199541). Host policy and full orchestrator wiring remain required.
