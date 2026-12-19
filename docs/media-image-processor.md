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
