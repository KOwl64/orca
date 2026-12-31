# Dev line configuration for ORCA. The Improver may propose changes here (except the safety limits, see PLAYBOOK §Improver).
FACTORY_REPO="KOwl64/orca"
FACTORY_OWNER="KOwl64"
FACTORY_BASE="main"
FACTORY_MAIN_CHECKOUT="/Volumes/2TB_Disk/Projects/ORCA"
FACTORY_STATUS_CONTEXT="factory/checks"
FACTORY_PROJECT_TITLE="ORCA · Product Factory"
FACTORY_MAX_ROUNDS=2          # safety: only the owner may raise it
FACTORY_PROTECTED_PATHS="factory/ tools/dev/verify.sh tools/dev/browser-check.sh .github/"   # safety: a PR touching one never reaches approved by bots alone (verdict.sh parks it for the owner); only the owner may change it
FACTORY_PROTECT_BRANCH="${FACTORY_PROTECT_BRANCH:-1}"      # safety: setup-github.sh protects FACTORY_BASE on GitHub (a PR with a green gate, no force-push or deletion; protect-branch.sh); only the owner may change it
FACTORY_PROTECT_ADMINS="${FACTORY_PROTECT_ADMINS:-0}"      # 0: admins (the owner, and so the bots on the owner's gh account) may push straight to main; 1 binds them too
FACTORY_WIP_OPUS=2
FACTORY_WIP_SONNET=3
FACTORY_WIP_TRIAL=1           # trial builds (issues marked trial:opencode or trial:minimax): one at a time
FACTORY_TRIAL_MINIMAX="minimax-coding-plan/MiniMax-M3.1-Flash" # the model for trial:minimax; trial:opencode uses the build-trial chain (stations.tsv)
FACTORY_CLAUDE_WEEKLY_LIMIT="${FACTORY_CLAUDE_WEEKLY_LIMIT:-12}"   # Claude runs the factory may start in any 7 days (claude-runs.sh); only the owner may raise it. ORCA starts at 12: the owner's Claude allowance is limited and DriverStandard already sits at 34/40.
FACTORY_CLAUDE_WEEKLY_WARN="${FACTORY_CLAUDE_WEEKLY_WARN:-8}"     # tell the owner once when the count reaches this (#31)
FACTORY_WIP_PRS=3             # lean flow: at most this many PRs in flight (open, at a factory stage other than approved/parked)
FACTORY_LIAISON_ISSUE=""      # ORCA has no marketing team: the liaison stations are off (stations.tsv)
FACTORY_APP="Orca"            # the app QA/Reviewer record and capture (app name or pid:N); the Electron desktop app
FACTORY_EVIDENCE_BRANCH="factory-evidence"   # orphan branch holding evidence images/videos, embedded in PR comments
FACTORY_QA_BATCH_SIZE=5            # small user-visible work: with this many PRs queued, QA uses them all for real in one run
FACTORY_QA_BATCH_MAX_DAYS=3        # ...or when the oldest queued PR has waited this many days
FACTORY_CODEX_PROBE_MIN=60       # Codex/Fable limited with no reset time: the next tier works this many minutes, then the model gets one trial run
FACTORY_WT_MAX_AGE_HOURS="${FACTORY_WT_MAX_AGE_HOURS:-3}"        # bot-cleanup.sh (run at the start of each run) deletes clean, pushed bot-* worktrees older than this many hours
FACTORY_TARGET_MAX_GB=8           # build-slot.sh: a free Rust build slot (<repo>-wt/.targets/pool.<n>, one pool for every station) is wiped for a fresh build past this many GB
FACTORY_BUILD_SLOTS=6             # build slots kept in the pool (5 build lanes + 1 check); free ones past this are removed
FACTORY_DISK_SWEEP="${FACTORY_DISK_SWEEP:-1}"   # disk-sweep.sh, started by every Nhịp tick: 0 turns it off. Removes Orca workspaces whose PR is merged/closed, idle target/ folders and idle build slots
FACTORY_DISK_SWEEP_MIN="${FACTORY_DISK_SWEEP_MIN:-60}"          # disk-sweep.sh runs at most this often (minutes)...
FACTORY_DISK_LOW_GB="${FACTORY_DISK_LOW_GB:-40}"             # ...but every tick while the disk has less than this free; still below after a sweep: a line in nhip/error.log (Medic)
FACTORY_DISK_WS_IDLE_HOURS="${FACTORY_DISK_WS_IDLE_HOURS:-2}"       # an Orca workspace of a merged/closed PR is removed once nothing in it changed for this long
FACTORY_DISK_WS_TARGET_IDLE_HOURS="${FACTORY_DISK_WS_TARGET_IDLE_HOURS:-24}"   # the target/ of an open Orca workspace is removed after this long without a build
FACTORY_DISK_SLOT_IDLE_HOURS="${FACTORY_DISK_SLOT_IDLE_HOURS:-2}"     # a build slot no worktree holds is emptied after this long unused
FACTORY_GOAL_ORDER="${FACTORY_GOAL_ORDER:-G1 G2 G3 G4}"  # claim order of goal milestones ("G<n> · <slice>"); the owner's decision, a GOALS.md-level change
FACTORY_ONE_MILESTONE="${FACTORY_ONE_MILESTONE:-0}"   # 1: builders take new work only from the current milestone (ready_issues in lib-line.sh) until no bot can move it; 0: goal order only, a free lane takes the next milestone's work
FACTORY_ETA_DEFAULT_H=10          # eta.sh: factory hours from ready to merged when there is no history yet
FACTORY_STUCK_NEEDS_HUMAN_H=24    # stuck.sh: needs-human older than this many hours
FACTORY_STUCK_BUILD_H=8           # stuck.sh: building/rework this many factory hours (8-23h) with no new commit
FACTORY_STUCK_STAGE_H=12          # stuck.sh: review/qa/approved this many factory hours in the stage
FACTORY_STUCK_PREREADY_D=3        # stuck.sh: design/arch/idea in a dated milestone this many days
FACTORY_NEAR_DUE_DAYS=7           # stuck.sh: a new blocker on a milestone due within this many days is reported at once

