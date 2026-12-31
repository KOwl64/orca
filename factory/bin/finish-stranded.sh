#!/usr/bin/env bash
# A build whose run stopped after its work was pushed and the gate passed (#34): open its pull request from that branch,
# with no model and nothing built again. Only an issue at factory:building, with no open PR, no live build lease of its
# lane, and a gate that passed over 15 minutes ago. Script station "finish" (stations.tsv). Tests: factory/tests/size-test.sh
. "$(dirname "$0")/lib.sh"
git -C "$REPO_ROOT" fetch -q origin || exit 0
prs="$(gh pr list -R "$FACTORY_REPO" --state open --limit 200 --json headRefName --jq '.[].headRefName')"
gh api "repos/$FACTORY_REPO/issues?state=open&labels=factory:building&per_page=100" \
	--jq '.[]|select(.pull_request|not)|"\(.number) \([.labels[].name|select(startswith("builder:"))][0] // "builder:opus"|ltrimstr("builder:"))"' |
while read -r n lane; do
	! ls "$STATE_DIR/nhip/build-$lane"*.lease >/dev/null 2>&1 || continue
	! grep -q "^factory/$n-" <<<"$prs" || continue
	b="$(gh api "repos/$FACTORY_REPO/git/matching-refs/heads/factory/$n-" --jq '[.[].ref|ltrimstr("refs/heads/")]|first // empty')"
	[ -n "$b" ] || continue
	sha="$(git -C "$REPO_ROOT" rev-parse -q --verify "origin/$b")" || continue
	at="$(gh api "repos/$FACTORY_REPO/commits/$sha/statuses" --jq "[.[]|select(.context==\"$FACTORY_STATUS_CONTEXT\" and .state==\"success\")][0].created_at // empty")"
	[ -n "$at" ] && [ "$(head_status "$sha")" = success ] || continue
	[ $(($(date +%s) - $(jq -rn --arg t "$at" '$t|fromdateiso8601'))) -ge 900 ] || continue
	# A local branch with commits the pushed one lacks is left alone. The stopped run's worktree may still hold the branch.
	have="$(git -C "$REPO_ROOT" rev-parse -q --verify "refs/heads/$b" || true)"
	[ -n "$have" ] || git -C "$REPO_ROOT" branch -q "$b" "$sha"
	[ -z "$have" ] || [ "$have" = "$sha" ] || continue
	d="$(mktemp -d)/wt"
	git -C "$REPO_ROOT" worktree add -q --force "$d" "$b" || continue
	if (cd "$d" && "$FACTORY_DIR/bin/open-pr.sh" "$n" </dev/null); then echo "opened the pull request for #$n from $b"; fi
	git -C "$REPO_ROOT" worktree remove "$d" || true
done
