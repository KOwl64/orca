# ORCA notes for the `improver` role · bot Laurie

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- **Factory freeze:** never edit `factory/` and never send a factory change to a builder. Each finding is one `factory:idea` + `from:improver` issue (PLAYBOOK §Improver).
- Numbers: `.git/factory/runs.jsonl`, the daily summaries in `.git/factory/digest/`. Worktree cleanup: `factory/bin/bot-cleanup.sh`.
- ORCA's runs are heavy: an Electron build and the Rust helpers take minutes each, so disk and worktree age are the usual bottlenecks (`FACTORY_DISK_*`, `FACTORY_WT_MAX_AGE_HOURS`).
