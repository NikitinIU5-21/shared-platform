#!/usr/bin/env bash
set -Eeuo pipefail

readonly REPO_URL="https://github.com/NikitinIU5-21/shared-platform.git"
readonly PINNED_COMMIT="ddfdb1c772e507e1b9b554e9d7b549f54e7794e6"
readonly INSTALL_DIR="/opt/shared-platform"
readonly CONFIG_DIR="/etc/shared-platform"
readonly CONFIG_FILE="${CONFIG_DIR}/backup-receiver.json"
readonly DATA_DIR="/var/lib/shared-platform-backups"
readonly UNIT_NAME="shared-platform-backup-receiver.service"
readonly UNIT_SOURCE="infra/backup-receiver/${UNIT_NAME}"
readonly UNIT_TARGET="/etc/systemd/system/${UNIT_NAME}"
readonly SERVICE_USER="backup-receiver"
readonly SERVICE_GROUP="backup-receiver"

fail(){ printf 'ERROR: %s\\n' "$*" >&2; exit 1; }
log(){ printf '[backup-receiver] %s\\n' "$*"; }

[[ "${EUID}" -eq 0 ]] || fail "Run as root: sudo bash $0"
[[ -r /etc/os-release ]] || fail "Cannot identify operating system"
. /etc/os-release
[[ "${ID:-}" == "debian" ]] || fail "This bootstrap currently supports Debian only"
[[ "$(uname -s)" == "Linux" ]] || fail "Linux is required"
command -v systemctl >/dev/null 2>&1 || fail "systemd is required"
command -v git >/dev/null 2>&1 || fail "Install git before running this bootstrap"
command -v node >/dev/null 2>&1 || fail "Install Node.js 22+ before running this bootstrap"
node -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)' || fail "Node.js 22 or later is required"
[[ "${PINNED_COMMIT}" =~ ^[a-f0-9]{40}$ ]] || fail "Invalid pinned release commit"

if [[ -e "${INSTALL_DIR}" ]]; then
  fail "${INSTALL_DIR} already exists; refusing to overwrite an existing installation"
fi

if getent passwd "${SERVICE_USER}" >/dev/null; then
  id -gn "${SERVICE_USER}" | grep -qx "${SERVICE_GROUP}" || fail "Existing service user has an unexpected primary group"
else
  getent group "${SERVICE_GROUP}" >/dev/null || groupadd --system "${SERVICE_GROUP}"
  useradd --system --gid "${SERVICE_GROUP}" --home-dir "${DATA_DIR}" --shell /usr/sbin/nologin "${SERVICE_USER}"
fi

if [[ -e "${DATA_DIR}" ]]; then
  [[ -d "${DATA_DIR}" && ! -L "${DATA_DIR}" ]] || fail "Backup data path is not a real directory"
  expected_owner="$(id -u "${SERVICE_USER}"):$(getent group "${SERVICE_GROUP}" | cut -d: -f3)"
  actual_owner="$(stat -c "%u:%g" "${DATA_DIR}")"
  actual_mode="$(stat -c "%a" "${DATA_DIR}")"
  [[ "${actual_owner}" == "${expected_owner}" && "${actual_mode}" == "700" ]] || fail "Existing backup data directory has unexpected owner or permissions"
else
  install -d -o "${SERVICE_USER}" -g "${SERVICE_GROUP}" -m 0700 "${DATA_DIR}"
fi
if [[ -e "${CONFIG_DIR}" ]]; then
  [[ -d "${CONFIG_DIR}" && ! -L "${CONFIG_DIR}" ]] || fail "Config path is not a real directory"
  [[ "$(stat -c "%u:%g:%a" "${CONFIG_DIR}")" == "0:$(getent group "${SERVICE_GROUP}" | cut -d: -f3):750" ]] || fail "Existing config directory has unexpected owner or permissions"
else
  install -d -o root -g "${SERVICE_GROUP}" -m 0750 "${CONFIG_DIR}"
fi

tmp="$(mktemp -d /var/tmp/shared-platform-backup.XXXXXX)"
trap 'rm -rf -- "$tmp"' EXIT
log "Fetching pinned Shared Platform commit ${PINNED_COMMIT}"
git clone --quiet --filter=blob:none --no-checkout "${REPO_URL}" "${tmp}/repo"
git -C "${tmp}/repo" fetch --quiet --depth=1 origin "${PINNED_COMMIT}"
git -C "${tmp}/repo" checkout --quiet --detach FETCH_HEAD
actual="$(git -C "${tmp}/repo" rev-parse HEAD)"
[[ "${actual}" == "${PINNED_COMMIT}" ]] || fail "Fetched commit does not match the pinned commit"
[[ -f "${tmp}/repo/packages/backup-core/receiver-service.js" ]] || fail "Pinned commit has no receiver entrypoint"
[[ -f "${tmp}/repo/${UNIT_SOURCE}" ]] || fail "Pinned commit has no systemd unit"

chown -R root:root "${tmp}/repo"
chmod -R go-w "${tmp}/repo"
mv -- "${tmp}/repo" "${INSTALL_DIR}"
install -o root -g root -m 0644 "${INSTALL_DIR}/${UNIT_SOURCE}" "${UNIT_TARGET}"

if [[ -L "${CONFIG_FILE}" ]]; then
  fail "Receiver config must not be a symlink"
fi
if [[ -e "${CONFIG_FILE}" ]]; then
  expected_config_owner="$(id -u "${SERVICE_USER}"):$(getent group "${SERVICE_GROUP}" | cut -d: -f3):600"
  [[ "$(stat -c "%u:%g:%a" "${CONFIG_FILE}")" == "${expected_config_owner}" && -f "${CONFIG_FILE}" ]] || fail "Existing receiver config has unexpected owner, type or permissions"
else
  cat > "${tmp}/backup-receiver.json" <<'JSON'
{
  "rootDir": "/var/lib/shared-platform-backups",
  "port": 18443,
  "maxConcurrent": 4,
  "timeoutMs": 15000,
  "credentials": [
    {
      "tokenHash": "REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS",
      "applicationId": "replace-with-app-id",
      "environment": "test",
      "read": true,
      "write": true
    }
  ]
}
JSON
  install -o "${SERVICE_USER}" -g "${SERVICE_GROUP}" -m 0600 "${tmp}/backup-receiver.json" "${CONFIG_FILE}"
fi

systemctl daemon-reload
log "Pinned code and systemd unit installed. Service was NOT enabled or started."
log "Edit ${CONFIG_FILE}; generate a token on the sender and store only its SHA-256 hash here."
log "Keep the listener on loopback. Do not expose TCP/18443 publicly."
log "After validating the config, run:"
printf '  sudo -u %s /usr/bin/node -e %s\\n' "${SERVICE_USER}" "'import {loadReceiverServiceConfig} from \"/opt/shared-platform/packages/backup-core/receiver-service.js\"; loadReceiverServiceConfig(\"/etc/shared-platform/backup-receiver.json\")'"
printf '  sudo systemctl enable --now %s\\n' "${UNIT_NAME}"
log "Pinned revision: ${actual}"
