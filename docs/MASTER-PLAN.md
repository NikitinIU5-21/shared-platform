# Shared Platform — Master Plan

> Единый рабочий реестр состояния проекта. Обновлять этот документ при каждом содержательном изменении архитектуры, реализации, интеграции или эксплуатационной готовности.
>
> **Срез:** 2026-12-19  
> **Ветка:** `main` на момент подготовки — `614e5dbe9483624f610cd28cc54d9abf57452bf1`  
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
| Dell GitHub Runner | Bootstrap script и инструкция | Сделать целевой репозиторий private, установить и безопасно проверить runner, адаптировать CI jobs | Подготовлен, не установлен |
| Pilot / adoption | Roadmap 0.5 | Тестовое приложение, затем отдельные пилоты существующих приложений | Не начат |

**Правило чтения статусов:** «реализован» означает наличие кода/контрактов и тестов в репозитории, но не означает, что сервис развёрнут, подключён к реальным провайдерам, прошёл независимый аудит или допущен к production.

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

**Дополнительно в текущей ветке разработки:** Recovery Retention Gate adapter (draft PR #129) соединяет подписанный сертификат восстановления с retention callbacks, проверяет актуальный сертификат, точный manifest и digest текущего релиза, отделяет проверку eligibility и сохраняет транзакционную защиту Preservation Holds и Retirement Witness. Recovery Certification (draft PR #128) добавляет подписываемый HMAC-сертификат, привязанный к свежему Recovery Drill, manifest, policy и immutable release digest; проверка для Retention Gate повторно проверяет текущую evidence и срок сертификата. Сертификат не отменяет Preservation Holds и не подтверждает production cutover. Recovery Evidence hardening (draft PR #127) добавляет append-only PostgreSQL drill history с единственным переходом `running` → `passed|failed`, неизменяемой привязкой scope/manifest/policy/checks и запретом DELETE/TRUNCATE; freshness также исключает будущие timestamps. Независимый staged recovery integrity verifier (`packages/backup-core/recovery-integrity.js`) повторно читает все staged streams, проверяет точный набор потоков, владельца и режимы каталогов/файлов, отсутствие лишних объектов, стабильность файлов во время чтения, размеры и plaintext SHA-256. Результат явно отделяет `integrityVerified` от `restoreVerified`: это доказательство целостности staged bytes, а не успешного импорта SQL или принятия приложения. Изменение находится в draft PR #126 и ещё не является частью main.

**Есть в коде (экспериментально):** PostgreSQL Backup Control Catalog exporter with revision-pinned trusted target registry, aggregate SQL result-byte budget, immutable audit writer and transactional preservation-hold/retention guard + canonical encrypted snapshot codec (PR #121/#122 stacked); SHARE maintenance fence, metadata-only Audit/Preservation Holds readers and migrations 039–040. GitHub Actions run #308 passed on 2026-12-19 for exporter target-registry/byte-budget changes. Migration 040 adds immutable audit and hold enforcement; this new slice awaits CI and disposable PostgreSQL verification. Это не production qualification. Остальной стек: portable immutable chunk storage; filesystem/receiver/client; Linux receiver service entrypoint with strict protected config loader and restricted systemd unit template; SBK1 AES-GCM chunks; authenticated manifest; producer и per-app catalog; recovery passport codec/store/distribution; durable retry spool and workers; queued snapshot coordinator; delivery jobs; fixed-delay capture schedules (Node/PHP); SFTP/S3-compatible adapters; PostgreSQL/MySQL dump sources; Linux file/photo/config archives; retention; health alerts; passport-backed restore; recovery evidence/runbook; independent S3 passport catalog; retirement witnesses; passport delivery queue; bounded completion checkpoints.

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
- retention/deletion remains experimental: migration 040 adds audited holds and a row-lock guard, but end-to-end destructive retention integration and disposable PostgreSQL race tests must pass before use.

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

- [ ] Отдельный integration plan для MySportDiary.
- [ ] Отдельный integration plan для MyVocalDiary.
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


### Backup Control Recovery Executor — контракт v1

- [x] Контракт подготовки execution manifest с привязкой подтверждения оператора к digest плана, снимка и целевой среды.
- [x] Требование изолированной staging-БД; исходная БД остаётся read-only.
- [x] Определён порядок будущей транзакции, idempotency receipt, сверки immutable rows и полного rollback.
- [x] Зафиксирован запрет автоматического запуска delivery/passport/retention workers и production promotion.
- [ ] Реализовать отдельный PostgreSQL adapter после утверждения контракта; до этого `executionSupported=false`.
- [ ] Изолированный restore drill, сравнение row counts/digests и отдельное решение о promotion.

Подробности: [Backup Control Recovery Executor](backup-control-recovery-executor.md).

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
**Последняя сверка:** 2026-12-19. Следующая сверка должна выполняться после изменения main и перед каждым новым этапом интеграции.


### Synthetic disaster scenarios (development)
Phase 1 composes certificate, retention gate and preservation guard with synthetic fault fixtures. No live recovery or physical deletion; durable audit and concurrency remain pending.
