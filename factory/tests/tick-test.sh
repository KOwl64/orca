#!/usr/bin/env bash
# Tests tick.sh (Nhịp, #118) with a fake clock (TICK_NOW), a fake station table and fake orca/gh/slot.sh/limits, on a copy of factory/ in a temp repo.
# No network, no real automations. Run when tick.sh, lease.sh or stations.tsv change: bash factory/tests/tick-test.sh
set -uo pipefail
export FACTORY_DISK_SWEEP=0 # tick.sh would start disk-sweep.sh in the background; it has its own test
export FACTORY_LEDGER_DIRECT=1
export TZ=Asia/Ho_Chi_Minh   # run names show the machine's local time; the expected strings are in this zone # test this copy of factory/bin, not origin/main (ledger.sh, #195)
src="$(cd "$(dirname "$0")/.." && pwd -P)"
export T; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q "$T/repo" && cp -R "$src" "$T/repo/factory"
cat "$T/repo/factory/tests/fixtures/test-config.sh" >>"$T/repo/factory/config.sh"
bin="$T/repo/factory/bin"; N="$T/repo/.git/factory/nhip"; runs="$T/repo/.git/factory/runs.jsonl"
cp "$bin/pi-limited.sh" "$bin/pi-limited-real.sh" # real script kept for the Pi PATH/abort regressions below
# Fake gh: only `gh auth status` (the tick's access check, #246) is used; GH_FAIL=1 means signed out.
gh() { [ "$1 $2" = "auth status" ] && [ -z "${GH_FAIL:-}" ] && return 0; echo "fake gh: signed out or not used in this test: $*" >&2; return 1; }
export -f gh
export AUTH_TIMEOUT_CMD= # so the fake gh (a shell function) runs, not wrapped by timeout
# The access check's `git ls-remote origin` runs in the main checkout: a local one named like the real one (prompts say "app"), origin local.
git init -q "$T/app" && git -C "$T/app" remote add origin "$T/repo"
mkdir -p "$T/repo/.git/factory" && printf 'FACTORY_MAIN_CHECKOUT="%s"\n' "$T/app" >"$T/repo/.git/factory/project.env"
# Fake limits: FAKE_FABLE=1 / FAKE_CODEX=1 / FAKE_CLAUDE=1 (the account's 5-hour/weekly limit) mean out of limit.
printf '#!/bin/sh\n[ "${FAKE_FABLE:-}" = 1 ] || [ "${FAKE_CLAUDE:-}" = 1 ]\n' >"$bin/fable-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_CODEX:-}" = 1 ]\n' >"$bin/codex-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_PI:-}" = 1 ]\n' >"$bin/pi-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_CLAUDE:-}" = 1 ]\n' >"$bin/claude-limited.sh"
printf '#!/bin/sh\nexit 0\n' >"$bin/pre-yes.sh"; printf '#!/bin/sh\nexit 1\n' >"$bin/pre-no.sh"
cat >"$T/orca" <<'EOF'
#!/bin/bash
printf '%s\n' "$*" >>"$T/orca.log"
case "$1 $2" in
"automations create")
	[ -z "${FAKE_CREATE_FAIL:-}" ] || { echo "fake error" >&2; exit 1; }
	n=$(( $(cat "$T/idn" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$T/idn"
	echo "{\"ok\":true,\"result\":{\"automation\":{\"id\":\"auto-$n\"}}}" ;;
"automations list") # default: every run this test made, and auto-old, is still listed (running); list.json overrides
	[ ! -f "$T/list.json" ] || { cat "$T/list.json"; exit 0; }
	n=$(cat "$T/idn" 2>/dev/null || echo 0); ids='{"id":"auto-old"}'
	for ((i = 1; i <= n; i++)); do ids="$ids,{\"id\":\"auto-$i\"}"; done
	echo "{\"result\":{\"automations\":[$ids]}}" ;;
"automations remove") echo '{"ok":true}' ;;
"automations runs") cat "$T/runs.json" 2>/dev/null || echo '{"result":{"runs":[]}}' ;;
esac
EOF
cat >"$T/slot" <<'EOF'
#!/bin/bash
echo x >>"$T/slot.calls"; n=$(cat "$T/slots" 2>/dev/null || echo 99); [ "$n" -gt 0 ] || exit 1; echo $((n - 1)) >"$T/slots"
EOF
chmod +x "$bin"/*.sh "$T/orca" "$T/slot"
export OPENCODE_DB="$T/none.db" ORCA="$T/orca" SLOT="$T/slot" FACTORY_STATIONS="$T/stations.tsv"
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi; }
at() { TZ=Asia/Ho_Chi_Minh date -j -f '%Y-%m-%d %H:%M:%S' "$1:00" +%s; }
table() { printf '#key\tbot\tname\tchain\teffort\tcron\tgrace\tprecheck\tsection\ttask\n' >"$FACTORY_STATIONS"; printf '%s\n' "$@" | tr '|' '\t' >>"$FACTORY_STATIONS"; }
reset() { rm -rf "$N" "$T/orca.log" "$T/idn" "$T/slots" "$T/slot.calls" "$T/list.json" "$T/runs.json"; mkdir -p "$N"; : >"$runs"; }
tick() { TICK_NOW="$(at "$1")" "$bin/tick.sh" >/dev/null 2>&1; }
setslot() { at "$2" >"$N/$1.slot"; }
creates() { cat "$T/orca.log" 2>/dev/null | grep -c '^automations create'; }
created() { grep '^automations create' "$T/orca.log" 2>/dev/null | sed -n "${1}p"; }
has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }
runs_n() { jq -s --arg r "$1" '[.[]|select(.station=="nhip" and .result==$r)]|length' "$runs"; }
lease() { jq -cn --argjson at "$(at "$2")" --arg m "$3" --arg st "${4:-}" '{at:$at,slot:$at,automation_id:"auto-old",model:$m} + (if $st=="" then {} else {started:$st} end)' >"$N/$1.lease"; }

# K7: no station has work → exit 1, no run created.
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-no.sh|qa|-"
setslot qa "2026-11-30 09:45"
tick "2026-11-30 10:03"; check "K7 no work: exits 1" 1 "$?"
check "K7 creates no run" 0 "$(creates)"; check "K7 a slot without work is still recorded" "$(at "2026-11-30 10:00")" "$(cat "$N/qa.slot")"

# K2/K3: */15 with work, the 10:03 tick dispatches the 10:00 slot (≤ 5 minutes late) on the right model; the next tick does not dispatch again.
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-"
setslot qa "2026-11-30 09:45"
tick "2026-11-30 10:03"; check "dispatch: tick still exits 1" 1 "$?"
check "dispatches exactly 1 run" 1 "$(creates)"
c="$(created 1)"; check "run uses codex" yes "$(has "$c" "--agent codex --model gpt-x --effort high")"
check "one-off run for the right bot" yes "$(has "$c" "--bot Big Head --name app · QA · 30/11 10:00")"
check "prompt has Lease <key>:<at>" yes "$(has "$c" "Station: qa. Follow $(cd "$T/repo/factory" && pwd -P)/RUN.md. Lease: qa:$(at "2026-11-30 10:03").")"
check "has --once --by" yes "$(has "$c" "--once --by")"
check "lease records id and model" "auto-1 codex" "$(jq -r '.automation_id+" "+.model' "$N/qa.lease")"
check "runs.jsonl dispatched" 1 "$(runs_n dispatched)"
rm -f "$N/qa.lease"; tick "2026-11-30 10:08"; check "next tick, same slot: no second dispatch" 1 "$(creates)"
# K3: Codex out of limit → Opus.
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-"
FAKE_CODEX=1 tick "2026-11-30 10:03"
check "K3 codex out of limit → opus" yes "$(has "$(created 1)" "--agent claude --model opus")"
# Three-tier chain: fable out → codex; both out → opus.
reset; table "rv|Gilfoyle|Review|fable:claude-fable,codex:gpt-x,opus:opus|high|*/10 * * * *|10|pre-yes.sh|reviewer|-"
FAKE_FABLE=1 tick "2026-11-30 10:01"; check "fable out → codex" yes "$(has "$(created 1)" "--agent codex --model gpt-x")"
reset; FAKE_FABLE=1 FAKE_CODEX=1 tick "2026-11-30 10:01"; check "both out → opus" yes "$(has "$(created 1)" "--agent claude --model opus")"
reset; tick "2026-11-30 10:01"; check "none out → fable" yes "$(has "$(created 1)" "--agent claude --model claude-fable")"
# The account's weekly limit stops every Claude model: fable and opus out, codex takes it; codex out too → no run at all.
reset; FAKE_CLAUDE=1 tick "2026-11-30 10:01"; check "claude account out → codex" yes "$(has "$(created 1)" "--agent codex --model gpt-x")"
reset; FAKE_CLAUDE=1 FAKE_CODEX=1 tick "2026-11-30 10:01"; check "every model out → no run, slot skipped" "0 1" "$(creates) $(runs_n skip-limited)"
FAKE_CLAUDE=1 FAKE_CODEX=1 tick "2026-11-30 10:05"; check "every model out → the skipped slot is not retried" "0 1" "$(creates) $(runs_n skip-limited)"
tick "2026-11-30 10:11"; check "limit over → the next slot runs" 1 "$(creates)"
# omp runs on OMP with an Anthropic API key: the Claude account's limit does not stop it, so it takes over the slot.
reset; table "b|Dinesh|B|opus:opus,omp:anthropic/claude-opus-x|medium|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
tick "2026-11-30 10:01"; check "omp: account usable → opus first" yes "$(has "$(created 1)" "--agent claude --model opus")"
reset; FAKE_CLAUDE=1 FAKE_CODEX=1 FAKE_FABLE=1 tick "2026-11-30 10:01"; check "omp: every Claude model out → omp on its API key" yes "$(has "$(created 1)" "--agent omp --model anthropic/claude-opus-x --effort medium")"
check "omp: lease records the omp label" omp "$(jq -r .model "$N/b.lease")"

