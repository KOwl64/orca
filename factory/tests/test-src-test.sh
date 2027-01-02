#!/usr/bin/env bash
# A factory test copied outside a factory folder refuses before copying its parent (#33).
# The harmless folder above the copied test stands in for the disk root; it is never the real root.
set -uo pipefail
. "$(dirname "$0")/fixtures/test-src.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
harmless="$T/harmless"
mkdir -p "$harmless/tests/fixtures"
harmless="$(cd "$harmless" && pwd -P)"
printf 'SENTINEL\n' >"$harmless/sentinel"
cp "$src/tests/squeeze-test.sh" "$harmless/tests/squeeze-test.sh"
cp "$src/tests/fixtures/test-src.sh" "$harmless/tests/fixtures/test-src.sh"
out="$(cd "$harmless/tests" && bash squeeze-test.sh 2>&1)"; rc=$?
case "$out" in
	*"refusing to copy $harmless: not a factory folder"*) ;;
	*) echo "FAIL expected refusal naming $harmless, got: $out"; exit 1 ;;
esac
[ "$rc" -eq 1 ] || { echo "FAIL expected exit 1, got $rc"; exit 1; }
[ -f "$harmless/sentinel" ] && [ ! -e "$harmless/factory" ] || { echo "FAIL harmless folder changed"; exit 1; }
echo "test-src-test: ok"
