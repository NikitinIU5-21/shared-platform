# Media Core — private encrypted media

Media Core is a library, not a central file server. Every application owns its private object store, metadata database, encryption keys, authorization policy and HTTP delivery. The library stores encrypted envelopes only and never creates public URLs or serves files over HTTP.

## Upload pipeline

1. Authenticate the request and resolve the actor and owner from trusted server-side state.
2. Apply the application's authorization callback for upload.
3. Enforce the configured input size limit and sniff bytes. Only JPEG, PNG and WebP signatures are accepted; SVG, GIF, HTML, PDF and unknown formats are rejected.
4. Pass bytes to a mandatory image processor. The processor must decode the image with a maintained image library, enforce pixel/dimension limits, auto-orient, re-encode to JPEG/PNG/WebP, and strip EXIF, GPS, ICC, XMP, comments and other metadata. The processor returns output bytes, MIME type, dimensions, reencoded=true and metadataRemoved=true. The core verifies the output signature, size, format and dimensions; the flags are an adapter contract, not proof that a buggy processor really stripped metadata.
5. Encrypt normalized bytes using AES-256-GCM and a key ID from the application's KeyProvider. Associated data binds application ID, owner ID and object ID.
6. Write the envelope to a private object store, then insert metadata. If metadata insertion fails, the service attempts to delete the just-written object. The object store must not be public and must not expose direct unauthenticated URLs.
7. Return metadata only: opaque object ID, owner, MIME type, dimensions, size, key ID and creation time. No filename or public URL is returned.

## Read and delete

Every read and delete invokes the application authorization callback. The default expected policy is owner-only; applications may explicitly allow a trainer, family member or administrator based on their own consent/role records. A missing or unauthorized object returns null/false. A read retrieves the private envelope, resolves its historical key ID, decrypts with the same application/owner/object context and checks the content signature against metadata before returning bytes to the authorized caller.

Deletion is a two-phase operation: mark metadata as deleting, remove the encrypted object, then remove metadata. If object or metadata deletion fails, the object remains marked deleting and is not readable; the application can retry cleanup. Store implementations must make markDeleting idempotent and scope every operation by application ID and object ID. Do not rely on deleting a public URL or exposing a storage bucket.

## Included private filesystem adapter

The Node package exposes createFilesystemMediaObjectStore from the ./filesystem-store subpath, and PHP provides FilesystemMediaObjectStore. Both store the already-encrypted versioned envelope as a private JSON file under an application-scoped SHA-256 directory. Object IDs must be UUIDv4; neither application IDs nor object IDs are used directly as filesystem paths. Writes use exclusive temporary files and an atomic hard-link commit so an existing object is never overwritten. Files are mode 0600 and directories mode 0700; reads reject symlinks and malformed envelopes. The filesystem adapter accepts only the five versioned AES-GCM envelope fields, never arbitrary plaintext metadata. Deletion is idempotent.

Configure an absolute storage root outside every web root and public/static directory. It must be owned by the application runtime user and inaccessible to other users. Do not mount it into a public web server, do not expose its path or files, and include it in the application's encrypted-object backup/restore procedure. The adapter does not encrypt data itself; it stores only the AES-GCM envelope supplied by Media Core. The filesystem is local to the application host and is not a shared service.

## Database metadata adapters

The Node package exposes createPostgresMediaMetadataStore from the ./postgres-store subpath. PHP provides PdoMediaMetadataStore for MySQL and PostgreSQL. Both use the shared_media_objects table defined in database/mysql/008_media.sql and database/postgresql/008_media.sql. Apply the matching migration to each application's own database. The adapters enforce application/object scoping, UUIDv4 object IDs, metadata bounds, unique inserts, row-locked and idempotent transition to deleting, and deletion only after the object is marked deleting. No foreign key to an application-specific account table is imposed; authorization remains in the Media Core callback.

## Adapter contracts

- Object store: private put/get/delete by application ID and opaque object ID; delete should be idempotent.
- Metadata store: insert/find/markDeleting/delete; all queries are application-scoped. Store no plaintext, raw file path, public URL or key material.
- Image processor: decode/re-encode and strip metadata as described above. The shared core intentionally has no built-in codec dependency; choose and maintain a hardened image library in the application runtime.
- Authorization: receives actor ID, owner ID, action and metadata. It must use trusted server-side session and consent/role state; never accept owner IDs from an untrusted request body without checking permission.
- Key provider: independent 32-byte keys per application and environment; retain historical keys while any live object or backup references them.

## Operations, rotation and recovery

Keep the object bucket private, enable encryption at rest where supported, restrict credentials to the application, and use TLS. Database backups and object-store backups must be coordinated; a metadata row without its encrypted object is not recoverable, and an object without metadata is an orphan to be cleaned up.

Before retiring an old encryption key, scan all live media metadata and verify no envelope references it. Backups retained from before rotation may still require that key. Test a restore of both metadata and object bytes in an isolated environment, with historical keys loaded, and verify sample decrypts. Use Security Core's single-envelope rotation helper for re-encryption; implement bounded batches, compare-and-swap updates and progress tracking in the application adapter.

The library does not implement a public endpoint, upload streaming, antivirus/CDR, a concrete image codec, an S3-compatible object-store adapter, quotas, thumbnails, CDN, backup scheduler or production cleanup worker. Those remain per-application responsibilities. Tests use synthetic bytes, keys and in-memory stores only.
