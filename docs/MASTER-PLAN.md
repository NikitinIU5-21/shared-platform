# Shared Platform — Master Plan

> Latest integration checkpoint (supersedes older status notes): 26.12.2026: PR #164 merged at `7ad69a47f80a7757040b93b2673864a6773f3d9a`, pinned by MyVocalDiary. Secure pending-account continuation reuses DeferredRegistration, with password and separate credential (product TTL 7 days); no new migration or unverified-contact login. Pending cleanup retention 30 days in product; scheduling not activated. Consumer PR #12/#10 merged; combined synthetic checks passed, code-only Apply [51869084479](https://github.com/NikitinIU5-21/music/actions/runs/51869084479) installed consumer SHA `30d9aef85a9a9f6aaddf060f6275bc98ae057be1`. Registration remains disabled, legal publication and live delivery outstanding. No general production admission, no change to v0.1.0 tag, no MySportDiary migration. Consumer status: [MyVocalDiary master plan](https://github.com/NikitinIU5-21/music/blob/main/docs/MASTER-PLAN.md).


> Единый рабочий реестр состояния проекта. Обновлять этот документ при каждом содержательном изменении архитектуры, реализации, интеграции или эксплуатационной готовности.
>
> **Срез:** 2026-12-23  
> **Ветка:** `main` на момент подготовки — `6b936d847c2300d0b516671730b7a530e525f785`  
> **Текущий статус продукта:** экспериментальная библиотека; production use запрещён до выполнения критериев допуска ниже.

## 1. Назначение и архитектурные принципы

Shared Platform — общая библиотека серверных компонентов для независимых веб-приложений. Это **не обязательный центральный сервер и не единая пользовательская база**.

Обязательные принципы:

- Каждое приложение владеет своей БД, пользователями, бизнес-логикой, HTTP/API, UI, consent/authorization policy и расписаниями.
- У каждого приложения и среды собственные encryption/HMAC keys и provider credentials.
- Общие компоненты подключаются как библиотеки и используют переданные приложением адаптеры.
- Хранилища, очереди и backup destinations изолированы по application/environment.
- Отказ необязательного инфраструктурного компонента не должен превращаться в отказ всех приложений.
- Не переносить реальные пользовательские данные и production secrets в публичный GitHub CI.
- Сначала библиотека и контракт, затем тестовая интеграция, затем контролируемый rollout. Не делать массовую миграцию без отдельного плана и отката.

## 2. Сводная карта блоков

| Блок | Реализация в репозитории | Интеграция / эксплуатация | Статус |
|---|---|---|---|
| Security Core | Основные Node/PHP примитивы, ключи, ротация, request-security, audit/rate-limit stores | Secret Manager, полный host evidence, эксплуатационные барьеры и независимый аудит | Реализован экспериментально; hardening открыт |
| Auth Core | Регистрация/пароли/сессии, OAuth/OIDC adapters, profile/contact, recovery, export/deletion lifecycle | HTTP endpoints/middleware, app-specific policies/adapters, deployment и audit | Реализован экспериментально; интеграция открыта |
| Notification Core | Транспорты-контракты, encrypted queue, retries/leases, preferences, history, MAX stop revocation | Подключить реальные provider transports, host workers/scheduler, HTTP/webhook и эксплуатационный мониторинг | Реализован экспериментально; интеграция открыта |
| Media Core | Private encrypted objects, metadata adapters, ACL hook, lifecycle/rotation/inventory | Production image codec, S3 adapter, AV/CDR, quotas/thumbnails, app endpoints и drills | Частично готов |
| Backup Core (roadmap 0.45, block 19) | Большой набор Node/PHP контрактов, producer, encrypted chunks, catalog, retry, schedules, remote stores, passport, restore/retention/evidence | Receiver deployment, live backend qualification, control-catalog replication, scheduler/monitor deployment, recovery drills | Реализован экспериментально; эксплуатация открыта |
| CRM Core | PR #145; [scope](crm-v0.1-release-scope.md) | Consumer migration, audit, restore and fencing gates | Кандидат v0.1 |
| Calendar Core | PR #146; [contract](calendar-core.md) | Consumer DB concurrency, audit and reminder dispatch | Кандидат v0.1 |
| Billing Core | PR #147; [contract](billing-core.md) | Consumer DB concurrency, audit, migration and restore | Кандидат v0.1 |
| API Core | PR #148; [contract](api-core.md) | Durable stores, transport and middleware acceptance | Кандидат v0.1 |
| Dell GitHub Runner | Bootstrap script и инструкция | Сделать целевой репозиторий private, установить и безопасно проверить runner, адаптировать CI jobs | Подготовлен, не установлен |
| Pilot / adoption | Roadmap 0.5; PR #140 / issue #139 | Базовые синтетические сценарии пяти модулей прошли CI; отдельная установка npm-архивов в проверке | Начат, только тестовая среда |

