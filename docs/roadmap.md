# Roadmap

> Latest integration checkpoint (supersedes older status notes): 26.12.2026: PR #164 merged at `7ad69a47f80a7757040b93b2673864a6773f3d9a`, pinned by MyVocalDiary. Secure pending-account continuation reuses DeferredRegistration, with password and separate credential (product TTL 7 days); no new migration or unverified-contact login. Pending cleanup retention 30 days in product; scheduling not activated. Consumer PR #12/#10 merged; combined synthetic checks passed, code-only Apply [51869084479](https://github.com/NikitinIU5-21/music/actions/runs/51869084479) installed consumer SHA `30d9aef85a9a9f6aaddf060f6275bc98ae057be1`. Registration remains disabled, legal publication and live delivery outstanding. No general production admission, no change to v0.1.0 tag, no MySportDiary migration. Consumer status: [MyVocalDiary master plan](https://github.com/NikitinIU5-21/music/blob/main/docs/MASTER-PLAN.md).


> **Единый сводный статус, этапы, критерии завершения и production admission checklist:** [MASTER-PLAN.md](MASTER-PLAN.md). При изменении фактического статуса блоков обновлять мастер-план; этот файл сохраняет подробную техническую историю roadmap.

0.1 Foundation: каркас, примитивы безопасности, тесты, облачный CI.

0.2 Audit: ревизия реализации MySportDiary без переноса секретов; контракты OAuth/OIDC, ролей и хранения; типы TypeScript.

0.3 Auth and accounts (implemented experimentally):
- PHP/MySQL and Node.js/PostgreSQL account stores;
- password registration/login/reset and persistent sessions;
- app-scoped external identity links (Yandex ID, VK ID, Google ID and Apple ID adapters; experimental), with a provider-neutral login orchestrator and atomic active-account/provider-link session issuance;
- optional encrypted profile fields (first/last/middle name, birth date);
- encrypted email/phone/Telegram/MAX contacts with keyed HMAC lookup;
- one-time invitations and consent audit records;
- real database integration tests.

