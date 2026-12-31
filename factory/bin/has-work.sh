#!/usr/bin/env bash
# Builder precheck: exit 0 when there is work for the lane (opus|sonnet).
# Builds Nhịp dispatched in the last FACTORY_CLAIM_WINDOW_MIN minutes (default 8) count as taken slots: such a run has not
# claimed yet, so neither the board nor the WIP counts show it. Without this, one free slot sent all five build lanes at once
# and four of them woke only to say "WIP full" (14/12/2026: 39 of ~74 builder runs in 24 h), and one rework PR sent both
# Opus lanes (one ended "stale").
. "$(dirname "$0")/lib.sh"
lane="${1:?lane opus|sonnet}"
git -C "$REPO_ROOT" fetch -q origin 2>/dev/null || true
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
mine="$(fresh "$lane")"; all="$(fresh "")"; waiting="$(pending)"
rework="$(gh pr list -R "$FACTORY_REPO" --state open --label factory:rework --label "builder:$lane" --json number --jq length)"
[ "$rework" -gt "$waiting" ] && exit 0
wip_var="FACTORY_WIP_$(echo "$lane" | tr a-z A-Z)"
building="$(gh issue list -R "$FACTORY_REPO" --state open --label factory:building --label "builder:$lane" --json number --jq length)"
[ $((building + mine)) -lt "${!wip_var:-1}" ] || exit 1
[ $(($(prs_in_flight) + all)) -lt "${FACTORY_WIP_PRS:-3}" ] || exit 1 # a new build starts only when one of the PR slots is free
[ "$lane" != trial ] || [ "$(trials_open)" = 0 ] || exit 1
taken=$((waiting - rework)) # ready issues the pending runs will claim after the rework
for n in $(ready_issues "$lane"); do
	waits="$(deps_open "$n")" || continue # lookup error: deps_open already reported it, the issue waits for a later run
	[ -z "$waits" ] || continue
	[ "$taken" -gt 0 ] || exit 0
	taken=$((taken - 1))
done
exit 1
