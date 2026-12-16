# v0.3 — session contract (experimental)

Node.js and PHP use the same session semantics: opaque random 32-byte token, lowercase hexadecimal wire encoding, SHA-256 digest stored instead of bearer token, scoped by application. Identifiers are printable ASCII without spaces, 1..256 bytes. Timestamps are integer UTC epoch seconds. Default TTL 24h; configurable 60 seconds to 30 days; expiration is exclusive. No automatic sliding expiration. Revocation is idempotent and scoped. Store adapters must enforce unique (applicationId,digest), atomic insertion/revocation, reject malformed data and avoid logging credentials. Store failures propagate; applications must fail closed.

Records contain applicationId, subjectId, digest, createdAt, expiresAt, optional revokedAt. Verify rejects expired, revoked or mismatched records. Subject is a server-side ID only; roles and account state must be checked on each protected operation. Revocation cannot cancel already authorized in-flight requests. These functions are not HTTP authentication middleware and must only be invoked after verified credentials; never trust a client-supplied subject or application scope.

## Production integration gates
- Real DB adapters and integration tests; per-app isolation; cleanup and account-wide revocation; session rotation after sign-in or privilege change.
- HTTPS, Secure/HttpOnly/SameSite cookies, CSRF defenses, no tokens in URLs or logs, rate limits, secure password reset and email verification.
- OAuth/OIDC: provider-specific configuration, exact redirect URI, single-use state, PKCE where supported, verified identity and issuer/audience/nonce where applicable, explicit account linking, no automatic linking solely by email. Use reviewed provider libraries where practical.
- Existing password hashes and sessions require separate migration plan; no forced rehash or conversion.
- No production credentials, real accounts or application integration in this PR. Independent security review required.

Test fixtures use memory only; never use them as a production store. PHP and Node implementations are intentionally separate, with common semantics. No registry release yet.