0.35 Production hardening (next):
- [x] key-provider contract and single-envelope key rotation (Node.js/PHP, cross-language tests);
- [x] bounded profile/contact envelope rotation: app-scoped row locks, exact source key selection, authorized batches and remaining counts (Node/PHP, PostgreSQL/MySQL);
- [x] bounded notification envelope rotation: queue (non-processing), Telegram/MAX bindings and pending attempts, app/bot isolation and row locks (Node/PHP, PostgreSQL/MySQL);
- [x] recoverable filesystem media rotation: durable pending target, atomic replacement and metadata reconciliation (Node/PHP, PostgreSQL/MySQL);
- [x] bounded export archive rotation: small archives, stream descriptors and individual chunks with original AAD and transactional row locks (Node/PHP, PostgreSQL/MySQL);
- [x] contact HMAC rotation phase 1: bounded authenticated shadow-index staging, pinned campaign and unchanged legacy lookup (Node/PHP, PostgreSQL/MySQL);
- [x] contact HMAC rotation phase 2: maintenance-only transactional switch and reversible staging, full authenticated recheck (up to 500 contacts per app, Node/PHP);
- [x] contact HMAC online preparation: opt-in dual-index writes and fail-closed dual-index lookup while the old index remains authoritative (Node/PHP);
- [x] contact HMAC logical online activation/rollback: durable active-index selector, completeness gate and dual-only runtime after activation (Node/PHP, PostgreSQL/MySQL);
- [x] resumable maintenance-only physical contact index consolidation and target-only runtime (Node/PHP, PostgreSQL/MySQL);
- [x] repeat contact HMAC campaigns: explicit authorized restart, current-key continuity and persistent key-tag guard (Node/PHP, PostgreSQL/MySQL);
- [x] bot lookup HMAC maintenance rotation: bounded durable cursor, authenticated bindings/claimed attempts and runtime key guard (Node/PHP, PostgreSQL/MySQL);
- [x] notification HMAC domain separation (backward-compatible key overrides) and owner coverage inventory (Node/PHP, PostgreSQL/MySQL);
- [x] notification owner HMAC maintenance cutover: complete trusted owner mapping, atomic history/preference migration and count checks for small datasets (Node/PHP, PostgreSQL/MySQL);
- [x] resumable notification owner migration with staged mapping, bounded row transactions and updated queue/preferences/cleanup key fencing (Node/PHP, PostgreSQL/MySQL);
- [x] notification idempotency key transition: dual digest lookup, durable configuration fence, conservative retention/replay retirement gate (Node/PHP, PostgreSQL/MySQL);
- [x] notification rate HMAC rotation: drained-queue and expired-bucket gate, durable active-key fence (Node/PHP, PostgreSQL/MySQL);
- [x] advisory key retirement preflight contract (Node/PHP): strict host evidence and authorization, no secret mutation;
- [x] read-only SQL envelope key-reference inventory: profiles, contacts, queue, bot bindings/attempts, export archives/chunks and media metadata (Node/PHP, PostgreSQL/MySQL; partial, unauthenticated);
- [x] known-object media AES-GCM integrity inspection (Node/PHP, actual filesystem regression tests; not completeness evidence);
- [x] bounded filesystem/SQL media reconciliation with authenticated matched-object checks and orphan/missing/temp counts (Node/PHP; maintenance only, max 2000 entries);
- [x] keyset-paged metadata and streaming filesystem summary for large media stores (Node/PHP; host-owned checkpoints and continuous fence);
- [x] durable media inventory checkpoint campaign with atomic revision CAS, scope/fence pinning and resumable metadata pages (Node/PHP, PostgreSQL/MySQL); host supplies continuous maintenance fence;
- [x] durable key lifecycle metadata registry: staged, active, decrypt-only, retirement-pending and cancellation (Node/PHP, PostgreSQL/MySQL; CAS, advisory preflight, host maintenance fence; no runtime/secret mutation);
- [x] opt-in registry-bound synchronous key provider with revision-pinned allowlist and mandatory host generation guard (Node/PHP; no automatic runtime rollout);
- [x] opt-in scoped local file secret resolver for offline-provisioned 32-byte keys (Node/PHP, private read-only runtime mount; no provisioning or mutation);
- [x] offline local key provisioning CLI: cryptographic random generation, no-replace publication, private permissions and filesystem durability (Node CLI; interoperable with Node/PHP file resolvers);
- [x] offline encrypted single-key backup, authenticated verification and no-replace isolated restore (Node CLI; separate recovery key; operational recovery drills still required);
- [x] offline registry-scoped full key-set recovery drill: verify every backup, isolated restore and synthetic authenticated encryption round trip (Node; real application recovery still required);
- [x] explicit revision-checked logical key retirement, fresh preflight, permanent ID tombstone and provider denial (Node/PHP; no secret destruction);
- [x] bounded authenticated profile/contact envelope inventory with original AAD, all-key verification and unknown-record blockers (Node/PHP, PostgreSQL/MySQL; partial coverage);
- [x] bounded authenticated notification, Telegram/MAX and export archive envelope inventory (eight SQL sources, original AAD, all-key verification, Node/PHP, PostgreSQL/MySQL; partial coverage);
- [x] keyset-paged authenticated inventory of ten SQL envelope sources (Node/PHP, PostgreSQL/MySQL; host-owned cursor persistence and continuous maintenance fence);
- [x] durable SQL inventory checkpoint campaign across ten sources, revision CAS and atomic accumulated counts (Node/PHP, PostgreSQL/MySQL; host supplies continuous maintenance fence);
- [x] combined shared-envelope diagnostic cross-checking SQL metadata, authenticated SQL and filesystem campaigns (Node/PHP; partial, no retirement approval);
- [x] scoped HMAC dependency metadata diagnostic for six domains (Node/PHP, PostgreSQL/MySQL; not proof of key retirement readiness);
- [x] combined shared-envelope and six-domain HMAC metadata dependency review with trusted bot roster, conservative blockers and deployment checklist (Node/PHP; diagnostic only);
- [ ] deployment-specific authenticated HMAC and replay evidence, exhaustive dependency inventory, durable host maintenance/audit controls, application-specific secret-manager adapters and real backup/restore drills (see docs/key-dependency-review.md);
- [x] verified email/phone delivery and password recovery through confirmed contacts (direct send; reset secrets excluded from queue);
- [x] framework-neutral CSRF/Origin, rate-limit and audit primitives with Node/PHP parity and storage contracts;
- [x] PDO MySQL/PostgreSQL atomic rate-limit and append-only audit storage adapters;
- [x] per-user notification delivery history (HMAC owner lookup, metadata-only pagination and bounded terminal-job retention);
- [x] notification preference/settings store and opt-in worker delivery-time preference checks (Node/PHP, PostgreSQL/MySQL);
- [ ] framework-specific HTTP middleware and per-app runtime wiring;
- [x] account lifecycle phase 1: allowlisted auth metadata export, durable deletion request, transactional account freeze/session revocation and gated auth erasure (Node/PHP, PostgreSQL/MySQL);
- [x] account lifecycle phase 2: bounded owner-scoped notification/media cleanup, resumable media deletion and live completion gate (Node/PHP, PostgreSQL/MySQL);
- [x] account lifecycle phase 3: authorized decrypted auth profile/contact export and opt-in bounded expired-token/terminal notification retention (Node/PHP, PostgreSQL/MySQL; host category-level hold gate);
- [x] account lifecycle phase 4a: bounded extensible TAR export, owner-scoped media adapter, encrypted temporary SQL storage, authorized download and expiry cleanup (Node/PHP, PostgreSQL/MySQL);
- [x] account lifecycle phase 4b: bounded streaming TAR archives, encrypted ordered chunks and authenticated completion descriptor, paged media providers and expiry cleanup (Node/PHP, PostgreSQL/MySQL);
- [x] notification history per-record preservation holds: independent authorized holds, FK deletion protection, skip held records in shared notification cleanup routes (Node/PHP, PostgreSQL/MySQL);
- [x] media per-record preservation holds: active-state restrictive FK, direct and account-cleanup deletion guards (Node/PHP, PostgreSQL/MySQL);
- [x] account and consent preservation holds: independent authorized holds, restrictive account/consent FKs and transactional final-erasure guard (Node/PHP, PostgreSQL/MySQL);
- [x] durable deletion orchestrator: versioned ordered steps, database lease/fencing, retryable batches and live finalization checks (Node/PHP, PostgreSQL/MySQL);
- [ ] product-specific adapters and HTTP delivery, host scheduler and durable write/dispatch barrier, holds for other data categories and production retention policy integration;
- [x] targeted lifecycle hardening review: transactional incomplete-progress guard, serialized contact mutation/consent acceptance, integration tests and deployment checklist;
- [ ] independent security audit and host-specific transaction/race-condition review.

