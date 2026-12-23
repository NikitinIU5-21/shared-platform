# API Core v0.1 — planned scope

Release order: finish Calendar Core, Billing Core, API Core, platform acceptance, v0.1, then MyVocalDiary integration.

API Core is an independent Node.js/PHP library instantiated by each consumer. No central gateway or shared runtime dependency. Reuse existing Auth, Security and Audit contracts; Notification Queue is for notification delivery, not a generic HTTP job queue.

Minimum scope: inbound REST request validation, scoped authorization, consistent errors, versioned routes and OpenAPI contracts; outbound HTTP client with explicit destination allowlists, timeouts, bounded retries only for safe/idempotent operations, redacted logs; API key lifecycle using existing security primitives; rate limiting; signed webhook verification with replay protection and idempotent handling. No arbitrary URL proxy, GraphQL, gateway deployment or external provider integrations.

Acceptance: synthetic tests for scope isolation, malformed requests, secret redaction, retry limits, webhook replay, and Node/PHP compatibility. Consumer-specific routing, storage and credentials remain consumer-owned. No Dell, REG.RU, production or real data. Estimates are planning assumptions, not measured effort.