# pi runs on Nous Portal: the Claude account's limit does not stop it, and its dispatches do not consume the Claude weekly run count.
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
FAKE_CLAUDE=1 tick "2026-11-30 10:01"; check "pi: every Claude model out → pi on Nous Portal" yes "$(has "$(created 1)" "--agent pi --model nous/tencent/hy4.1-flash --runs-in")"
check "pi: lease records the pi label" pi "$(jq -r .model "$N/b.lease")"
check "pi: no --effort flag" no "$(has "$(created 1)" "--effort")"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
FAKE_PI=1 tick "2026-11-30 10:01"; check "pi unavailable → opus fallback" yes "$(has "$(created 1)" "--agent claude --model opus")"
check "pi unavailable fallback lease" opus "$(jq -r .model "$N/b.lease")"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
FAKE_PI=1 FAKE_CLAUDE=1 tick "2026-11-30 10:01"; check "pi and Claude both out → skip-limited" "0 1" "$(creates) $(runs_n skip-limited)"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
FACTORY_CLAUDE_WEEKLY_LIMIT=1 tick "2026-11-30 10:01"
cr="$(TICK_NOW="$(at "2026-11-30 10:01")" FACTORY_CLAUDE_WEEKLY_LIMIT=1 "$bin/claude-runs.sh" 2>&1)"; rc=$?
check "pi: does not consume the Claude weekly run count" "0/1 0" "$cr $rc"
# #15/#16: pi-limited.sh prepends pi's directory to a minimal automation PATH so a node-shebang pi resolves its sibling node;
# an aborted request is usable, a genuine provider error is limited, and the next tick dispatches the pi chain under that PATH.
mkdir -p "$T/pibin" "$T/pisessions/demo"
printf '#!/usr/bin/env node\n' >"$T/pibin/pi"
printf '#!/bin/sh\necho "{\"status\":\"ready\",\"provider\":\"nous\"}"\n' >"$T/pibin/node"
chmod +x "$T/pibin/pi" "$T/pibin/node"
pi_event() { # file provider stopReason errorMessage
	local ms=$(( $(at "2026-11-30 10:00") * 1000 ))
	printf '{"type":"message","message":{"role":"assistant","provider":"%s","model":"tencent/hy4.1-flash","stopReason":"%s","errorMessage":"%s","timestamp":%s}}\n' "$2" "$3" "$4" "$ms" >"$1"
}
run_pi_limited() { env PATH="/usr/bin:/bin:/usr/sbin:/sbin" PI_BIN="$T/pibin/pi" PI_SESSIONS_DIR="$T/pisessions" LIMIT_NOW="$(at "2026-11-30 10:01")" bash "$bin/pi-limited-real.sh" nous 2>&1; }
pi_event "$T/pisessions/demo/error.jsonl" nous error "429 quota"
out="$(run_pi_limited)"; rc=$?
check "pi-limited: genuine error stays limited" "0 yes" "$rc $(has "$out" "error at")"
rm -f "$T/pisessions/demo/error.jsonl"
pi_event "$T/pisessions/demo/abort.jsonl" nous aborted "Request was aborted"
out="$(run_pi_limited)"; rc=$?
check "pi-limited: abort-only event is usable" "1 yes" "$rc $(has "$out" usable)"
# #20: transient connection errors from ordinary chats; limit/unknown errors keep the full rest.
rm -f "$T/pisessions/demo/"*.jsonl
pi_conn() { local ms=$(( $(at "2026-11-30 10:00") * 1000 + ${3:-0} * 1000 ))
	printf '{"type":"message","message":{"role":"assistant","provider":"nous","model":"tencent/hy4.1-flash","stopReason":"error","errorMessage":"%s","timestamp":%s}}\n' "$2" "$ms" >>"$1"; }
pi_ok() { local ms=$(( $(at "2026-11-30 10:00") * 1000 + ${2:-0} * 1000 ))
	printf '{"type":"message","message":{"role":"assistant","provider":"nous","model":"tencent/hy4.1-flash","stopReason":"stop","timestamp":%s}}\n' "$ms" >>"$1"; }
# 1. one connection error: route stays usable
pi_conn "$T/pisessions/demo/conn.jsonl" "terminated: other side closed (UND_ERR_SOCKET)"
out="$(run_pi_limited)"; rc=$?
check "pi-limited #20: one connection error stays usable" "1 yes" "$rc $(has "$out" usable)"
# 2. repeated connection errors, no successful answer since: <= 10 minute rest with reason
pi_conn "$T/pisessions/demo/conn.jsonl" "Request timed out.: AggregateError (ETIMEDOUT)" 1
pi_conn "$T/pisessions/demo/conn.jsonl" "Connection error.: write EPIPE" 2
out="$(run_pi_limited)"; rc=$?
check "pi-limited #20: repeated connection errors rest <= 10 min" "0 yes yes" "$rc $(has "$out" "repeated connection errors") $(has "$out" "retry in 10 minutes")"
# 3. a successful Nous answer after the errors clears the streak
pi_ok "$T/pisessions/demo/conn.jsonl" 3
out="$(run_pi_limited)"; rc=$?
check "pi-limited #20: success after connection errors is usable" "1 yes" "$rc $(has "$out" usable)"
# 4. limit/credit/sign-in errors keep the full probe rest
rm -f "$T/pisessions/demo/"*.jsonl
pi_conn "$T/pisessions/demo/limit.jsonl" "429 quota" 0
pi_conn "$T/pisessions/demo/limit.jsonl" "402 insufficient credits" 1
pi_conn "$T/pisessions/demo/limit.jsonl" "401 sign in required" 2
pi_conn "$T/pisessions/demo/limit.jsonl" "403 key limit exceeded" 3
out="$(run_pi_limited)"; rc=$?
check "pi-limited #20: limit/credit/sign-in errors keep 60 min rest" "0 yes" "$rc $(has "$out" "retry in 60 minutes")"
# 5. an error that fits neither kind is treated as a limit (safe side)
rm -f "$T/pisessions/demo/"*.jsonl
pi_conn "$T/pisessions/demo/unknown.jsonl" "500 Something unexpected happened"
out="$(run_pi_limited)"; rc=$?
check "pi-limited #20: unknown error treated as limit" "0 yes" "$rc $(has "$out" "retry in 60 minutes")"
# Leave one connection error for the tick check below: the Nous lane still starts.
rm -f "$T/pisessions/demo/"*.jsonl
pi_conn "$T/pisessions/demo/conn.jsonl" "Request timed out.: AggregateError (ETIMEDOUT)"
cp "$bin/pi-limited-real.sh" "$bin/pi-limited.sh"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" PI_BIN="$T/pibin/pi" PI_SESSIONS_DIR="$T/pisessions" TICK_NOW="$(at "2026-11-30 10:01")" "$bin/tick.sh" >/dev/null 2>&1
check "pi: minimal PATH + abort event dispatches pi chain" yes "$(has "$(created 1)" "--agent pi --model nous/tencent/hy4.1-flash --runs-in")"
check "pi #20: single connection error still dispatches pi chain" yes "$(has "$(created 1)" "--agent pi --model nous/tencent/hy4.1-flash --runs-in")"
check "pi: minimal PATH dispatch logs pi chain" "dispatched pi" "$(jq -r 'select(.result=="dispatched" and (.note|startswith("pi "))) | .result + " " + (.note|split(" ")[0])' "$runs" | head -1)"
# #18: an old pi that rejects --no-refresh must not hide the newer ~/.local/bin/pi. The probe and the
# RPC launcher share the same rule: ~/.local/bin/pi when executable, else the first executable pi on PATH.
mkdir -p "$T/pihome/.local/bin" "$T/oldhome/.local/bin" "$T/oldbin"
cp "$T/pibin/pi" "$T/pihome/.local/bin/pi"; cp "$T/pibin/node" "$T/pihome/.local/bin/node"
printf '#!/bin/sh\necho "Error: Unknown option: --no-refresh" >&2\nexit 1\n' >"$T/oldbin/pi"
cp "$T/oldbin/pi" "$T/oldhome/.local/bin/pi"
chmod +x "$T/pihome/.local/bin/pi" "$T/pihome/.local/bin/node" "$T/oldbin/pi" "$T/oldhome/.local/bin/pi"
out="$(env HOME="$T/pihome" PATH="$T/oldbin:/usr/bin:/bin:/usr/sbin:/sbin" PI_SESSIONS_DIR="$T/pisessions" LIMIT_NOW="$(at "2026-11-30 10:01")" bash "$bin/pi-limited-real.sh" nous 2>&1)"; rc=$?
check "pi-limited: prefers newer HOME pi over old PATH pi" "1 yes" "$rc $(has "$out" usable)"
out="$(env HOME="$T/oldhome" PATH="$T/oldbin:/usr/bin:/bin:/usr/sbin:/sbin" PI_SESSIONS_DIR="$T/pisessions" LIMIT_NOW="$(at "2026-11-30 10:01")" bash "$bin/pi-limited-real.sh" nous 2>&1)"; rc=$?
check "pi-limited: all candidates incompatible is limited" "0 yes" "$rc $(has "$out" "not ready")"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
HOME="$T/pihome" PATH="$T/oldbin:$PATH" PI_SESSIONS_DIR="$T/pisessions" TICK_NOW="$(at "2026-11-30 10:01")" "$bin/tick.sh" >/dev/null 2>&1
check "pi: split PATH with HOME pi dispatches pi chain" yes "$(has "$(created 1)" "--agent pi --model nous/tencent/hy4.1-flash --runs-in")"
check "pi: split PATH with HOME pi leases pi" pi "$(jq -r .model "$N/b.lease")"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
HOME="$T/oldhome" PATH="$T/oldbin:$PATH" PI_SESSIONS_DIR="$T/pisessions" TICK_NOW="$(at "2026-11-30 10:01")" "$bin/tick.sh" >/dev/null 2>&1
check "pi: all candidates incompatible falls back to opus" yes "$(has "$(created 1)" "--agent claude --model opus")"
check "pi: all candidates incompatible never dispatches pi" no "$(has "$(created 1)" "--agent pi")"
check "pi: all candidates incompatible fallback lease" opus "$(jq -r .model "$N/b.lease")"
reset; table "b|Dinesh|B|pi:nous/tencent/hy4.1-flash,opus:opus|-|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
FAKE_CLAUDE=1 HOME="$T/oldhome" PATH="$T/oldbin:$PATH" PI_SESSIONS_DIR="$T/pisessions" TICK_NOW="$(at "2026-11-30 10:01")" "$bin/tick.sh" >/dev/null 2>&1
check "pi: all candidates incompatible and Claude out → skip-limited" "0 1" "$(creates) $(runs_n skip-limited)"
printf '#!/bin/sh\n[ "${FAKE_PI:-}" = 1 ]\n' >"$bin/pi-limited.sh"; chmod +x "$bin/pi-limited.sh"
reset; table "b|Dinesh|B|sonnet:sonnet|medium|*/10 * * * *|10|pre-yes.sh|builder-sonnet|-"
FAKE_CLAUDE=1 tick "2026-11-30 10:01"; check "sonnet-only station, account out → no run" "0 1" "$(creates) $(runs_n skip-limited)"

