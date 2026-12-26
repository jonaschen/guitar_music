#!/bin/bash
# GuitarScribe: setup script for a Claude Code cloud environment (runs as root on Ubuntu 24.04).
# Paste this whole file into the environment's "Setup script" field. It does not need the repository.
# No secrets belong here. Project packages are installed later by session-start.sh.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

# Must match @playwright/test in guitarscribe/frontend/package-lock.json.
PLAYWRIGHT_VERSION=1.55.0

# Keep the whole script under about five minutes, or the environment is not cached.
apt-get update -qq
apt-get install -y -qq --no-install-recommends ffmpeg libsndfile1 >/dev/null

# Needs cdn.playwright.dev and playwright.download.prss.microsoft.com in "Allowed domains".
# A blocked download must not stop the session: backend work and Chrome-only tests still run.
npx --yes "playwright@$PLAYWRIGHT_VERSION" install --with-deps chromium webkit >/tmp/playwright-setup.log 2>&1 \
  || { echo "WARNING: Playwright browsers were not installed:"; tail -5 /tmp/playwright-setup.log; }
echo "GuitarScribe machine setup finished."