**Правило чтения статусов:** «реализован» означает наличие кода/контрактов и тестов в репозитории, но не означает, что сервис развёрнут, подключён к реальным провайдерам, прошёл независимый аудит или допущен к production.

### Синтетический пилот v0.1.0 (ветка PR #140, 2026-12-21)

Подтверждённые проверки: auth/PostgreSQL [50892409410](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50892409410), media/PostgreSQL + disk [50892539991](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50892539991), notification/PostgreSQL [50892743956](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50892743956), backup producer + stages/mirror [50893386293](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50893386293). Security primitives включены в базовый smoke. Результаты относятся к ветке пилота, не к опубликованному релизу.

Следующий критерий: независимая offline-установка пяти приватных npm-архивов, повтор тестов публичных API, проверка lockfile. [Инструкция потребителю](consumer-quickstart.md) и [ограничения](v0.1.0-pilot.md). Это не полный end-to-end HTTP продукт, не проверка реальных провайдеров или восстановления БД и не допуск в production.

## 3. Детальный статус по блокам

### 3.1 Security Core

**Есть в коде:** AES-256-GCM envelopes; key-provider contract; single-envelope и bounded rotation; key lifecycle registry; local file secret resolver/provisioning; offline key backup/recovery drill tooling; CSRF/Origin primitives; durable PDO rate-limit и append-only audit stores; SQL/media/key dependency inventories.

**Открыто:**
- deployment-specific authenticated HMAC/replay evidence и exhaustive dependency inventory;
- host maintenance fence, durable audit/authorization controls;
- application-specific Secret Manager adapters;
- реальные backup/restore drills для каждого приложения;
- независимый security review и проверка транзакционных/race-condition сценариев.

**Критерий завершения:** для каждой среды описаны источники ключей, права, ротация, recovery и retirement; все зависимости инвентаризированы; подтверждены backup/restore и audit evidence; независимый review закрыт.

### 3.2 Auth Core

**Есть в коде:** password registration/login/reset; persistent sessions; Yandex/VK/Google/Apple identity adapters; provider-neutral external login; encrypted optional profile/contact fields и HMAC lookup; verified email/phone recovery; consent/invitation primitives; account freeze/session revocation; export/deletion lifecycle, preservation holds и durable deletion orchestrator.

**Открыто:**
- application-owned HTTP endpoints, CSRF/Origin middleware и rate limits;
- provider credentials, callback URLs, consent/role policy и delivery adapters в каждом приложении;
- product-specific export/erasure adapters и write/dispatch barrier;
- scheduler, retention policy integration и independent security review.

**Критерий завершения:** тестовое приложение выполняет полный цикл регистрации, входа, подтверждения контакта, восстановления, экспорта и удаления с проверенными правами, журналированием и откатом.

### 3.3 Notification Core

**Есть в коде:** email/SMS/Telegram/MAX transport contracts; encrypted durable queue; Web Push adapter contract; retry/lease/deduplication; preferences; per-user metadata-only delivery history; bounded retention; MAX bot-stop revocation and binding-aware dispatch; Node/PHP implementations.

**Открыто:**
- реальные transport implementations и credentials на стороне приложений;
- безопасные HTTP/webhook endpoints, consent/preferences и provider validation;
- host worker/process supervision, scheduler, cleanup и alerts;
- production rate limits, delivery monitoring и acceptance tests.

**Критерий завершения:** каждый канал проверен в отдельной тестовой среде; подтверждены отказоустойчивость, отзыв адресата, retry/idempotency, redaction и retention.

### 3.4 Media Core

**Есть в коде:** encrypted upload/read/delete pipeline; private filesystem object store; PostgreSQL/PDO metadata stores; application ACL callback; content sniffing; mandatory image processor contract; EXIF/metadata removal contract; rotation, reconciliation, integrity inventory и preservation holds.

