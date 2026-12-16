# Request Security — framework-neutral building blocks

This module adds reusable request-security primitives, not an HTTP server or a central security service. Each application keeps its own users, sessions, database, keys, HTTP framework and provider credentials. The application adapts its own middleware/controller to call these functions and supplies storage implementations for rate limits and audit events.

## CSRF and browser origin checks

Use a separate random 32-byte CSRF HMAC key for each application and environment. Keep it in that application's secret manager; never commit it or reuse it as an encryption, HMAC lookup, session or OAuth key. The token is stateless, short-lived (default 15 minutes; allowed 1–60 minutes), and cryptographically bound to the application ID and the server-verified session ID.

For browser sessions:
1. Issue a token after authentication and expose it using a secure double-submit cookie pattern.
2. Set the cookie Secure, SameSite=Lax (or stricter where possible), and scope it narrowly. The CSRF cookie must be readable by the browser client; keep the actual session cookie HttpOnly.
3. Require the client to echo the CSRF token in a dedicated request header. The application passes the cookie value, header value and server-verified session ID to verifyCsrfRequest.
4. For unsafe methods (POST, PUT, PATCH, DELETE), require an exact canonical Origin from the application's allowlist and reject Sec-Fetch-Site: cross-site. Safe methods are GET, HEAD, and OPTIONS; never mutate state through GET.
5. Reject missing or malformed Origin on browser mutation routes. Machine-to-machine endpoints need a separate explicit authentication policy; do not silently bypass browser checks based on a missing header.

The helpers do not parse cookies, issue HTTP responses, set headers or authenticate sessions. The caller must authenticate the session before using its server-side ID. Never trust a session ID supplied by the request body.

## Rate limiting

createRateLimiter requires a storage adapter with an atomic increment operation. The library HMACs (applicationId, scope, identity) with a separate 32-byte lookup key before storage; the raw IP/login/contact identifier is not passed to the store. A fixed-window bucket is capped at limit + 1; the store must atomically increment, return the resulting count, and expire the bucket at expiresAt. The PHP RateLimitStore contract has the same semantics.

Use separate scopes for sign-in, registration, password recovery, contact verification, OAuth start/callback and other sensitive operations. Apply multiple limits where appropriate (for example source IP and normalized account identifier); do not rely on a single global bucket. Return HTTP 429 and a bounded Retry-After based on the returned value. Normalize identifiers consistently before hashing. Never log the raw identity or HMAC lookup key.

The library intentionally does not ship a process-local limiter as a production fallback. A process-local map is not safe across workers or restarts. Each application must implement the atomic store in its own database or another durable, shared-by-that-application backend. This does not create a shared central server: the storage remains application-owned and isolated.

## Audit events

AuditLogger accepts only a fixed set of fields: action code, outcome, reason code, opaque actor/subject IDs, request ID, HTTP method, route template and status code. Extra fields are rejected so a caller cannot accidentally pass passwords, tokens, email, phone, IP addresses, request bodies or arbitrary provider responses. Route values must be static route templates, not concrete paths or query strings.

The application supplies an append-only AuditStore. Store events with restricted read access, retention limits, integrity/backup controls and an explicit deletion policy. Do not put credentials, reset URLs, OAuth state/code, CSRF tokens, raw IP addresses, contact values, message bodies or free-form user input into audit events. Use controlled reason codes. For high-value security actions, treat an audit-store failure as an operational error rather than silently pretending the event was recorded.

## Storage contracts and operational requirements

- Rate-limit increments must be atomic across all application workers and instances. The key is (application_id, bucket_digest, window_start); cap the count at max_count and expire after expires_at.
- Audit append must be immutable and scoped by application_id; the caller should not have update/delete permissions on ordinary event writes.
- Keep rate-limit and audit stores separate from user-facing profile data where practical. Define per-application retention and access controls.
- Use distinct keys per application and environment. Rotate HMAC lookup keys with a planned dual-key/reindex procedure; the CSRF key can be rotated by invalidating all outstanding CSRF tokens.
- These primitives do not replace authentication, authorization, HTTPS, CSP, secure cookie configuration, session revocation, provider-side abuse controls or independent security review.

## Compatibility and tests

Node.js and PHP implement the same CSRF token format and rate-limit bucket digest. Tests use synthetic keys, sessions, identities and in-memory fake stores only. No application repository, production database, secret, live endpoint or central service is modified or created.

## PDO storage adapters

`PdoRateLimitStore` and `PdoAuditStore` are available for MySQL and PostgreSQL. Construct each adapter with the application's PDO connection and its fixed application ID. The adapter rejects attempts to write another application's namespace. Apply `database/mysql/007_request_security.sql` or `database/postgresql/007_request_security.sql` only to that application's database.

The rate-limit adapter uses one atomic upsert per increment and caps the persisted count at the requested limit. The MySQL implementation uses `LAST_INSERT_ID(expr)` to return the count produced by that atomic statement; PostgreSQL uses `RETURNING`. Share the same database connection across the app's workers, not the same application ID or lookup key across apps. Remove expired rate-limit rows with an application-owned scheduled cleanup query.

The audit adapter accepts only the versioned allowlisted event schema, stores JSON/JSONB, rejects cross-application writes and does not expose update/delete methods. Use separate database credentials for ordinary application operations and audit retention/administration where practical. The application DBA must grant the runtime account INSERT and SELECT only on the audit table; retention/deletion belongs to a separately controlled maintenance role and policy. These adapters do not install middleware, choose retention periods or automatically redact arbitrary data passed outside AuditLogger.
