# Media image processor — implementation plan
Independent application-local adapter; no central server.
Use an injected maintained Sharp/libvips runtime for Node, and a separately qualified PHP codec.
Accept only JPEG, PNG and WebP; reject animated or multi-page input, unknown formats and truncated input.
Bound input bytes before decoding; bound decoded pixels and dimensions before and after orientation.
Apply EXIF orientation, re-encode into an allowed format without metadata preservation.
Reject output exceeding byte or dimension limits. Verify actual output format and dimensions.
Never log raw image bytes, EXIF, filenames or personal data.
Synthetic fixtures must exercise real decode/re-encode, orientation, metadata removal,
malformed images, oversized dimensions, animation and output limits.
Adapter flags are not independent proof of metadata removal; inspect generated output in tests.
Pin and maintain codec dependencies in the application runtime. No production qualification
until dependency review, resource isolation and real codec tests pass.
No Dell, REG.RU, production or real user photos.

## Implementation status
Node adapter: `@nikitiniu5-21/media-core/sharp-processor`, injected Sharp runtime. CI 50444927281 passed initial real JPEG/PNG/WebP, orientation and metadata tests. CI 50444975558 passed GPS stripping and 146 Node 24 unit tests but failed the animation fixture; distinct frames were added and subsequent CI passed.
PHP adapter: `SharedPlatform\\Media\\ImagickMediaProcessor::process`, supplied as a closure to MediaService. Synthetic codec tests and encrypted lifecycle passed CI 50446288492.
PHP header and pixel checks do not replace process-level resource limits. Before deployment require a dedicated worker with restrictive ImageMagick policy (only JPEG/PNG/WebP coders, no delegates or external reads), bounded memory, disk, CPU and wall time, and independent metadata inspection. No production use approved.

Verified synthetic evidence: CI 50445990598 (worker policy), 50446167782 (Node encrypted lifecycle), 50446288492 (PHP encrypted lifecycle). Tests use in-memory storage, not production. Dedicated worker deployment, OS isolation, dependency review and real storage qualification remain open.


### Media quota lifecycle integration

MediaService can now accept an optional quota service. It rejects quota services scoped to a different application, reserves the exact normalized image size before encrypted persistence, commits the charge after a confirmed object write, and releases only after confirmed object deletion. Definite storage failures release the reservation; uncertain write outcomes retain it for reconciliation. Deletion keeps the metadata tombstone until quota release and metadata cleanup complete, allowing safe retries.

Added lifecycle regression coverage for quota enforcement, deletion release, definite write failure cleanup, cross-application isolation and uncertain write retention. In-memory commit semantics now match durable adapters (same-size retries are idempotent; conflicting retries fail). PostgreSQL and MySQL adapters are exported as package subpaths. CI run 50475577420 passed all five jobs (Node 22, Node 24, PHP interop, database integration and remote-backup). No deployment or production data is involved.


### Quota audit and paged inventory

Added read-only `quota-audit` reporting with bounded owner-scoped pagination. It compares quota rows with media metadata and object existence, classifying consistent entries, pending commits/deletions, orphan quota entries, orphan objects, missing objects, owner mismatches and size mismatches. It rechecks authorization and maintenance permission and never performs repairs or authorizes key retirement. Node PostgreSQL, MySQL and in-memory stores expose paged quota inventory; PHP PDO exposes matching paged inventory for both database engines.

CI run 50476165157 passed all five jobs, including Node 22/24, MySQL and PostgreSQL quota tests, PHP PDO inventory/parity, PHP interop and remote-backup. Quota audit is diagnostic only; automatic repair, existing-object bootstrap/backfill, full metadata-without-quota discovery and production rollout remain out of scope.
