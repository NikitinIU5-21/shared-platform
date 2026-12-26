# Shared Platform

> Latest integration checkpoint (supersedes older status notes): 26.12.2026: PR #164 merged at `7ad69a47f80a7757040b93b2673864a6773f3d9a`, pinned by MyVocalDiary. Secure pending-account continuation reuses DeferredRegistration, with password and separate credential (product TTL 7 days); no new migration or unverified-contact login. Pending cleanup retention 30 days in product; scheduling not activated. Consumer PR #12/#10 merged; combined synthetic checks passed, code-only Apply [51869084479](https://github.com/NikitinIU5-21/music/actions/runs/51869084479) installed consumer SHA `30d9aef85a9a9f6aaddf060f6275bc98ae057be1`. Registration remains disabled, legal publication and live delivery outstanding. No general production admission, no change to v0.1.0 tag, no MySportDiary migration. Consumer status: [MyVocalDiary master plan](https://github.com/NikitinIU5-21/music/blob/main/docs/MASTER-PLAN.md).


Общая библиотека серверных компонентов для независимых веб-приложений. Текущая версия 0.1.0 — экспериментальная, не использовать в production без security review и пилотной интеграции.

> **Единый сводный статус и план:** [docs/MASTER-PLAN.md](docs/MASTER-PLAN.md). Этот документ является главным реестром состояния блоков, интеграции, эксплуатационной готовности и критериев допуска в production. Подробные технические контракты остаются в профильных документах.

**Тестовый пилот v0.1.0:** [результаты CI и ограничения](docs/v0.1.0-pilot.md) · [подключение к отдельному приложению](docs/consumer-quickstart.md). В раннем пилоте проверены базовые синтетические сценарии пяти исходных модулей; отдельная установка локальных npm-архивов проверяется в CI. Это не разрешение на production.

Первый потребитель после экспериментального релиза — MyVocalDiary. MySportDiary подключается отдельно позднее. Релиз библиотеки не означает допуск к production.

## Модули и текущее состояние

| Пакет / компонент | Реализовано | Ограничения |
|---|---|---|
| security-core | AES-256-GCM, key-provider/rotation, CSRF tokens, Origin checks, rate-limit and audit primitives | CSRF/Origin middleware remains application-owned; PDO MySQL/PostgreSQL rate-limit and append-only audit stores are available; see docs/request-security.md |
| auth-core | Пароли, регистрации, сессии, OAuth adapters, подтверждённые контакты и восстановление через verified email/phone | HTTP endpoints, CSRF, rate limits и provider credentials остаются в приложении |
| account stores | PostgreSQL для Node.js; MySQL/PDO для PHP | Требуют отдельного применения SQL-миграций |
| profile | Опциональные поля ФИО/дата рождения и контакты email/phone/Telegram/MAX в AES-256-GCM envelope; HMAC lookup; поиск подтверждённого контакта | Публичные HTTP endpoints и rate limits остаются в приложении |
| notification-core | SMTP/Telegram/MAX transports; authenticated MAX bot-stop revocation and binding-aware queued delivery; app-owned Web Push queue adapter; durable encrypted queue, per-user metadata-only delivery history, bounded retention, deduplication, retries, leases and rate limiting | Reset links and verification codes bypass queue; requires migrations 006 and 008; at-least-once delivery |
| media-core | Private object/metadata store contracts, owner ACL hook, content sniffing, mandatory image re-encode/EXIF-strip processor contract, encrypted upload/read/delete (Node/PHP) | Concrete image codec and per-app private object/metadata adapters remain application-owned; see docs/media-core.md |

| backup-core | Encrypted snapshots, manifests, recovery passports, remote storage and restore contracts | Host deployment and actual recovery drills remain separate; see docs/backup-restore.md |
| Consent Core | Document versions, SHA-256, acceptance, withdrawal and history (PHP/MySQL) | [Contract](docs/consent-core.md) |
| CRM Core | Scoped CRM records and lifecycle | [Release scope](docs/crm-v0.1-release-scope.md) |
| Calendar Core | Availability, bookings, recurrence and reminders | [Contract and acceptance gates](docs/calendar-core.md) |
| Billing Core | Catalog, entitlements, charges, recorded payments and refunds | [Contract and acceptance gates](docs/billing-core.md); no payment gateway |
| API Core | Scoped REST, outbound HTTP, API keys, encrypted secrets, webhooks and OpenAPI | [Contract and acceptance gates](docs/api-core.md) |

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

## Дополнения после v0.1.0 (25.12.2026)
- Consent Core — десятый модуль, PHP/MySQL: реестр редакций документов, SHA-256, принятие и отзыв, история, атомарная регистрация. [Контракт](docs/consent-core.md), PR #156, issue #155.
- Auth Core: регистрация и вход по email/телефону, отложенное подтверждение, восстановление, расширение транзакции регистрации, редактирование имени (PR #152, #154, #157). [Контракт](docs/auth-mysql-verified-registration.md).
- MyVocalDiary: PHP/MySQL, интеграционные и HTTPS-тесты CI #203 успешны; ручная приёмка и production gates не завершены. Тег v0.1.0 не изменён.
