# API Core v0.1

Independent Node.js and PHP library; no central gateway. PHP namespace SharedPlatform\ApiCore via root Composer. Node modules under packages/api-core.

Implemented: versioned exact REST routes, trusted scope and authorization callbacks, safe error envelopes, optional Security Core rate guard, HTTPS origin-allowlisted outbound client with bounded GET/HEAD retries, scoped API keys, Security Core encrypted provider tokens, signed webhooks with atomic processOnce contract, OpenAPI metadata generation.

Consumer owns authentication, authorization, audit, persistent key and webhook stores, routing, credentials and deployment. Before production, verify durable atomic replay handling, actor revocation policy, unauthenticated throttling, real transport TLS/timeout/no redirects, egress controls, response size limits, audit and secret-safe logging. PHP transport is injected; no network provider integration is included. OpenAPI metadata does not replace runtime validation. Rate limiting is optional until configured. No claim of full language parity beyond tested contracts.

CI #858 (51348215828) passed Node 22/24, mandatory PHP syntax and interoperability, existing database integration and remote backup checks. API tests use synthetic data and in-memory stores. Actual consumer database concurrency and deployment remain acceptance gates.

MyVocalDiary owns MVSEP adapter and persistent polling queue. No automatic replay of separation creation, no premium activation. No Dell, REG.RU or production connection during platform acceptance.
