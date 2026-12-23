# Calendar Core v0.1

Independent library; application owns database and configuration. First consumer MyVocalDiary. No central service.

Trusted applicationId/workspaceId/actorId context; explicit authorization for each operation. Opaque resource and booking IDs. Resources represent staff or rooms; contact references are opaque IDs, not copied personal details.

Minimum API: create resource, set availability, create/get/list/cancel booking. UTC instants for stored intervals, IANA timezone for recurring local schedules. Half-open intervals [start,end); active bookings on the same scoped resource cannot overlap. Atomic conflict check and insert in durable stores; cancellation releases capacity. Bounded recurrence expansion, explicit DST ambiguity/nonexistent time handling. Reminder events use existing Notification Core; no direct delivery. Audit scoped mutations without personal details.

Node/PHP and PostgreSQL/MySQL compatibility, synthetic tests. Check migration collisions before assigning numbered migrations. No external calendar sync, payment logic, production deployment, Dell or REG.RU. Start with single-resource bookings; multi-resource atomic reservations deferred until consumer demand. No real data.

## Release candidate integration notes

Node and PHP support single bookings, availability, cancellation with revision checks, and atomic weekly series of up to 52 occurrences. SQL schemas are unnumbered consumer integration assets; no production migrations applied. SQL transaction tests use synthetic drivers, not live database concurrency tests.

Reminder handlers prepare messages for the existing encrypted Notification Queue using a stable workspace/booking/revision key. Consumer owns scheduling, trusted destination resolution, consent and worker setup. Cancellation is checked before enqueue, not after enqueue; consumer must address stale queued messages before enabling live delivery. Direct Node delivery is retained for compatibility/testing only. No live provider tests. Remaining list API and audit integration must be checked before release acceptance.

## v0.1 acceptance boundary

Scoped bounded schedule listing is implemented in Node and PHP; CI #807 passed for commit 722a783. Calendar is a release candidate library for synthetic integration, not authorized for real-data operation. Transactional Audit integration is explicitly deferred to the consumer acceptance gate: mutation and audit/outbox must commit together, with scoped actor and record IDs and no contact details. Do not enable live reminders until stale queued bookings are checked before dispatch. Real PostgreSQL/MySQL concurrency, PHP runtime parity and consumer migration installation must be verified before production. No new audit subsystem is introduced.