**Открыто:**
- подключить maintained production codec и реально проверять decode/re-encode, dimensions/pixel limits и metadata stripping;
- S3-compatible private object adapter;
- antivirus/CDR strategy;
- quotas, thumbnails и cleanup scheduler;
- app-specific upload/read/download endpoints, ACL policy и coordinated database/object backups;
- real restore and failure drills.

**Критерий завершения:** безопасная обработка файла подтверждена тестами реального codec; ACL проверяется на каждом действии; object+metadata restore проверен; нет публичных object URLs.

### 3.5 Backup Core — блок 19

**Есть в коде (экспериментально):** portable immutable chunk storage; filesystem/receiver/client; Linux receiver service entrypoint with strict protected config loader and restricted systemd unit template; SBK1 AES-GCM chunks; authenticated manifest; producer и per-app catalog; recovery passport codec/store/distribution; durable retry spool and workers; queued snapshot coordinator; delivery jobs; fixed-delay capture schedules (Node/PHP); SFTP/S3-compatible adapters; PostgreSQL/MySQL dump sources; Linux file/photo/config archives; retention; health alerts; passport-backed restore; recovery evidence/runbook; independent S3 passport catalog; retirement witnesses; passport delivery queue; bounded completion checkpoints.

**Открыто по roadmap:**
- установка receiver service на отдельный Linux host и live backend qualification; authenticated TLS/tunnel, proxy limits, quotas и host-side monitoring;
- mutable control-catalog replication и production witness coverage/fence;
- capture scheduler deployment;
- data delivery retry/dead-letter operations;
- recovery catalog filtering and external monitor deployment;
- application-specific check adapters and cutover;
- real recovery drills, full restore and RPO/RTO acceptance.

**Операционные ограничения из документации:**
- capture schedule — fixed-delay scheduling core, а не daemon; нужен trusted host scheduler и отдельный delivery runner;
- queued delivery — at-least-once, не exactly-once;
- verified delivery checkpoints не гарантируют, что replica доступна сейчас; recovery должен перечитать и аутентифицировать объекты;
- успешный CI/backup job не равен успешному восстановлению приложения;
- retention/deletion остаётся закрытым, пока нет актуальных evidence, holds, независимого recovery и утверждённой per-app policy.

**Критерий завершения:** для каждой среды есть независимые копии данных и recovery passport, восстановлен control catalog, отработали outage/alert scenarios, выполнено полное восстановление БД и файлов в изолированную среду, application acceptance checks пройдены, RPO/RTO зафиксированы ответственным оператором. Наличие systemd unit и service entrypoint само по себе не означает, что receiver развёрнут или квалифицирован.

### 3.6 Dell GitHub Runner

**Есть:** `infra/dell-github-runner/bootstrap.sh` и README для Debian 13; выделенный непривилегированный `gh-runner`; systemd service; ограничение на repository-level runner.

**Блокирующие условия и меры:**
- Текущий репозиторий публичный; инструкция намеренно отказывается регистрировать runner для public repository. Не переводить репозиторий в private автоматически — это отдельное осознанное решение владельца.
- Runner следует использовать только для доверенных workflow/веток. Не запускать на нём код недоверенных PR/forks.
- Runner не имеет sudo. Текущий database-integration job использует sudo apt/systemctl, поэтому его нельзя просто переназначить на Dell.
- Начать с минимального smoke-test workflow; database integration оставить на hosted runner либо переделать под заранее подготовленные сервисы.
- При 4 GB RAM ограничивать параллелизм; не хранить production secrets/данные; очищать workspace.
- Один repository-level runner не является универсальным runner для всех репозиториев. Для общего использования потребуется отдельное осознанное решение по организации/группе runner либо отдельные изолированные экземпляры.

**Критерий завершения:** runner зарегистрирован только в выбранном private repo, стабильно переживает reboot, проходит smoke test, не имеет лишних прав, workflow labels/concurrency настроены, утечки workspace исключены.

## 4. Этапы и контрольные ворота

### Этап A — закрыть реализацию и документацию

Экспериментальный релиз v0.1.0 после этапа A не требует развёртывания Dell или production. Этапы B–E остаются отдельными эксплуатационными воротами.

- [ ] Сверить README, roadmap и этот мастер-план с фактическим main.
- [ ] Для каждого пакета зафиксировать публичные exports, Node/PHP parity, migration list и support matrix.
- [ ] Добавить/обновить threat model, deployment checklist и rollback procedure.
- [ ] Разделить CI status, integration status и production status во всех отчётах.

