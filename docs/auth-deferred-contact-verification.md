# Deferred contact verification — proposal, issue #153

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
