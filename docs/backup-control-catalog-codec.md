# Backup Control Catalog snapshot codec

Status: implementation step 1 — canonical encrypted snapshot codec. This is a library component; it does not connect to a server, database or external storage.

## API

```js
import {createBackupControlSnapshotCodec}
  from '@nikitiniu5-21/backup-core/control-catalog-codec';

const codec = createBackupControlSnapshotCodec({cipher});
// cipher.encrypt/decrypt must use a dedicated control-recovery key purpose
// and authenticate applicationId, environment, snapshotId and generation.

const sealed = codec.seal({
  applicationId, environment, snapshotId, generation,
  previousDigest, createdAt, schemaVersion,
  catalog, deliveryJobs, passportJobs, schedule,
  retention, drills, holds, audit
});

const snapshot = codec.open({
  applicationId, environment, snapshotId, generation,
  bytes: sealed.bytes, digest: sealed.digest
});
```

The codec returns a copy of ciphertext bytes, SHA-256 digest and canonical normalized metadata. The digest is an integrity locator for chain references, not an authentication mechanism; authenticity comes from the injected authenticated-encryption adapter. The cipher must use a dedicated control-recovery key, not backup chunk keys, passport keys or retirement-witness keys. Its authenticated context includes the exact application, environment, snapshot ID, generation and purpose string. Never reuse the same key/nonce pair; use a fresh AEAD nonce for every seal.

## Version 2 payload

Canonical JSON is encoded as a fixed-position array to avoid object-key ordering and duplicate-name ambiguity. Row collections are normalized into deterministic key order. Passport target rosters preserve source order and verified targets must be an exact prefix; other target sets are sorted. Maximum plaintext payload is 8 MiB; maximum row count per collection is 100,000; target roster max is 32. The format includes schema version and generation-chain predecessor digest.

Included metadata: backup catalog states, complete safe manifest pin metadata (object reference, size, key ID, eligible targets) and verified result evidence; delivery job state and attempt counters; passport job digest and verified target checkpoints; capture schedule configuration; retention intent; historical recovery-drill policy/outcomes; hold metadata; and bounded audit references.

Active lease state is not portable: leased jobs are serialized as pending and lease tokens/owners are never included. Schedule enabled state is preserved as historical configuration, but any reconstruction must restore schedules disabled. Drill outcomes are historical only and always return `restoreVerified=false` and `eligibility='unknown'`. This codec does not make a backup eligible for restore or retention deletion.

The v2 schema is intentionally strict and is not wire-compatible with the earlier draft v1. It adds a subject reference to each audit event so hold creation/release evidence remains linked after snapshot export and recovery. Unknown format versions, malformed identifiers, duplicate rows, invalid foreign references, mismatched manifest IDs, invalid target bindings, malformed timestamps and non-canonical payloads fail closed. Seal requires every collection, an explicit schedule (or null), rejects unknown fields, and enforces a null predecessor only for generation 1. This is a draft v1 correction: older draft payloads with sorted passport rosters or incomplete fields are not a supported migration source.

## Important boundaries

- The codec does not read SQL, create a consistent transaction snapshot, publish replicas, advance chain heads or reconstruct a database.
- The caller must obtain a consistent point-in-time database view under a trusted maintenance barrier and validate that the schema version is supported.
- The caller must encrypt the complete canonical payload before publication; only ciphertext may leave trusted application infrastructure.
- Never include passwords, API tokens, key material, filesystem paths, raw exception text, personal data or active lease tokens in the snapshot.
- Restoring this payload is a separate operation that classifies every row, quarantines incomplete state, restores schedules disabled, revalidates immutable objects and requires fresh recovery drills before retention decisions.
- Node/PHP cross-language compatibility vectors and codec parity are a subsequent implementation step.

Tests use an in-memory AES-256-GCM adapter with synthetic data. They cover canonical ordering, scope/generation binding, ciphertext tampering, malformed relationships, duplicates and bounds. This does not qualify a live key provider or production database.

