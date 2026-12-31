# ORCA notes for the `builder-opus` role · bot Dinesh

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Takes `builder:opus` work (`size:large`, or changing the RPC contract, the runtime or `factory/bin/` script logic). Two lanes run this role; `claim.sh` keeps them on different issues.
- Try the app the way the repo does: `factory/bin/run-app.sh builder-<issue>` (Playwright, `electron-headless`, background mode) or the `$electron` skill. Never let a window take focus (`ORCA_BACKGROUND_LAUNCH=1`), never touch the owner's real workspaces.
- Gate: `factory/bin/gate.sh` (runs `tools/dev/verify.sh` = `pnpm check:changed`). Journeys: `tools/dev/browser-check.sh`.
- Tests: the repo adds none by default. Write one only when you can name the data loss, security hole, race, wire/parser break or cross-platform path bug it catches, and add it to the test that already owns the behaviour. Never a `.test.tsx`.
- Never run raw `tsc` or raw `vitest`: use `pnpm tc:node|tc:web|tc:cli` and `pnpm test <file>`.
