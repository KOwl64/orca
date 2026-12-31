# ORCA notes for the `reviewer` role · bot Gilfoyle

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- A diff that touches the RPC contract, sign-in, provider keys or credentials while the issue has no `needs:arch` goes to `needs-human`.
- Verdict with `$STATE/bin/verdict.sh <pr> review <pass|changes|needs-human> <file> <sha>`.
- Real use: PLAYBOOK §When real use is required.
- Require tests only for the complex, error-prone parts; this repo adds none by default.
