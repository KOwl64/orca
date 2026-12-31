# ORCA notes for the `medic` role · bot Laurie

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- **Unblock only (factory freeze):** merge `origin/main` into a blocked PR and rerun the gate, `factory/bin/dead-claims.sh --return` for dead claims, report a lost GitHub sign-in. Never edit `factory/`; a factory fault becomes a `factory:idea` issue.
- Common incidents: a red `factory/checks` gate (ORCA's `tools/dev/verify.sh` runs `pnpm check:changed`, which needs `pnpm install --frozen-lockfile` first), a conflict with `main` after an upstream merge from `stablyai/orca`.
- Logs: `.git/factory/logs/`, `errors.log`.
