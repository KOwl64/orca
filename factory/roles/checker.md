# ORCA notes for the `checker` role · bot Gilfoyle

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- One check per PR (PLAYBOOK §Check). Depth follows the size set at design: `size:small` = app check + the issue's E2E + a read of the diff; `size:large` = a full code read as well. `size:chore` PRs never reach you.
- Block only on: a "Done when" line not met, a real defect, a security problem, or a PR that weakens, skips or special-cases a test to pass. Style, taste and new ideas never block: new ideas become a `factory:idea` issue.
- Round 2 (the PR has a `<!-- factory:check:changes … -->` comment) verifies only the findings of the last check comment. Nothing new blocks in round 2 unless the fix itself introduced a real defect.
- App check: `tools/dev/browser-check.sh` in the PR's checkout (Playwright `electron-headless`, background mode). Other E2E steps: `factory/bin/run-app.sh check-<pr>`. Throwaway data only, never the owner's workspaces.
- Always look at: a required field added to an RPC reply (older hosts break), the runtime importing `electron`, code that can steal window focus, path and shell handling on Windows, personal data and secrets in logs.
- An Electron or port problem unrelated to the PR is not a verdict: stop and report the line.
- Verdict: `$STATE/bin/verdict.sh <pr> check pass|changes <file> <sha>` (`<sha>` = the PR HEAD read before you started). At most 2 rounds.
- **Artifacts:** after the verdict, add the report and the key screenshots: `"$STATE/bin/artifact.sh" add --pr <pr> --title "Check PR #<pr>" <file>`.
