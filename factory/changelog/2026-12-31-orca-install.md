# 2026-12-31 · The factory is installed in ORCA

The Orca Bot Factory is installed in this repo, the owner's fork of `stablyai/orca`. The owner approved the installation through Monica (handoff `msg_e2a83769be91`).

**What was installed**

- `factory/` — the engine and the dev line, the same lineage the team runs on DriverStandard: engine `d80b22c`, line `dev`, version `0.7.0`, plus the owner's local edits to `bin/tick.sh`, `bin/lib.sh`, `bin/setup-bots.sh`, `bin/disk-sweep.sh`, `bin/nhip.sh`, `bin/nhip-watch.sh`, `bin/solo.sh`, `bin/squeeze.sh` and `bin/memory-check.sh`.
- `factory/config.sh` — rewritten for ORCA (`KOwl64/orca`, this checkout, `ORCA · Product Factory`).
- `factory/roles/*.md` — rewritten for ORCA: the RPC/runtime shape of Orca, the repo's own checks (`pnpm check:changed`, `pnpm tc:*`, `pnpm test`), the no-tests-by-default rule, the background-mode app check.
- `factory/PLAYBOOK.md`, `factory/README.md` — re-texted from DriverStandard to ORCA.
- `tools/dev/verify.sh` — the gate's check script: `pnpm install --frozen-lockfile` if needed, then `pnpm check:changed` (the repo's own pre-push gate).
- `tools/dev/browser-check.sh` — the app check: the golden journeys in `tests/e2e/golden-journeys/` with Playwright's `electron-headless` project, in background mode.

**Decisions**

1. **This lineage, not upstream v0.12.0.** Upstream `ngoclinh93qt/orca-bot-factory` is at v0.12.0 with milestone stations, a Release-to-itch station and a seven-bot team. This machine's team is nine bots (Monica, Richard, Gavin, Erlich, Dinesh, Gilfoyle, Big Head, Laurie, Jared) and the installed lineage names them all. Jumping lineages is a separate change with its own owner decision; say if you want it.
2. **The install commit lands on `main` directly.** The gate reads `tools/dev/verify.sh` from `origin/main`, so no PR can be the first to carry it, and the ship script merges only a PR with a green `factory/checks`. The factory's own install guide says to commit `factory/` to the default branch, so that is what happened: one install commit, then every later PR goes through `factory/bin/gate.sh` and `factory/bin/ship.sh`.
3. **The upstream root-directory guard was not patched.** This fork has no GitHub Actions registered (`actions/workflows` is empty), so the guard never runs, and once `factory/` is in `main` the guard's base tree carries it. The upstream file stays untouched for clean syncs.
4. **`FACTORY_CLAUDE_WEEKLY_LIMIT=12`** (warn at 8). DriverStandard is at 34/40 this week and the owner's Claude allowance is limited. Only the owner may raise it.
5. **The liaison stations are off** (`stations.tsv` has no `liaison` rows, `FACTORY_LIAISON_ISSUE` is empty): ORCA has no marketing team. `factory/roles/jared.md` is kept so the file set stays the same.

6. **The gate runs the pinned pnpm.** The factory's scripts put Homebrew first on `PATH`, where an older pnpm (10.33.2) lives; that one tries to switch to the version pinned in `packageManager` and fails on this machine (`~/Library/pnpm/.tools/pnpm/12.18.0` is a half-written directory). `tools/dev/verify.sh`, `tools/dev/browser-check.sh` and `factory/bin/run-app.sh` therefore put the corepack shim first, which serves the pinned 12.18.0. The broken `.tools` directory is the owner's machine to repair; the repo no longer depends on it.
7. **The repo's formatter owns the factory's markdown.** `pnpm check:changed` runs `oxfmt` over the changed `.md` and `.json` files, so `factory/PLAYBOOK.md`, `factory/RUN.md` and `factory/spec/bot-run-log-v1.schema.json` were formatted with the repo's `oxfmt` (the shipped line is not). A later factory edit that changes them must keep them formatted, or the gate goes red.
8. **One shipped test is red on purpose.** `factory/tests/digest-test.sh` asserts the default weekly Claude limit (`0/40`); ORCA runs 12 (decision 4), so that one assertion fails. The other assertion (the limit is reached) passes. The fix belongs to the factory line, not to this repo. The other factory tests behave exactly as they do in DriverStandard: nine hang on this machine's delete guard (they clean up with a temp directory the sandbox refuses to remove) and `bot-workspace-test` and `size-test` fail there too.
