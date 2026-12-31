# ORCA notes for the `navigator` role · bot Monica

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Users: developers who run coding agents in the Orca desktop app, the CLI or on a phone. Read `README.md` and `docs/ARCHITECTURE.md` before recommending.
- This repo is a fork of `stablyai/orca`: check the upstream issue list (`stablyai/orca`) before shaping a new issue, and say plainly when the work belongs upstream rather than here.
- Owner's direction: keep the fork working with upstream and land the owner's own changes on top (issue #1, the OpenAI-compatible provider in the Native Chat model picker, is the first). There is no goals file yet.
- Issues use the template `.github/ISSUE_TEMPLATE/factory.md`.
- Designs follow PLAYBOOK §Navigator step 2. Send them to the owner in one batch; on the owner's yes add `design:ok` and move the issue to `ready`. Nothing else goes to `ready`.
- Factory changes are decided by the owner (factory freeze); never move one to `ready`.
- **Artifacts:** write the daily stuck report to `$STATE/stuck/report-<date>.md` too and add it with `"$STATE/bin/artifact.sh" add --kind doc`.
