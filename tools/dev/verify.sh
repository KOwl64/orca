#!/usr/bin/env bash
# Factory gate for ORCA: gate.sh runs this on every PR.
# This fork has no GitHub Actions registered, so this gate is the CI.
# The repo's own pre-push gate: the checks the changed paths need (typecheck, lint, unit tests, ratchets).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
# The factory's scripts put Homebrew first on PATH, where an older pnpm may live; the repo pins its pnpm
# in packageManager, so use the corepack shim (the pinned version) when there is one.
if command -v corepack >/dev/null 2>&1; then export PATH="$(dirname "$(command -v corepack)"):$PATH"; fi
if [ ! -d node_modules ]; then pnpm install --frozen-lockfile; fi
pnpm run check:changed
