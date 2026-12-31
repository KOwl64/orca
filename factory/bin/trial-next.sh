#!/usr/bin/env bash
# Which trial model the next trial build is for (#33): prints the mark (trial:opencode|trial:minimax) of the issue
# claim.sh take trial would claim: a trial PR sent back first, else the first ready trial issue. Exit 1: none, or the
# issue has both marks (recorded once as skip-both-marks). Tests: factory/tests/size-test.sh
. "$(dirname "$0")/lib.sh"
pr="$(gh pr list -R "$FACTORY_REPO" --state open --label factory:rework --label builder:trial --json number --jq 'sort_by(.number)[0].number // empty')"
n=""
if [ -n "$pr" ]; then
	n="$(issue_of_pr "$pr")"
else
	for i in $(ready_issues trial); do
		waits="$(deps_open "$i")" || continue
		[ -n "$waits" ] || { n="$i"; break; }
	done
fi
[ -n "$n" ] || exit 1
marks="$(gh issue view "$n" -R "$FACTORY_REPO" --json labels --jq '.labels[].name')"
if grep -qx trial:minimax <<<"$marks"; then
	! grep -qx trial:opencode <<<"$marks" || { log_both_marks "$n"; exit 1; }
	echo trial:minimax
else
	echo trial:opencode
fi
