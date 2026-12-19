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


### Backup Control Catalog — статус разработки

В [PR #122](https://github.com/NikitinIU5-21/shared-platform/pull/122) — экспериментальный PostgreSQL exporter, snapshot codec, SQL maintenance barrier и источники Audit / Preservation Holds (предлагаемая миграция 039). Проверены 20/20 targeted synthetic unit-тестов и disposable PostgreSQL integration/concurrency test; GitHub Actions run #306 прошёл полностью на Node 22/24, включая новый Exporter test. Реализованы revision-pinned trusted target registry и aggregate SQL result-byte budget; их CI-проверка ожидается. Enforcement политик удержания/аудита и Node/PHP parity остаются открытыми. Не развёртывать на production, Dell или REG.RU. См. [контракт экспортёра](docs/backup-control-sql-exporter.md) и [кодек](docs/backup-control-catalog-codec.md).

**Backup Control SQL Exporter — fault-injection verification (2026-12-19):** GitHub Actions run [50441141390](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441141390) passed on `d067d7187bc357d15f6baad679d629396e63d5c4`. Synthetic unit tests cover SQL read failure, failed COMMIT and failed ROLLBACK, including client release/discard and rejection of failed exports. These tests use mocked SQL connections; real connection-loss behavior and Node/PHP parity remain unqualified. PR #122 remains draft; no production deployment.

**Disposable PostgreSQL fault tests (2026-12-19):** CI runs [50441328630](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441328630) and [50441397874](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50441397874) passed. The integration test closes the test-owned exporter client and independently rolls back the barrier transaction; both cases reject export before sealing, and subsequent writer/fence acquisition succeeds. This is not a physical network partition test or production qualification. Node/PHP parity remains open.


### PHP control snapshot interoperability (2026-12-19)

Experimental PHP v1 wire validators, canonical encode/decode, seal/open and SHA-256 scope checks are implemented. Synthetic adapter CI passed in run 50443027841. The experimental OpenSSL AES-256-GCM adapter matches the disposable Node fixture (12-byte random IV, 16-byte tag, ciphertext; canonical scope AAD). Dedicated key provisioning remains caller-owned. Bidirectional encrypted interoperability tests now exercise all seven collections and schedule; all five CI jobs passed in run 50443459813. No production qualification, live restore, host deployment or retention/audit enforcement is implied.


**Backup Control BCK2 (2026-12-19):** Experimental scoped Node/PHP key providers and authenticated versioned envelopes implemented. Rotation, revoked keys, tamper rejection and bidirectional interoperability passed all five CI jobs in [run 50444201838](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50444201838). Additional malformed-header tests are pending verification. Production key custody, durable provider lifecycle, integration with the full backup recovery workflow and live restore remain open. No Dell, REG.RU or production deployment.


**Keyed snapshot integration and retirement assessment (2026-12-19):** Node/PHP BCK2 integration with the canonical snapshot codec passed CI [50444406637](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50444406637). Node/PHP advisory retirement assessment checks reported snapshot, replica, hold and recovery-passport dependencies; incomplete or malformed inventory blocks eligibility. It never authorizes destruction. Parity tests are implemented; CI 50444527982 is pending. Trusted inventory completeness, freshness, concurrency fencing and durable key lifecycle remain external prerequisites. PR #122 is draft and stacked on #121. No production deployment.
