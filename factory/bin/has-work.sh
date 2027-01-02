#!/usr/bin/env bash
# Builder precheck: exit 0 when there is work for the lane (opus|sonnet), 1 when there is none, 2 when a lookup failed.
# Builds Nhịp dispatched in the last FACTORY_CLAIM_WINDOW_MIN minutes (default 8) count as taken slots: such a run has not
# claimed yet, so neither the board nor the WIP counts show it. Without this, one free slot sent all five build lanes at once
# and four of them woke only to say "WIP full" (14/12/2026: 39 of ~74 builder runs in 24 h), and one rework PR sent both
# Opus lanes (one ended "stale").
# A network, auth or rate-limit failure is bounded, recorded with its exit code and error, and exits 2: never "no work" (1).
# The tracker is read through gh only (no per-lane git fetch: a 34k-ref fetch took 3–14 s and was the 10 s timeout, #24).
# Within one tick (PICK_CACHE_DIR set by tick.sh) each gh answer is fetched once and shared by every lane; failures are cached too.
# Tests: factory/tests/has-work-test.sh
. "$(dirname "$0")/lib.sh"
lane="${1:?lane opus|sonnet}"
TO="${PICK_TIMEOUT_CMD-$(command -v timeout || command -v gtimeout || true)}"
CALL_TO="${PICK_CALL_TIMEOUT:-10}"
D="$(mktemp -d)"; ERR_FILE="$D/err"; FAIL_FILE="$D/failed"; trap 'rm -rf "$D"' EXIT
# A gh shell function (as in the factory's tests) cannot be reached by timeout through `command -v gh`;
# keep it as gh_fn and call it from a child bash instead of the real gh on PATH.
if [ -z "${GH_BIN:-}" ] && [ "$(type -t gh 2>/dev/null)" = function ]; then
	eval "$(declare -f gh | sed '1s/^gh/gh_fn/')"
	export -f gh_fn; unset -f gh
	printf '#!/usr/bin/env bash\ngh_fn "$@"\n' >"$D/gh"; chmod +x "$D/gh"; GH_BIN="$D/gh"
