# API Core v0.1 — planned scope

Release order: finish Calendar Core, Billing Core, API Core, platform acceptance, v0.1, then MyVocalDiary integration.

API Core is an independent Node.js/PHP library instantiated by each consumer. No central gateway or shared runtime dependency. Reuse existing Auth, Security and Audit contracts; Notification Queue is for notification delivery, not a generic HTTP job queue.

Minimum scope: inbound REST request validation, scoped authorization, consistent errors, versioned routes and OpenAPI contracts; outbound HTTP client with explicit destination allowlists, timeouts, bounded retries only for safe/idempotent operations, redacted logs; API key lifecycle using existing security primitives; rate limiting; signed webhook verification with replay protection and idempotent handling. No arbitrary URL proxy, GraphQL, gateway deployment or external provider integrations.

Acceptance: synthetic tests for scope isolation, malformed requests, secret redaction, retry limits, webhook replay, and Node/PHP compatibility. Consumer-specific routing, storage and credentials remain consumer-owned. No Dell, REG.RU, production or real data. Estimates are planning assumptions, not measured effort.

## First consumer reference: MyVocalDiary (2026-12-23)

Source of truth: [MyVocalDiary architecture memorandum](https://github.com/NikitinIU5-21/music/blob/docs/architecture-2026-12-23/docs/architecture-memorandum-2026-12-23.md) (branch `docs/architecture-2026-12-23`). The selected external provider is **MVSEP / BS Roformer**, not Soundza. The consumer-specific MVSEP adapter stays in `music`, not in API Core. Verified consumer-side endpoints: `GET /api/app/user`, `POST /api/app/disable_premium`, `POST /api/separation/create`, `GET /api/separation/get`; downloading results was also tested. Specific `sep_type` and `add_opt` parameters must remain in the adapter, never generic API Core configuration defaults.

API Core provides the allowlisted HTTP transport, server-side credential handling, timeouts, bounded retries of demonstrably safe/idempotent calls, redaction and webhook verification where applicable. **Never automatically retry MVSEP create on a timeout** unless the provider's idempotency/reconciliation guarantee is verified; record provider job identity and reconcile status instead. REG.RU owns application API and persistent job queue; the future Dell worker handles storage/FFmpeg/authorized delivery. No MVSEP keys, audio data, Dell, REG.RU, premium activation or production operations during platform tests. Verify MVSEP commercial terms and quota before consumer deployment. This reference does not add provider-specific work to the v0.1 API Core scope.