0.4 Media (experimental primitives and storage adapters implemented): private filesystem object stores (Node/PHP), PostgreSQL metadata store (Node), PDO MySQL/PostgreSQL metadata store (PHP), owner ACL hook, content sniffing, mandatory decode/re-encode and metadata-strip processor contract, encrypted upload/read/delete; S3 adapter, real codec, scheduler integration and backup/restore drills remain.

0.45 Backup (block 19, experimental):
- [x] portable scoped immutable chunk storage contract and independent multi-target routing with read-back digest verification (Node/PHP);
- [x] private immutable POSIX filesystem backup adapter (Node; bounded verified reads and no-replace durable publication);
- [x] loopback HTTP Backup Receiver with scoped hashed credentials, separate read/write grants and bounded verified immutable transfers (Node; deployment pending);
- [x] scoped Node/PHP receiver clients with bounded transfer, strict TLS verification for remote origins and local interoperability tests;
- [x] authenticated AES-256-GCM encrypted backup chunk format SBK1 with app/environment/backup/stream/index context and Node/PHP interoperability;
- [x] authenticated backup manifest with ordered chunk references, strict bounds, pinned ciphertext reference and Node/PHP interoperability;
- [x] bounded one-shot encrypted backup producer with stable source callbacks, per-target verified delivery, manifest pinning and result persistence contracts (Node/PHP);
- [x] per-app durable backup catalog with atomic reservation/pin/result transitions and authenticated manifest reference (Node/PHP, PostgreSQL/MySQL);
- [x] indexed paged catalog history with state filter and bounded metadata-only delivery summaries (Node/PHP, PostgreSQL/MySQL);
- [x] portable encrypted recovery passport codec with independent recovery-purpose keys and authenticated manifest locator (Node/PHP);
- [x] independent POSIX recovery passport store with immutable scoped publication, bounded reads and candidate discovery (Node; caller authenticates ciphertext);
- [x] authenticated one-shot multi-target passport distribution with exact ciphertext verification (Node/PHP; storage adapter contract);
- [x] durable authenticated encrypted data-chunk retry spool and one-step worker with leased claims and stale-token fencing (Node/PostgreSQL and PHP/PDO PostgreSQL/MySQL);
- [x] opt-in queued generator and snapshot completion coordinator: pin full local encrypted capture, retry identical bytes and verify every remote data chunk before publishing each pinned manifest (Node/PostgreSQL and PHP/PDO PostgreSQL/MySQL);
- [x] durable snapshot delivery jobs and host-driven one-tick runner: delayed execution, expired-lease reclamation, fenced settlement and catalog completion gate (Node/PostgreSQL and PHP/PDO PostgreSQL/MySQL);
- [x] per-app fixed-delay capture schedules with revision CAS, leased ticks, fresh interrupted-attempt IDs and idempotent pinned-snapshot delivery reconciliation (Node/PostgreSQL);
- [x] PHP/PDO capture schedule store and runner, PostgreSQL/MySQL integration tests;
- [x] [Node SFTP and S3-compatible storage adapters](backup-remote-stores.md) with scoped object keys, conditional creation and bounded verified reads.
- [x] [Node PostgreSQL and MySQL dump sources](backup-database-dumps.md) and scheduled encrypted fixture restore tests.
- [x] [Linux Node file, photo and selected configuration archive sources](backup-file-archives.md) with encrypted fixture extraction tests.
- [x] [Node/PostgreSQL retention](backup-retention.md) with preview, recovery and hold gates, resumable POSIX removal and verified spool cleanup.
- [x] [Node retention adapters](backup-retention.md) for exclusive SFTP and unversioned conditional S3 targets.
- [x] [Node/PostgreSQL backup health and operator alerts](backup-monitor.md) with transactional outbox and Notification Core replay protection.
- [x] [Node/POSIX passport-backed snapshot staging and guarded recovery](backup-restore.md) with authenticated failover and isolated database/files fixture import checks.
- [x] [Node/PostgreSQL recovery-drill evidence and incident runbook](backup-recovery-runbook.md) with scoped manifest/policy binding, freshness, supersession, and retention integration.
- [x] [Node S3 recovery passport storage and independent multi-replica candidate discovery](backup-independent-catalog.md) with bounded scoped listing, ciphertext authentication and conflict detection (historical delivery only).
- [x] [Node/PostgreSQL independent retirement witnesses](backup-retirement-witness.md) with immutable scoped S3 marker replicas, pre-delete replication, guarded independent recovery and bounded historical ledger backfill (host-maintained coverage and fence).
- [x] [Node/PostgreSQL durable passport delivery queue](backup-passport-queue.md) with authenticated ciphertext pinning, per-target checkpoints, lease fencing, completion reconciliation and bounded retries/manual requeue.
- [x] [Node/PostgreSQL bounded snapshot completion checkpoints](backup-completion-checkpoints.md) with authenticated chunk prefixes, exact manifest/profile pinning, lease-fenced cursor CAS and final catalog recording.
- [x] portable receiver service entrypoint, strict protected config loader, static app/environment-bound credentials and restricted systemd unit template (deployment guide and config tests);\n- [ ] install/qualify receiver on a live Linux host, authenticated TLS/tunnel, proxy limits, quotas and host-side monitoring; mutable control-catalog replication and production witness coverage/fence; capture scheduler deployment, data delivery retries/dead-letter, catalog recovery-list filtering and external monitor deployment; application-specific check adapters, cutover and real recovery drills.
- Architecture: independent per-application backup producers; arbitrary configured storage destinations, multiple targets, no hardcoded Dell or central mandatory server. Only encrypted data may leave trusted source infrastructure; destination outages must not prevent normal application operation.

0.5 Pilot: connect a test environment of a new app, then controlled migration of an existing app.

Later: user/legal/audit/notification/PWA/QR/UI/billing, as needed.

## Срез после v0.1.0 — 25.12.2026
Реализованы PHP/MySQL расширения Auth Core (#152/#154/#157) и Consent Core (#156). MyVocalDiary подключил оба блока, HTTPS CI #203 зелёный. Следующие обязательные шаги: реальная доставка, юридические тексты, ручная приёмка, lifecycle согласий и production gates. Node/PostgreSQL parity отложена. Issue #153/#155 остаются открыты. [Master Plan](MASTER-PLAN.md).
