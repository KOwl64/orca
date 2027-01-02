#!/usr/bin/env bash
# Tests has-work.sh (#5): every lookup is bounded and a failure is recorded with its exit code and error as
# blocked:lookup (exit 2), never swallowed into "no work" (exit 1). No network, no real gh.
# Run when has-work.sh or lib-line.sh's picker helpers change: bash factory/tests/has-work-test.sh
set -uo pipefail
export FACTORY_LEDGER_DIRECT=1
src="$(cd "$(dirname "$0")/.." && pwd -P)"
export T; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q "$T/repo" && cp -R "$src" "$T/repo/factory"
cat "$src/tests/fixtures/test-config.sh" >>"$T/repo/factory/config.sh"
git init -q --bare "$T/origin.git" && git -C "$T/repo" remote add origin "$T/origin.git"
bin="$T/repo/factory/bin"; N="$T/repo/.git/factory/nhip"; runs="$T/repo/.git/factory/runs.jsonl"
mkdir -p "$N"
cat >"$T/gh" <<'EOF'
#!/bin/bash
echo "gh: $*" >>"$T/gh.calls"
case "${GH_MODE:-}" in
	hang) sleep 30; echo ok ;;
	fail) echo "HTTP 502: Bad Gateway" >&2; exit 1 ;;
	rate) echo "HTTP 403: rate limit exceeded" >&2; exit 1 ;;
	depfail)
		case "$*" in
			*"--json number,labels,milestone"*) echo '[{"number":5,"labels":[{"name":"factory:ready"},{"name":"design:ok"},{"name":"size:large"}],"milestone":null}]' ;;
			*"--json body"*) echo "HTTP 503: Service Unavailable" >&2; exit 1 ;;
			*"--jq length"*) echo 0 ;;
			*) echo '[]' ;;
		esac ;;
	*)
		case "$*" in
			*"--json number,labels,milestone"*|*"--json labels,headRefName"*) echo '[]' ;;
			*) echo 0 ;;
		esac ;;
esac
EOF
chmod +x "$T/gh"
fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi; }
reset() { rm -f "$runs" "$T/repo/.git/factory/logs/errors.log" "$T/gh.calls"; : >"$runs"; }
run() { GH_BIN="$T/gh" "$bin/has-work.sh" opus >"$T/out" 2>"$T/err"; echo $?; }
blocked() { jq -s '[.[]|select(.station=="nhip" and .result=="blocked:lookup")]|length' "$runs"; }

reset; check "no work: exits 1" 1 "$(run)"; check "no work: no blocked line" 0 "$(blocked)"
reset; GH_MODE=fail check "gh fails: exits 2, not 1 (no work)" 2 "$(GH_MODE=fail run)"
check "gh fails: one blocked:lookup line" 1 "$(blocked)"
check "gh fails: note carries exit code and error" "exit 1: HTTP 502: Bad Gateway" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
check "gh fails: run log marks it blocked" "schedule blocked" "$(jq -r 'select(.result=="blocked:lookup")|.role+" "+.outcome' "$runs")"
check "gh fails: errors.log carries the cause" 1 "$(grep -c 'work picker lookup failed (builder-opus): exit 1: HTTP 502' "$T/repo/.git/factory/logs/errors.log")"
reset; export GH_MODE=rate; run >/dev/null; unset GH_MODE
check "rate limit: recorded with cause" "exit 1: HTTP 403: rate limit exceeded" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
reset; s=$SECONDS; export GH_MODE=hang PICK_CALL_TIMEOUT=1; rc="$(run)"; d=$((SECONDS - s)); unset GH_MODE PICK_CALL_TIMEOUT
check "slow gh: bounded by the call timeout" "2 fast" "$rc $([ "$d" -le 6 ] && echo fast || echo "slow ${d}s")"
check "slow gh: timeout recorded with exit code" "exit 124: no answer within 1 seconds" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
reset; export GH_MODE=depfail; run >/dev/null; unset GH_MODE
check "dependency lookup failure: exits 2 with cause" "exit 1: HTTP 503: Service Unavailable" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
reset; git -C "$T/repo" remote set-url origin "$T/missing.git"
check "fetch failure: exits 2, not 1" 2 "$(run)"
check "fetch failure: recorded as blocked:lookup" 1 "$(blocked)"

[ "$fails" -eq 0 ] && echo "has-work-test: all ok" || { echo "$fails failed"; exit 1; }
