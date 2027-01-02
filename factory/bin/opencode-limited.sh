#!/usr/bin/env bash
# opencode-limited.sh <provider>: exit 0 when that opencode account cannot take work (prints why), 1 when usable (#34).
# Reads the newest turn on the provider in opencode's database: a limit, a refused key or an unreachable provider means out
# until its reset time, or for FACTORY_CODEX_PROBE_MIN minutes; then one run tries again.
# Tests: factory/tests/tick-test.sh (OPENCODE_DB, LIMIT_NOW)
. "$(dirname "$0")/../config.sh" 2>/dev/null || true
exec python3 -I - "${1:?provider}" "${FACTORY_CODEX_PROBE_MIN:-60}" "${OPENCODE_DB:-$HOME/.local/share/opencode/opencode.db}" "${LIMIT_NOW:-${TICK_NOW:-}}" <<'PY'
import sys, json, re, time, sqlite3
provider, probe, db, now = sys.argv[1], int(sys.argv[2]) * 60, sys.argv[3], sys.argv[4]
now = float(now) if now else time.time()
try:
    row = sqlite3.connect(f"file:{db}?mode=ro", uri=True).execute(
        "select time_created, data from session_message where type='assistant' and json_extract(data,'$.model.providerID')=?"
        " order by time_created desc limit 1", (provider,)).fetchone()
except sqlite3.Error:
    row = None
if not row: sys.exit(1)
err = json.loads(row[1]).get("error")
if not err: sys.exit(1)
kind, status, text = str(err.get("type", "")), err.get("status") or 0, json.dumps(err)
if not (re.search(r"go-limit|free-limit|quota|auth|transport|network|unreachable", kind) or status in (401, 402, 403) or status >= 500
        or (status == 429 and re.search(r"quota|limit", str(err.get("message", "")), re.I))):
    sys.exit(1)
m = re.search(r"resets in (?:(\d+)d ?)?(?:(\d+)h ?)?(?:(\d+)m)?", text)
wait = sum(int(v or 0) * s for v, s in zip(m.groups(), (86400, 3600, 60))) if m else 0
until = row[0] / 1000 + (wait or probe)
if until <= now: sys.exit(1)
print(f"{provider} cannot take work until {time.strftime('%d/%m %H:%M', time.localtime(until))}: {str(err.get('message', kind))[:160]}")
PY