# K5: asleep 20:00 → 23:10, Digest 21:00 (grace 720) runs exactly once; the prompt carries "Task for this run".
reset; table "digest|Laurie|Digest|sonnet:sonnet|low|0 21 * * *|720|-|shipper|only run digest.sh"
setslot digest "2026-11-29 21:00"
tick "2026-11-30 20:00"; check "K5 20:00 not due yet" 0 "$(creates)"
tick "2026-11-30 23:10"; check "K5 awake 23:10: Digest dispatched" 1 "$(creates)"
check "K5 prompt carries the task" yes "$(has "$(created 1)" "Task for this run: only run digest.sh. Lease: digest:$(at "2026-11-30 23:10").")"
rm -f "$N/digest.lease"; tick "2026-11-30 23:15"; check "K5 exactly once" 1 "$(creates)"
# A daily slot older than 720 minutes: skipped, skip-grace logged.
reset; setslot digest "2026-11-28 21:00"
tick "2026-11-30 09:05"; check "daily slot over 720 minutes: no dispatch" 0 "$(creates)"
check "skip-grace logged" 1 "$(runs_n skip-grace)"
tick "2026-11-30 09:10"; check "skip-grace logged once" 1 "$(runs_n skip-grace)"

# K4: asleep 23:40 → 02:00: no Ship, no marketing update.
reset; table "ship|Laurie|Ship|sonnet:sonnet|low|*/15 8-23 * * *|10|pre-yes.sh|shipper|-" \
	"liaison|Jared|Marketing update|opus:opus|medium|0 9-21 * * *|10|pre-yes.sh|jared|-"
setslot ship "2026-11-30 23:30"; setslot liaison "2026-11-30 21:00"
tick "2026-12-01 02:00"; check "K4 02:00 no run" 0 "$(creates)"
tick "2026-12-01 07:55"; check "K4 07:55 still none" 0 "$(creates)"
tick "2026-12-01 08:01"; check "K4 08:01 Ship runs again" 1 "$(creates)"

# K6: a live lease → no dispatch, .slot unchanged.
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-"
setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:50" codex "2026-11-30T02:51:00Z"
tick "2026-11-30 10:03"; check "K6 lease held: no dispatch" 0 "$(creates)"
check "K6 .slot unchanged" "$(at "2026-11-30 09:45")" "$(cat "$N/qa.slot")"
# #243 K2: lease started, the run still listed (running), minute 20 → no dispatch, no release.
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:43" codex "2026-11-30T02:44:00Z"
tick "2026-11-30 10:03"; check "#243 K2 running minute 20: no dispatch" 0 "$(creates)"
check "#243 K2 running minute 20: lease kept, nothing logged" "yes 0" "$([ -f "$N/qa.lease" ] && echo yes) $(jq -s 'length' "$runs")"
# #243 K1/K3: a Ship run that merged and ended without lease.sh done (its automation is gone) → released at the next tick as
# lease-ended (not lease-ttl), and that tick dispatches the slot that is due.
reset; table "ship|Laurie|Ship|sonnet:sonnet|low|5,15,25,35,45,55 * * * *|10|pre-yes.sh|shipper|only run factory/bin/ship.sh and report"
setslot ship "2026-11-30 09:55"; lease ship "2026-11-30 09:55" sonnet "2026-11-30T02:56:00Z"
echo '{"result":{"automations":[]}}' >"$T/list.json"
tick "2026-11-30 10:06"; check "#243 K1 ended run: lease-ended, not lease-ttl, new lease" "1 0 auto-1" "$(runs_n lease-ended) $(runs_n lease-ttl) $(jq -r .automation_id "$N/ship.lease")"
check "#243 K3 the next Ship slot is dispatched, not skip-grace" "1 0" "$(creates) $(runs_n skip-grace)"
check "#243 K1 an ended run is not removed" 0 "$(grep -c '^automations remove' "$T/orca.log")"
# Lease not started, automation gone (the run ended before bot-workspace.sh), minute 4 → released at once, dispatched again.
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-"; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:59" codex; echo '{"result":{"automations":[]}}' >"$T/list.json"
tick "2026-11-30 10:03"; check "unstarted and gone minute 4: lease released" "1 1" "$(runs_n lease-unstarted) $(grep -c 'ended before it started' "$runs")"
check "unstarted: dispatched again" 1 "$(creates)"
check "unstarted: automation no longer listed is not removed" 0 "$(grep -c '^automations remove' "$T/orca.log")"
# Not started and the automation is still listed → remove it.
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:47" codex
echo '{"result":{"automations":[{"id":"auto-old"}]}}' >"$T/list.json"
tick "2026-11-30 10:03"; check "unstarted still listed: removed" 1 "$(grep -c '^automations remove --id auto-old' "$T/orca.log")"
# Not started but fired (still listed, lastRunAt set: running, forgot to pass <lease>) → no removal, no dispatch, kept until the TTL.
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:43" codex
echo '{"result":{"automations":[{"id":"auto-old","lastRunAt":"2026-11-30T02:43:05Z"}]}}' >"$T/list.json"
tick "2026-11-30 10:03"; check "fired not started: not removed" 0 "$(grep -c '^automations remove' "$T/orca.log")"
check "fired not started: no dispatch" 0 "$(creates)"; check "fired not started: lease kept" yes "$([ -f "$N/qa.lease" ] && echo yes)"
check "fired not started: no lease-unstarted" 0 "$(runs_n lease-unstarted)"
# Fired but Orca skipped it (bot paused), minute 6 → release with lease-skipped, remove the run, not an incident (no lease-unstarted).
reset; setslot qa "2026-11-30 10:00"; lease qa "2026-11-30 09:57" codex
echo '{"result":{"automations":[{"id":"auto-old","lastRunAt":"2026-11-30T02:58:05Z"}]}}' >"$T/list.json"
echo '{"result":{"runs":[{"status":"skipped_unavailable","errorCode":"botPaused"}]}}' >"$T/runs.json"
tick "2026-11-30 10:03"; check "skipped minute 6: lease-skipped release" "1 0" "$(runs_n lease-skipped) $(runs_n lease-unstarted)"
check "skipped: run removed" 1 "$(grep -c '^automations remove --id auto-old' "$T/orca.log")"
check "skipped: lease gone, reason logged" "no 1" "$([ -f "$N/qa.lease" ] && echo yes || echo no) $(grep -c 'skipped_unavailable botPaused' "$runs")"
check "skipped: the old slot is not dispatched again at once" 0 "$(creates)"
# Fired and really running (status not skipped), minute 6 → keep.
reset; setslot qa "2026-11-30 10:00"; lease qa "2026-11-30 09:57" codex
echo '{"result":{"automations":[{"id":"auto-old","lastRunAt":"2026-11-30T02:58:05Z"}]}}' >"$T/list.json"
echo '{"result":{"runs":[{"status":"running"}]}}' >"$T/runs.json"
tick "2026-11-30 10:03"; check "running minute 6: lease kept" "yes 0" "$([ -f "$N/qa.lease" ] && echo yes) $(runs_n lease-skipped)"
# The list read fails → no release under the 15-minute rule.
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:47" codex; echo 'not json' >"$T/list.json"
tick "2026-11-30 10:03"; check "list error: no release, no dispatch" "0 0" "$(runs_n lease-unstarted) $(creates)"
# Lease past its TTL (QA 2 hours).
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 07:50" codex "2026-11-30T00:51:00Z"
tick "2026-11-30 10:03"; check "past TTL: released" 1 "$(runs_n lease-ttl)"; check "past TTL: dispatched" 1 "$(creates)"
# The check station (build + browser check) has the 2-hour TTL review and QA had: a run 93 minutes old is kept.
reset; table "ck|Gilfoyle|Check|opus:opus|high|*/15 * * * *|10|pre-yes.sh|checker|-"
setslot ck "2026-11-30 09:45"; lease ck "2026-11-30 08:30" opus "2026-11-30T01:31:00Z"
tick "2026-11-30 10:03"; check "checker TTL is 2 hours" 0 "$(runs_n lease-ttl)"
# The lease's model just ran out of limit → release, the next model takes it.
reset; setslot qa "2026-11-30 09:45"; lease qa "2026-11-30 09:50" codex "2026-11-30T02:51:00Z"
FAKE_CODEX=1 tick "2026-11-30 10:03"; check "model out of limit: released" 1 "$(runs_n lease-limited)"
check "model out of limit: the waiting run is removed so it never resumes stale" yes "$(grep -q 'automations remove' "$T/orca.log" && echo yes)"
check "model out of limit: opus takes it" yes "$(has "$(created 1)" "--model opus")"
# lease.sh: start marks started, done releases; only when <at> matches the current lease.
reset; lease qa "2026-11-30 09:50" codex; tok="qa:$(at "2026-11-30 09:50")"
"$bin/lease.sh" start "qa:123"; check "lease.sh start with a foreign <at>: untouched" no "$(jq -r 'if .started then "yes" else "no" end' "$N/qa.lease")"
"$bin/lease.sh" start "$tok"; check "lease.sh start" yes "$(jq -r 'if .started then "yes" else "no" end' "$N/qa.lease")"
check "#243 lease.sh start logs the dispatch-to-start gap" yes "$(jq -r 'select(.result=="lease-started")|.note' "$runs" | grep -qE '^\+[0-9]+s after dispatch$' && echo yes)"
"$bin/lease.sh" done "qa:123"; check "lease.sh done with a foreign <at>: lease kept, exits 0" "0 yes" "$? $([ -f "$N/qa.lease" ] && echo yes)"
"$bin/lease.sh" done "$tok"; check "lease.sh done" no "$([ -f "$N/qa.lease" ] && echo yes || echo no)"
"$bin/lease.sh" done "khong-co:1"; check "lease.sh done without a lease: exits 0" 0 "$?"
"$bin/lease.sh" done qa 2>/dev/null; check "lease.sh missing <at>: refused" 1 "$?"
# An old run still alive after release does not remove the new run's lease (review #163 item 1).
reset; table "qa|Big Head|QA|codex:gpt-x,opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-"
setslot qa "2026-11-30 09:45"; tick "2026-11-30 10:00"; "$bin/lease.sh" start "qa:$(at "2026-11-30 10:00")"
tick "2026-11-30 12:05"; check "TTL: release run A, dispatch B" "1 2" "$(runs_n lease-ttl) $(creates)"
"$bin/lease.sh" done "qa:$(at "2026-11-30 10:00")"; check "A calls done: B's lease stays" "$(at "2026-11-30 12:05")" "$(jq -r .at "$N/qa.lease")"
tick "2026-11-30 12:15"; check "TTL: no third run" 2 "$(creates)"
reset; table "rv|Gilfoyle|Review|fable:claude-fable,codex:gpt-x,opus:opus|high|*/10 * * * *|10|pre-yes.sh|reviewer|-"
setslot rv "2026-11-30 09:50"; tick "2026-11-30 10:00"; "$bin/lease.sh" start "rv:$(at "2026-11-30 10:00")"
FAKE_FABLE=1 tick "2026-11-30 10:05"; FAKE_FABLE=1 tick "2026-11-30 10:10"
check "limit: release A, dispatch B on codex" "1 2 yes" "$(runs_n lease-limited) $(creates) $(has "$(created 2)" "--agent codex")"
"$bin/lease.sh" done "rv:$(at "2026-11-30 10:00")"; FAKE_FABLE=1 tick "2026-11-30 10:20"
check "limit: A calls done, no third run" 2 "$(creates)"

