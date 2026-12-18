# Deploying the private Backup Receiver on Linux

This is a portable deployment of the existing Node receiver and POSIX immutable filesystem adapter. It is suitable for a dedicated Linux host (Debian 13, Dell, VPS or another server) with Node.js 22+. It does **not** make a server central to the platform: every application/environment receives separate credentials and storage scope.

## Security model and limits

- The receiver binds exclusively to `127.0.0.1`; never expose its port directly to the internet.
- Remote hosts must connect through a separately configured authenticated TLS reverse proxy or private encrypted tunnel. The proxy must enforce TLS, client/network allowlists, request-body limits, request/idle timeouts and connection limits. Do not treat a plain reverse proxy as authentication.
- This service uses static per-credential grants. A credential is bound to one application and environment with separate read/write permissions. Revocation means removing the credential from the protected config and restarting the service.
- Config contains token hashes and is sensitive. It must be owned by the service account and mode `0600`. Never commit config, tokens, private keys or real backup data.
- The storage root must already exist, be owned by the service UID, and have mode `0700`. The filesystem adapter enforces these conditions and immutable no-replace writes.
- Only encrypted authenticated backup chunks are accepted by the wider Backup Core protocol. This receiver stores opaque bytes; it does not encrypt data or replace manifests, passports, catalog replication, retention or restore drills.
- This first deployment package is not a production security certification. Before live use, qualify TLS/tunnel, disk capacity/quotas, monitoring, outage behavior, independent storage and full restore; obtain an independent security review.

## 1. Install the service account and directories

Run as an administrator on the target Linux host:

```sh
sudo useradd --system --home /var/lib/shared-platform-backups --shell /usr/sbin/nologin backup-receiver
sudo install -d -o backup-receiver -g backup-receiver -m 0700 /var/lib/shared-platform-backups
sudo install -d -o root -g backup-receiver -m 0750 /etc/shared-platform
sudo install -d -o root -g root -m 0755 /opt/shared-platform
```

Install a reviewed copy of this repository at `/opt/shared-platform`. Use a pinned release/commit and verify its integrity before enabling the service. Node.js 22 or later must be installed at `/usr/bin/node`.

## 2. Create credentials

Generate a random 32-byte token for each app/environment and store the plaintext token only in the sending host's secret store. The receiver config stores SHA-256 of the **64-character lowercase hex token string**, not the raw token:

```sh
TOKEN="$(openssl rand -hex 32)"
TOKEN_HASH="$(printf '%s' "$TOKEN" | sha256sum | cut -d' ' -f1)"
printf 'Store this token in the sender secret store: %s\\n' "$TOKEN"
printf 'Put only this hash in the receiver config: %s\\n' "$TOKEN_HASH"
unset TOKEN
```

Do not paste tokens into chat, shell history, CI logs or Git. Provision one credential per app/environment and grant only the needed read/write access. A sender that publishes and verifies read-back needs both write and read grants.

## 3. Write the protected receiver config

Create `/etc/shared-platform/backup-receiver.json` as root. Example values below are placeholders; replace the hash and scope with generated values:

```json
{
  "rootDir": "/var/lib/shared-platform-backups",
  "port": 18443,
  "maxConcurrent": 4,
  "timeoutMs": 15000,
  "credentials": [
    {
      "tokenHash": "REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS",
      "applicationId": "example-app",
      "environment": "staging",
      "read": true,
      "write": true
    }
  ]
}
```

Then protect it:

```sh
sudo chown backup-receiver:backup-receiver /etc/shared-platform/backup-receiver.json
sudo chmod 0600 /etc/shared-platform/backup-receiver.json
```

The service validates owner, file type and permissions at startup. Unknown config keys, duplicate hashes and invalid grants are rejected.

## 4. Install and start systemd unit

```sh
sudo install -o root -g root -m 0644 infra/backup-receiver/shared-platform-backup-receiver.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now shared-platform-backup-receiver
sudo systemctl status shared-platform-backup-receiver
sudo journalctl -u shared-platform-backup-receiver -n 50 --no-pager
```

The unit runs as an unprivileged account, uses a private temporary directory, read-only system paths and a restricted writable backup directory. It does not configure a public listener, TLS proxy or tunnel.

## 5. Local smoke test

Check that the process is listening only on loopback:

```sh
sudo ss -ltnp | grep 18443
```

The listener should show `127.0.0.1:18443`, not `0.0.0.0` or a public interface. Do not test with production data. Use a disposable test scope, encrypted fixture chunk and a temporary token. Verify:
- authorized PUT returns 201 for a new object and 200 for an identical retry;
- authorized GET returns byte-identical data;
- wrong token, wrong app/environment credential, revoked credential and denied read/write grant fail closed;
- service restart preserves stored chunks;
- full receiver outage produces sender retry without blocking the application;
- storage full, timeout and corrupted object scenarios alert and fail closed.

## 6. Remote access is a separate deployment gate

Do not open TCP/18443 in the firewall. Before remote use, deploy an independently maintained TLS proxy or encrypted tunnel with strict source allowlists, TLS certificate validation, authentication, rate/connection limits and bounded request timeouts. Test certificate expiry, wrong client identity, replay/retry, disconnect mid-upload and proxy restart. The receiver's bearer token remains required behind the proxy.

## 7. Rollback and recovery

Stop and disable the unit to prevent new writes. Preserve the storage directory and config for investigation. Do not manually edit, rename or delete chunk files. Restore through the Backup Core recovery API using authenticated manifests/passports and an isolated staging environment. A copied receiver directory alone is not a complete backup: independently preserve the recovery passport, catalog/control data, keys and retirement evidence. Follow [the recovery runbook](../../docs/backup-recovery-runbook.md).

## Current qualification status

This package supplies the service entrypoint, hardened config loader and systemd sandbox template. It does not claim that a real server has been deployed or that remote TLS, quota enforcement, monitoring, multi-target failover or full restore have passed. Those require a controlled host-side qualification and evidence record.
