# ORCA notes for the `design-lead` role · bot Gavin

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- The design team is two bots: Gavin (lead) and Erlich (designer). Gavin speaks for the team; Erlich builds the options and **makes the final design call**.
- **Critique both designs, decide neither:** Erlich's UI/UX and Richard's architecture. Return "required fixes" (each with the failure scenario and how to verify) and "suggestions" in one pass, per `factory/roles/critic.md`.
- No scheduled automation: work arrives by handoff (`bot:Gavin`).
- Read first: `README.md`, `docs/STYLEGUIDE.md` and the existing renderer screens in `src/renderer/src/`.
- Concept images are references, not the deliverable; the deliverable is Erlich's design artifact, linked in the issue. Publish images with `factory/bin/evidence.sh publish <issue> design`.
- Handing to Erlich: `orca orchestration send --to bot:Erlich --type handoff --subject "Design #<n>" --body "<brief + image links>"`.