# K8: 4 stations due at once, slot.sh allows 1 per tick → dispatched in turn, waiting stations first, no slot lost.
reset; table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-yes.sh|builder-opus|-" \
	"b|Dinesh|B|sonnet:sonnet|medium|*/10 * * * *|10|pre-yes.sh|builder-sonnet|-" \
	"c|Big Head|C|opus:opus|high|*/15 * * * *|10|pre-yes.sh|qa|-" \
	"d|Gilfoyle|D|opus:opus|high|*/10 * * * *|10|pre-yes.sh|reviewer|-"
for k in a b c d; do setslot "$k" "2026-11-30 09:30"; done
for t in 10:00 10:05; do echo 1 >"$T/slots"; tick "2026-11-30 $t"; done
check "K8 two ticks: 2 runs" 2 "$(creates)"
check "K8 tick 1 dispatches a" yes "$(has "$(created 1)" "--name app · A ·")"; check "K8 tick 2 dispatches b" yes "$(has "$(created 2)" "--name app · B ·")"
rm -f "$N/a.lease" # a done; a's 10:10 slot is due, but c and d have waited since 10:00
for t in 10:10 10:15 10:20; do echo 1 >"$T/slots"; tick "2026-11-30 $t"; done
check "K8 waiting stations before new ones: c, d, then a" "yes yes yes" "$(has "$(created 3)" "· C ·") $(has "$(created 4)" "· D ·") $(has "$(created 5)" "· A ·")"
check "K8 no station loses its slot" 5 "$(creates)"
check "K8 no machine slot writes no error line" 0 "$(cat "$N/error.log" 2>/dev/null | wc -l | tr -d ' ')"

# #240: no machine slot is waiting, not an alarm. K1: no error line, no alarm, logged as waiting; K2: later due stations wait too.
reset; table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-yes.sh|builder-opus|-" "b|Big Head|B|opus:opus|high|*/10 * * * *|10|pre-yes.sh|qa|-"
setslot a "2026-11-30 09:50"; setslot b "2026-11-30 09:50"
echo 0 >"$T/slots"; tick "2026-11-30 10:01"; check "no slot: tick exits 1 (no alarm)" 1 "$?"
check "no slot: no error line" 0 "$(cat "$N/error.log" 2>/dev/null | wc -l | tr -d ' ')"
check "no slot: both stations wait, none dispatched" "yes yes 0" "$([ -f "$N/a.wait" ] && echo yes) $([ -f "$N/b.wait" ] && echo yes) $(creates)"
check "no slot: only the first station asks for a machine slot" 1 "$(wc -l <"$T/slot.calls" | tr -d ' ')"
check "no slot: run log shows each wait once" "2 skipped" "$(runs_n wait-slot) $(jq -rs '[.[]|select(.result=="wait-slot")][0].outcome' "$runs")"
"$bin/has-medic.sh"; check "no slot: Medic precheck asks for no run" 1 "$?"
echo 0 >"$T/slots"; tick "2026-11-30 10:06"; check "no slot, next tick: wait logged once only" 2 "$(runs_n wait-slot)"
echo 9 >"$T/slots"; tick "2026-11-30 10:08"; check "slot free again: both waiting stations dispatched" "2 no no" "$(creates) $([ -f "$N/a.wait" ] && echo yes || echo no) $([ -f "$N/b.wait" ] && echo yes || echo no)"
# K4: a real failure inside a station still writes the error line and raises the alarm.
reset; table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
setslot a "2026-11-30 09:50"; chmod 444 "$runs" # the run log cannot be written: station() fails after dispatching
tick "2026-11-30 10:01"; check "real failure: alarm" 0 "$?"; chmod 644 "$runs"
check "real failure: error line and alarm line" "yes yes" "$(grep -q 'station a: error' "$N/error.log" && echo yes) $(grep -q 'alarm: station a failed (code 2)' "$N/error.log" && echo yes)"

# #286: a broken gate alarms; a long wait for a machine slot alarms once per episode.
# ticks <from> <to>: one tick every 5 minutes; prints each exit code (0 = alarm).
ticks() { local t e r=""; t="$(at "$1")"; e="$(at "$2")"; while [ "$t" -le "$e" ]; do TICK_NOW="$t" "$bin/tick.sh" >/dev/null 2>&1; r="$r$?"; t=$((t + 300)); done; echo "$r"; }
zeros() { local z="${1//[!0]/}"; echo "${#z}"; }
waitalarms() { grep -c 'alarm: no machine slot' "$N/error.log" 2>/dev/null || echo 0; }
printf '#!/bin/bash\nexit 2\n' >"$T/slot-broken"; chmod +x "$T/slot-broken"
printf '#!/bin/bash\nexit 0\n' >"$T/slot-noexec"; chmod 644 "$T/slot-noexec"
two="a|Dinesh|A|opus:opus|high|*/30 * * * *|10|pre-yes.sh|builder-opus|-"
# K2: any other code, or a gate that cannot run, is a station failure naming the gate and its code.
reset; table "$two"; setslot a "2026-11-30 09:30"
SLOT="$T/slot-broken" tick "2026-11-30 10:01"; check "K2 gate exits 2: alarm" 0 "$?"
check "K2 error line names the gate and code" yes "$(grep -q "alarm: station a: machine gate $T/slot-broken exited 2" "$N/error.log" && echo yes)"
check "K2 no dispatch, no wait" "0 no" "$(creates) $([ -f "$N/a.wait" ] && echo yes || echo no)"
reset; table "$two"; setslot a "2026-11-30 09:30"
SLOT="$T/slot-noexec" tick "2026-11-30 10:01"; check "K2 gate cannot run: alarm with code 126" "0 yes" "$? $(grep -q 'machine gate .* exited 126' "$N/error.log" && echo yes)"
reset; table "$two"; setslot a "2026-11-30 09:30"; ln -sf "$T/no-such-gate" "$T/slot-dangling"
SLOT="$T/slot-dangling" tick "2026-11-30 10:01"; check "K2 dangling gate link: alarm with code 126, no dispatch" "0 yes 0" "$? $(grep -q 'machine gate .* exited 126' "$N/error.log" && echo yes) $(creates)"
# K1 + K3: the gate always says no slot for 3 hours, two stations due every 30 minutes → quiet for 2 hours, then one alarm.
reset; table "$two" "b|Big Head|B|opus:opus|high|15,45 * * * *|10|pre-yes.sh|qa|-"
setslot a "2026-11-30 09:30"; setslot b "2026-11-30 09:45"; echo 0 >"$T/slots"
r="$(ticks "2026-11-30 10:01" "2026-11-30 11:56")"; check "K1 under 2 hours of waiting: no alarm, no error line" "0 0" "$(zeros "$r") $(cat "$N/error.log" 2>/dev/null | wc -l | tr -d ' ')"
r="$(ticks "2026-11-30 12:01" "2026-11-30 13:01")"; check "K3 past 2 hours: exactly one alarm, one error line" "1 1" "$(zeros "$r") $(waitalarms)"
check "K3 nothing dispatched" 0 "$(creates)"
# K4: a dispatch ends the episode; a later long wait alarms again.
echo 9 >"$T/slots"; tick "2026-11-30 13:31"; check "K4 dispatch ends the episode" "1 no" "$(creates) $([ -f "$N/slot-wait" ] && echo yes || echo no)"
rm -f "$N"/*.lease; echo 0 >"$T/slots"
r="$(ticks "2026-11-30 13:46" "2026-11-30 15:41")"; check "K4 new episode quiet for 2 hours" "0 1" "$(zeros "$r") $(waitalarms)"
r="$(ticks "2026-11-30 15:46" "2026-11-30 16:31")"; check "K4 new episode alarms once" "1 2" "$(zeros "$r") $(waitalarms)"
# K3: another alarm went out 35 minutes before the 2-hour mark: the wait alarm is held back by the hourly limit, then goes out once.
reset; table "$two" "b|Big Head|B|opus:opus|high|15,45 * * * *|10|pre-yes.sh|qa|-"
setslot a "2026-11-30 09:30"; setslot b "2026-11-30 09:45"; echo 0 >"$T/slots"
ticks "2026-11-30 10:01" "2026-11-30 11:56" >/dev/null; at "2026-11-30 11:26" >"$N/alarm-last"
r="$(ticks "2026-11-30 12:01" "2026-11-30 13:01")"; check "K3 limiter held it back: one alarm within an hour of the mark" 1 "$(zeros "$r")"
r="$(ticks "2026-11-30 13:06" "2026-11-30 14:01")"; check "K3 limiter held it back: no second alarm in the episode" 0 "$(zeros "$r")"
# No station waited for over 2 hours (night): the episode restarts, so one wait each side of the night does not alarm.
reset; table "$two"; setslot a "2026-11-30 22:00"; echo 0 >"$T/slots"
tick "2026-11-30 22:31"; check "night: wait at 22:31, wait at 08:01: no alarm" "1 0" "$(tick "2026-12-01 08:01"; echo $?) $(waitalarms)"
# K5: the Medic is the only station waiting: the alarm still fires (it does not wait for the Medic to run).
reset; table "medic|Laurie|Medic|sonnet:sonnet|medium|5,35 * * * *|10|pre-yes.sh|medic|-"; setslot medic "2026-11-30 09:35"; echo 0 >"$T/slots"
r="$(ticks "2026-11-30 10:06" "2026-11-30 12:11")"; check "K5 Medic waiting: one alarm after 2 hours" "1 1" "$(zeros "$r") $(waitalarms)"
reset; table "medic|Laurie|Medic|sonnet:sonnet|medium|5,35 * * * *|10|pre-yes.sh|medic|-"; setslot medic "2026-11-30 09:35"
SLOT="$T/slot-broken" tick "2026-11-30 10:06"; check "K5 Medic with a broken gate: alarm" 0 "$?"

# create fails → .slot unchanged, later stations still considered.
reset; table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-yes.sh|builder-opus|-" "b|Dinesh|B|opus:opus|high|*/10 * * * *|10|pre-no.sh|builder-sonnet|-"
setslot a "2026-11-30 09:50"; setslot b "2026-11-30 09:50"
FAKE_CREATE_FAIL=1 tick "2026-11-30 10:01"; check "create fails: tick exits 1" 1 "$?"
check "create fails: .slot unchanged" "$(at "2026-11-30 09:50")" "$(cat "$N/a.slot")"
check "create fails: later station still considered" "$(at "2026-11-30 10:00")" "$(cat "$N/b.slot")"
check "create fails: error.log gets stderr" yes "$(grep -q 'station a: automations create returned no id: fake error' "$N/error.log" && echo yes)"
check "create fails: every error.log line has a time" 0 "$(grep -vc '^[0-9]\{4\}-[0-9][0-9]-[0-9][0-9]T' "$N/error.log")"
date -u -v+1d +%FT%TZ >"$T/repo/.git/factory/medic-last"; "$bin/has-medic.sh"; check "has-medic: medic-last newer than the error → exits 1" 1 "$?"
echo "Error: stray line without a time" >>"$N/error.log"; "$bin/has-medic.sh"; check "has-medic: a line without a time does not count" 1 "$?"
rm -f "$T/repo/.git/factory/medic-last"; "$bin/has-medic.sh"; check "has-medic: error newer than medic-last → exits 0" 0 "$?"
tick "2026-11-30 10:06"; check "create fails: the next tick dispatches again" 2 "$(creates)"

