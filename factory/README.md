# ORCA Product Factory

The product development pipeline for ORCA, running on this machine with the **Orca Bots** team shared by every project, plus Claude, Codex and GitHub. ORCA is a fork of [`stablyai/orca`](https://github.com/stablyai/orca): an Electron desktop app, a CLI (`orca`), a headless runtime (`orcad`) and a mobile app, for people who run coding agents (TypeScript, Rust helpers, pnpm).

- **The bot team:** 9 bots in `~/.orca/bots/` (Monica, Richard, Gavin, Erlich, Dinesh, Gilfoyle, Big Head, Laurie, Jared). A bot's SOUL.md describes only its role; the role table is in [PLAYBOOK.md](PLAYBOOK.md) §The bot team.
- **Specific to this project:** the process in [PLAYBOOK.md](PLAYBOOK.md), the configuration in [config.sh](config.sh), notes for each role in [roles/](roles/).
- **What the owner does:** discusses ideas with Monica in Orca, sets direction, and approves designs in one batch (`design:ok`). Read the daily digest in the pinned issue. Feedback: the `factory:feedback` label, or tell Monica.
- **Flow:** idea → design (`Size: chore|small|large`, Done when, E2E, milestone) → owner approves (`design:ok`) → ready → building → **check** (one check per PR: gate for `size:chore`, gate + app check for `size:small`, gate + code read + app check for `size:large`) → approved → ship (merge). Two failed check rounds park a PR. At most `FACTORY_WIP_PRS` PRs in flight.
- **No publishing:** the factory never deploys or releases. This fork has no TEST or LIVE site of its own; upstream releases are the owner's business, by hand.
- **Stations and models:** [stations.tsv](stations.tsv).
- **Schedule:** one automation, "ORCA · Nhịp" (`orca automations list`), dispatching the rows of [stations.tsv](stations.tsv). Its precheck `$STATE/bin/nhip.sh` runs `tick.sh` from `origin/main`. Recreate it with `factory/bin/setup-bots.sh`.
- **Board:** the GitHub Project "ORCA · Product Factory", grouped by the **Stage** field.
- **Gate:** `$STATE/bin/gate.sh` (origin/main's copy, started from the PR worktree) runs origin/main's `tools/dev/verify.sh` (`pnpm check:changed`, the repo's own pre-push gate) on the PR's tree and writes the commit status `factory/checks`. This fork has no GitHub Actions registered, so the gate is the CI. A PR touching `FACTORY_PROTECTED_PATHS` is never approved by a bot: `verdict.sh` parks it for the owner.
- **App check:** `tools/dev/browser-check.sh` runs the golden journeys in `tests/e2e/golden-journeys/` with Playwright's `electron-headless` project, in background mode (`ORCA_BACKGROUND_LAUNCH=1`): no window ever takes focus.
- **Logs:** `$(git rev-parse --git-common-dir)/factory/runs.jsonl`, one line per step in the [bot run log standard](spec/README.md); script errors in `logs/errors.log`.
- **Language:** English for everything written to the repo or GitHub; the owner's language only in chat (PLAYBOOK §Language).
- **Setting up from scratch:** `gh auth refresh -s project` → `factory/bin/setup-github.sh` → `factory/bin/setup-bots.sh`.
