#!/usr/bin/env bash
# Tests has-work.sh (#5, #24): every lookup is bounded and a failure is recorded with its exit code and error as
# blocked:lookup (exit 2), never swallowed into "no work" (exit 1); no per-lane fetch; one gh answer per tick;
# the failure reason reaches stderr for the tick's skip line. No network, no real gh.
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
has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }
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
check "gh fails: stderr carries the reason for the tick's skip line" yes "$(has "$(cat "$T/err")" "HTTP 502: Bad Gateway")"
reset; export GH_MODE=rate; run >/dev/null; unset GH_MODE
check "rate limit: recorded with cause" "exit 1: HTTP 403: rate limit exceeded" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
reset; s=$SECONDS; export GH_MODE=hang PICK_CALL_TIMEOUT=1; rc="$(run)"; d=$((SECONDS - s)); unset GH_MODE PICK_CALL_TIMEOUT
check "slow gh: bounded by the call timeout" "2 fast" "$rc $([ "$d" -le 6 ] && echo fast || echo "slow ${d}s")"
check "slow gh: timeout recorded with exit code" "exit 124: no answer within 1 seconds" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
reset; export GH_MODE=depfail; run >/dev/null; unset GH_MODE
check "dependency lookup failure: exits 2 with cause" "exit 1: HTTP 503: Service Unavailable" "$(jq -r 'select(.result=="blocked:lookup")|.note' "$runs")"
# #24: no per-lane git fetch (a 34k-ref fetch took 3–14 s and was the 10 s timeout); the picker reads GitHub through gh only.
mkdir -p "$T/fakebin"; printf '#!/bin/sh\necho "$*" >>"$T/git.calls"\n' >"$T/fakebin/git"; chmod +x "$T/fakebin/git"
reset; rm -f "$T/git.calls"; rc="$(PATH="$T/fakebin:$PATH" GH_BIN="$T/gh" "$bin/has-work.sh" opus >/dev/null 2>&1; echo $?)"
check "no per-lane fetch: exits 1 and runs no git fetch" "1 no" "$rc $([ -s "$T/git.calls" ] && grep -q ' fetch ' "$T/git.calls" && echo yes || echo no)"
# #24: one gh answer (including a failure) is fetched once per tick and shared by every lane's precheck.
reset; rm -rf "$T/pickcache"; : >"$T/gh.calls"
GH_BIN="$T/gh" PICK_CACHE_DIR="$T/pickcache" "$bin/has-work.sh" opus >/dev/null 2>&1; rc1=$?; n1="$(wc -l <"$T/gh.calls" | tr -d ' ')"
GH_BIN="$T/gh" PICK_CACHE_DIR="$T/pickcache" "$bin/has-work.sh" opus >/dev/null 2>&1; rc2=$?; n2="$(wc -l <"$T/gh.calls" | tr -d ' ')"
check "tick cache: second lane reuses the first lane's answers" "1 1 yes" "$rc1 $rc2 $([ "$n1" -gt 0 ] && [ "$n1" = "$n2" ] && echo yes || echo "no $n1 $n2")"
reset; rm -rf "$T/pickcache2"; s=$SECONDS
GH_MODE=hang PICK_CALL_TIMEOUT=1 GH_BIN="$T/gh" PICK_CACHE_DIR="$T/pickcache2" "$bin/has-work.sh" opus >"$T/out" 2>"$T/err"; rc1=$?; d1=$((SECONDS - s))
s=$SECONDS
GH_MODE=hang PICK_CALL_TIMEOUT=1 GH_BIN="$T/gh" PICK_CACHE_DIR="$T/pickcache2" "$bin/has-work.sh" opus >"$T/out2" 2>"$T/err2"; rc2=$?; d2=$((SECONDS - s))
check "tick cache: a failed lookup is cached and still exits 2 with the reason" "2 2 yes yes" "$rc1 $rc2 $(has "$(cat "$T/err2")" "no answer within 1 seconds") $([ "$d2" -le 2 ] && echo yes || echo "slow ${d2}s")"

[ "$fails" -eq 0 ] && echo "has-work-test: all ok" || { echo "$fails failed"; exit 1; }