# #246 part 3: a GitHub sign-in outage is logged once and the Medic is dispatched at once, even when every due station's precheck
# uses gh (pre-no.sh stands for one failing). Real has-medic.sh as the Medic's precheck; the Medic's 10:05 slot has already run.
st="$T/repo/.git/factory"
outage_reset() { reset; rm -f "$st/medic-start" "$st/medic-last" "$st/auth-reported" "$st/auth-cleared"
	table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-no.sh|builder-opus|-" "medic|Laurie|Medic|sonnet:sonnet|medium|5 8-23 * * *|10|has-medic.sh|medic|-"
	setslot a "2026-11-30 10:10"; setslot medic "2026-11-30 10:05"; }
auths() { jq -s --arg r "$1" '[.[]|select(.station=="nhip" and .result==$r)]|length' "$runs"; }
outage_reset; GH_FAIL=1 tick "2026-11-30 10:21"; check "#246 K1 gh signed out: tick exits 1" 1 "$?"
check "#246 K1 one blocked:auth line naming gh" "1 yes" "$(auths blocked:auth) $(jq -s 'any(.[]; .result=="blocked:auth" and (.note|startswith("gh failed: fake gh")))' "$runs" | sed 's/true/yes/')"
check "#246 K4 the Medic is dispatched in the same tick, outside its slot" "1 yes" "$(creates) $(has "$(created 1)" "--name app · Medic ·")"
check "#246 K7 the failing precheck writes no line of its own" 0 "$(jq -s '[.[]|select(.ref=="a")]|length' "$runs")"
GH_FAIL=1 tick "2026-11-30 10:31"; check "#246 K3 next tick of the same outage: no new line, no second Medic (lease)" "1 1" "$(auths blocked:auth) $(creates)"
rm -f "$N/medic.lease"; date -u -v+1M +%FT%TZ >"$st/medic-start"   # that Medic run started, then died before telling anyone
GH_FAIL=1 tick "2026-11-30 10:41"; check "#246 review 1: a Medic run that died before reporting is followed by a new one" "1 2" "$(auths blocked:auth) $(creates)"
rm -f "$N/medic.lease" "$st/medic-start"; touch "$st/auth-reported"
GH_FAIL=1 tick "2026-11-30 10:51"; check "#246 K3 the Medic reported: not dispatched again" "1 2" "$(auths blocked:auth) $(creates)"
tick "2026-11-30 11:01"; check "#246 K6 access back: outage over, reported mark cleared" "no no yes" "$([ -f "$N/outage" ] && echo yes || echo no) $([ -e "$st/auth-reported" ] && echo yes || echo no) $([ -s "$st/auth-cleared" ] && echo yes || echo no)"
check "#246 K6 access back: stations dispatched as usual (A has no work), no new line" "1 2" "$(auths blocked:auth) $(creates)"
sleep 1; GH_FAIL=1 tick "2026-11-30 11:11"; check "#246 K6 a later outage is logged and reported again" "2 3" "$(auths blocked:auth) $(creates)"
# #246 review 3: access back before the Medic reported: recovery is recorded, so the Medic precheck stays idle (no sign-in request
# for an outage already over), and a later outage is still logged and reported.
outage_reset; GH_FAIL=1 tick "2026-11-30 10:21"; rm -f "$N/medic.lease"; sleep 1   # recovery comes in a later second
tick "2026-11-30 10:31"; rc=0; "$bin/has-medic.sh" >/dev/null 2>&1 || rc=$?
check "#246 review 3: recovered before the report: no outage mark, auth-cleared, Medic precheck idle" "no yes 1" "$([ -f "$N/outage" ] && echo yes || echo no) $([ -s "$st/auth-cleared" ] && echo yes || echo no) $rc"
sleep 1; GH_FAIL=1 tick "2026-11-30 10:41"; check "#246 review 3: a later outage is logged and the Medic sent again" "2 2" "$(auths blocked:auth) $(creates)"
outage_reset; git -C "$T/app" remote set-url origin "$T/nowhere"
tick "2026-11-30 10:21"; check "#246 K2 git cannot reach origin: one blocked:remote line, Medic dispatched" "1 0 1" "$(auths blocked:remote) $(auths blocked:auth) $(creates)"
git -C "$T/app" remote set-url origin "$T/repo"
outage_reset; tick "2026-11-30 10:21"; check "#246 K5 access fine: no line, no Medic outside its slot" "0 0 0" "$(auths blocked:auth) $(auths blocked:remote) $(creates)"

# Alarms: a tick failing 3 times alarms once; an unfinished previous tick alarms; the wrapper turns any code other than 1 into 0.
reset; table "a|Dinesh|A|opus:opus|high|*/10 * * * *|10|pre-yes.sh|builder-opus|-"
rcs=""; for t in 10:00 10:05 10:10; do FACTORY_STATIONS="$T/khong-co.tsv" tick "2026-11-30 $t"; rcs="$rcs$?"; done
check "error in 3 ticks: one alarm" 011 "$rcs"
check "error written to error.log" yes "$(grep -q 'tick.sh failed midway' "$N/error.log" && echo yes)"
reset; at "2026-11-30 09:55" >"$N/begin"; at "2026-11-30 09:50" >"$N/last"
tick "2026-11-30 10:00"; check "previous tick unfinished: alarm" 0 "$?"
reset; tick "2026-11-30 10:00"; check "first tick (no begin yet): no alarm" 1 "$?"
w() { sh -c "\"$1\"; [ \$? -eq 1 ] && exit 1; exit 0"; }
reset; setslot a "2026-11-30 10:00"
TICK_NOW="$(at "2026-11-30 10:01")" w "$bin/tick.sh"; check "wrapper: normal tick → 1" 1 "$?"
w "$bin/khong-co-tick.sh" 2>/dev/null; check "wrapper: tick.sh renamed → 0" 0 "$?"
# paused: no dispatch; after 24 hours alarm once.
reset; touch "$N/paused"; tick "2026-11-30 10:01"; check "paused: no dispatch, exits 1" "1 0" "$? $(creates)"
touch -t 202611280000 "$N/paused"; tick "2026-11-30 10:01"; r1=$?; tick "2026-11-30 10:06"; check "paused over 24 hours: one alarm" "0 1" "$r1 $?"

# #275 K1: a merged factory file that stops the tick while loading is an alarm (not 1), through the precheck wrapper too.
# K2: no work and a tick that finds the lock held stay 1 (quiet).
cp "$bin/../config.sh" "$T/config.good"; cp "$bin/lib.sh" "$T/lib.good"
broken() { # name, file, line appended to it → checks the tick's code and the wrapper's verdict, then restores the file
	reset; printf '%s\n' "$3" >>"$2"
	TICK_NOW="$(at "2026-11-30 10:01")" "$bin/tick.sh" >/dev/null 2>&1; local rc=$?
	TICK_NOW="$(at "2026-11-30 10:01")" w "$bin/tick.sh" >/dev/null 2>&1
	check "K1 $1: tick exits 2, precheck alarms" "2 0 yes" "$rc $? $(grep -q 'stopped before its verdict' "$N/error.log" 2>/dev/null && echo yes)"
	cp "$T/config.good" "$bin/../config.sh"; cp "$T/lib.good" "$bin/lib.sh"
}
broken "config.sh with a failing command" "$bin/../config.sh" "false"
broken "config.sh with an unset variable" "$bin/../config.sh" 'X="$NO_SUCH_VARIABLE_275"'
broken "lib.sh needing a missing tool" "$bin/lib.sh" 'command -v no-such-tool-275 >/dev/null || die "no-such-tool-275 not found"'
reset; setslot a "2026-11-30 10:00"
TICK_NOW="$(at "2026-11-30 10:01")" w "$bin/tick.sh"; check "K2 no work: still 1 through the wrapper" "1 no" "$? $([ -s "$N/error.log" ] && echo yes || echo no)"
/usr/bin/lockf -k "$N/tick.lock" sleep 3 & sleep 1
tick "2026-11-30 10:01"; check "K2 lock held by another tick: still 1" "1 no" "$? $([ -s "$N/error.log" ] && echo yes || echo no)"; wait
# K3: the launcher's reason (NHIP_ERR) raises the hourly alarm and is named; without it the tick is quiet.
reset; setslot a "2026-11-30 10:00"
NHIP_ERR="could not move x: index.lock exists" tick "2026-11-30 10:01"; r1=$?
NHIP_ERR="could not move x: index.lock exists" tick "2026-11-30 10:06"
check "K3 launcher error: one alarm per hour, reason named" "0 1 yes" "$r1 $? $(grep -q 'alarm: nhip.sh: could not move x: index.lock' "$N/error.log" && echo yes)"

# --seed: stations without a .slot get the latest slot, no dispatch.
reset; setslot a "2026-11-30 09:00"
TICK_NOW="$(at "2026-11-30 10:03")" "$bin/tick.sh" --seed
check "--seed keeps an existing .slot" "$(at "2026-11-30 09:00")" "$(cat "$N/a.slot")"
rm -f "$N/a.slot"; TICK_NOW="$(at "2026-11-30 10:03")" "$bin/tick.sh" --seed
check "--seed records the latest slot" "$(at "2026-11-30 10:00")" "$(cat "$N/a.slot")"; check "--seed dispatches nothing" 0 "$(creates)"

