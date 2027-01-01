#!/usr/bin/env bash
# pi-limited.sh [provider]: exit 0 when the Pi route cannot take work (provider auth not ready or a recent
# provider error), exit 1 when usable (prints why to stderr). Reads `pi auth check` and the newest Pi session
# errors; a recent error rests FACTORY_CODEX_PROBE_MIN minutes, like Codex without a reset time.
. "$(dirname "$0")/../config.sh" 2>/dev/null || true
provider="${1:-nous}"
probe_min="${FACTORY_CODEX_PROBE_MIN:-60}"
# Several pi installs can exist: the newer one in ~/.local/bin supports `auth check --no-refresh`,
# while an older Homebrew pi fails it. Both this probe and the RPC launcher resolve pi with the same
# rule (#18): prefer $HOME/.local/bin/pi when executable, else the first executable pi on PATH.
if [ -n "${PI_BIN:-}" ]; then
	cand="$PI_BIN"
else
	cand=""
	[ -x "$HOME/.local/bin/pi" ] && cand="$HOME/.local/bin/pi"
	if [ -z "$cand" ]; then
		oldifs="$IFS"; IFS=:
		for d in $PATH; do
			[ -n "$d" ] && [ -x "$d/pi" ] && { cand="$d/pi"; break; }
		done
		IFS="$oldifs"
	fi
fi
base_path="$PATH" pi_bin="" out="" why=""
if [ -n "$cand" ] && [ -x "$cand" ]; then
	# The Orca automation runtime can start with a minimal PATH; pi is a node script and node sits beside it.
	dir="$(dirname "$cand")"
	PATH="$dir:$base_path"; export PATH
	if out="$("$cand" auth check --provider "$provider" --no-refresh 2>&1 </dev/null)"; then
		pi_bin="$cand"
	else
		why="$out"
	fi
fi
if [ -z "$pi_bin" ]; then
	echo "pi provider $provider not ready: $(printf '%s' "${why:-pi: command not found}" | tr '\n' ' ' | cut -c1-160)" >&2
	exit 0
fi
exec python3 -I - "$probe_min" "$provider" "${PI_SESSIONS_DIR:-$HOME/.pi/agent/sessions}" <<'PY'
import sys, os, json, glob, time, datetime
probe = int(sys.argv[1]) * 60
provider = sys.argv[2]
root = sys.argv[3]
now = float(os.environ.get("LIMIT_NOW") or os.environ.get("TICK_NOW") or time.time())
files = sorted(glob.glob(f"{root}/**/*.jsonl", recursive=True), key=os.path.getmtime, reverse=True)[:200]
def ts(ev, msg):
    v = msg.get("timestamp")
    if isinstance(v, (int, float)):
        return v / 1000.0
    v = ev.get("timestamp")
    if isinstance(v, str):
        try: return datetime.datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
        except Exception: pass
    return None
recent = None
for f in files:
    try:
        with open(f, errors="ignore") as fh:
            for line in fh:
                if '"assistant"' not in line or '"provider"' not in line:
                    continue
                if '"stopReason":"error"' not in line and '"errorMessage"' not in line:
                    continue
                try: ev = json.loads(line)
                except Exception: continue
                msg = ev.get("message") if isinstance(ev, dict) else None
                if not isinstance(msg, dict) or msg.get("role") != "assistant" or msg.get("provider") != provider:
                    continue
                err = msg.get("errorMessage")
                stop = str(msg.get("stopReason") or "").lower()
                if stop == "aborted": # a cancelled request is not a provider outage (#15)
                    continue
                if stop != "error" and not err:
                    continue
                if str(err or "").strip().lower() in ("request was aborted", "aborted"):
                    continue
                at = ts(ev, msg)
                if at is None or now - at >= probe:
                    continue
                if recent is None or at > recent[0]:
                    recent = (at, str(err or msg.get("stopReason") or "error"))
    except OSError:
        continue
if recent:
    at, err = recent
    wait = int((probe - (now - at)) / 60) + 1
    print(f"pi provider {provider} error at {time.strftime('%H:%M', time.localtime(at))}: {err[:160]}; retry in {wait} minutes", file=sys.stderr)
    sys.exit(0)
print(f"pi provider {provider} usable", file=sys.stderr)
sys.exit(1)
PY
