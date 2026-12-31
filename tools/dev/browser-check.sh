#!/usr/bin/env bash
# Factory app check for ORCA: builds this tree and runs the golden journeys (tests/e2e/golden-journeys)
# with Playwright's electron-headless project, in background mode: no window ever takes focus.
# Usage: tools/dev/browser-check.sh [playwright arguments]
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# The factory's scripts put Homebrew first on PATH, where an older pnpm may live; the repo pins its pnpm
# in packageManager, so use the corepack shim (the pinned version) when there is one.
if command -v corepack >/dev/null 2>&1; then export PATH="$(dirname "$(command -v corepack)"):$PATH"; fi
if [ ! -d node_modules ]; then pnpm install --frozen-lockfile; fi
export ORCA_BACKGROUND_LAUNCH=1
pnpm run ensure:electron-runtime
if [ ! -d out/main ]; then pnpm run build:electron-vite; fi
exec npx playwright test tests/e2e/golden-journeys --config tests/playwright.config.ts --project electron-headless --workers=1 --reporter=list "$@"
