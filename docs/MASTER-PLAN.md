# Shared Platform — Master Plan

> Единый рабочий реестр состояния проекта. Обновлять этот документ при каждом содержательном изменении архитектуры, реализации, интеграции или эксплуатационной готовности.
>
> **Срез:** 2026-12-18  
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
**Последняя сверка:** 2026-12-18. Следующая сверка должна выполняться после изменения main и перед каждым новым этапом интеграции.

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
