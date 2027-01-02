#!/usr/bin/env bash
# Tests the lean-flow queue (lean flow, Task 2) with a fake gh: only approved designs (design:ok) with a size are claimed,
# the lane comes from the size, at most FACTORY_WIP_PRS PRs are in flight, and a blocked issue writes no skipped line.
# Run when ready_issues, size_of, has-work.sh or claim.sh change: bash factory/tests/size-test.sh
set -uo pipefail
export FACTORY_LEDGER_DIRECT=1
src="$(cd "$(dirname "$0")/.." && pwd -P)"
export T; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q "$T/repo" && cp -R "$src" "$T/repo/factory"
git init -q --bare "$T/origin.git" && git -C "$T/repo" remote add origin "$T/origin.git"
cd "$T/repo"
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails+1)); fi; }

# Issues: 20 approved small, 21 small without design:ok, 22 approved without a size, 23 approved large,
# 24 approved chore that depends on open #30, 30 open (no labels that matter).
cat >"$T/issues.json" <<'J'
[
 {"number":20,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:small"}],"milestone":null},
 {"number":21,"labels":[{"name":"factory:ready"},{"name":"size:small"}],"milestone":null},
 {"number":22,"labels":[{"name":"factory:ready"},{"name":"design:ok"}],"milestone":null},
 {"number":23,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:large"}],"milestone":null},
 {"number":24,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:chore"}],"milestone":null}
]
J
echo '[]' >"$T/prs.json"
# Fake gh: issue/pr lists from the JSON files above (filtered by every --label given), bodies, states, labels of one issue.
cat >"$T/gh" <<'EOF'
#!/bin/bash
echo "$*" >>"$T/gh.log"
args=("$@"); q="."; labels=()
for ((i=0; i<${#args[@]}; i++)); do
	case "${args[i]}" in --jq) q="${args[i+1]}" ;; --label) labels+=("${args[i+1]}") ;; esac
done
filter() { local f; f="$(cat)"; for l in "${labels[@]}"; do f="$(jq --arg l "$l" '[.[]|select(any(.labels[];.name==$l))]' <<<"$f")"; done; jq -r "$q" <<<"$f"; }
if [ -n "${STRANDED:-}" ] && [ "$1" = api ]; then
	case "$2" in
	*labels=factory:building*) echo "90 sonnet"; exit 0 ;;
	*matching-refs*) echo "factory/90-x"; exit 0 ;;
	*statuses) case "$*" in *created_at*) echo 2026-01-01T00:00:00Z ;; *) echo success ;; esac; exit 0 ;;
	esac
fi
case "$1 $2" in
"issue list") filter <"$T/issues.json" ;;
"pr list") filter <"$T/prs.json" ;;
"issue view")
	case "$*" in
	*"--json body"*) [ "$3" = 24 ] && echo 'Depends on: #30' || echo 'No dependency' ;;
	*"--json state"*) [ "$3" = 30 ] && echo OPEN || echo CLOSED ;;
	*"--json labels"*) jq --argjson n "$3" '.[]|select(.number==$n)' "$T/issues.json" | jq -r "$q" ;;
	*"--json title"*) echo "Issue $3" ;;
	esac ;;
"api repos/"*) echo 0 ;;
*) exit 0 ;;
esac
EOF
chmod +x "$T/gh"
# A function, not a PATH entry: lib.sh puts Homebrew first in PATH, which would reach the real gh.
gh() { "$T/gh" "$@"; }; export -f gh

# size_of_reads_label: the size label of an issue, without its prefix; nothing when it has none.
check size_of_reads_label "small" "$(bash -c '. factory/bin/lib.sh; size_of issue 20')"
check size_of_none "" "$(bash -c '. factory/bin/lib.sh; size_of issue 22')"

# ready_needs_design_ok / ready_needs_size: only approved designs with a size are listed; the lane comes from the size.
sonnet="$(bash -c '. factory/bin/lib.sh; ready_issues sonnet' | paste -sd' ' -)"
opus="$(bash -c '. factory/bin/lib.sh; ready_issues opus' | paste -sd' ' -)"
case " $sonnet " in *" 21 "*) check ready_needs_design_ok "no 21" "21 listed" ;; *) check ready_needs_design_ok "no 21" "no 21" ;; esac
case " $sonnet $opus " in *" 22 "*) check ready_needs_size "no 22" "22 listed" ;; *) check ready_needs_size "no 22" "no 22" ;; esac
check lane_small_chore_sonnet "20 24" "$sonnet"
check lane_large_opus "23" "$opus"