# The real table: every row has 10 columns, valid keys, cron yields a slot.
real="$src/stations.tsv"
check "real table: every row has 10 columns" 0 "$(grep -v '^#' "$real" | awk -F'\t' 'NF!=10' | wc -l | tr -d ' ')"
check "real table: valid keys" 0 "$(grep -v '^#' "$real" | cut -f1 | grep -c '[^a-z0-9-]')"
reset; FACTORY_STATIONS="$real" TICK_NOW="$(at "2026-11-30 10:03")" "$bin/tick.sh" --seed
check "real table: every station has a slot" "$(grep -vc '^#' "$real")" "$(ls "$N"/*.slot | wc -l | tr -d ' ')"
check "real table: compass Monday 8:30" "$(at "2026-11-30 08:30")" "$(cat "$N/compass.slot")"
check "real table: health Sunday 10:00" "$(at "2026-11-29 10:00")" "$(cat "$N/health.slot")"
# Lean flow (2026-12-07): build, check and ship every 5 minutes, day and night; review, QA, QA batch, release and improve are gone.
check "real table: Check every 5 min" "$(at "2026-11-30 10:00")" "$(cat "$N/check.slot")"
check "real table: Ship every 5 min" "$(at "2026-11-30 10:00")" "$(cat "$N/ship.slot")"
check "real table: Build lanes every 5 min" "$(at "2026-11-30 10:00") $(at "2026-11-30 10:00")" "$(cat "$N/build-opus.slot") $(cat "$N/build-sonnet-3.slot")"
check "real table: night slot too" yes "$(rm -f "$N/check.slot"; FACTORY_STATIONS="$real" TICK_NOW="$(at "2026-11-30 03:03")" "$bin/tick.sh" --seed; [ "$(cat "$N/check.slot")" = "$(at "2026-11-30 03:00")" ] && echo yes || echo no)"
check "real table: no review/qa/qa-batch/improve rows" 0 "$(grep -v '^#' "$real" | cut -f1 | grep -cxE 'review|qa|qa-batch|improve')"
# The factory never publishes: the real table has no release row.
check "real table: no release row" 0 "$(grep -v '^#' "$real" | cut -f1 | grep -cx release)"
# Token diet (2026-12-14): a script station (chain script:-) runs its factory/bin script with no model and no lease.
reset; printf '#!/bin/sh\necho ran "$@" >>"$T/script.out"\n' >"$bin/fake-ship.sh"; chmod +x "$bin/fake-ship.sh"; rm -f "$T/script.out"
table "ship|Laurie|Ship|script:-|-|*/5 * * * *|10|pre-yes.sh|shipper|fake-ship.sh a1"
setslot ship "2026-11-30 09:55"; tick "2026-11-30 10:01"; r=$?
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$T/script.out" ] && break; sleep 0.3; done
check "script station: tick exits 1, no model run, no lease" "1 0 no" "$r $(creates) $([ -f "$N/ship.lease" ] && echo yes || echo no)"
check "script station: script ran with its arguments" "ran a1" "$(cat "$T/script.out" 2>/dev/null)"
check "script station: slot recorded, dispatch logged" "$(at "2026-11-30 10:00") 1" "$(cat "$N/ship.slot") $(runs_n dispatched)"
reset; table "ship|Laurie|Ship|script:-|-|*/5 * * * *|10|pre-yes.sh|shipper|missing.sh"
setslot ship "2026-11-30 09:55"; tick "2026-11-30 10:01"
check "script station: a missing script is an alarm" yes "$(grep -q 'script missing.sh not found' "$N/error.log" && echo yes || echo no)"
# solo.sh: the two check lanes never run at once (one machine).
reset; table "check|Gilfoyle|Check|opus:opus|high|*/5 * * * *|10|solo.sh check-small pre-yes.sh|checker|-" \
	"check-small|Gilfoyle|Check small|sonnet:sonnet|medium|*/5 * * * *|10|solo.sh check pre-yes.sh|checker|-"
setslot check "2026-11-30 09:55"; setslot check-small "2026-11-30 09:55"; tick "2026-11-30 10:01"
check "solo: only one check lane dispatched while the other holds a lease" "1 yes no" "$(creates) $([ -f "$N/check.lease" ] && echo yes || echo no) $([ -f "$N/check-small.lease" ] && echo yes || echo no)"
check "real table: ship and digest run without a model" "script:- ship.sh script:- digest.sh" "$(awk -F'\t' '$1=="ship"||$1=="digest"{printf "%s%s %s", sep, $4, $10; sep=" "}' "$real")"
check "real table: check split by size" "solo.sh check-small next-pr.sh check large|solo.sh check next-pr.sh check small" "$(awk -F'\t' '$1=="check"||$1=="check-small"{printf "%s%s", sep, $8; sep="|"}' "$real")"

# Weekly token budget (#3): a station over its budget skips the slot; an unreadable summary.json dispatches as before, one line a day.
export FACTORY_BUDGET_FILE="$T/summary.json"
jq -cn --argjson g "$(( $(at "2026-11-30 09:00") * 1000 ))" '{v:1,generatedAt:$g,days:7,filter:{},totals:{tokens:900},optimize:[],byStation:{"builder-opus":500}}' >"$FACTORY_BUDGET_FILE"
reset; table "build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-yes.sh|builder-opus|-" "medic|Laurie|Medic|sonnet:sonnet|medium|*/5 * * * *|10|pre-yes.sh|medic|-"
setslot build-opus "2026-11-30 09:55"; setslot medic "2026-11-30 09:55"
FACTORY_BUDGET="builder-*=400 medic=1" tick "2026-11-30 10:01"
check "budget: over → no run, slot skipped, skip-budget logged" "1 1 $(at "2026-11-30 10:00")" "$(creates) $(runs_n skip-budget) $(cat "$N/build-opus.slot")"
check "budget: the note names the rule and the spend" "builder-* 500/400 tokens" "$(jq -r 'select(.result=="skip-budget")|.note' "$runs")"
check "budget: skip-budget is a skipped schedule line" "schedule skipped" "$(jq -r 'select(.result=="skip-budget")|.role+" "+.outcome' "$runs")"
check "budget: the Medic is never skipped" yes "$(has "$(created 1)" "--name app · Medic")"
reset; table "build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-yes.sh|builder-opus|-"; setslot build-opus "2026-11-30 09:55"
FACTORY_BUDGET="builder-*=600" tick "2026-11-30 10:01"; check "budget: under → dispatched" "1 0" "$(creates) $(runs_n skip-budget)"
reset; table "build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-no.sh|builder-opus|-"; setslot build-opus "2026-11-30 09:55"
FACTORY_BUDGET="builder-*=400" tick "2026-11-30 10:01"; check "budget: no work → no skip-budget line (precheck first)" "0 0" "$(creates) $(runs_n skip-budget)"
rm -f "$FACTORY_BUDGET_FILE"; reset; table "build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-yes.sh|builder-opus|-"; setslot build-opus "2026-11-30 09:55"
FACTORY_BUDGET="builder-*=400" tick "2026-11-30 10:01"; rm -f "$N/build-opus.lease"
FACTORY_BUDGET="builder-*=400" tick "2026-11-30 10:06"
check "budget: no summary.json → dispatched as before" 2 "$(creates)"
check "budget: unreadable is logged once a day" 1 "$(jq -s '[.[]|select(.result=="budget-unknown")]|length' "$runs")"
unset FACTORY_BUDGET_FILE

# Weekly limit on Claude runs (#25).
oc="liaison|Jared|Marketing update|opencode:opencode-go/deepseek-v4.1-flash|-|*/5 * * * *|10|pre-yes.sh|jared|-"
cl="build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-yes.sh|builder-opus|-"
day="compass|Monica|Compass|opus:opus|high|30 8 * * *|720|-|navigator|x"
ran() { jq -cn --arg t "$(date -u -r "$(at "$1")" +%FT%TZ)" --arg n "$2 m id" '{time:$t,station:"nhip",ref:"x",result:"dispatched",note:$n}' >>"$runs"; }
export FACTORY_CLAUDE_WEEKLY_LIMIT=2
reset; table "$cl" "$oc" "$day"; ran "2026-11-20 10:00" opus; ran "2026-11-29 10:00" opus; ran "2026-11-29 11:00" codex; ran "2026-11-29 12:00" opencode; ran "2026-11-29 13:00" script
tick "2026-11-30 10:00"
check limit_old_and_other_runs_not_counted 2 "$(creates)"
reset; table "$cl" "$oc" "$day"; ran "2026-11-29 10:00" opus; ran "2026-11-29 11:00" sonnet
tick "2026-11-30 10:00"
check limit_only_opencode_starts 1 "$(creates)"
check limit_opencode_agent_no_effort yes "$(has "$(created 1)" "--agent opencode --model opencode-go/deepseek-v4.1-flash --runs-in")"
check limit_logged 2 "$(runs_n skip-claude-limit)"
check limit_daily_slot_kept no "$([ -f "$N/compass.slot" ] && echo yes || echo no)"
tick "2026-11-30 10:05"
check limit_one_log_a_day 2 "$(runs_n skip-claude-limit)"
FACTORY_CLAUDE_WEEKLY_LIMIT=10 TICK_NOW="$(at "2026-11-30 10:10")" "$bin/tick.sh" >/dev/null 2>&1
check limit_raised_starts_again yes "$(has "$(cat "$T/orca.log")" "Station: navigator")"
check limit_raised_build_too yes "$(has "$(cat "$T/orca.log")" "Station: builder-opus")"
reset; table "$cl" "$oc"; echo '{broken' >>"$runs"
TICK_NOW="$(at "2026-11-30 10:00")" "$bin/tick.sh" >/dev/null 2>&1; rc=$?
check unreadable_alarms 0 "$rc"
check unreadable_no_claude 1 "$(creates)"
check unreadable_in_error_log yes "$(has "$(cat "$N/error.log")" "no Claude run starts")"
unset FACTORY_CLAUDE_WEEKLY_LIMIT
# #28: the seven Nous-first stations (small builds, small check, Medic, triage, stuck report) against the real chains.
nous_stations="build-sonnet build-sonnet-2 build-sonnet-3 check-small medic triage stuck"
nous_names="Build (Sonnet)|Build (Sonnet, lane 2)|Build (Sonnet, lane 3)|Check (small)|Medic|Triage|Stuck report"
nous_table() { # real chains; precheck and cron aligned so all seven share one slot
	{ head -1 "$src/stations.tsv"
	  awk -F'\t' -v OFS='\t' -v keys="$nous_stations" \
	    'BEGIN{n=split(keys,k," ");for(i=1;i<=n;i++)w[k[i]]=1} !/^#/&&NF&&($1 in w){$6="*/5 * * * *";$8="pre-yes.sh";print}' "$src/stations.tsv"
	} >"$FACTORY_STATIONS"
}
nous_slots() { for k in $nous_stations; do setslot "$k" "2026-11-30 09:55"; done; }
nous_created() { grep '^automations create' "$T/orca.log" | grep -F "$1 · " | head -1; }
expected_chains="pi:nous/tencent/hy4.1-flash,sonnet:sonnet|pi:nous/tencent/hy4.1-flash,sonnet:sonnet|pi:nous/tencent/hy4.1-flash,sonnet:sonnet|pi:nous/tencent/hy4.1-flash,sonnet:sonnet,opus:opus|pi:nous/tencent/hy4.1-flash,codex:gpt-6-luna,sonnet:sonnet|pi:nous/tencent/hy4.1-flash,sonnet:sonnet|pi:nous/tencent/hy4.1-flash,sonnet:sonnet"
check "#28 real table: seven Nous-first chains" "$expected_chains" "$(awk -F'\t' -v keys="$nous_stations" 'BEGIN{n=split(keys,k," ");for(i=1;i<=n;i++)w[k[i]]=1} !/^#/&&NF&&($1 in w){printf "%s%s", sep, $4; sep="|"}' "$src/stations.tsv")"
# Case 1: Nous usable → all seven start on Nous Portal and the Claude count does not rise.
nous_table; reset; nous_slots
FACTORY_CLAUDE_WEEKLY_LIMIT=12 tick "2026-11-30 10:01"
check "#28 Nous usable: seven pi dispatches" 7 "$(creates)"
IFS='|' read -r -a names <<<"$nous_names"
for name in "${names[@]}"; do
  check "#28 Nous usable: $name on Nous Portal" yes "$(has "$(nous_created "$name")" "--agent pi --model nous/tencent/hy4.1-flash")"
