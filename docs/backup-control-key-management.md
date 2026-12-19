# Backup Control key management — draft contract

Status: design only; no deployment or real keys.

## Provider

A synchronous provider exposes active(scope) and resolve(scope, keyId, version).
Scope is the exact applicationId, environment and purpose backup-control-catalog-v1.
Both methods return a dedicated 32-byte AES key and its immutable keyId/version.
Identifiers are ASCII [A-Za-z0-9_-], 1–64 characters; versions are positive safe integers.
Missing, revoked or mismatched keys fail closed. No fallback to another scope or version.
Providers must return independently owned key bytes; callers erase temporary buffers where possible.
Never log or persist raw keys in snapshot metadata, GitHub or audit events.

## Rotation

Only the active key may encrypt. Previously active decrypt-only keys remain resolvable
for retained snapshots. A key version must never be reused with different material.
Revocation denies decryption; destruction requires a separate retention/holds and
recovery dependency review. Provider lifecycle and durable storage are external.

## Envelope

Keep the existing v1 plaintext and legacy IV/tag/ciphertext adapter unchanged.
A separate versioned envelope will carry bounded keyId/version metadata and random
96-bit IV, 128-bit tag and ciphertext. Authenticate envelope version, key reference
and full snapshot scope in canonical AAD. Digest covers the entire envelope.
Do not silently fall back to legacy decryption on malformed versioned input.
Legacy decoding is an explicitly selected migration path.

## Acceptance

Synthetic tests: rotation, old snapshot recovery, wrong scope/version, unknown and
revoked key, tampered header/tag/body, malformed bounds, Node/PHP parity.
Production KMS, key custody, deletion approval and live restore are not included.
