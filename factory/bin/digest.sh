#!/usr/bin/env bash
# Daily summary (lean flow, 2026-12-07): one read-only comment on the digest issue (GitHub mobile notifies you).
# Nothing in it asks the owner anything: the owner's only decision is the design batch Monica sends.
# Sections: shipped (merged in 24 h), parked PRs with the reason (last check send-back), proposals waiting for the
# next design batch (factory:idea), then the pipeline counts.
# Test: factory/tests/digest-test.sh
. "$(dirname "$0")/lib.sh"
digest="$(digest_issue)"
[ -n "$digest" ] || die "no digest issue (label factory:digest): run factory/bin/setup-github.sh"
since="$(date -u -v-1d +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '1 day ago' +%Y-%m-%dT%H:%M:%SZ)"
mkdir -p "$STATE_DIR/digest"; out="$STATE_DIR/digest/$(date +%F).md"
none() { local t; t="$(cat)"; if [ -n "$t" ]; then printf '%s\n' "$t"; else echo "- none"; fi; }
{
	echo "## 📋 Daily summary $(date '+%Y-%m-%d')"
	echo; echo "### Shipped"
	{ gh pr list -R "$FACTORY_REPO" --state merged --search "merged:>=$since" --limit 100 --json number,title,labels \
		| jq -r '.[] | [.labels[]?.name] as $l | "- #\(.number) \(.title) (built by "
			+ (if ($l|index("builder:trial")) and ($l|index("trial:minimax")) then "MiniMax M3.1-Flash, trial"
			elif ($l|index("builder:trial")) then "DeepSeek V4.1 Flash, trial" elif ($l|index("builder:opus")) then "Claude Opus"
			elif ($l|index("builder:sonnet")) then "Claude Sonnet" else "hand, outside the build lanes" end) + ")"' || true; } | none
	echo; echo "### Parked"
	# The reason is the first line of the last check send-back's report (after its heading).
	{ gh pr list -R "$FACTORY_REPO" --state open --label factory:parked --limit 50 --json number,title,comments \
		| jq -r '.[] | "- PR #\(.number) \(.title): " + ([.comments[].body | select(test("\\A<!-- factory:check:changes"))] | last // ""
			| split("\n") | map(select(length > 0 and (startswith("<!--") or startswith("###")) == false)) | first // "(no check report)")' || true; } | none
	echo; echo "### Proposals for the next design batch"
	{ gh issue list -R "$FACTORY_REPO" --state open --label factory:idea --limit 50 --json number,title \
		| jq -r '.[] | "- #\(.number) \(.title)"' || true; } | none
	echo; echo "### In the pipeline"
	for s in ready building check approved parked; do
		c="$(gh issue list -R "$FACTORY_REPO" --state open --label "factory:$s" --json number --jq length 2>/dev/null || true)"; echo "- $s: ${c:-unknown}"
	done
	echo; echo "### Claude runs, last 7 days"
	crc=0; count="$("$(dirname "$0")/claude-runs.sh" 2>&1)" || crc=$?
	case "$crc" in
	0) echo "- $count of the weekly limit" ;;
	1) echo "- $count: **limit reached**. Claude work is waiting; raise FACTORY_CLAUDE_WEEKLY_LIMIT in factory/config.sh to start it" ;;
	*) echo "- **cannot be read, so no Claude run starts**: $count" ;;
	esac
	echo; echo "_Read only: nothing here needs an answer._"
} > "$out"
gh issue comment "$digest" -R "$FACTORY_REPO" --body-file "$out" >/dev/null
cat "$out"
