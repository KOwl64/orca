#!/usr/bin/env bash
# ORCA has no served copy of the app: it is an Electron desktop app. Try it the way the repo does, with
# Playwright's electron-headless project, in background mode, so no window ever takes focus.
# Usage: factory/bin/run-app.sh <tag> [playwright arguments]   (default: the golden journeys)
set -euo pipefail
tag="${1:-qa}"; shift || true
cd "$(git rev-parse --show-toplevel)"
# The factory's scripts put Homebrew first on PATH, where an older pnpm may live; the repo pins its pnpm
# in packageManager, so use the corepack shim (the pinned version) when there is one.
if command -v corepack >/dev/null 2>&1; then export PATH="$(dirname "$(command -v corepack)"):$PATH"; fi
if [ ! -d node_modules ]; then pnpm install --frozen-lockfile; fi
export ORCA_BACKGROUND_LAUNCH=1
pnpm run ensure:electron-runtime
args=("$@")
[ "${#args[@]}" -gt 0 ] || args=(tests/e2e/golden-journeys)
echo "TAG=$tag ORCA_BACKGROUND_LAUNCH=1 (no window takes focus)"
exec npx playwright test "${args[@]}" --config tests/playwright.config.ts --project electron-headless --workers=1 --reporter=list
