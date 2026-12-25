# Consent Core (PHP/MySQL)

Migration: database/mysql/036_consent.sql. Composer namespace: SharedPlatform\\Consent.

Trusted product administrators publish document type, version, SHA-256 of exact published bytes and registration requirement through DocumentRegistry. Store and serve immutable document bytes in the product. Publishing an existing version with different bytes is rejected. Publication may select an older existing version; restrict administrative access and audit this operation in the product.

ConsentService::acceptRegistration must run inside the same PDO transaction as account creation, using the trusted Auth Core product callback. Pass explicit accepted=true and exact displayed version for each choice. On any exception roll back the entire transaction. Never trust a client digest or subject identifier. All operations are scoped by application ID. Registry locks serialize publication, acceptance and withdrawal. Retry deadlocks only by retrying the complete transaction.

Withdrawal requires a trusted authorized subject and caller transaction. Status reports current-version acceptance; history is paginated. Product determines lawful basis, whether reconsent is necessary, access consequences, and separate direct marketing opt-in. Do not equate withdrawal with account deletion.

Before production: integrate subject export/deletion, retention and backup inventory; verify document publication and operator details, authorization, HTTP/CSRF controls, and audit administrative actions. No real personal data before these gates. MyVocalDiary is the first consumer; no MySportDiary migration in this PR.

Tests: php/consent-core/tests/mysql.php on an empty disposable MySQL database. CI workflow Consent MySQL. Concurrent lock tests use two PDO connections. Node/PostgreSQL parity is deferred.
