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
