# S3-compatible private media object store

Application-local adapter; injected S3 transport and application-owned credentials. No central service, provider-specific account or production endpoint required.

- Store only validated encrypted v1 envelopes, never plaintext photos.
- Object key: fixed media/v1 prefix, SHA-256 of UTF-8 application ID, SHA-256 of UUIDv4 object ID, .json suffix. No user names or filenames.
- Bounded canonical base64 envelope fields and serialized object size; default 15 MiB, maximum 64 MiB.
- Put uses atomic If-None-Match: *; only a confirmed precondition failure returns false. Never emulate with HEAD then PUT.
- Replace for rotation requires an existing object and conditional If-Match with observed ETag. Concurrent changes fail closed. Rotation orchestration still requires its existing metadata coordination.
- Get returns null only for confirmed missing object; authorization, network, malformed body and size errors propagate. Enforce size during streaming, not just Content-Length.
- Delete is idempotent for current object visibility; versioned buckets, replicas and retention require separate lifecycle and erasure policy.
- Private bucket, block public access, least-privilege scoped credentials, TLS, no public URLs or ACLs. Server-side encryption optional defense in depth, not a substitute for application encryption.
- Transport must support conditional writes and bounded reads; unsupported providers fail qualification.
- Synthetic unit tests and disposable S3-compatible integration tests only. No Dell, REG.RU or production.
- Node and PHP adapters must share key derivation and envelope semantics. No production qualification until real provider compatibility and lifecycle review.

### S3 adapter verification

Node and PHP conditional object stores and injected SDK transports are implemented. Synthetic unit and cross-language wire tests passed CI 50472053907. The SDK command/stream tests use doubles; real SDK and disposable S3 endpoint qualification, IAM policy, versioning/erasure and deployment remain open. No production endpoints or credentials were used.
