#!/usr/bin/env bash
# Tests memory-check.sh (#7): project-specific lines in the bots' shared memory are flagged, project folders are not read.
#   bash factory/tests/memory-check-test.sh
set -uo pipefail
src="$(cd "$(dirname "$0")/.." && pwd -P)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/factory" && cp -R "$src/bin" "$T/factory/bin"
printf 'FACTORY_REPO="example/demo-app"\nFACTORY_MAIN_CHECKOUT="/Users/me/code/demo"\n' >"$T/factory/config.sh"
export FACTORY_BOTS_DIR="$T/bots"
mc="$T/factory/bin/memory-check.sh"
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi; }
mkdir -p "$T/bots/dinesh/memory/demo" "$T/bots/gilfoyle"
cat >"$T/bots/dinesh/MEMORY.md" <<'M'
- Run the gate before the first push; a red gate is never pushed.
- Demo's export needs the fonts first.
- See pr#42 for the signing fix.
- Cargo locks the build folder; wait for it, never delete it.
- The issue on example/demo-app about exports is closed.
- Built in /Users/me/code/demo-wt/bot-x once.
- Step #2 of RUN.md comes before the claim.
- Demographic-style naming is fine; ## Headings stay short.
M
printf -- '- Fixed in #318 by moving the lock.\n- demo-app labels differ.\n' >"$T/bots/dinesh/memory/builds.md"
printf -- '- Demo: everything here is about Demo, pr#9 too.\n' >"$T/bots/dinesh/memory/demo/notes.md"
printf -- '- Read the diff stat first.\n' >"$T/bots/gilfoyle/MEMORY.md"
out="$("$mc")"; rc=$?
check "flagged: exit 1" 1 "$rc"
check "the project's name" yes "$(grep -q '^dinesh/MEMORY.md:2: .*this project.s name' <<<"$out" && echo yes)"
check "a PR number" yes "$(grep -q '^dinesh/MEMORY.md:3: .*an issue or PR number' <<<"$out" && echo yes)"
check "the GitHub repo" yes "$(grep -q '^dinesh/MEMORY.md:5: .*this project.s GitHub repo' <<<"$out" && echo yes)"
check "the checkout path" yes "$(grep -q '^dinesh/MEMORY.md:6: .*this project.s checkout path' <<<"$out" && echo yes)"
check "memory/<topic>.md is read too" yes "$(grep -q '^dinesh/memory/builds.md:1: .*issue or PR number' <<<"$out" && grep -q "^dinesh/memory/builds.md:2: .*repo name" <<<"$out" && echo yes)"
check "general lessons are not flagged" "" "$(grep -E '^dinesh/MEMORY.md:(1|4|7|8):' <<<"$out")"
check "memory/<project>/ is not read" "" "$(grep 'memory/demo/notes' <<<"$out")"
check "a clean bot is not named" "" "$(grep '^gilfoyle' <<<"$out")"
check "the summary says where lines go" yes "$(tail -1 <<<"$out" | grep -q '6 line(s).*memory/demo/' && echo yes)"
rm -f "$T/bots/dinesh/MEMORY.md" "$T/bots/dinesh/memory/builds.md"
check "clean: exit 0, prints nothing" "0 " "$("$mc"; echo "$? $("$mc")")"
check "a line naming no project is not flagged" 0 "$(printf 'FACTORY_REPO="example/demo-app"\nFACTORY_MAIN_CHECKOUT="/Users/me/code/demo"\n' >"$T/factory/config.sh"; printf -- '- the build crashed\n' >"$T/bots/gilfoyle/MEMORY.md"; "$mc" >/dev/null; echo $?)"
check "no bots folder: exit 2" 2 "$(FACTORY_BOTS_DIR="$T/none" "$mc" 2>/dev/null; echo $?)"

[ "$fails" -eq 0 ] && echo "PASS" || { echo "$fails failed"; exit 1; }
