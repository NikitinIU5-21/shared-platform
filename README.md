# Shared Platform

Общая библиотека серверных компонентов для независимых веб-приложений. Текущая версия 0.1.0 — экспериментальная, не использовать в production без security review и пилотной интеграции.

> **Единый сводный статус и план:** [docs/MASTER-PLAN.md](docs/MASTER-PLAN.md). Этот документ является главным реестром состояния блоков, интеграции, эксплуатационной готовности и критериев допуска в production. Подробные технические контракты остаются в профильных документах.

## Модули и текущее состояние

| Пакет / компонент | Реализовано | Ограничения |
|---|---|---|
| security-core | AES-256-GCM, key-provider/rotation, CSRF tokens, Origin checks, rate-limit and audit primitives | CSRF/Origin middleware remains application-owned; PDO MySQL/PostgreSQL rate-limit and append-only audit stores are available; see docs/request-security.md |
| auth-core | Пароли, регистрации, сессии, OAuth adapters, подтверждённые контакты и восстановление через verified email/phone | HTTP endpoints, CSRF, rate limits и provider credentials остаются в приложении |
| account stores | PostgreSQL для Node.js; MySQL/PDO для PHP | Требуют отдельного применения SQL-миграций |
| profile | Опциональные поля ФИО/дата рождения и контакты email/phone/Telegram/MAX в AES-256-GCM envelope; HMAC lookup; поиск подтверждённого контакта | Публичные HTTP endpoints и rate limits остаются в приложении |
| notification-core | SMTP/Telegram/MAX transports; authenticated MAX bot-stop revocation and binding-aware queued delivery; app-owned Web Push queue adapter; durable encrypted queue, per-user metadata-only delivery history, bounded retention, deduplication, retries, leases and rate limiting | Reset links and verification codes bypass queue; requires migrations 006 and 008; at-least-once delivery |
| media-core | Private object/metadata store contracts, owner ACL hook, content sniffing, mandatory image re-encode/EXIF-strip processor contract, encrypted upload/read/delete (Node/PHP) | Concrete image codec and per-app private object/metadata adapters remain application-owned; see docs/media-core.md |

Профиль и контакты разделены с учётными данными. Поля персонального профиля задаются allowlist/required policy каждого приложения. Данные разных приложений изолированы по `application_id`; ключи шифрования и HMAC должны быть отдельными для каждого приложения и среды.

## Базы данных

Для PostgreSQL:
- `database/postgresql/001_sessions.sql`
- `database/postgresql/002_accounts_profiles.sql`
- `database/postgresql/006_notification_queue.sql`
- Node adapter: `@nikitiniu5-21/auth-core/postgres-account-store`

Для MySQL:
- `database/mysql/001_sessions.sql`
- `database/mysql/002_accounts_profiles.sql`
- `database/mysql/006_notification_queue.sql`
- PHP adapter: `SharedPlatform\\Auth\\PdoAccountStore`

Миграции применяются к отдельной БД приложения. Не запускать их в production без резервной копии и проверенного плана миграции.

## Разработка

Node.js 22 или 24, npm workspaces. В корне:
```sh
npm install --ignore-scripts --no-audit --no-fund
npm test
```

Реальные интеграционные тесты БД требуют отдельной тестовой PostgreSQL/MySQL БД и переменных `TEST_PG_URL`, `TEST_MYSQL_DSN`, `TEST_MYSQL_USER`, `TEST_MYSQL_PASSWORD`. Notification Queue uses AES-256-GCM encrypted payloads; do not persist verification codes, recovery secrets or arbitrary client-generated notifications in this queue.

## Перед production

Нужны: пакетная ротация записей в приложениях, backup/restore drills, подключение framework-specific middleware и durable rate-limit/audit stores в каждом приложении, экспорт/удаление данных и сроки хранения. Request-security primitives and storage contracts are available; see docs/request-security.md. Контракт key provider и ротация одного envelope реализованы в Security Core; это не заменяет secret manager или резервное восстановление. Приложения владеют бизнес-логикой, БД, ключами, провайдерскими credentials и UI.

### Media image normalization (draft PR #137)
Experimental injected Sharp adapter for Node and Imagick adapter for PHP; synthetic codec tests in CI. Node and PHP synthetic codec and encrypted lifecycle tests passed (CI 50446167782 and 50446288492). Restrictive PHP worker policy and permitted/denied encoder checks passed. Production deployment requires isolated resource-limited workers and restrictive codec policy. See `docs/media-image-processor.md`.

