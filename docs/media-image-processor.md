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
Node adapter: `@nikitiniu5-21/media-core/sharp-processor`, injected Sharp runtime. CI 50444927281 passed initial real JPEG/PNG/WebP, orientation and metadata tests. CI 50444975558 passed GPS stripping and 146 Node 24 unit tests but failed the animation fixture; distinct frames were added, verification pending.
PHP adapter: `SharedPlatform\\Media\\ImagickMediaProcessor::process`, supplied as a closure to MediaService. Synthetic codec tests are wired into CI; qualification pending.
PHP header and pixel checks do not replace process-level resource limits. Before deployment require a dedicated worker with restrictive ImageMagick policy (only JPEG/PNG/WebP coders, no delegates or external reads), bounded memory, disk, CPU and wall time, and independent metadata inspection. No production use approved.