**Выход:** понятная и воспроизводимая версия библиотеки без заявления о production readiness.

### Этап B — эксплуатационная готовность инфраструктурных блоков

- [ ] Закрыть Security Core deployment evidence и Secret Manager adapters.
- [ ] Закрыть Media Core codec, S3 и coordinated restore.
- [ ] Развернуть Backup Receiver и реальные storage targets в тестовой среде.
- [ ] Развернуть host schedulers, delivery workers, external monitoring и alerts.
- [ ] Проверить полный restore, отказ primary target, восстановление control catalog и recovery passport.
- [ ] Зафиксировать RPO/RTO и runbooks для операторов.

**Выход:** тестовая инфраструктура с доказанным восстановлением, без production cutover.

### Этап C — Dell Runner и CI

- [ ] Принять отдельное решение о переводе репозитория в Private.
- [ ] После этого установить runner на Dell по существующей инструкции.
- [ ] Запустить минимальный доверенный smoke test.
- [ ] Не направлять sudo-зависимые jobs на runner без переработки.
- [ ] Проверить reboot, concurrency, workspace cleanup и отсутствие секретов.

**Выход:** экономичный self-hosted CI для доверенных задач без расширения поверхности риска.

### Этап D — версия 0.5 и тестовый пилот

- [ ] Зафиксировать API и compatibility policy, SemVer/release tags.
- [ ] Зафиксировать migrations, installation/upgrade/rollback instructions.
- [ ] Подготовить test-only application с отдельными БД, ключами и storage.
- [ ] Подключить Auth, Security, Notifications и Media.
- [ ] Подключить Backup и провести restore drill.
- [ ] Провести независимый security review и закрыть замечания.

**Выход:** пилот прошёл end-to-end acceptance; только после этого обсуждать подключение существующих приложений.

### Этап E — контролируемое подключение продуктов

- [ ] MyVocalDiary — первый потребитель после экспериментального релиза v0.1.0.
- [ ] MySportDiary — отдельный последующий integration plan.
- [ ] Для каждого продукта — собственные миграции, ключи, consent, ACL, transports, backups, rollback и acceptance.
- [ ] Не менять production auth/media flow до завершения тестового пилота и отдельного одобрения rollout.

## 5. Production admission checklist

Production запрещён, пока для конкретного приложения/среды не выполнены все применимые пункты:

- [ ] Security review и threat model утверждены.
- [ ] Секреты и ключи вынесены из репозитория/БД; проверены доступ, ротация и recovery.
- [ ] Миграции проверены на копии данных; backup и rollback подготовлены.
- [ ] HTTP middleware, CSRF/Origin, rate limits, authz и consent интегрированы.
- [ ] Media ACL, codec, private storage и coordinated backups проверены.
- [ ] Notification transports, worker, retries, revocation и retention проверены.
- [ ] Backup targets независимы; recovery passport и control catalog восстанавливаются.
- [ ] Полный restore БД и файлов выполнен в изолированной среде.
- [ ] Monitoring, alerts, audit, runbooks и ответственные операторы назначены.
- [ ] Экспорт/удаление данных, preservation holds и retention policy проверены.
- [ ] RPO/RTO и критерии успешности подтверждены владельцем приложения.
- [ ] Есть проверенный rollback/cutover plan и зафиксировано отдельное разрешение на rollout.

## 6. Правила ведения мастер-плана

1. Этот файл — сводный источник статуса. Подробные контракты и инструкции остаются в профильных документах.
2. При каждом PR, меняющем функциональность или эксплуатационный статус, обновлять соответствующий раздел этого файла и профильный roadmap.
3. Не ставить отметку «готово» только по факту наличия кода или зелёного CI.
4. Для каждой отметки указывать доказательство: PR/commit, CI run, integration test, deployment record или restore evidence.
5. Если статус не проверен — писать «не проверено», а не предполагать успех.
6. Все production rollout решения принимать отдельно для каждого приложения и среды.

## 7. Основные документы

- [README](../README.md)
- [Detailed roadmap](roadmap.md)
- [Architecture decision](architecture.md)
- [Security policy](../SECURITY.md)
- [Request Security](request-security.md)
- [Account lifecycle](account-lifecycle.md)
- [Media Core](media-core.md)
- [Notification Core](notification-core.md)
- [Backup recovery runbook](backup-recovery-runbook.md)
- [Backup receiver deployment](backup-receiver-deployment.md)
- [Backup restore](backup-restore.md)
- [Key dependency review](key-dependency-review.md)
- [Dell GitHub Runner](../infra/dell-github-runner/README.md)

