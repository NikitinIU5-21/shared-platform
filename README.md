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


### Backup Control Audit & Preservation Holds
В отдельной ветке `feat/backup-control-audit-holds-enforcement` реализуется migration 040: append-only audit, audited hold lifecycle и блокировка retention при активном hold. Добавлены Node adapters и обязательный retention guard; PR #123, ожидается CI и disposable PostgreSQL qualification. Не применять на production.


### Backup Control Reconstruction

Draft planner in `packages/backup-core/control-reconstruction.js` validates the encrypted snapshot/lineage and produces a non-mutating reconstruction plan. Catalog pin/result evidence is retained in Snapshot v2. Schedules are disabled; delivery, passport and retention work are quarantined; holds without restorable parents are quarantined. No executor or live DB writes yet.
