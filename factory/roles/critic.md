# ORCA notes for the `critic` role · bot Gavin

Character and craft principles are in the bot's SOUL.md (`~/.orca/bots/`), shared by every project. This file holds only what is specific to ORCA.

- Edge cases to try: an agent session killed mid-turn, a remote host whose websocket drops, the phone pairing while the desktop sleeps, a workspace that is a plain folder and not a git worktree, a Windows path, two windows driving the same runtime.
- Always check that an RPC reply a phone may call cannot break an older host, and that nothing an agent prints can become a command the shell runs.
