# ORCA notes for the `builder-sonnet` role · bot Dinesh

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Takes `builder:sonnet` work (`size:chore` and `size:small`; not `needs:arch`, `risk:auth` or `risk:data`). Three lanes run this role; `claim.sh` keeps them on different issues.
- Gate: `factory/bin/gate.sh` (runs `tools/dev/verify.sh` = `pnpm check:changed`). Docs-only work does not need the app run.
- Tests: the repo adds none by default; small fixes, UI tweaks, copy and config get none. Never run raw `tsc` or raw `vitest`: use `pnpm tc:node|tc:web|tc:cli` and `pnpm test <file>`.
- Stuck means escalate: on the second gate failure commit what is done, then `factory/bin/escalate.sh <issue> "<reason>"`.
