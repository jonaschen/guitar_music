#!/bin/bash
# GuitarScribe: prepare a cloud development machine (Ubuntu 24.04).
# Claude Code: paste this whole file into the environment's "Setup script" field (runs as root, without the repository).
# Antigravity Remote Agents: started by .agents/environment.json (runs as a normal user with sudo).
# No secrets belong here. Project packages are installed later by session-start.sh.
set -euo pipefail
ROOT_CMD=(env DEBIAN_FRONTEND=noninteractive)
[ "$(id -u)" = 0 ] || ROOT_CMD=(sudo "${ROOT_CMD[@]}")

# Must match @playwright/test in guitarscribe/frontend/package-lock.json.
PLAYWRIGHT_VERSION=1.55.0

# Keep the whole script under about five minutes, or Claude Code does not cache the environment.
"${ROOT_CMD[@]}" apt-get update -qq
"${ROOT_CMD[@]}" apt-get install -y -qq --no-install-recommends ffmpeg libsndfile1 >/dev/null

# Claude Code needs cdn.playwright.dev and playwright.download.prss.microsoft.com in "Allowed domains".
# A blocked download must not stop the session: backend work and Chrome-only tests still run.
npx --yes "playwright@$PLAYWRIGHT_VERSION" install --with-deps chromium webkit >/tmp/playwright-setup.log 2>&1 \
  || { echo "WARNING: Playwright browsers were not installed:"; tail -5 /tmp/playwright-setup.log; }
echo "GuitarScribe machine setup finished."
