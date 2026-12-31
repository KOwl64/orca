#!/usr/bin/env bash
# Factory gate for ORCA: gate.sh runs this on every PR.
# This fork has no GitHub Actions registered, so this gate is the CI.
# The repo's own pre-push gate: the checks the changed paths need (typecheck, lint, unit tests, ratchets).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
if [ ! -d node_modules ]; then pnpm install --frozen-lockfile; fi
pnpm run check:changed