fi
GH_BIN="${GH_BIN:-$(command -v gh)}"
# Every gh call (including lib-line.sh's helpers) gets the same bound and stderr capture.
# PICK_CACHE_DIR is per tick: a command's stdout, stderr and exit code are stored once, so later lanes in the same tick
# do not repeat the network call; the next tick's directory is new, so a failed or stale lookup is tried again next slot.
gh() { local rc=0 base="" key="" out="$D/call.out" errf="$D/call.err"
	if [ -n "${PICK_CACHE_DIR:-}" ]; then
		mkdir -p "$PICK_CACHE_DIR"
		key="$(printf '%s\0' "$@" | cksum | awk '{print $1"-"$2}')"
		base="$PICK_CACHE_DIR/$key"
		if [ -f "$base.rc" ]; then
			rc="$(cat "$base.rc")"
			cat "$base.out" 2>/dev/null || true
			cat "$base.err" 2>/dev/null >>"$ERR_FILE" || true
			[ "$rc" -eq 0 ] || { echo "$rc" >"$FAIL_FILE"; echo "factory: gh exited $rc: $*" >>"$ERR_FILE"; }
			return "$rc"
		fi
	fi
	: >"$out"; : >"$errf"
	if [ -n "$TO" ]; then "$TO" "$CALL_TO" "$GH_BIN" "$@" >"$out" 2>"$errf" || rc=$?
	else "$GH_BIN" "$@" >"$out" 2>"$errf" || rc=$?; fi
	cat "$errf" >>"$ERR_FILE"
	cat "$out"
	if [ -n "$base" ]; then
		cp "$out" "$base.out"; cp "$errf" "$base.err"; printf '%s' "$rc" >"$base.rc"
	fi
	[ "$rc" -eq 0 ] || { echo "$rc" >"$FAIL_FILE"; echo "factory: gh exited $rc: $*" >>"$ERR_FILE"; }
	return "$rc"
}
pick() {
	fresh() { # lane glob -> how many build leases were dispatched within the claim window
		local now win n=0 f at
		now="${TICK_NOW:-$(date +%s)}"; win=$((${FACTORY_CLAIM_WINDOW_MIN:-8} * 60))
		for f in "$STATE_DIR"/nhip/build-$1*.lease; do
			[ -f "$f" ] || continue
			at="$(jq -r '.at // 0' "$f" 2>/dev/null || echo 0)"
			case "$at" in '' | *[!0-9]*) continue ;; esac
			[ $((now - at)) -ge "$win" ] || n=$((n + 1))
		done
		echo "$n"
	}
	# Dispatched builds that have not claimed yet: they will take that much of the waiting work.
	pending() {
		local first n f at claimed
		n="$(fresh "$lane")"; [ "$n" -gt 0 ] || { echo 0; return; }
		first="$(for f in "$STATE_DIR"/nhip/build-"$lane"*.lease; do jq -r '.at // empty' "$f"; done 2>/dev/null | sort -n | awk -v min=$((${TICK_NOW:-$(date +%s)} - ${FACTORY_CLAIM_WINDOW_MIN:-8} * 60)) '$1 > min { print; exit }')"
		claimed="$(jq -Rn --arg s "builder-$lane" --argjson at "${first:-0}" '[inputs | fromjson? | select(.station == $s and (.result == "claimed" or .result == "claimed-rework") and (.time | fromdateiso8601) >= $at)] | length' "$RUNS" 2>/dev/null || echo 0)"
		[ "$n" -gt "${claimed:-0}" ] && echo $((n - ${claimed:-0})) || echo 0
	}
	if [ "$lane" = trial ]; then # an issue with both model marks is not built: say why (#33)
		for n in $(gh issue list -R "$FACTORY_REPO" --state open --label factory:ready --label trial:opencode --label trial:minimax --json number --jq '.[].number'); do
			log_both_marks "$n"
		done
	fi
	local mine all waiting rework wip_var building taken n waits
	mine="$(fresh "$lane")"; all="$(fresh "")"; waiting="$(pending)"
	rework="$(gh pr list -R "$FACTORY_REPO" --state open --label factory:rework --label "builder:$lane" --json number --jq length)"
	[ "$rework" -gt "$waiting" ] && return 0
	wip_var="FACTORY_WIP_$(echo "$lane" | tr a-z A-Z)"
	building="$(gh issue list -R "$FACTORY_REPO" --state open --label factory:building --label "builder:$lane" --json number --jq length)"
	[ $((building + mine)) -lt "${!wip_var:-1}" ] || return 1
	[ $(($(prs_in_flight) + all)) -lt "${FACTORY_WIP_PRS:-3}" ] || return 1 # a new build starts only when one of the PR slots is free
	[ "$lane" != trial ] || [ "$(trials_open)" = 0 ] || return 1
	taken=$((waiting - rework)) # ready issues the pending runs will claim after the rework
	for n in $(ready_issues "$lane"); do
		waits="$(deps_open "$n" 2>>"$ERR_FILE")" || return "$?" # lookup error: never read as "no work"
		[ -z "$waits" ] || continue
		[ "$taken" -gt 0 ] || return 0
		taken=$((taken - 1))
	done
	return 1
}
rc=0; pick || rc=$?
if [ "$rc" -gt 1 ] || [ -s "$FAIL_FILE" ]; then
	[ ! -s "$FAIL_FILE" ] || [ "$rc" -gt 1 ] || rc="$(cat "$FAIL_FILE")"
	errline="$(grep -m1 -v '^factory: gh exited' "$ERR_FILE" | sed -E 's/(gh[opsu]_|github_pat_)[A-Za-z0-9_]+/***/g' | cut -c1-200 || true)"
	[ -n "$errline" ] || { [ "$rc" -ne 124 ] || errline="no answer within ${CALL_TO} seconds"; }
	[ -n "$errline" ] || errline="$(grep -m1 '^factory: gh exited' "$ERR_FILE" || true)"
	[ -n "$errline" ] || errline="no message"
	depctx="$(grep -m1 'dependency of' "$ERR_FILE" || true)"
	[ -z "$depctx" ] || errline="$errline; ${depctx#factory: }"
	note="exit $rc: $errline"
	log_run nhip "builder-$lane" blocked:lookup 0 "$note"
	echo "$(now) factory: work picker lookup failed (builder-$lane): $note" >>"$STATE_DIR/logs/errors.log"
	echo "work picker lookup failed (builder-$lane): $note" >&2
	exit 2
fi
exit "$rc"
