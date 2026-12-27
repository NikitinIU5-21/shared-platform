# PHP/MySQL verified self-registration

Draft PR #152. Target consumer: MyVocalDiary on PHP/MySQL, REG.RU. Existing consumers remain unchanged.

## Flow
RegistrationClaimIssuer normalizes email or E.164 phone, seals destination with Envelope, stores nonexclusive claim and sends a six-digit code via trusted delivery callback. Credential is random 32 bytes, stored as SHA-256; code is scoped HMAC. TTL 600 seconds, five attempts.
VerifiedRegistration enforces open self-registration policy, prepares account using AccountRegistration, then confirms under MySQL row lock. PdoAccountStore inserts active account and verified contact in caller transaction. Duplicate contact causes rollback. Claim is consumed in the same transaction. Lookup transition blocks finalization; changed lookup key invalidates outstanding claims.

## Boundaries
Internal services only. Never expose raw preparation/finalizer methods as HTTP endpoints. Caller must enforce request security, rate limits before issuance and expensive password hashing, safe delivery and generic responses. Use the same application scope and PDO connection throughout. No real personal data or production deployment yet.
Deferred verification is a separate unresolved flow; do not mark unverified contacts verified. Contact-based password login is implemented for verified contacts through ContactPasswordLogin, reusing PasswordLogin and atomic contact recheck. Role assignment and product UI integration remain pending. SMS provider not selected.

## Verification
CI #880 passed at aeef12b: secret scope, MySQL registration, duplicate rollback, replay, expiry, attempt exhaustion and invalid credential. Rollback/retry test at 6064296 awaiting CI #881. Concurrent independent connection tests, application scope mismatch checks, migration lifecycle/cleanup and production gates remain required.

## Update: CI #888
Commit 8294955 passed full CI, including normalized email/phone login, wrong password, missing and unverified contact rejection. CI #883 passed independent connection claim lock isolation. Deferred verification proposal is documented separately. Full concurrent distinct-claim account creation, stale contact snapshot regression, rate limiting, recovery and delivery integration remain open under #153.

## Recovery and stale contacts
CI #891 passed at 226af98, including rejection of a deleted contact snapshot during session creation. Existing AccountRecovery and PasswordReset are reused; integration test f64ae70 covers phone recovery, unverified denial, token replay and changed password (CI #892 pending). Delivery is synthetic. Recovery currently resolves contact before issuing a reset; review atomic contact binding at issuance and redemption, including removal/reassignment and invalidation of outstanding reset tokens, before public rollout. Do not treat successful basic recovery tests as completion of this security gate.

## Recovery security verification
CI #898 passed at 931c5af. MySQL recovery now rechecks verified contact ownership and digest under transaction locks before reset issuance. Contact deletion revokes all outstanding account reset tokens in the same transaction. Tests cover stale contact issuance and redemption after deletion. Lookup transition recovery fails closed. Existing non-MySQL recovery paths are unchanged. Remaining gates: deferred verification product policy, delivery providers, rate limiting, distinct-claim concurrency and product integration.

## Product integration checklist (2026-12-25)
- Apply migrations 034 and 035 after existing Auth/Security migrations in an isolated application database.
- Configure RegistrationRateGuard with Security Core RateLimiter and PdoRateLimitStore, using a separate secret and trusted server-derived source identity. Pass the guard to DeferredRegistration, RegistrationClaimIssuer and VerifiedRegistration; never expose unguarded constructors through public endpoints. Fixed windows: 10 begins/source, 10 issues/source, 3 issues/normalized destination, 30 confirmations/source per 600 seconds. Five wrong codes per claim remain enforced.
- Use issueForOnboarding for pending accounts and activate for confirmation; normal session TTL 86400 seconds, restricted session default 3600 seconds. Store tokens in secure HttpOnly cookies at the product boundary, enforce CSRF and scope authorization.
- PdoRegistrationCleanup::purgeExpired removes expired claims and onboarding credentials only, default batch 500 per table, application scoped. Pending account deletion is deliberately not automatic; define retention and use lifecycle orchestration for related data. No scheduled job activated.
- Real delivery provider, consent versions, password login/recovery rate limits and public endpoint security are product acceptance gates. No production PII until these are verified.
- CI #915 passed bound proof and session activation; #921 failed on duplicate test migration initialization, fixed in d3133ba. #924 pending at time of writing.


## Deferred registration: ordinary contact/password re-entry (PR #165)

A pending account may re-enter through the same ordinary email/phone + password login path after logout. `ProfileService::setPendingContact` persists the normalized contact in an encrypted envelope and HMAC lookup index, but only when the owning account is in `pending` status. `findPendingContact` returns only an unverified contact belonging to a pending account. `PendingContactPasswordLogin` applies the registration rate guard, verifies the existing Argon2id password (including a dummy hash path for non-matches), and issues only an onboarding-scoped session. It does not activate the account or issue a full authenticated session. Once the account is activated, this pending-only login path refuses access; ordinary active-account login remains the verified-contact path.

MySQL integration coverage verifies wrong-password rejection, successful contact/password re-entry, logout followed by another ordinary login, onboarding session resolution/revocation, and refusal after activation. PR #165 merged as `69da2da1595e7686e95eb006b4d4aafd74f968d9`; all required CI checks passed. This does not complete product integration or authorize production use. Consumer HTTP/CSRF/Origin controls, rate-limit wiring, session cookie handling, legal consent, and real delivery remain application-owned gates.


### Optional onboarding email link

Pass the trailing `emailLink: true` option to both `RegistrationClaimIssuer` and `VerifiedRegistration`, with a configured registration rate guard. Only onboarding-bound email claims are issued in this mode. The delivery callback receives `claimId`, `credential`, `code` (256-bit random hexadecimal link proof), destination and TTL; the public issuance result deliberately contains no link secrets. Send the proof only to the verified destination, over the application's configured HTTPS origin. Confirm via the existing `activate` operation with a valid onboarding session for the same subject. A link is single-use, expires after 24 hours, and is not accepted by the six-digit mode. Database-side named locks serialize issuance per application and destination, preserving at least 60 seconds between issued links (including delivery failures); existing source and destination limits also apply. No migration is required. Do not log link secrets or expose them in public API responses. Legacy code issuance and verification are unchanged.
