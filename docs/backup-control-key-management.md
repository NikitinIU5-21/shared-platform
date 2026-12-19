# Backup Control key management — draft contract

Status: experimental Node/PHP implementation; interoperability CI passed; no deployment or real keys.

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

## BCK2 binary layout
Four ASCII magic bytes BCK2, one unsigned key-ID length byte (1–64),
eight-byte unsigned big-endian key version (1–9007199254740991),
ASCII key ID, 12-byte random IV, 16-byte GCM tag, ciphertext (1–8388608 bytes).
AAD is the exact header through key ID followed by UTF-8 JSON of the positional
array [applicationId, environment, snapshotId, generation, purpose].
The existing snapshot codec computes the digest over the entire encrypted envelope.
Malformed headers are rejected before key lookup. No legacy fallback.
Node provider tests passed in CI 50443811012; PHP provider CI 50444046865 passed.
PHP envelope and bidirectional interoperability tests passed CI 50444201838.
Provider callbacks must transfer independently owned key material; PHP copy-on-write
and runtime internals prevent guaranteed erasure of all copies.


**Backup Control BCK2 (2026-12-19):** Experimental scoped Node/PHP key providers and authenticated versioned envelopes implemented. Rotation, revoked keys, tamper rejection and bidirectional interoperability passed all five CI jobs in [run 50444201838](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50444201838). Additional malformed-header tests are pending verification. Production key custody, durable provider lifecycle, integration with the full backup recovery workflow and live restore remain open. No Dell, REG.RU or production deployment.


**Keyed snapshot integration and retirement assessment (2026-12-19):** Node/PHP BCK2 integration with the canonical snapshot codec passed CI [50444406637](https://github.com/NikitinIU5-21/shared-platform/actions/runs/50444406637). Node/PHP advisory retirement assessment checks reported snapshot, replica, hold and recovery-passport dependencies; incomplete or malformed inventory blocks eligibility. It never authorizes destruction. Parity tests are implemented; CI 50444527982 is pending. Trusted inventory completeness, freshness, concurrency fencing and durable key lifecycle remain external prerequisites. PR #122 is draft and stacked on #121. No production deployment.