---
**Последняя сверка:** 2026-12-23. Следующая сверка должна выполняться после изменения main и перед каждым новым этапом интеграции.

## Актуализация 25.12.2026 — Auth и Consent
Этот срез дополняет исходный реестр от 23.12.2026 и имеет приоритет для перечисленных блоков. Проверенный код платформы: `84a1094e23e19f2110ad8acbf8c7685b4cd7fcab`.

| Блок | Реализация | Интеграция | Остаток |
|---|---|---|---|
| Auth Core | PHP/MySQL: email/телефон, OTP, отложенное подтверждение, восстановление, транзакционный callback, имя; PR #152/#154/#157 merged | MyVocalDiary CI #203 passed | Реальная доставка, ручная приёмка, lifecycle; issue #153 открыта |
| Consent Core (10-й модуль) | PHP/MySQL, миграция 036, версии и SHA-256, принятие/отзыв/история, атомарность; PR #156 merged | MyVocalDiary CI #203 passed | Экспорт/удаление, retention, backup inventory, утверждённые тексты; issue #155 открыта |

MyVocalDiary использует PHP/MySQL/PWA на REG.RU; Dell — целевое файловое хранилище. Render отменён. MySportDiary не мигрирован. Node/PostgreSQL parity новых функций не заявлена. Тег v0.1.0 неизменен. Production запрещён до выполнения критериев допуска. Контракты: [Consent](consent-core.md), [Auth](auth-mysql-verified-registration.md), [отложенная верификация](auth-deferred-contact-verification.md).

### Consent lifecycle checkpoint — 25.12.2026
PR #159 adds bounded subject export/cleanup primitives and tests; CI pending at commit 4dc8d0a. Orchestrator wiring, write barrier, legal retention and backup inventory remain open under #155. No production authorization.

### Consent deletion adapter — 25.12.2026
PR #160 implements account-locked acceptance/withdrawal and bounded ConsentDeletionStep. Initial CI green (51798558025, 51798558049); expanded withdrawal tests pending at 3594e77. Product wiring, finalization race protection, legal retention and backup inventory remain open under #155.

PR #160 checkpoint: transactional finalEraseGuard and ConsentDeletionStep guard implemented; Auth + Consent final erasure integration passed at 8e5f95c, run 51799199541. Explicit product wiring, retention, full orchestrator and backup gates remain open.

## Telegram phone proof / shared delivery (2026-12-25)
Issue #161 / draft PR #162. Reuse existing Notification Core Transports::smtp and Transports::telegram, TelegramLink, preferences and queue; do not duplicate transport. Existing TelegramLink requires verified reauthenticated session and proves chat ownership, not phone ownership. Auth onboarding/recovery needs a separate expiring contact-proof challenge and atomic consumption. Telegram transport currently permits password_changed, reminder and system only; review sensitive recovery delivery separately before enabling. Future calendar events reuse notification routing. No paid SMS, no deployment.

### Telegram phone proof — 2026-12-25
PR #162 / issue #161: migration 037, scoped HMAC challenges, own-contact validation, tokenless webhook correlation, transactional pending-account activation and bounded expiry cleanup. CI 51805937673 and 51805937660 passed including MySQL activation. Ambiguous challenges fail closed. Remaining: authenticated webhook orchestration, rate limits, recovery, Notification Core recipient binding, product integration and live acceptance. No deployment or scheduled cleanup enabled.

Telegram milestone update: authenticated webhook and Notification Core contact-request transport implemented; atomic password reset issuance and redemption passed CI 51808220711/51808220701. Purpose-separated binding passed 51808492265/51808492242. Scoped update deduplication and bounded expiry cleanup implemented, latest CI pending. Remaining: retry-safe delivery, actual rate-limit wiring, recipient binding and MyVocalDiary integration. No live bot or scheduled cleanup.

Telegram proof: retry of failed contact keyboard delivery and scoped deduplication passed CI 51808985359/51808985333. Security Core rate guard and deep-link issuer passed CI 51810329209/51810329139. Product must wire trusted source/session binding, webhook chat guard and finish guard. Live delivery, recipient binding and product acceptance remain outstanding.
