# Deferred contact verification — proposal, issue #153

> Latest integration checkpoint (supersedes older status notes): 26.12.2026: PR #164 merged at `7ad69a47f80a7757040b93b2673864a6773f3d9a`, pinned by MyVocalDiary. Secure pending-account continuation reuses DeferredRegistration, with password and separate credential (product TTL 7 days); no new migration or unverified-contact login. Pending cleanup retention 30 days in product; scheduling not activated. Consumer PR #12/#10 merged; combined synthetic checks passed, code-only Apply [51869084479](https://github.com/NikitinIU5-21/music/actions/runs/51869084479) installed consumer SHA `30d9aef85a9a9f6aaddf060f6275bc98ae057be1`. Registration remains disabled, legal publication and live delivery outstanding. No general production admission, no change to v0.1.0 tag, no MySportDiary migration. Consumer status: [MyVocalDiary master plan](https://github.com/NikitinIU5-21/music/blob/main/docs/MASTER-PLAN.md).


MyVocalDiary requires immediate access to a minimal cabinet after registration. Contact ownership is not established until proof succeeds.

## Proposed boundary
- Create a pending account with opaque internal login and restricted onboarding session. Never grant normal active-account permissions through this session.
- Keep unverified destination in a nonexclusive encrypted claim, not in the unique verified contact index. Multiple pending claims must not prevent the legitimate owner from registering.
- Permit onboarding/profile preview and verification resend only. No invitations, student links, calendar sharing, password recovery or contact-based login before proof.
- On verification, atomically bind the contact to the same pending account, activate it, consume proof, revoke restricted sessions and issue normal session.
- Existing verified owner wins; never transfer ownership or merge accounts automatically.
- If the user closes the browser before verifying, require a fresh proof or a secure onboarding credential; never resolve an ambiguous unverified email to an account by password alone.
- Expire and clean up abandoned pending accounts and claims with documented retention.
- Apply issuance and verification rate limits, generic responses and synthetic test fixtures.

## Open decisions
Product acceptance of restricted cabinet and return-after-browser-close UX; pending retention duration; email/SMS delivery provider. No implementation or production approval implied.

## MyVocalDiary product decision (2026-12-25)
User approved proceeding with restricted onboarding: cabinet, own profile and private calendar settings allowed; invitations, teacher/student linking, lesson booking, contact/password login and recovery require verified contact. Activation preserves the same subject. Restricted credentials must not authorize normal application sessions. This is product policy, not yet implementation. Retention and delivery provider remain undecided.

## Implementation status (2026-12-25)
PHP/MySQL migrations 034/035, pending account and onboarding session creation, encrypted claim subject binding, verified contact activation and normal session issuance are implemented in draft PR #152. Bound claims require a valid onboarding session at issuance; both finalizers enforce the encrypted subject binding. Activation consumes the claim, binds contact, activates account, revokes onboarding sessions and inserts the normal session in one transaction. Normal session TTL is currently 86400 seconds. CI #909 passed before the binding changes; #913 exposed missing binding enforcement, fixed in 9f536a4. CI #915 is pending verification. Remaining gates: full green CI, lifecycle cleanup, rate limiting, delivery integration, consent enforcement in product, and product acceptance. No production deployment.


## Correction to PR #164 — one registration flow (2026-12-26)

The parallel pending-contact registration implementation is superseded. Do not add a unique index or another registration service for unverified destinations. Existing migration 035, DeferredRegistration, RegistrationClaimIssuer, VerifiedRegistration (email and Telegram), and verified-contact login/recovery remain authoritative.

For browser-close/expired short session, an application may opt into secure credential continuation with `DeferredRegistration(..., guard: $guard, resumeTtl: 86400)`. The feature is off by default. Begin returns a separate random `resumeCredential` with prefix `r1_` and `resumeTtlSeconds`. The app stores this separately in a narrowly scoped Secure, HttpOnly, SameSite persistent cookie (or provides a secure offline continuation credential), never in URLs, logs or localStorage. The user must supply their existing password to `OnboardingResume::resume()`. Source identity is trusted server context. The continuation credential itself cannot resolve as a cabinet token. No unverified contact is used as an account selector: a password plus an unverified email/phone alone is deliberately insufficient. A lost continuation credential needs fresh verified proof or support; no contact-based recovery of the pending subject is introduced here.

The original 035 table stores a domain-separated digest of the continuation credential with a fixed absolute expiry (configurable; maximum 7 days, not retention policy). Resume checks password, locks the same account, rechecks pending state/hash/expiry, atomically revokes prior restricted tokens and rotates both credentials without extending the original deadline. Email and Telegram activation revoke both via the existing subject-wide onboarding revocation. Explicit logout with a current onboarding token calls `revokeAll()` and clears both cookies. If the short session is expired, the app must not silently call resume on logout; clear the cookie and explain that server-side expiry remains. New password/contact recovery and data export still require verified contact. No new migration, no exclusive pending index, no app-level scope change.

The product integration must opt in explicitly, enforce CSRF and endpoint allowlist, keep both tokens out of client-visible logs/URLs, use generic failure responses, and run manual Preview acceptance. Abandoned-account retention and recovery when all continuation credentials are lost remain open. No production rollout or registration flag change; consumer integration is not yet included.


## Abandoned pending account retention (2026-12-26)

Auth Core exposes `PdoRegistrationCleanup::purgeAbandonedPending(applicationId, retentionSeconds=2592000, batch=100, beforeDelete=null)`. It removes only pending accounts older than the selected retention period that have no verified contact, deletes all onboarding credentials for each subject, and deletes the account inside one bounded transaction. Account-owned Auth Core rows cascade with account deletion. Applications must use the callback to remove application-owned rows in the same transaction. The method locks selected account rows so activation and cleanup serialize; active accounts and accounts with a verified contact are preserved. MyVocalDiary's approved retention is 30 days. A trusted CLI job should preview before apply; production scheduling remains a separate rollout gate.