done
cr="$(TICK_NOW="$(at "2026-11-30 10:01")" FACTORY_CLAUDE_WEEKLY_LIMIT=12 "$bin/claude-runs.sh" 2>&1)"
check "#28 Nous usable: Claude count does not rise" "0/12 0" "$cr $?"
# Case 3: Claude count at 12 → small build and small check still start on Nous Portal.
reset; for i in $(seq 1 12); do ran "2026-11-29 10:$(printf '%02d' "$i")" opus; done; nous_slots
FACTORY_CLAUDE_WEEKLY_LIMIT=12 tick "2026-11-30 10:01"
check "#28 Claude at 12: seven pi dispatches" 7 "$(creates)"
check "#28 Claude at 12: small build on Nous" yes "$(has "$(nous_created "Build (Sonnet)")" "--agent pi --model nous/tencent/hy4.1-flash")"
check "#28 Claude at 12: small check on Nous" yes "$(has "$(nous_created "Check (small)")" "--agent pi --model nous/tencent/hy4.1-flash")"
cr="$(TICK_NOW="$(at "2026-11-30 10:01")" FACTORY_CLAUDE_WEEKLY_LIMIT=12 "$bin/claude-runs.sh" 2>&1)"
check "#28 Claude at 12: count stays at 12/12" "12/12 1" "$cr $?"
# Case 2: Nous unusable → each station falls back to its present chain, inside the limit of 12.
reset; for i in 1 2 3 4 5; do ran "2026-11-29 10:0$i" opus; done; nous_slots
FAKE_PI=1 FACTORY_CLAUDE_WEEKLY_LIMIT=12 tick "2026-11-30 10:01"
check "#28 Nous unusable: seven fallback dispatches" 7 "$(creates)"
for name in "Build (Sonnet)" "Build (Sonnet, lane 2)" "Build (Sonnet, lane 3)" "Check (small)" "Triage" "Stuck report"; do
  check "#28 Nous unusable: $name falls back to sonnet" yes "$(has "$(nous_created "$name")" "--agent claude --model sonnet")"
done
check "#28 Nous unusable: Medic falls back to codex" yes "$(has "$(nous_created "Medic")" "--agent codex --model gpt-6-luna")"
cr="$(TICK_NOW="$(at "2026-11-30 10:01")" FACTORY_CLAUDE_WEEKLY_LIMIT=12 "$bin/claude-runs.sh" 2>&1)"
check "#28 Nous unusable: count inside the limit of 12" "11/12 0" "$cr $?"

# Messages to the owner (#31, #34): no model; delivered only when the workflow's comment is on the digest issue.
export FACTORY_CLAUDE_WEEKLY_LIMIT=5 FACTORY_CLAUDE_WEEKLY_WARN=3 FACTORY_DIGEST_ISSUE=11
gh() { case "$1 $2" in
	"auth status") [ -z "${GH_FAIL:-}" ] ;;
	"workflow run") [ -z "${SEND_FAIL:-}" ] && printf '%s\n' "$*" >>"$T/sent" ;;
	"api --paginate") cat "$T/comments" 2>/dev/null; true ;;
	*) return 1 ;; esac; }