# wip_prs_full: 3 open PRs at a factory stage other than approved fill every slot; approved and parked PRs do not count.
cat >"$T/prs.json" <<'J'
[
 {"number":40,"labels":[{"name":"factory:building"}]},
 {"number":41,"labels":[{"name":"factory:review"}]},
 {"number":42,"labels":[{"name":"factory:approved"}]},
 {"number":43,"labels":[{"name":"factory:parked"}]},
 {"number":44,"labels":[{"name":"dependencies"}]}
]
J
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check wip_prs_room 0 $?
jq '. + [{"number":45,"labels":[{"name":"factory:check"}]}]' "$T/prs.json" >"$T/p" && mv "$T/p" "$T/prs.json"
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check wip_prs_full 1 $?
CLAIM_LOCKED=1 factory/bin/claim.sh sonnet >/dev/null 2>&1; check claim_wip_prs_full 1 $?
# wip_counts_new_builds: a build that has no PR yet (issue at factory:building) takes a slot too; an issue at building
# whose PR is open (a rework) is counted once, by its PR.
cp "$T/issues.json" "$T/issues.keep"
cat >"$T/prs.json" <<'J'
[{"number":41,"headRefName":"factory/31-a","labels":[{"name":"factory:check"}]},
 {"number":46,"headRefName":"factory/51-b","labels":[{"name":"factory:rework"}]}]
