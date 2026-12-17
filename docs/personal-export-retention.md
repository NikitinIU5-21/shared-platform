# Account lifecycle phase 3: personal export and retention

No new migration. Use the existing account/profile/session tables, and notification history if enabled.

## Export

Node: createPersonalDataExport from auth-core/personal-export, with the PostgreSQL account lifecycle store. PHP: PersonalDataExport with PdoAccountLifecycleStore. Pass applicationId, trusted server-side authorize callback and the encryption key resolver for the existing profile/contact envelopes (including historical key IDs). exportAuth takes subjectId and trusted context. Authorization must explicitly approve export_personal_data and bind the subject to a recently authenticated user or an authorized administrator. The snapshot is consistent within one repeatable-read SQL transaction, includes disabled accounts when specifically authorized, and is decrypted in memory; no files are created. Missing keys, invalid envelopes and unsupported schema/fields fail the whole export rather than silently omit values.

The JSON-shaped result includes account metadata, the four supported profile fields (first/middle/last name and birth date), actual stored email/phone/Telegram/MAX contact values, provider names and consent records. It excludes password hashes, sessions, challenge/reset secrets, raw provider subjects, digests and ciphertext. The raw snapshot store is internal and must never be directly exposed over HTTP. The export can include historical profile fields that are no longer enabled in the application's current UI. It is not a full export of all personal data: product records, bot bindings, media files, notification content, audit logs and external services need separate adapters. Host controls secure delivery, short expiry, access checks, logging without contents and any product-specific redaction. No public links or automatic transmission.

## Retention

Node: createRetentionRunner from auth-core/retention and createPostgresRetentionStore from auth-core/postgres-retention-store. PHP: RetentionRunner and PdoRetentionStore. Configure retentionDays as a map of explicitly enabled categories:
- sessions, password_resets, invitations: number of whole days after expiry (0–36500).
- notification_history: number of whole days after last update (1–36500); only sent/failed jobs.
- omitted categories are never pruned.

Call runBatch with a category, trusted context and limit 1–1000 (default 100). The cutoff uses database time. The runner requires an authorization callback and a separate canPrune callback; neither defaults to allow. The latter must verify the application's category-wide hold/retention policy before each batch and return exactly true; unknown or held policy skips deletion. If individual records within a category are held, skip the entire category or use a custom adapter implementing per-record protection. The host must prevent hold changes during the batch or serialize with its legal-hold mechanism. No per-record hold registry, legal deadlines, or scheduler is implemented here.

Run from a per-app cron/worker when wired. Repeat batches as needed. Unexpired credentials and queued/retry/processing jobs are preserved. No account/profile/media/consent/audit data is deleted by this runner. Verification challenges and messenger attempts are intentionally excluded to avoid resetting anti-abuse windows. Pruning history also releases job idempotency keys; choose retention accordingly. No production changes.
