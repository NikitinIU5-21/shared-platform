# Security Core — key management and envelope rotation

## Scope and trust boundary

Security Core accepts raw 32-byte AES-256 keys and versioned AES-256-GCM envelopes. The KeyProvider is a small adapter contract; it does not store or provision secrets. The host application loads keys from its secret manager, KMS, protected environment or mounted secret file and supplies a synchronous resolver. Do not put keys in this repository, SQL rows, application configuration committed to source control, logs, or test artifacts.

Each application and environment must use independent encryption keys and independent HMAC lookup/code keys. Never share a production key with staging, CI or another application. Key IDs are non-secret, immutable identifiers (for example profile-2026-12-a); never reuse an ID for different key material. The active key ID is configured at application startup.

Node.js usage:

    import {createKeyProvider} from '@nikitiniu5-21/security-core/key-provider';
    import {rotateEnvelope} from '@nikitiniu5-21/security-core/rotation';

    const keys=createKeyProvider({
      activeKeyId:'profile-2026-12-b',
      resolveKey:keyId=>secretManager.getLoadedKey(keyId)
    });
    const rotated=rotateEnvelope(existingEnvelope,{
      keyProvider:keys,
      context:{applicationId:'my-app',ownerId:subjectId,objectId:'profile'}
    });
    // Persist rotated.envelope only after the database write succeeds.

PHP usage:

    $keys = new KeyProvider('profile-2026-12-b',
        fn(string $id): string => $secretManager->getLoadedKey($id));
    $result = EnvelopeRotation::rotate($envelope, $keys, [
        'applicationId' => 'my-app',
        'ownerId' => $subjectId,
        'objectId' => 'profile'
    ]);

The resolver must return exactly 32 raw bytes for known IDs and fail closed for unknown IDs. Load the complete required key set before serving requests. Do not silently fall back to another key when an ID is missing. Key IDs and associated-data identifiers use printable ASCII to keep Node/PHP envelopes interoperable.

## Safe rotation procedure

1. Generate a new independent 32-byte key in the secret manager. Assign a new immutable key ID.
2. Deploy the new key to every instance while keeping the old key available. Do not change the active key yet.
3. Switch the application's active key ID to the new ID. New envelopes are now written under the new key; old key IDs remain readable.
4. Back up the database and verify the backup can be restored in an isolated environment with both old and new keys.
5. Rotate existing envelopes in bounded batches. For each record: read its object identifiers, decrypt using the envelope's own keyId and exact associated-data context, encrypt with the active key, then compare-and-swap/update the record. Never change the associated-data context or overwrite a concurrent user update. Keep a cursor and record counts, not plaintext.
6. Repeat until a scan confirms no live database envelope references the old key. Include profiles, contacts, media metadata, notification payloads and any other encrypted objects owned by the application.
7. Keep the old key available for the full backup-retention period and any disaster-recovery copies. A database restore from a pre-rotation backup still needs the old key.
8. Only after restore drills and retention expiry may the old key be disabled and eventually destroyed under the application's key-management policy.

rotateEnvelope is a pure single-envelope helper. It does not scan tables, persist data, run migrations, manage cursors, or retire keys. Applications must implement bounded batch jobs with their own database adapters and audit trail. Do not rotate HMAC lookup keys with this helper: changing an HMAC key changes indexed digests and requires a separate dual-read/reindex/cutover procedure.

## Backup and restore drill

For every application/environment, periodically verify in an isolated environment that:
- database backup and required encrypted object-store backup can be restored;
- all referenced historical encryption key IDs are available;
- a sample profile, contact and media envelope decrypts only with the correct application/owner/object context;
- the application can start with the restored key configuration;
- no secrets or plaintext are written to test output;
- restore access and key access are separately authorized and logged.

Do not run restore drills against production data in a public CI job. CI uses synthetic keys and data only.

## Compatibility and tests

Node.js and PHP use the same envelope format, AAD tuple and printable-ASCII identifier contract. tests/key-management.test.js, php/security-core/tests/key-management.php and interop/envelope.test.mjs cover provider validation, defensive key copies (Node), rotation, no-op rotation, context binding and Node/PHP interoperability.
