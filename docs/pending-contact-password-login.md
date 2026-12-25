# Pending contact password login — implementation contract

Related: shared-platform#163.

## Why this is a separate flow

Current `ContactPasswordLogin` intentionally resolves only verified contacts. `DeferredRegistration` creates a pending account with a random opaque login and a short-lived onboarding token. Therefore it cannot support repeat sign-in using the supplied email/phone: the contact is not persisted as an account selector and must not be silently promoted to verified.

Do not weaken `ContactPasswordLogin`, `PasswordLogin`, `PdoAccountStore::commitSessionIfCurrent`, or the active-account check.

## Proposed data model

Add a separate InnoDB table `shared_auth_pending_contact_claims`:
- `application_id`, opaque `claim_id`, `subject_id`, `channel` (email|phone)
- `lookup_key_tag`, `lookup_digest` (HMAC over normalized contact and application)
- `contact_envelope` (authenticated encryption of normalized contact; never plaintext)
- `created_at`, `expires_at`, `consumed_at`, `attempt_count`, `revoked_at`
- unique key on (application_id, lookup_key_tag, channel, lookup_digest) for active claim ownership, plus expiry and subject indexes.
- All lookups are app-scoped. Key rotation must follow the existing contact lookup campaign; do not invent a parallel key lifecycle.

A claim is temporary and never appears in `shared_auth_contacts`. It is not a verified contact and must never satisfy verified-contact login or password recovery.

## Registration and repeat sign-in

1. Normalize email/phone with the same canonicalization used by ProfileService.
2. Before creating a claim, check the verified-contact index under the existing lookup lock. If already owned by a verified account, do not disclose that fact and do not create a pending claim.
3. Create pending account + onboarding session + encrypted pending claim in one DB transaction. A uniqueness collision returns the same generic registration response; never transfer a claim.
4. Provide a separate `PendingContactPasswordLogin` service. It resolves only a live pending claim, verifies the account's Argon2id password using the same parameters and dummy-hash path, checks account status=pending and claim expiry/revocation, then issues a distinct onboarding session. It must not issue an authenticated session.
5. The onboarding session remains scoped to the same subject and expires quickly. Revoke prior onboarding credentials on successful re-login or apply a bounded multi-session policy.
6. If multiple live claims are ever found for the same normalized contact (legacy/race/corruption), deny generically; never select the newest or first row.
7. Registration and login endpoints use separate rate limits by source and keyed contact digest. Responses must not reveal whether a verified or pending contact exists.

## Restricted onboarding scope

Product application must explicitly allowlist onboarding operations. Deny by default:
- account export and deletion requests that require verified identity;
- password reset/recovery;
- Telegram linking/notifications;
- any public profile, teacher/student discovery, invitation issuance, billing, media upload or privileged CRM operation.
Only allow onboarding status, editing non-sensitive draft profile data, logout, and starting contact proof. Do not equate onboarding with authenticated.

## Later proof and activation

With delivery enabled, a valid one-time proof must be bound to the exact claim, subject, channel and current onboarding session. In one transaction:
- lock claim, account and verified-contact lookup key;
- ensure claim is live, not consumed/revoked, attempts remain;
- ensure no verified contact is already owned by another subject;
- insert verified contact in `shared_auth_contacts`;
- activate account;
- consume claim and revoke all onboarding sessions;
- issue a fresh authenticated session only after commit.
Any failure rolls back all mutations. Existing verified contacts are never reassigned.

## Tests required before merge

- pending registration and subsequent password login by email and phone;
- wrong password and dummy-hash timing path;
- expired/revoked/consumed claim;
- duplicate claim collision and verified-contact collision;
- two concurrent registrations and two concurrent confirmations;
- existing verified account remains the only verified owner;
- two applications cannot observe each other's claims;
- onboarding token rotation, fixation and replay;
- onboarding endpoint allowlist and explicit denial of export/delete/recovery/notifications;
- proof activation is atomic and issues authenticated session only after proof;
- email/Telegram delivery disabled returns delivery_unavailable while retaining pending account;
- existing verified contact login and recovery tests unchanged.

## Rollout

Schema migration first; deploy library and app integration with registration disabled; run migration and integration tests on staging; inspect logs for PII; then Preview and explicit Apply. No production config or registration flag is changed by this branch.


## Migration 036 storage notes

Migration `036_pending_contact_claims.sql` creates app-scoped storage with an authenticated-encryption envelope, HMAC lookup digest, bounded attempts, explicit lifecycle state and a generated nullable active digest enforcing one active claim per application/channel/key-tag/digest. Expired claims must be atomically transitioned to `expired` before a new claim is accepted; do not rely on a time-dependent generated index. Until a reviewed cleanup worker exists, expired active rows fail closed and may temporarily block reuse. Key rotation must use the existing contact lookup campaign and must not allow parallel active claims under different key tags; implementation must check every accepted lookup key version under a shared lock before insert.


## Canonical lookup integration

Pending registration and pending password re-entry must use `ProfileService::preparePendingContactClaim()` and `ProfileService::pendingContactLookup()` respectively. This keeps normalization, HMAC digest derivation, encryption envelope AAD and key-version transition behavior inside the existing profile security boundary. Pending login must not accept lookup digests or tags from an HTTP caller and must fail closed while lookup-key transition is configured.
