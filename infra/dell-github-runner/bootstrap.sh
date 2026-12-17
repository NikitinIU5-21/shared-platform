#!/usr/bin/env bash
set -Eeuo pipefail

RUNNER_USER="gh-runner"
RUNNER_DIR="/opt/actions-runner"
RUNNER_NAME="dell-home-runner"
RUNNER_LABELS="self-hosted,linux,x64,dell-home"
RELEASE_API="https://api.github.com/repos/actions/runner/releases/latest"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

info() {
  printf '\n==> %s\n' "$*"
}

[[ $EUID -eq 0 ]] || fail "Run as root: sudo bash $0"

source /etc/os-release
[[ $ID == "debian" ]] || fail "This bootstrap is intended for Debian."
[[ $(dpkg --print-architecture) == "amd64" ]] || fail "This script expects amd64/x64."

if [[ -f "$RUNNER_DIR/.runner" ]]; then
  fail "A runner is already configured in $RUNNER_DIR. Do not overwrite it."
fi

if [[ -d "$RUNNER_DIR" ]] && [[ ! -f "$RUNNER_DIR/config.sh" ]] && find "$RUNNER_DIR" -mindepth 1 -maxdepth 1 -print -quit | grep -q .; then
  fail "$RUNNER_DIR contains files but no runner config.sh. Inspect it before continuing."
fi

read -r -p "Private GitHub repository URL (https://github.com/OWNER/REPO): " REPO_URL
[[ $REPO_URL =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail "Enter a repository URL without .git or a trailing slash."
OWNER="$(printf '%s' "$REPO_URL" | cut -d/ -f4)"
REPO="$(printf '%s' "$REPO_URL" | cut -d/ -f5)"

info "Checking repository visibility"
REPO_INFO="$(curl -fsSL "https://api.github.com/repos/$OWNER/$REPO" 2>/dev/null || true)"
if [[ -n "$REPO_INFO" ]] && [[ $(jq -r '.private // false' <<<"$REPO_INFO") == "false" ]]; then
  fail "The repository is PUBLIC. GitHub strongly recommends not using self-hosted runners with public repositories. Make it private or choose a private repository."
fi

printf '\nGitHub may return 404 for a private repository when queried without authentication.\n'
read -r -p "Confirm that this repository is PRIVATE and only trusted contributors can run workflows. Type PRIVATE: " PRIVATE_CONFIRM
[[ $PRIVATE_CONFIRM == "PRIVATE" ]] || fail "Confirmation not received; no runner was installed."

info "Installing base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl jq tar git

if ! id "$RUNNER_USER" >/dev/null 2>&1; then
  info "Creating unprivileged service account $RUNNER_USER"
  useradd --system --create-home --home-dir "/home/$RUNNER_USER" --shell /usr/sbin/nologin "$RUNNER_USER"
fi

install -d -o "$RUNNER_USER" -g "$RUNNER_USER" "$RUNNER_DIR"

if [[ ! -f "$RUNNER_DIR/config.sh" ]]; then
  info "Finding the latest official GitHub Actions Runner release"
  RELEASE_JSON="$(curl -fsSL -H 'Accept: application/vnd.github+json' "$RELEASE_API")"
  DOWNLOAD_URL="$(jq -er '[.assets[] | select(.name | test("^actions-runner-linux-x64-[0-9.]+\\.tar\\.gz$"))] | first | .browser_download_url' <<<"$RELEASE_JSON")"
  [[ $DOWNLOAD_URL == https://github.com/actions/runner/releases/download/* ]] || fail "Could not identify the official runner download URL."

  TMP_ARCHIVE="$(mktemp)"
  trap 'rm -f "$TMP_ARCHIVE"; unset RUNNER_TOKEN 2>/dev/null || true' EXIT

  info "Downloading and unpacking the official runner"
  curl -fL --retry 3 "$DOWNLOAD_URL" -o "$TMP_ARCHIVE"
  tar -xzf "$TMP_ARCHIVE" -C "$RUNNER_DIR"
  chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR"
else
  info "Reusing the previously downloaded runner files"
  chown -R "$RUNNER_USER:$RUNNER_USER" "$RUNNER_DIR"
fi

info "Installing Linux dependencies required by the runner"
bash "$RUNNER_DIR/bin/installdependencies.sh"

printf '\nGenerate a fresh registration token in GitHub now:\n'
printf 'Repository -> Settings -> Actions -> Runners -> New self-hosted runner -> Linux -> x64\n'
printf 'The token expires after one hour. Paste it only into this terminal, not into chat.\n'
read -r -s -p "Runner registration token: " RUNNER_TOKEN
printf '\n'
[[ -n "$RUNNER_TOKEN" ]] || fail "No registration token supplied."

info "Registering runner for $OWNER/$REPO"
runuser -u "$RUNNER_USER" -- env HOME="/home/$RUNNER_USER" bash -c '
  cd "$1"
  ./config.sh \
    --url "$2" \
    --token "$3" \
    --name "$4" \
    --labels "$5" \
    --work "_work" \
    --unattended
' _ "$RUNNER_DIR" "$REPO_URL" "$RUNNER_TOKEN" "$RUNNER_NAME" "$RUNNER_LABELS"

unset RUNNER_TOKEN

info "Installing and starting the systemd service"
cd "$RUNNER_DIR"
./svc.sh install "$RUNNER_USER"
./svc.sh start

info "Runner service status"
./svc.sh status

printf '\nRunner installed.\n'
printf 'Name:   %s\n' "$RUNNER_NAME"
printf 'Labels: %s\n' "$RUNNER_LABELS"
printf 'User:   %s (no sudo and no Docker-group membership)\n' "$RUNNER_USER"
printf '\nNo repository workflows were changed by this script.\n'
printf 'Do not route pull_request jobs or untrusted code to this runner.\n'
