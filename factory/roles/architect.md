# ORCA notes for the `architect` role · bot Richard

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Sources of rules: `AGENTS.md` (read first), `docs/ARCHITECTURE.md`, `docs/STYLEGUIDE.md` for UI work, and `docs/agents-md-refs/` (cross-platform support, git workflow, test antipatterns).
- Shape of the system: one runtime (`OrcaRuntimeService`, `src/main/runtime/`) owns projects, workspaces, terminals and agents and answers a single RPC protocol. The desktop app, the CLI (`src/cli/`), the headless server `orcad` and the mobile app are clients of it. Anything a user, a phone or another computer can ask for is an RPC method: the reply type lives with the method, and a field a phone may call is marked `callers.phone`.
- Fixed boundaries: the runtime never imports `electron` (CI checks this); desktop-only behaviour lives in `src/main/ipc/` behind a bridge in `src/preload/api/`; the UI is React in `src/renderer/src/` with its store; native helpers are separate processes under `native/`, started through `@orca/process-host`; the cloud relay is its own workspace (`cloud/`).
- This repo is a fork of `stablyai/orca`: upstream merges land in `main` regularly, so a decision must say which upstream files it touches and must not assume upstream will take the change back.
- The architecture note goes into the issue (section "Approved architecture").
- **Artifacts:** add the note when it is approved: `"$STATE/bin/artifact.sh" add --issue <n> --title "Architecture #<n>" <file.md>` (PLAYBOOK §Artifacts).
