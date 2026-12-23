# Calendar Core v0.1

Independent library; application owns database and configuration. First consumer MyVocalDiary. No central service.

Trusted applicationId/workspaceId/actorId context; explicit authorization for each operation. Opaque resource and booking IDs. Resources represent staff or rooms; contact references are opaque IDs, not copied personal details.

Minimum API: create resource, set availability, create/get/list/cancel booking. UTC instants for stored intervals, IANA timezone for recurring local schedules. Half-open intervals [start,end); active bookings on the same scoped resource cannot overlap. Atomic conflict check and insert in durable stores; cancellation releases capacity. Bounded recurrence expansion, explicit DST ambiguity/nonexistent time handling. Reminder events use existing Notification Core; no direct delivery. Audit scoped mutations without personal details.

Node/PHP and PostgreSQL/MySQL compatibility, synthetic tests. Check migration collisions before assigning numbered migrations. No external calendar sync, payment logic, production deployment, Dell or REG.RU. Start with single-resource bookings; multi-resource atomic reservations deferred until consumer demand. No real data.
