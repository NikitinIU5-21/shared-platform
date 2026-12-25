# Consuming Shared Platform from PHP applications

The repository is a Composer VCS package for PHP consumers. The root composer.json exposes the Security, Auth, Notification and Media namespaces through PSR-4 autoloading. Individual module manifests remain in their folders for module-level development and documentation; applications should require the root package so cross-module dependencies resolve consistently.

## Add the repository to an application

In the consuming application's composer.json:

```json
{
  "repositories": [
    {
      "type": "vcs",
      "url": "https://github.com/NikitinIU5-21/shared-platform.git"
    }
  ],
  "require": {
    "nikitiniu5-21/shared-platform": "dev-main"
  }
}
```

Then run:

```sh
composer update nikitiniu5-21/shared-platform --with-dependencies
```

Commit the resulting composer.lock. For a controlled test pilot, prefer a specific commit reference or an immutable release tag once one is published; do not allow production deployments to float on dev-main. The package is experimental and is not approved for production use until the relevant application adapters, security review, retention, backup/restore and operational controls are complete.

## Runtime model

The package is code only. It does not create a shared database, central server, user directory, queue, storage bucket or worker. Each application supplies its own:
- application ID and independent encryption/HMAC keys per environment;
- database and explicitly reviewed migrations;
- storage adapters and private object-store path;
- HTTP middleware, session integration and authorization/consent policy;
- provider credentials and delivery transport closures;
- worker process/schedule and retention/backup policy.

The PHP package requires PHP 8.2+, PDO, JSON and OpenSSL. Database-specific PDO drivers are needed only when using the matching adapter. No secrets or environment-specific configuration are shipped in this repository.

## Available namespaces

- `SharedPlatform\\Security` — AES-256-GCM envelopes, key-provider contract/rotation, CSRF, Origin checks, rate-limit and audit primitives.
- `SharedPlatform\\Auth` — registration/login/session, external identity, verified contact and encrypted profile primitives.
- `SharedPlatform\\Notification` — plain-text notification transports and durable encrypted queue.
- `SharedPlatform\\Media` — private encrypted media pipeline and object/metadata storage contracts.

See the module guides for the exact adapter contracts and operational limitations. Keep the existing application's authentication and media behavior as the default until a separate test-only pilot passes and an explicit rollout is approved.

## Auth and Consent additions (2026-12-25)
The root package also exposes `SharedPlatform\\Consent` (DocumentRegistry, ConsentService). Apply MySQL migrations 034, 035 and 036 in order with their prerequisites. Use DeferredRegistration with a trusted transactional callback to persist product role and consent acceptance; do not commit inside the callback. Publish approved immutable document bytes and SHA-256 digests via DocumentRegistry. DisplayNameService accepts only trusted session-derived subjects; applications enforce authorization. See [Consent contract](consent-core.md) and [Auth registration](auth-mysql-verified-registration.md). MyVocalDiary integration tested at platform pin `84a1094e23e19f2110ad8acbf8c7685b4cd7fcab`; production admission remains separate.