export -f gh
sent() { grep -c "id=$1-" "$T/sent" 2>/dev/null || true; }
deliver() { sed -n "s/.* id=\($1-[0-9]*\) .*/<!-- factory:alarm \1 -->/p" "$T/sent" | tail -1 >"$T/comments"; }
again() { rm -f "$N"/*.lease; TICK_NOW="$(at "$1")" "$bin/tick.sh" >/dev/null 2>&1; rc=$?; }
clean() { reset; rm -rf "$T/sent" "$T/comments" "$N/../tell"; table "$cl"; ran "2026-11-29 10:00" opus; ran "2026-11-29 11:00" sonnet; }
clean; again "2026-11-30 10:00"
check warn_sent_without_a_model_run "1 1 1" "$rc $(sent warn) $(creates)"
check warn_plain_words yes "$(has "$(cat "$T/sent")" "3 of the 5 Claude runs allowed in 7 days are used. At 5, new Claude work waits.")"
again "2026-11-30 10:05"; check warn_not_resent_at_once 1 "$(sent warn)"
again "2026-11-30 10:20"; check warn_resent_until_delivered 2 "$(sent warn)"
deliver warn; again "2026-11-30 10:40"; again "2026-11-30 11:00"
check warn_once_after_delivery "2 yes" "$(sent warn) $([ -f "$N/claude-warned" ] && echo yes || echo no)"
table "$oc"; : >"$runs"; again "2026-11-30 11:05"
ran "2026-11-30 11:06" opus; ran "2026-11-30 11:07" opus; ran "2026-11-30 11:08" opus; again "2026-11-30 11:10"
check warn_again_after_falling_below 3 "$(sent warn)"
clean; at "2026-11-30 09:00" >"$N/begin"; again "2026-11-30 10:00"
check alarm_sent_without_a_model_run "1 1" "$rc $(sent alarm)"
clean; at "2026-11-30 09:00" >"$N/begin"; SEND_FAIL=1 again "2026-11-30 10:00"
check alarm_falls_back_to_a_run_when_it_cannot_be_sent 0 "$rc"
# #24/#27: tell-owner.sh failing for any reason must never stop the tick before its verdict.
cp "$bin/tell-owner.sh" "$T/tell-owner.keep"; chmod -x "$bin/tell-owner.sh"
clean; again "2026-11-30 10:00"
check "tell-owner failure on warning: tick reaches its normal verdict" "1 1 0" "$rc $(creates) $(grep -c 'tick.sh failed midway' "$N/error.log" 2>/dev/null || true)"
check "tell-owner failure on warning: the outbox error is recorded" yes "$(grep -q 'tell-owner.sh add warn exited' "$N/error.log" && echo yes || echo no)"
clean; at "2026-11-30 09:00" >"$N/begin"; again "2026-11-30 10:00"
check "tell-owner failure on alarm: tick exits as one alarm run, no midway failure" "0 0" "$rc $(grep -c 'tick.sh failed midway' "$N/error.log" 2>/dev/null || true)"
clean; table "${cl/pre-yes.sh/pre-no.sh}"; again "2026-11-30 10:00"
check "tell-owner failure on flush: tick reaches its verdict and records it" "1 0 yes" "$rc $(grep -c 'tick.sh failed midway' "$N/error.log" 2>/dev/null || true) $(grep -q 'tell-owner.sh flush exited' "$N/error.log" && echo yes || echo no)"
mv "$T/tell-owner.keep" "$bin/tell-owner.sh"; chmod +x "$bin/tell-owner.sh"
unset FACTORY_CLAUDE_WEEKLY_LIMIT FACTORY_CLAUDE_WEEKLY_WARN

# opencode accounts (#34): the one at its limit starts nothing and keeps its work; others carry on.
db="$T/opencode.db"; export OPENCODE_DB="$db"
python3 -I - "$db" "$(at "2026-11-30 09:00")" <<'PY'
import sys, sqlite3, json
c = sqlite3.connect(sys.argv[1]); c.execute("create table session_message(type text, time_created int, data text)")
c.execute("insert into session_message values('assistant',?,?)", (int(sys.argv[2]) * 1000, json.dumps({"model": {"providerID": "opencode-go"},
    "error": {"type": "provider.go-limit", "message": "usage limit reached, resets in 4h 0m"}}))); c.commit()
PY
tr_="build-trial|Dinesh|Build (trial)|opencode:opencode-go/deepseek-v4.1-flash|-|*/5 * * * *|10|pre-yes.sh|builder-trial|-"
printf '#!/bin/sh\necho "${FAKE_MARK:-trial:opencode}"\n' >"$bin/trial-next.sh"
reset; rm -rf "$T/sent" "$N/../tell"; table "$tr_" "$cl"; again "2026-11-30 10:00"
check oc_limited_starts_nothing_others_do "1 yes" "$(creates) $(has "$(created 1)" "Station: builder-opus")"
check oc_limited_owner_told 1 "$(sent limit-opencode-go)"
again "2026-11-30 10:05"; check oc_told_once 1 "$(sent limit-opencode-go)"
reset; table "$tr_"; FAKE_MARK=trial:minimax again "2026-11-30 10:00"; check oc_other_account_carries_on 1 "$(creates)"
reset; table "$tr_"; again "2026-11-30 13:05"
check oc_starts_again_after_reset "1 yes" "$(creates) $(has "$(created 1)" "--model opencode-go/deepseek-v4.1-flash")"
python3 -I - "$db" "$(at "2026-11-30 14:00")" <<'PY'
import sys, sqlite3, json
c = sqlite3.connect(sys.argv[1]); c.execute("insert into session_message values('assistant',?,?)", (int(sys.argv[2]) * 1000, json.dumps({"model": {"providerID": "minimax-coding-plan"},
    "error": {"type": "provider.quota", "status": 429, "message": "Token Plan usage limit reached: Upgrade your Token Plan or purchase Credits for more usage. (2056)"}}))); c.commit()
PY
why="$(LIMIT_NOW="$(at "2026-11-30 14:05")" "$bin/opencode-limited.sh" minimax-coding-plan)"
check oc_quota_429_is_limited "0 yes" "$? $(has "$why" "Token Plan usage limit reached")"
reset; table "$tr_"; FAKE_MARK=trial:minimax again "2026-11-30 14:05"; check oc_quota_429_starts_nothing 0 "$(creates)"

export OPENCODE_DB="$T/none.db"
# Two trial models (#33): the trial station starts on the model of the next issue's mark, never a second one at once.
printf '#!/bin/sh\n[ -n "${FAKE_MARK:-}" ] && echo "$FAKE_MARK"\n' >"$bin/trial-next.sh"
tr_="build-trial|Dinesh|Build (trial)|opencode:opencode-go/deepseek-v4.1-flash|-|*/5 * * * *|10|pre-yes.sh|builder-trial|-"
reset; table "$tr_"; FAKE_MARK=trial:minimax tick "2026-11-30 10:00"
check trial_minimax_model yes "$(has "$(created 1)" "--agent opencode --model minimax-coding-plan/MiniMax-M3.1-Flash --runs-in")"
check trial_mark_for_the_claim trial:minimax "$(cat "$N/trial-mark")"
FAKE_MARK=trial:minimax tick "2026-11-30 10:05"; check trial_one_at_a_time 1 "$(creates)"
reset; table "$tr_"; FAKE_MARK=trial:opencode tick "2026-11-30 10:00"
check trial_opencode_model yes "$(has "$(created 1)" "--model opencode-go/deepseek-v4.1-flash")"
reset; table "$tr_"; FAKE_MARK= tick "2026-11-30 10:00"; check trial_no_mark_no_run 0 "$(creates)"

# #5: a lookup failure in a precheck is a recorded skip, never "no work" and never an alarm.
printf '#!/bin/sh\necho "HTTP 502: Bad Gateway" >&2\nexit 2\n' >"$bin/pre-fail.sh"
printf '#!/bin/sh\nsleep 30\n' >"$bin/pre-slow.sh"
chmod +x "$bin/pre-fail.sh" "$bin/pre-slow.sh"
cl="build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|pre-fail.sh|builder-opus|-"
reset; table "$cl"; setslot build-opus "2026-11-30 09:55"
tick "2026-11-30 10:01"; rc=$?
check "#5 precheck exit 2: no alarm, slot skipped" "1 no 0" "$rc $(grep -q 'alarm:' "$N/error.log" 2>/dev/null && echo yes || echo no) $(creates)"
check "#5 precheck exit 2: skip-precheck-failed with exit code and error" "exit 2: HTTP 502: Bad Gateway" "$(jq -r 'select(.result=="skip-precheck-failed")|.note' "$runs")"
check "#5 precheck exit 2: run log marks it skipped" "schedule skipped" "$(jq -r 'select(.result=="skip-precheck-failed")|.role+" "+.outcome' "$runs")"
table "${cl/pre-fail.sh/pre-yes.sh}"; tick "2026-11-30 10:06"
check "#24 failed lookup: the lane is tried again at its next slot" "1 1" "$(creates) $(runs_n skip-precheck-failed)"
reset; table "${cl/pre-fail.sh/pre-slow.sh}"; setslot build-opus "2026-11-30 09:55"
TICK_TIMEOUT_CMD="$(command -v timeout)" TICK_PRECHECK_TIMEOUT=1 tick "2026-11-30 10:01"; rc=$?
check "#5 slow precheck: timed out, no alarm" "1 no 0" "$rc $(grep -q 'alarm:' "$N/error.log" 2>/dev/null && echo yes || echo no) $(creates)"
check "#5 slow precheck: skip-precheck-timeout in run log" 1 "$(runs_n skip-precheck-timeout)"
# #5: every mandatory check stays inside a hard deadline; a tick killed anyway leaves a reason, never "stopped before its verdict".
reset; table "${cl/pre-fail.sh/pre-slow.sh}"; setslot build-opus "2026-11-30 09:55"
TICK_TIMEOUT_CMD="$(command -v timeout)" TICK_PRECHECK_TIMEOUT=20 TICK_T0="$(( $(date +%s) - 88 ))" tick "2026-11-30 10:01"; rc=$?
check "#5 hard deadline: tick exits 1, no alarm" "1 no" "$rc $(grep -q 'alarm:' "$N/error.log" 2>/dev/null && echo yes || echo no)"
check "#5 hard deadline: no 'stopped before its verdict'" 0 "$(grep -c 'stopped before its verdict' "$N/error.log" 2>/dev/null || true)"
check "#5 hard deadline: reason names the phase in error.log and runs.jsonl" "1 1 yes" "$(grep -c 'tick reached its .* budget in phase' "$N/error.log") $(runs_n skip-tick-deadline) $(grep -q 'skip-tick-deadline' "$N/phase" 2>/dev/null && echo no || grep -q 'precheck:build-opus' "$N/error.log" && echo yes)"
# #24: a tick that recorded its deadline finished; the next tick must not raise "did not finish". A missing record still alarms.
check "#24 deadline: the tick recorded its own last" "$(at "2026-11-30 10:01")" "$(cat "$N/last")"
table "${cl/pre-fail.sh/pre-no.sh}"; tick "2026-11-30 10:06"; rc=$?
check "#24 deadline: next tick raises no 'did not finish' alarm" "1 0" "$rc $(grep -c 'did not finish' "$N/error.log" 2>/dev/null || true)"
reset; table "${cl/pre-fail.sh/pre-no.sh}"; at "2026-11-30 09:00" >"$N/begin"
tick "2026-11-30 10:01"; rc=$?
check "#24 no record: a tick that died without one still raises 'did not finish'" "1 yes" "$rc $(grep -q 'did not finish' "$N/error.log" && echo yes || echo no)"
# #5: a slow GitHub access check is bounded as one budget, recorded with its exit code, and logs the skip.
reset; table "$cl"; setslot build-opus "2026-11-30 09:55"
orig_gh="$(declare -f gh)"; printf '#!/bin/sh\nsleep 30\n' >"$T/gh"; chmod +x "$T/gh"; unset -f gh
real_to="$(command -v timeout)"
printf '#!/bin/sh\nlim="$1"; shift\nif [ "$1" = gh ]; then shift; exec "%s" "$lim" "$T/gh" "$@"; fi\nexec "%s" "$lim" "$@"\n' "$real_to" "$real_to" >"$T/tmo"; chmod +x "$T/tmo"
AUTH_TIMEOUT_CMD="$T/tmo" TICK_ACCESS_TIMEOUT=1 tick "2026-11-30 10:01"; rc=$?
rm -f "$T/gh" "$T/tmo"
eval "$orig_gh"; export -f gh
check "#5 access timeout: no alarm" "1 no" "$rc $(grep -q 'alarm:' "$N/error.log" 2>/dev/null && echo yes || echo no)"
check "#5 access timeout: blocked:auth with exit code and skip line" "1 1" "$(jq -s '[.[]|select(.result=="blocked:auth" and (.note|test("exit 124|no answer within 1 seconds")))]|length' "$runs") $(runs_n skip-access-timeout)"
# #5: account-limit skip names the label and limit reason once a day, distinct from weekly run count.
printf '#!/bin/sh\necho "claude out of limit until 02/01 06:00"\n' >"$bin/claude-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_CODEX:-}" = 1 ] && echo "codex out of limit until 09:00"\n' >"$bin/codex-limited.sh"
reset; table "build-opus|Dinesh|Build|opus:opus,codex:gpt-x|medium|*/5 * * * *|10|pre-yes.sh|builder-opus|-"; setslot build-opus "2026-11-30 09:55"
FAKE_CODEX=1 tick "2026-11-30 10:01"; FAKE_CODEX=1 tick "2026-11-30 10:06"
check "#5 account limit: one skip-limited line a day" 1 "$(runs_n skip-limited)"
check "#5 account limit: note names labels and limit reasons" "opus: claude out of limit until 02/01 06:00; codex: codex out of limit until 09:00" "$(jq -r 'select(.result=="skip-limited")|.note' "$runs")"
check "#5 account limit: held stamp like the weekly limit" "2026-11-30 account-limit" "$(cat "$N/build-opus.held")"

# #24: slow lookups (0.2 s per call here) shared by the build lanes finish the tick well inside its budget.
cat >"$T/gh-slow" <<'EOF'
#!/bin/bash
echo "$*" >>"$T/gh-slow.calls"
sleep 0.2
case "$*" in
	*"--label factory:rework"*) echo 0 ;;
	*"--state open --limit 200 --json labels,headRefName"*) echo '[]' ;;
	*"--label factory:building --label builder:"*) echo 0 ;;
	*"--label factory:building --limit 100"*) : ;;
	*"--author example"*"--jq ."*) echo '[{"number":24,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:large"}],"milestone":null}]' ;;
	*"issue view 24"*"--json body"*) echo 'No dependencies.' ;;
	*) echo '[]' ;;
esac
EOF
chmod +x "$T/gh-slow"
# Earlier #5 cases left the limit fakes always-out; restore the default fake limit probes for this run.
printf '#!/bin/sh\n[ "${FAKE_FABLE:-}" = 1 ] || [ "${FAKE_CLAUDE:-}" = 1 ]\n' >"$bin/fable-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_CODEX:-}" = 1 ]\n' >"$bin/codex-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_PI:-}" = 1 ]\n' >"$bin/pi-limited.sh"
printf '#!/bin/sh\n[ "${FAKE_CLAUDE:-}" = 1 ]\n' >"$bin/claude-limited.sh"
reset; rm -f "$T/gh-slow.calls"
table "build-opus|Dinesh|Build|opus:opus|medium|*/5 * * * *|10|has-work.sh opus|builder-opus|-" \
	"build-opus-2|Dinesh|Build 2|opus:opus|medium|*/5 * * * *|10|has-work.sh opus|builder-opus|-" \
	"build-sonnet|Dinesh|Build small|sonnet:sonnet|medium|*/5 * * * *|10|has-work.sh sonnet|builder-sonnet|-"
setslot build-opus "2026-11-30 09:55"; setslot build-opus-2 "2026-11-30 09:55"; setslot build-sonnet "2026-11-30 09:55"
export GH_BIN="$T/gh-slow"
s=$SECONDS; tick "2026-11-30 10:01"; rc=$?; d=$((SECONDS - s)); unset GH_BIN
calls="$(wc -l <"$T/gh-slow.calls" | tr -d ' ')"
check "#24 slow lookups: tick reaches a verdict inside budget" "1 1 0 yes" "$rc $(creates) $(runs_n skip-precheck-timeout) $([ "$d" -le 20 ] && echo yes || echo "slow ${d}s")"
check "#24 slow lookups: each gh answer is fetched once for all lanes" "yes 8" "$([ "$calls" -le 8 ] && echo yes || echo "no $calls") $calls"
check "#24 slow lookups: no lookup alarm or blocked line" "0 0" "$(runs_n blocked:lookup) $(grep -c 'alarm:' "$N/error.log" 2>/dev/null || echo 0)"

[ "$fails" -eq 0 ] && echo "PASS" || { echo "$fails failed"; exit 1; }
