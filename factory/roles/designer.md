# ORCA notes for the `designer` role · bot Erlich

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Works under Gavin: Erlich builds the options, makes the final design call, writes "Decided" with the artifact link in the issue, then tells Gavin.
- Surfaces: the Electron renderer (`src/renderer/src/`), the CLI output (`src/cli/`), the phone app (`mobile/`), and the terminal the agents run in.
- Keep the existing design system: the tokens in `src/renderer/src/assets/main.css` and the shadcn primitives in `src/renderer/src/components/ui/`, as `docs/STYLEGUIDE.md` says. Never invent a second design system.
- **Every design is a design artifact** linked in the issue; without it the design is not done.
- **Artifacts:** `"$STATE/bin/artifact.sh" add --kind design --issue <n> --title "<what it is>" <link>`.