J
cat >"$T/issues.json" <<'J'
[{"number":51,"labels":[{"name":"factory:building"}],"milestone":null},
 {"number":20,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:small"}],"milestone":null}]
J
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check wip_rework_counted_once 0 $?
jq '. + [{"number":50,"labels":[{"name":"factory:building"}],"milestone":null}]' "$T/issues.json" >"$T/i" && mv "$T/i" "$T/issues.json"
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check wip_counts_new_builds 1 $?
mv "$T/issues.keep" "$T/issues.json"; echo '[]' >"$T/prs.json"
# fresh_dispatch: a build lease dispatched within the claim window takes a slot (its run has not claimed yet); an old one does not.
N=.git/factory/nhip; mkdir -p "$N"
cat >"$T/prs.json" <<'J'
[{"number":41,"labels":[{"name":"factory:check"}]},{"number":42,"labels":[{"name":"factory:check"}]}]
J
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check fresh_none_one_slot_free 0 $?
echo "{\"at\":$(($(date +%s) - 60))}" >"$N/build-opus.lease"
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check fresh_dispatch_takes_last_slot 1 $?
echo "{\"at\":$(($(date +%s) - 3600))}" >"$N/build-opus.lease"
factory/bin/has-work.sh sonnet >/dev/null 2>&1; check old_lease_already_counted_by_board 0 $?
# fresh_rework: one rework PR sends one lane; the second lane sees the first one's fresh lease.
echo '[{"number":47,"labels":[{"name":"factory:rework"},{"name":"builder:opus"}]}]' >"$T/prs.json"
cp "$T/issues.json" "$T/issues.keep"; echo '[]' >"$T/issues.json" # no new issue to claim: only the rework is work
rm -f "$N"/*.lease
factory/bin/has-work.sh opus >/dev/null 2>&1; check rework_first_lane 0 $?
echo "{\"at\":$(($(date +%s) - 30))}" >"$N/build-opus.lease"
factory/bin/has-work.sh opus >/dev/null 2>&1; check rework_second_lane_waits 1 $?
rm -f "$N"/*.lease; echo '[]' >"$T/prs.json"; mv "$T/issues.keep" "$T/issues.json"

# claim_one_lock: every lane claims under one lock, so the PR cap is checked atomically across lanes.
lockf -k .git/factory/claim.lock sleep 3 & sleep 0.5
FACTORY_CLAIM_LOCK_WAIT=0 factory/bin/claim.sh opus >/dev/null 2>&1; check claim_one_lock 75 $?
wait

# no_skipped_deps_lines: an issue waiting on an open dependency is passed over without a run-log line.
jq '[.[]|select(.number==24)]' "$T/issues.json" >"$T/i" && mv "$T/i" "$T/issues.json"
CLAIM_LOCKED=1 factory/bin/claim.sh sonnet >/dev/null 2>&1
check no_skipped_deps_lines 0 "$(grep -rhs 'skipped-deps' .git/factory | wc -l | tr -d ' ')"

# claim_sets_lane: a claimed issue carries the builder label of its lane, so a rework of its PR comes back to the same lane.
cat >"$T/issues.json" <<'J'
[{"number":23,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:large"}],"milestone":null}]
J
: >"$T/gh.log"
CLAIM_LOCKED=1 factory/bin/claim.sh opus >"$T/claim.out" 2>&1
check claim_picks_large "ISSUE=23" "$(grep '^ISSUE=' "$T/claim.out")"
check claim_sets_lane yes "$(grep -q 'issue edit 23 .*--add-label builder:opus' "$T/gh.log" && echo yes || echo no)"

# One ready issue starts one build run, two start two (#25).
rm -f "$N"/*.lease; echo '[]' >"$T/prs.json"; : >.git/factory/runs.jsonl
ready() { jq -cn --argjson n "$1" '{number:$n,labels:[{name:"factory:ready"},{name:"design:ok"},{name:"size:large"}],milestone:null}'; }
ready 60 | jq -s . >"$T/issues.json"
factory/bin/has-work.sh opus >/dev/null 2>&1; check one_ready_first_lane 0 $?
echo "{\"at\":$(($(date +%s) - 5))}" >"$N/build-opus.lease"
factory/bin/has-work.sh opus >/dev/null 2>&1; check one_ready_second_lane_waits 1 $?
{ ready 60; ready 61; } | jq -s . >"$T/issues.json"
factory/bin/has-work.sh opus >/dev/null 2>&1; check two_ready_second_lane_starts 0 $?
rm -f "$N"/*.lease
# Trial mark: small and marked goes to the trial lane only; large ignores the mark; one at a time.
cat >"$T/issues.json" <<'J'
[{"number":70,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:small"},{"name":"trial:opencode"}],"milestone":null},
 {"number":71,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:small"}],"milestone":null},
 {"number":72,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:large"},{"name":"trial:opencode"}],"milestone":null}]
J
lane() { bash -c ". factory/bin/lib.sh; ready_issues $1" | paste -sd' ' -; }
check trial_lane_marked_small 70 "$(lane trial)"
check trial_unmarked_stays_claude 71 "$(lane sonnet)"
check trial_large_mark_ignored 72 "$(lane opus)"
factory/bin/has-work.sh trial >/dev/null 2>&1; check trial_has_work 0 $?
# Two trial models (#33): the mark picks the model; both marks build nothing and say why.
check trial_next_opencode trial:opencode "$(factory/bin/trial-next.sh)"
m() { jq -cn --argjson n "$1" --arg a "$2" --arg b "${3:-}" '{number:$n,labels:([{name:"factory:ready"},{name:"design:ok"},{name:"size:small"},{name:$a}] + (if $b=="" then [] else [{name:$b}] end)),milestone:null}'; }
{ m 80 trial:minimax; m 81 trial:opencode; } | jq -s . >"$T/issues.json"
check trial_next_minimax trial:minimax "$(factory/bin/trial-next.sh)"
check trial_claim_takes_only_the_dispatched_mark 81 "$(bash -c ". factory/bin/lib.sh; ready_issues trial trial:opencode" | paste -sd' ' -)"
m 82 trial:opencode trial:minimax | jq -s . >"$T/issues.json"
check trial_both_marks_no_lane "" "$(lane trial)$(lane sonnet)$(lane opus)"
factory/bin/has-work.sh trial >/dev/null 2>&1; check trial_both_marks_no_work 1 $?
factory/bin/has-work.sh trial >/dev/null 2>&1
check trial_both_marks_reason_logged_once 1 "$(grep -c '"ref":"issue#82","result":"skip-both-marks"' "$(git rev-parse --git-common-dir)/factory/runs.jsonl")"
# A stranded build (#34): pushed, gate passed, run gone → its PR is opened from the branch; nothing is built again.
git -c user.email=a@b -c user.name=a commit -q --allow-empty -m x; git push -q origin HEAD:refs/heads/factory/90-x
printf '#!/bin/sh\necho "$1 $(git rev-parse --abbrev-ref HEAD)" >>"%s/opened"\n' "$T" >factory/bin/open-pr.sh
echo '[]' >"$T/prs.json"; export STRANDED=1; rm -f "$(git rev-parse --git-common-dir)/factory/nhip"/*.lease
factory/bin/finish-stranded.sh >/dev/null 2>&1
check stranded_build_gets_its_pr "90 factory/90-x" "$(cat "$T/opened" 2>/dev/null)"
[ "$fails" -eq 0 ] && echo "size-test: all ok" || { echo "size-test: $fails failed"; exit 1; }