Verified synthetic evidence: CI 50445990598 (worker policy), 50446167782 (Node encrypted lifecycle), 50446288492 (PHP encrypted lifecycle). Tests use in-memory storage, not production. Dedicated worker deployment, OS isolation, dependency review and real storage qualification remain open.

### S3 adapter verification

Node and PHP conditional object stores and injected SDK transports are implemented. Synthetic unit and cross-language wire tests passed CI 50472053907. The SDK command/stream tests use doubles; real SDK and disposable S3 endpoint qualification, IAM policy, versioning/erasure and deployment remain open. No production endpoints or credentials were used.

### Durable quota adapters update

PostgreSQL and MySQL Node.js quota stores now use per-scope transaction locks so concurrent reservations are serialized. MySQL uses InnoDB, binary identifier collation and a dedicated schema migration. Both database concurrency tests run against disposable CI databases. The in-memory adapter remains test-only. PHP PDO parity, lifecycle integration with MediaService, quota reconciliation after uncertain writes, and production migration/backfill are still open.

PHP PDO quota parity is now implemented for MySQL and PostgreSQL with the same reserve/commit/release/usage contract. The CI database job installs both Node drivers together, applies repeatable schema migrations, exercises Node concurrency against both engines, and checks PHP PDO semantics against both. Awaiting CI confirmation; PHP concurrency stress and lifecycle wiring remain outstanding.


### Media quota lifecycle integration

MediaService can now accept an optional quota service. It rejects quota services scoped to a different application, reserves the exact normalized image size before encrypted persistence, commits the charge after a confirmed object write, and releases only after confirmed object deletion. Definite storage failures release the reservation; uncertain write outcomes retain it for reconciliation. Deletion keeps the metadata tombstone until quota release and metadata cleanup complete, allowing safe retries.

Added lifecycle regression coverage for quota enforcement, deletion release, definite write failure cleanup, cross-application isolation and uncertain write retention. In-memory commit semantics now match durable adapters (same-size retries are idempotent; conflicting retries fail). PostgreSQL and MySQL adapters are exported as package subpaths. CI run 50475577420 passed all five jobs (Node 22, Node 24, PHP interop, database integration and remote-backup). No deployment or production data is involved.


### Quota audit and paged inventory

Added read-only `quota-audit` reporting with bounded owner-scoped pagination. It compares quota rows with media metadata and object existence, classifying consistent entries, pending commits/deletions, orphan quota entries, orphan objects, missing objects, owner mismatches and size mismatches. It rechecks authorization and maintenance permission and never performs repairs or authorizes key retirement. Node PostgreSQL, MySQL and in-memory stores expose paged quota inventory; PHP PDO exposes matching paged inventory for both database engines.

CI run 50476165157 passed all five jobs, including Node 22/24, MySQL and PostgreSQL quota tests, PHP PDO inventory/parity, PHP interop and remote-backup. Quota audit is diagnostic only; automatic repair, existing-object bootstrap/backfill, full metadata-without-quota discovery and production rollout remain out of scope.


### Reverse quota audit (issue #138)
Node reverse audit scans owner-scoped metadata pages and uses exact scoped quota lookups to report missing ledger entries, including deleting records. PostgreSQL metadata paging and Node PostgreSQL/MySQL/in-memory quota lookups are implemented. Synthetic unit coverage added; CI verification pending. Diagnostic only: no object existence verification, consistent snapshot, repair, PHP parity or production backfill in this iteration.

