#!/usr/bin/env bash
# Every script in factory/bin must be executable (#24, #27): a mode 100644 script fails at runtime with 126 and, for
# tell-owner.sh, used to stop the tick midway. Run when factory/bin/*.sh are added, removed or chmodded.
set -uo pipefail
src="$(cd "$(dirname "$0")/.." && pwd -P)"
fails=0
for f in "$src"/bin/*.sh; do
	[ -f "$f" ] || continue
	[ -x "$f" ] || { echo "FAIL not executable: bin/${f##*/}"; fails=$((fails + 1)); }
done
# Also check the index mode: a local chmod does not fix a commit that records 100644.
if git -C "$src/.." rev-parse --is-inside-work-tree >/dev/null 2>&1; then
	while read -r mode path; do
		[ "$mode" = 100755 ] || { echo "FAIL git mode $mode: $path"; fails=$((fails + 1)); }
	done < <(git -C "$src/.." ls-files -s factory/bin | awk '$4 ~ /^factory\/bin\/[^\/]+\.sh$/ { print $1, $4 }')
fi
[ "$fails" -eq 0 ] && echo "bin-executable-test: all ok" || { echo "$fails failed"; exit 1; }
