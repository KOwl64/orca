#!/usr/bin/env bash
# Messages to the owner, with no AI model (#34): an outbox in $STATE/tell/<key> (line 1 id, line 2 last sent, then the text),
# sent by the factory-alarm workflow. A message is delivered only when its comment is on the digest issue; until then it is
# sent again every 15 minutes. Delivering "warn" marks the weekly warning as told (nhip/claude-warned).
#   tell-owner.sh add <key> <text>   queue (replaces what waits under that key)
#   tell-owner.sh flush [<key>]      drop delivered messages, send the due ones; exit 1 if one could not be sent
# Tests: factory/tests/tick-test.sh (TICK_NOW)
. "$(dirname "$0")/lib.sh"
S="$STATE_DIR/tell"; mkdir -p "$S"
now="${TICK_NOW:-$(date +%s)}"
if [ "${1:-}" = add ]; then
	printf '%s-%s\n0\n%s\n' "${2:?key}" "$now" "$(printf '%s' "${3:?text}" | tr '\n' ' ' | cut -c1-400)" >"$S/$2"
	exit 0
fi
[ "${1:-}" = flush ] || die "usage: tell-owner.sh add <key> <text> | flush [<key>]"
rc=0
for f in "$S"/${2:-*}; do
	[ -f "$f" ] || continue
	{ read -r id; read -r sent; text="$(cat)"; } <"$f"
	if [ "$sent" != 0 ] && got="$(gh api --paginate "repos/$FACTORY_REPO/issues/${FACTORY_DIGEST_ISSUE:-0}/comments?per_page=100" --jq '.[].body' 2>/dev/null)" \
		&& [[ "$got" == *"factory:alarm $id "* ]]; then
		[ "$(basename "$f")" != warn ] || : >"$STATE_DIR/nhip/claude-warned"
		rm -f "$f"; continue
	fi
	[ $((now - sent)) -ge 900 ] || continue
	if [ -n "${FACTORY_DIGEST_ISSUE:-}" ] && gh workflow run factory-alarm.yml -R "$FACTORY_REPO" -f "id=$id" -f "issue=$FACTORY_DIGEST_ISSUE" -f "message=$text" >/dev/null 2>&1; then
		printf '%s\n%s\n%s\n' "$id" "$now" "$text" >"$f"
	else rc=1; fi
done
exit "$rc"
