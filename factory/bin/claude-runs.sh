#!/usr/bin/env bash
# May the factory start another Claude run? Counts the Claude runs Nhịp dispatched in the last 7 days, from the run log,
# against FACTORY_CLAUDE_WEEKLY_LIMIT (config.sh). codex, opencode, pi and script dispatches are not Claude.
# Prints "<count>/<limit>". Exit 0: room for one more; 1: limit reached; 2: the count cannot be read (prints why):
# no Claude run may start. Tests: factory/tests/tick-test.sh, digest-test.sh
. "$(dirname "$0")/lib.sh"
limit="${FACTORY_CLAUDE_WEEKLY_LIMIT:-}"
case "$limit" in '' | *[!0-9]*) echo "FACTORY_CLAUDE_WEEKLY_LIMIT is not a number: '$limit'"; exit 2 ;; esac
n=0
if [ -e "$RUNS" ]; then
	n="$(jq -Rn --argjson since $((${TICK_NOW:-$(date +%s)} - 604800)) '[inputs | fromjson
		| select(.station == "nhip" and .result == "dispatched")
		| select((.note | split(" ")[0]) as $l | ["codex", "opencode", "pi", "script"] | index($l) | not)
		| select((.time | fromdateiso8601) > $since)] | length' "$RUNS" 2>/dev/null)" || { echo "cannot read $RUNS"; exit 2; }
fi
echo "$n/$limit"
[ "$n" -lt "$limit" ] || exit 1
