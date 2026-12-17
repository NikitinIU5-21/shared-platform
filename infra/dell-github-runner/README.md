# Dell home GitHub Actions runner

Bootstrap for the Dell Inspiron 11 3147 home server running Debian 13 (amd64).

## Safety and scope

- The runner runs as the dedicated unprivileged account gh-runner.
- The account is not granted sudo access and is not added to the Docker group.
- The script does not open firewall ports, change SSH/Tailscale, or modify existing workflows.
- The runner is registered at repository scope, so it can accept jobs only from the repository selected during setup.
- Use only a private repository with trusted contributors. GitHub warns that workflows from public-repository forks can execute untrusted code on self-hosted runners.
- Do not route pull_request jobs from untrusted contributors to this runner.
- Do not store production secrets or real personal data on the runner.

shared-platform was public when this bootstrap was prepared. The script checks public visibility and refuses to register to a repository that the public GitHub API identifies as public. Make the target repository private first, or select another private repository.

## Install

1. Merge the bootstrap PR while shared-platform is still public.
2. Before changing repository visibility, download the script onto the Dell:

   curl -fsSLO https://raw.githubusercontent.com/NikitinIU5-21/shared-platform/main/infra/dell-github-runner/bootstrap.sh

3. In GitHub, make the target repository private. For shared-platform:
   Settings -> General -> Danger Zone -> Change repository visibility -> Private.
4. Open the target private repository:
   Settings -> Actions -> Runners -> New self-hosted runner -> Linux -> x64.
5. Keep that page open. The registration token expires after one hour.
6. On the Dell, run:

   sudo bash bootstrap.sh

7. Enter the repository URL when prompted.
8. Confirm the repository is private by typing PRIVATE.
9. Paste the temporary registration token into the terminal prompt. The input is hidden. Never send the token in chat or commit it to Git.
10. The script downloads the latest official runner release, installs its Linux dependencies, registers it, and installs a systemd service.

If the target repository was already private before step 2, download the script using an authenticated Git checkout or another trusted file-transfer method instead of the unauthenticated raw URL.

## Verify

- The runner should appear as dell-home-runner with status Idle under the repository's Settings -> Actions -> Runners.
- The systemd service is installed and starts automatically after reboot.
- The runner's work directory is /opt/actions-runner/_work.

## Important CI compatibility note

The current shared-platform CI has a database-integration job that uses sudo apt-get and sudo systemctl. This runner intentionally has no sudo rights, so do not point that job at this runner unchanged. First use a minimal trusted smoke-test workflow, then separately redesign the database job to use pre-provisioned services or keep it on a GitHub-hosted runner.

## Reusing the Dell for more repositories

A repository-level runner is dedicated to one repository. To share one runner cleanly across many repositories, use an organization-level runner and an organization that owns the relevant repositories. Alternatively, register separate runner instances for separate private repositories, with concurrency and memory limits designed for the Dell's 4 GB RAM.
