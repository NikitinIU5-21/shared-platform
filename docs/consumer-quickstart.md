# Consumer quickstart — v0.1.0 (test-only)

Shared Platform is a library, not a central server. MySportDiary, MyVocalDiary and other consumers retain their own databases, policies, HTTP endpoints, UI, secrets and deployment. Use a disposable local environment and synthetic users. Never run this guide against production.

## 1. Check the release candidate

Use a reviewed, CI-green release commit. Pin the full commit SHA (not a moving branch). No stable tag or public npm package is implied. Requires Node 22/24 and a POSIX environment for the backup filesystem adapter.

In the checked-out platform repository:

```sh
npm install --ignore-scripts --no-audit --no-fund
node --test tests/platform-pilot*.test.js tests/platform-consumer-install.test.js
```

The independent consumer test creates its own temporary project and npm cache, packs all nine workspaces, installs them offline and checks new module imports and runs the original synthetic public API scenarios twice (install and npm ci).

## 2. Install into a disposable consumer

The packages have private manifests; do not npm publish them. From the platform checkout, set a new ABSOLUTE directory ARTIFACTS outside the repo, then:

```sh
mkdir -p "$ARTIFACTS"
for name in security-core auth-core notification-core media-core backup-core crm-core calendar-core billing-core api-core; do
  npm pack "./packages/$name" --ignore-scripts --pack-destination "$ARTIFACTS"
done
sha256sum "$ARTIFACTS"/*.tgz
```

Move the nine tarballs into a new test consumer's `artifacts/` directory, record the platform source SHA and hashes with its lockfile, then from that new consumer:

```sh
npm init -y
npm install --ignore-scripts --offline ./artifacts/*.tgz
npm ci --ignore-scripts --offline
```

Keep these directories and lockfiles private to your test consumer, retain the exact archives, and use your existing package management process to integrate them later. The offline example assumes the disposable consumer has no other dependencies. No registry is required for these nine packages.

Example server-side file `check.mjs`:

```js
import { hashPassword, verifyPassword } from '@nikitiniu5-21/auth-core';
import { createNotificationService } from '@nikitiniu5-21/notification-core';
const password = 'synthetic-only';
const hash = await hashPassword(password);
if (!await verifyPassword(password, hash)) throw Error('Pilot failed');
const notifications = createNotificationService({
  applicationName: 'Synthetic pilot',
  transports: { email: async () => true }
});
await notifications.send({channel:'email',to:'pilot@example.invalid',
  kind:'system',data:{title:'Pilot',body:'Fixture only'}});
```

Run `node check.mjs`. For deeper examples use the repository's `tests/platform-pilot*.test.js` files, and the PostgreSQL tests under `interop/`.

## 3. Connect one module at a time

| Module | Consumer-owned prerequisites | Pilot check |
|---|---|---|
| Security | Independent app/environment/purpose key provider, authorization, error handling | Encryption round-trip and denied cross-context reads |
| Auth | Dedicated disposable database, reviewed SQL migrations, session cookies, CSRF/Origin, rate limits and authorization policy | Register, activate via trusted path, login, revoke; never expose direct session issuance |
| Notification | Queue store, worker and fake transport; separate app identity | Enqueue, deduplicate, reconstruct queue, history; no real delivery |
| Media | Private filesystem/metadata store, actual safe image re-encoding adapter and ACL | Upload, read, reject another owner/app, delete; fixture processors do not validate real images |
| Backup | Dedicated encryption and recovery keys, authorized storage and catalog, recovery guard | Synthetic producer and staged restore with mirror fallback; no live database import |

| CRM | Scoped records, migration and audit policy | See [CRM release scope](crm-v0.1-release-scope.md) |
| Calendar | Booking store, time zone and reminders | See [Calendar](calendar-core.md) |
| Billing | Ledger store, currency and entitlement policy | See [Billing](billing-core.md) |
| API | Auth, durable stores, rate guard and transport | See [API](api-core.md) |

Use a different applicationId and credentials for each application and environment. Apply only the relevant reviewed migrations to a database you can discard; never edit a live schema as part of this guide. For PHP, the root Composer/PSR-4 distribution is validated by CI; the independent tarball test covers Node only, not a separate PHP consumer.

## 4. Rollback and acceptance

- Keep the existing application implementation untouched; isolate the experiment in a branch and disposable database.
- Require green CI, the independent consumer test, and app-specific integration checks before widening the pilot.
- Revert the test branch or remove the disposable consumer and its synthetic database/artifacts if a check fails.
- Do not use real traffic, live databases, personal data or production credentials. Production requires separate security review, migration and rollback plans, provider tests, backup/restore drills and explicit approval.