PHP reverse quota audit (#138): owner-scoped PDO metadata paging, exact PDO quota lookup and read-only reverse audit with authorization checkpoints implemented. Synthetic PHP audit and database lookup tests wired into CI. PHP CI confirmation pending; maintenance fencing and repair remain unimplemented.

Maintenance barrier (#138): PHP reverse audit CI 50477311833 passed. Added single-process shared mutation/exclusive maintenance reference adapter, optional Node upload/delete wiring and synthetic exclusion tests. CI pending. This is not a distributed fence; all writers must share the same adapter. Rotation, PHP writers, durable fencing and repair are not covered. Do not enable production repair.

PostgreSQL maintenance barrier (#138): local barrier CI 50477869464 passed. Added cooperative session advisory shared/exclusive locks, lock ownership checks and cross-session integration tests in existing quota CI. New CI pending. Dedicated session connections required; transaction pooling unsupported. Connection loss can release locks before external object operations finish; this is not a storage fencing token. No repair, MySQL/PHP parity or production deployment yet.

MySQL maintenance barrier (#138): PostgreSQL CI 50478508328 passed. Added session-bound GET_LOCK adapter with exclusive serialization of mutations and maintenance per application, ownership checks and cross-session synthetic tests. New CI pending. All writers must use the same database server and lock namespace; connection loss is not external storage fencing. PHP parity and repair remain pending.

PHP maintenance barrier (#138): MySQL Node CI 50478638376 passed. Added dedicated nonpersistent PDO session adapter for PostgreSQL and MySQL using the same hash namespace as Node, and synthetic database exclusion tests. CI pending. Cross-runtime contention tests, PHP MediaService wiring and external storage fencing remain pending; no repair enabled.

PHP MediaService (#138): PDO barrier CI 50479050640 passed. Optional constructor barrier wraps upload/delete, reads remain available; added synthetic service exclusion tests for both databases. New CI pending. PHP quota lifecycle, Node/PHP cross-session contention and connection-loss handling remain pending.

Cross-runtime maintenance (#138): PHP service integration CI 50479902814 passed. Added PostgreSQL/MySQL tests that hold Node maintenance lock, invoke PHP mutation in a separate process, require denial, then require successful entry after release. New CI pending. Reverse direction and connection loss tests remain pending; external storage fencing and repair are not implemented.

Bidirectional runtime contention (#138): Node-held maintenance excluding PHP passed CI 50480047727. Added reverse tests using PHP subprocess holding maintenance until explicit stdin release, Node mutation denied then admitted after PHP exit, on both databases. New CI pending. Connection loss and external storage fencing remain unresolved.

Maintenance session loss (#138): bidirectional Node/PHP contention CI 50480563692 passed. Added Node PostgreSQL/MySQL tests that close the actual lock-holding connection inside maintenance, require rejection rather than success, and verify reacquisition. New CI pending. This tests connection closure, not network partition or cancellation of already-issued external storage writes; PHP loss tests and safe repair remain pending.

PHP maintenance lock loss (#138): Node connection closure CI 50480762521 passed. Added PHP tests explicitly releasing the held advisory lock during maintenance, requiring rejection and successful reacquisition on both databases. CI pending. This simulates lock loss, not PHP connection termination or network partition. External storage fencing and repair remain pending.

Quota recovery dry run (#138): PHP lock-loss CI 50484455107 passed. Added Node advisory page planner under maintenance barrier, authorization and hold checks, forward/reverse audit candidates classified protected or manual_review. No mutations or repair authorization. Synthetic tests added; CI pending. No byte-delta calculation, full snapshot, PHP parity or repair executor yet.

Quota recovery estimates (#138): initial Node dry-run CI 50484636068 passed. Added partial page-level potential accounting deltas for equal-size reservation commit (zero) and active metadata without quota (one object, metadata bytes). Held and uncertain candidates excluded; no deletion savings assumed. Estimates are incomplete and do not establish object authenticity or repair eligibility. New CI pending; PHP planner remains pending.

PHP recovery planner (#138): Node estimates CI 50485173687 passed. Added PHP advisory planner with injected audit readers, PDO maintenance barrier, authorization, hold checks and conservative byte estimates; synthetic tests for both databases added. CI pending. PHP forward audit adapter and full cross-runtime parity remain pending; no repair execution.

PHP forward quota audit (#138): PHP planner CI 50485805082 passed. Added injected quota/metadata/object readers, scoped authorization, strict null absence, cursor checks and diagnostic classifications; synthetic tests added, CI pending. Object presence is not cryptographic authenticity. Node strict response parity and real adapter integration remain pending.

Quota audit hardening (#138): PHP forward audit CI 50486295440 passed. Node now rejects ambiguous storage responses instead of treating them as absence, checks metadata object identity and exact UUID length. Regression tests added; CI pending. Full cross-runtime vector and authenticated object inspection remain pending.

Quota audit interoperability (#138): strict absence handling CI 50486756836 passed. Added a shared synthetic vector covering all ten forward audit categories, comparing complete Node/PHP reports via PHP subprocess with timeout; wired into CI. New CI pending. Real storage adapter integration and authenticated inspection remain pending.

Quota recovery integration (#138): cross-runtime forward audit CI 50486957912 passed. Added PostgreSQL quota/metadata adapters and temporary encrypted filesystem integration with actual MediaService upload, synthetic orphan reservation and fenced dry run. CI pending. Image processor is a fixture; MySQL/PHP integration and authenticated inspection remain pending.

PHP recovery integration (#138): Node PostgreSQL/filesystem CI 50493991273 passed. Added PHP PDO MySQL/PostgreSQL and encrypted filesystem dry-run integration for legacy metadata without quota, checking estimated bytes and unchanged usage. CI pending. PHP upload quota lifecycle and authenticated audit remain pending; image processor is synthetic.

Authenticated quota inspection (#138): PHP real adapter CI 50494495797 passed. Added standalone Node verifier for scoped AES-GCM authentication and plaintext size, denying pending rotation and returning no plaintext or repair authority. Synthetic tamper/size/authorization tests added; CI pending. Not yet wired to planner; PHP parity and fenced integration remain pending.

PHP authenticated quota inspection (#138): Node verifier CI 50494789320 passed. PHP verifier and synthetic tamper, size and authorization tests added; CI pending. PHP memory cleanup is best effort, not guaranteed erasure. Cross-runtime ciphertext vectors and planner wiring remain pending.

PHP verifier integration (#138): retained existing closure-based verifier; added real PDO/filesystem tests on both SQL engines for valid ciphertext, denied actor, deterministic tag corruption and restored ciphertext. CI pending. No planner wiring or repair authority; PHP buffer clearing remains best effort.

Quota verifier interoperability (#138): added bidirectional Node/PHP AES-GCM ciphertext verification with matching scoped reports and deterministic tag corruption rejection, wired into CI. CI pending; planner integration remains pending. Synthetic keys only.

Fenced quota verification (#138): PHP adapter CI 50498161400 passed. Node planner accepts optional verifier for estimable unheld candidates, checks scope/size/authorization and lease before/after, rejects invalid evidence, marks authenticated status. Without verifier estimates remain advisory and unauthenticated. Tests added; CI pending. PHP parity and actual repair remain pending.

PHP fenced verification (#138): bidirectional verifier CI 50498270371 and Node planner CI 50498386165 passed. PHP planner now optionally verifies estimable unheld candidates under maintenance, validates scoped evidence and exposes authenticated status. Actual PDO/filesystem tests exercise valid and corrupted ciphertext. CI pending. No repair authorization; without verifier estimates remain advisory.

Recovery report parity (#138): PHP fenced verification CI 50498693249 passed. Added full Node/PHP dry-run report comparison for synthetic pending, missing quota, orphan and held candidates, using PHP PostgreSQL maintenance and Node local barrier. CI pending. Verification evidence is a fixture in this test; actual ciphertext is covered separately. No repair execution.

Experimental single-object quota repair (#138): Node internal executor requires explicit approval, server authorization, maintenance lease, known absence of holds and fresh scoped authenticated evidence. Only same-size commit or reserve+commit within quota limits; interrupted reservations retained, retry idempotent. Synthetic tests added; CI pending. Not exported or deployed. Durable audit, external fencing, PHP parity and all-writer coordination remain required before production.

PHP experimental quota repair (#138): report parity CI 50499321254 and Node repair CI 50499461073 passed. PHP single-object executor added with explicit approval, fresh verification, maintenance and hold checks, server-owned limits and idempotent same-size commit. Real PDO/filesystem synthetic tests added; CI pending. Durable audit, interruption tests and all-writer fencing remain pending; not production-ready.

Repair audit boundary (#138): Node executor now requires an acknowledged audit start before mutation and records committed or best-effort outcome_unknown. Synthetic audit failure and interruption tests added; CI pending. This is an injected audit boundary, not a durable Audit Core adapter; correlation IDs, denied/no-op logging, transactional outbox and PHP parity remain pending. No production deployment.

PHP repair audit boundary (#138): PHP repair CI 50890126976 passed. Added mandatory acknowledged start before mutation, committed and best-effort outcome_unknown events, and real PDO/filesystem tests for audit outage and success. CI pending. Durable audit adapter, correlation IDs, denied/no-op logging and failure recovery remain pending.
