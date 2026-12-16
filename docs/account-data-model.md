# Account and profile data model (experimental)

## Separation of identity, authentication and profile

- `shared_auth_accounts` stores the app-scoped account ID, login, public display alias, password hash and account status. The alias is not a legal name.
- `shared_auth_profiles` stores the optional personal profile as an encrypted envelope. Its payload supports `firstName`, `lastName`, `middleName`, and `birthDate` (ISO YYYY-MM-DD). The application config decides which fields are allowed or required.
- `shared_auth_contacts` stores one or more encrypted contact endpoints: `email`, `phone`, `telegram`, and `max`. Telegram/MAX values are opaque verified handles or platform IDs; do not assume an API format. A separate keyed HMAC digest enables exact lookup and uniqueness checks without storing searchable plaintext. Encryption and HMAC keys are distinct, app-scoped secrets.
- `shared_auth_external_identities` maps provider subjects to local account IDs. Never auto-link by matching email or name.
- `shared_auth_password_resets`, `shared_auth_invitations`, and `shared_auth_sessions` store only token digests.
- `shared_auth_consents` records purpose, document version and timestamps; it is not a substitute for application-specific legal review.

All rows are scoped by `application_id`; cross-application profile/contact lookup is prohibited. Applications use separate encryption and HMAC keys. No shared global user profile is created.

## Encryption

Full name, date of birth and contact values must be encrypted with Security Core AES-256-GCM before persistence. Store the complete versioned envelope (including key ID) in JSON/JSONB. Associated data binds each envelope to application ID, account subject ID and object/contact ID, preventing ciphertext substitution across users/apps/objects. Keys stay outside source control and the database. Use separate keys for encryption and HMAC lookup; provide a key resolver for rotation. Database backups therefore contain encrypted profile/contact values, not plaintext.

Do not put real personal data in tests, fixtures, logs or GitHub issues. The database adapters accept already-encrypted envelopes and never log their contents.

## Collection policy

Presence in the schema does not mean collection is mandatory. Each app declares allowed/required fields server-side. MySportDiary can collect only a nickname/login; MyVocalDiary may request a legal name or verified teacher contact if its workflow requires it. Do not accept the app's requested-field list from the browser. Consent/purpose, retention and deletion policies remain app-specific.

## Contact verification

Saving a contact creates it as unverified. Only a trusted server-side verification flow may mark it verified. Recovery and account lookup must use verified contacts only, return generic responses, rate-limit requests and avoid account enumeration. Never accept `verifiedAt`, `subjectId`, `applicationId`, authorization flags or consent timestamps directly from browser input.

## Status

This migration and storage contract are experimental. Before production: run both database integration suites, review transaction isolation/race behavior, implement key management/rotation and contact verification delivery, add deletion/export/retention workflows, and obtain security/privacy review.