# --- Engine settings (read by the shared scripts in factory/bin) ---
FACTORY_LINE="dev"
FACTORY_STAGES="idea design arch ready building review rework qa check approved parked needs-human"   # each is a factory:<stage> label (review and qa: the stages before the lean flow, kept so PRs still at them can move on)
FACTORY_PR_CLEAR_OFF_NEEDS_HUMAN=""   # labels a PR loses when it leaves needs-human
FACTORY_TZ="Europe/London"                       # time zone of the cron column in stations.tsv
FACTORY_LEASE_TTL="builder-*=240 checker=120 reviewer=120 qa=120"   # section glob=minutes a run may hold its lease (others: 60)
FACTORY_BUDGET="${FACTORY_BUDGET:-}"                 # weekly token budget (budget.sh, #3): "all=<tokens> <section glob>=<tokens>", e.g. "all=1.5B builder-*=600M"; a station over it skips its slot (skip-budget); empty = off
FACTORY_BUDGET_MAX_AGE_H="${FACTORY_BUDGET_MAX_AGE_H:-24}"   # budget.sh: Bot Metrics' summary.json older than this is not trusted (the station runs as before)
FACTORY_HANDOFF_IDLE_MIN="${FACTORY_HANDOFF_IDLE_MIN:-0}"   # handoff.sh (#5): a run that resumes after a pause this long (minutes; the prompt cache lives 5, or 60 with the long cache) stops and leaves a note for a fresh run; 0 = off
FACTORY_SHARED_TARGET=""                      # the worktree build folder shared through the build pool (build-slot.sh; Rust: target); empty = none. ORCA builds Electron and Rust per worktree.
FACTORY_CHAT_LANGUAGE="English"                  # the language of the end-of-run summary sent to the owner's chat
