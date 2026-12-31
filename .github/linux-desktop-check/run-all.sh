#!/usr/bin/env bash
set -euo pipefail

WORKTREE="$(pwd)"
CHECK_DIR="$WORKTREE/.github/linux-desktop-check"
OUT_ROOT="${1:-$WORKTREE/check-results}"
RUN_BASE="/tmp/linux-desktop-check"
ELECTRON_BIN="$WORKTREE/node_modules/electron/dist/electron"
NODE_BIN="$(command -v node)"
AGY_BIN="$RUN_BASE/agy-bin/agy"

mkdir -p "$OUT_ROOT" "$RUN_BASE"
test -x "$ELECTRON_BIN"
test -x "$AGY_BIN"

stop_pid() {
  local pidfile="$1"
  local startfile="${pidfile}.start"
  if [ ! -f "$pidfile" ]; then return 0; fi
  local pid
  pid="$(cat "$pidfile")"
  if [ -n "$pid" ] && [ -e "/proc/$pid/stat" ]; then
    if [ ! -f "$startfile" ] || [ "$(cat "$startfile")" = "$(awk '{print $22}' "/proc/$pid/stat")" ]; then
      kill "$pid" 2>/dev/null || true
      for _ in $(seq 1 20); do
        [ ! -e "/proc/$pid/stat" ] && break
        sleep 0.1
      done
      if [ -e "/proc/$pid/stat" ] && { [ ! -f "$startfile" ] || [ "$(cat "$startfile")" = "$(awk '{print $22}' "/proc/$pid/stat")" ]; }; then
        kill -9 "$pid" 2>/dev/null || true
      fi
    fi
  fi
  rm -f "$pidfile" "$startfile"
}

record_start() {
  local pidfile="$1"
  local pid
  pid="$(cat "$pidfile")"
  if [ -e "/proc/$pid/stat" ]; then
    awk '{print $22}' "/proc/$pid/stat" > "${pidfile}.start"
  fi
}

run_case() {
  local case_name="$1"
  local port_offset="$2"
  local cdp_port=$((9440 + port_offset * 10))
  local sink_port=$((cdp_port + 1))
  local inspect_port=$((cdp_port + 2))
  local disp_num=$((190 + port_offset))
  local run_dir="$RUN_BASE/run-$case_name"
  local out_dir="$OUT_ROOT/run-$case_name"
  rm -rf "$run_dir" "$out_dir"
  umask 077
  mkdir -p \
    "$run_dir/home/.gemini/antigravity-cli" \
    "$run_dir/home/.config" \
    "$run_dir/home/.local/share" \
    "$run_dir/home/.local/state" \
    "$run_dir/home/.cache" \
    "$run_dir/home/.claude" \
    "$run_dir/home/.codex" \
    "$run_dir/userData" \
    "$run_dir/workspaces" \
    "$run_dir/sample-project" \
    "$run_dir/bin" \
    "$run_dir/run" \
    "$run_dir/tmp" \
    "$out_dir"
  chmod 700 "$run_dir/home" "$run_dir/run" "$run_dir/userData" "$run_dir/home/.gemini"

  cleanup_case() {
    if [ -f "$run_dir/app.pid" ]; then
      local apid
      apid="$(cat "$run_dir/app.pid")"
      for _ in $(seq 1 40); do
        [ ! -e "/proc/$apid/stat" ] && break
        sleep 0.25
      done
      if [ ! -e "/proc/$apid/stat" ]; then
        echo "Stop path: graceful. PID $apid exited." >> "$run_dir/launch.log"
      else
        echo "Stop path: forced SIGTERM on PID $apid." >> "$run_dir/launch.log"
      fi
    fi
    stop_pid "$run_dir/app.pid"
    stop_pid "$run_dir/watch.pid"
    stop_pid "$run_dir/sink.pid"
    stop_pid "$run_dir/keyring.pid"
    stop_pid "$run_dir/dbus.pid"
    stop_pid "$run_dir/xvfb.pid"
    for f in proof.log bus-init.txt bus-boot1.txt keyring-status.txt selection.log logpoints result.json watch.log launch.log sink.log coordinator-mail.json agy-events.jsonl app.log; do
      if [ -f "$run_dir/$f" ]; then cp "$run_dir/$f" "$out_dir/$f"; fi
    done
  }

  echo "=== Starting case $case_name (cdp=$cdp_port inspect=$inspect_port sink=$sink_port) ==="

  cat > "$run_dir/sample-project/README.md" <<'EOF'
# Sample Project

Synthetic test workspace.
EOF
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$run_dir/sample-project" init -q -b main
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$run_dir/sample-project" config user.name "Test User"
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$run_dir/sample-project" config user.email "user@example.invalid"
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$run_dir/sample-project" add README.md
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$run_dir/sample-project" commit -q -m "Initial commit"

  cp "$AGY_BIN" "$run_dir/bin/agy"
  chmod +x "$run_dir/bin/agy"
  cmp "$AGY_BIN" "$run_dir/bin/agy"

  for agent in qwen-code minimax-code acli aider amp ante auggie autohand cbc claude cline cn codebuddy codebuff codex command-code copilot crush cursor-agent devin droid dsh-tui dst freebuff gemini gh goose grok hermes jcode kilo kimi kimi-code kiro-cli mcode mimo mistral-vibe muse omp openclaude openclaw opencode opencode2 pi prime-agent qoder qodercli qoderclicn qodercn qwen reasonix traecli vibe zcode; do
    ln -sf /usr/bin/false "$run_dir/bin/$agent"
  done

  local now_ms
  now_ms="$(date +%s%3N)"
  cat > "$run_dir/userData/orca-data.json" <<EOF
{
  "settings": {
    "workspaceDir": "$run_dir/workspaces",
    "agentStatusHooksEnabled": true,
    "automaticAccountSwitching": true,
    "nativeChatAutoContinueAfterUsageLimit": true,
    "nativeChatAutoContinueAfterUsageLimitDefaultedOn": true,
    "nativeChatInheritShellEnvironment": false,
    "nativeChatProviders": {
      "antigravity": true,
      "claude": true,
      "codex": true
    },
    "telemetry": {
      "optedIn": false,
      "installId": "00000000-0000-4000-8000-000000000000",
      "existedBeforeTelemetryRelease": false
    },
    "automaticAccountSwitchFloors": {
      "antigravity": $((now_ms - 60000)),
      "claude": $((now_ms - 60000)),
      "codex": $((now_ms - 60000))
    }
  },
  "onboarding": {
    "flowVersion": 4,
    "closedAt": 1,
    "outcome": "completed",
    "lastCompletedStep": 5
  },
  "ui": {
    "contextualToursAutoEligible": false,
    "usagePercentageDisplayChangeNoticeDismissed": true
  }
}
EOF
  cp "$run_dir/userData/orca-data.json" "$run_dir/userData/settings.json"

  local bus_addr="unix:path=$run_dir/run/bus"
  local private=(
    env -i
    HOME="$run_dir/home"
    XDG_RUNTIME_DIR="$run_dir/run"
    XDG_CONFIG_HOME="$run_dir/home/.config"
    XDG_DATA_HOME="$run_dir/home/.local/share"
    XDG_CACHE_HOME="$run_dir/home/.cache"
    XDG_STATE_HOME="$run_dir/home/.local/state"
    TMPDIR="$run_dir/tmp"
    PATH=/usr/bin:/bin
  )

  "${private[@]}" dbus-daemon --config-file="$CHECK_DIR/dbus.conf" --nofork --address="$bus_addr" </dev/null > "$run_dir/dbus.log" 2>&1 &
  echo $! > "$run_dir/dbus.pid"
  record_start "$run_dir/dbus.pid"
  for _ in $(seq 1 40); do [ -S "$run_dir/run/bus" ] && break; sleep 0.1; done
  test -S "$run_dir/run/bus"

  private+=(DBUS_SESSION_BUS_ADDRESS="$bus_addr")
  printf 'synthetic-check\n' | "${private[@]}" gnome-keyring-daemon --unlock --components=secrets --foreground --control-directory="$run_dir/run/keyring" > "$run_dir/keyring.log" 2>&1 &
  echo $! > "$run_dir/keyring.pid"
  record_start "$run_dir/keyring.pid"

  local keyring_ok=0
  for _ in $(seq 1 60); do
    busctl --address="$bus_addr" --no-pager --no-legend list > "$run_dir/bus-init.txt" 2>/dev/null || true
    if awk -v p="$(cat "$run_dir/keyring.pid")" '$1=="org.freedesktop.secrets" && $2==p{ok=1}END{exit !ok}' "$run_dir/bus-init.txt"; then
      keyring_ok=1
      break
    fi
    sleep 0.1
  done
  test "$keyring_ok" = "1"

  busctl --address="$bus_addr" --no-pager status org.freedesktop.secrets > "$run_dir/keyring-status.txt"
  printf 'ok' | timeout 8 "${private[@]}" secret-tool store --label=check-only app check-fixture key probe
  test "$(timeout 8 "${private[@]}" secret-tool lookup app check-fixture key probe)" = "ok"
  timeout 8 "${private[@]}" secret-tool clear app check-fixture key probe
  echo "secret-tool store/lookup/clear probe: PASSED (PID=$(cat "$run_dir/keyring.pid"))" >> "$run_dir/keyring-status.txt"

  "${private[@]}" Xvfb ":$disp_num" -screen 0 1440x960x24 -nolisten tcp </dev/null > "$run_dir/xvfb.log" 2>&1 &
  echo $! > "$run_dir/xvfb.pid"
  record_start "$run_dir/xvfb.pid"
  sleep 0.6

  "$NODE_BIN" "$CHECK_DIR/sink.mjs" "$sink_port" "$run_dir/sink.log" </dev/null >/dev/null 2>&1 &
  echo $! > "$run_dir/sink.pid"
  record_start "$run_dir/sink.pid"
  sleep 0.3

  "$NODE_BIN" "$CHECK_DIR/seed.mjs" "$run_dir" "$case_name"

  # Seal the synthetic vault via Electron gnome_libsecret against the private session bus.
  env -i \
    HOME="$run_dir/home" \
    USERPROFILE="$run_dir/home" \
    DISPLAY=":$disp_num" \
    XDG_SESSION_TYPE="x11" \
    XDG_CONFIG_HOME="$run_dir/home/.config" \
    XDG_DATA_HOME="$run_dir/home/.local/share" \
    XDG_STATE_HOME="$run_dir/home/.local/state" \
    XDG_CACHE_HOME="$run_dir/home/.cache" \
    XDG_RUNTIME_DIR="$run_dir/run" \
    TMPDIR="$run_dir/tmp" \
    DBUS_SESSION_BUS_ADDRESS="$bus_addr" \
    ORCA_BACKGROUND_LAUNCH="1" \
    CHECK_RUN_DIR="$run_dir" \
    PATH="$run_dir/bin:$(dirname "$NODE_BIN"):/usr/local/bin:/usr/bin:/bin" \
    timeout 30 "$ELECTRON_BIN" "$CHECK_DIR/seal.cjs" \
      --no-sandbox --disable-gpu --ozone-platform=x11 \
      --password-store=gnome-libsecret \
      --user-data-dir="$run_dir/userData"

  busctl --address="$bus_addr" --no-pager --no-legend list > "$run_dir/bus-boot1.txt"
  awk -v p="$(cat "$run_dir/dbus.pid")" '$1=="org.freedesktop.DBus" && $2==p{ok=1}END{exit !ok}' "$run_dir/bus-boot1.txt"
  awk -v p="$(cat "$run_dir/keyring.pid")" '$1=="org.freedesktop.secrets" && $2==p{ok=1}END{exit !ok}' "$run_dir/bus-boot1.txt"
  {
    echo "private bus verified $bus_addr $(cat "$run_dir/dbus.pid")"
    echo "private keyring verified $(cat "$run_dir/keyring.pid")"
    echo "agy resolved=$(PATH="$run_dir/bin:/usr/bin:/bin" command -v agy)"
    echo "claude resolved=$(PATH="$run_dir/bin:/usr/bin:/bin" command -v claude) -> $(readlink -f "$run_dir/bin/claude")"
    echo "codex resolved=$(PATH="$run_dir/bin:/usr/bin:/bin" command -v codex) -> $(readlink -f "$run_dir/bin/codex")"
  } >> "$run_dir/proof.log"

  env -i \
    HOME="$run_dir/home" \
    USERPROFILE="$run_dir/home" \
    USER="checkuser" \
    SHELL="/bin/bash" \
    LANG="C.UTF-8" \
    TERM="xterm-256color" \
    TMPDIR="$run_dir/tmp" \
    DISPLAY=":$disp_num" \
    XDG_SESSION_TYPE="x11" \
    XDG_CONFIG_HOME="$run_dir/home/.config" \
    XDG_DATA_HOME="$run_dir/home/.local/share" \
    XDG_STATE_HOME="$run_dir/home/.local/state" \
    XDG_CACHE_HOME="$run_dir/home/.cache" \
    XDG_RUNTIME_DIR="$run_dir/run" \
    DBUS_SESSION_BUS_ADDRESS="$bus_addr" \
    CLAUDE_CONFIG_DIR="$run_dir/home/.claude" \
    CODEX_HOME="$run_dir/home/.codex" \
    ORCA_BACKGROUND_LAUNCH="1" \
    ORCA_DISABLE_MACOS_LOGIN_SHELL="1" \
    ORCA_E2E_USER_DATA_DIR="$run_dir/userData" \
    ORCA_E2E_HOME_DIR="$run_dir/home" \
    AGY_UNIFIED_LOGIN="0" \
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE="1" \
    AGY_CLI_DISABLE_AUTO_UPDATE="true" \
    CHECK_RUN_DIR="$run_dir" \
    CHECK_AGY_LOG="$run_dir/agy-events.jsonl" \
    CHECK_AGY_SCENARIO="$run_dir/agy-scenario.json" \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1" \
    DISABLE_AUTOUPDATER="1" \
    DO_NOT_TRACK="1" \
    HTTPS_PROXY="http://127.0.0.1:$sink_port" \
    HTTP_PROXY="http://127.0.0.1:$sink_port" \
    NO_PROXY="localhost,127.0.0.1" \
    NODE_USE_ENV_PROXY=1 \
    BROWSER="/usr/bin/false" \
    PATH="$run_dir/bin:$(dirname "$NODE_BIN"):/usr/local/bin:/usr/bin:/bin" \
    "$ELECTRON_BIN" "$WORKTREE" \
      --inspect="127.0.0.1:$inspect_port" \
      --disable-dev-shm-usage \
      --no-sandbox \
      --disable-gpu \
      --ozone-platform=x11 \
      --user-data-dir="$run_dir/userData" \
      --remote-debugging-port="$cdp_port" \
      --remote-debugging-address=127.0.0.1 \
      --password-store=gnome-libsecret \
      --disable-background-networking \
      --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1" \
      --proxy-server="http://127.0.0.1:$sink_port" \
      --proxy-bypass-list="localhost,127.0.0.1" \
      </dev/null > "$run_dir/app.log" 2>&1 &
  echo $! > "$run_dir/app.pid"
  record_start "$run_dir/app.pid"

  local cdp_ok=0
  for i in $(seq 1 90); do
    if curl --max-time 2 -sf "http://127.0.0.1:$cdp_port/json/version" >/dev/null 2>&1; then
      echo "CDP ready on 127.0.0.1:$cdp_port after ${i}s" >> "$run_dir/launch.log"
      cdp_ok=1
      break
    fi
    sleep 1
  done
  if [ "$cdp_ok" != "1" ]; then
    echo "CDP failed to start for $case_name" >&2
    cleanup_case
    return 1
  fi

  timeout 220 "$NODE_BIN" "$CHECK_DIR/watch.mjs" "$run_dir" "$case_name" "$inspect_port" "$WORKTREE" > "$run_dir/watch.log" 2>&1 &
  echo $! > "$run_dir/watch.pid"
  record_start "$run_dir/watch.pid"

  local watch_ok=0
  for _ in $(seq 1 60); do
    if [ -f "$run_dir/logpoints" ] && grep -q 'watch-ready' "$run_dir/logpoints"; then
      watch_ok=1
      break
    fi
    sleep 0.25
  done
  if [ "$watch_ok" != "1" ]; then
    echo "Inspector probe failed to arm for $case_name" >&2
    cat "$run_dir/watch.log" >&2 || true
    cleanup_case
    return 1
  fi

  local rc=0
  CHECK_WORKTREE="$WORKTREE" timeout 200 "$NODE_BIN" "$CHECK_DIR/driver.mjs" \
    --case "$case_name" \
    --run-dir "$run_dir" \
    --cdp-port "$cdp_port" | tee -a "$run_dir/launch.log" || rc=$?

  cleanup_case
  return "$rc"
}

CASES=(heldworker-1 heldworker-2 heldworker-3 chat terminal worker)
PASS=0
TOTAL=${#CASES[@]}
SUMMARY="$OUT_ROOT/summary.md"
{
  echo "| Case | Result | Active | Hold ms | Reason ms | Report ms | Continuation ms | Counts |"
  echo "|---|---|---|---:|---:|---:|---:|---|"
} > "$SUMMARY"

idx=0
for c in "${CASES[@]}"; do
  idx=$((idx + 1))
  if run_case "$c" "$idx"; then
    PASS=$((PASS + 1))
    verdict="PASS"
  else
    verdict="FAIL"
  fi
  node -e '
    const fs = require("node:fs");
    const f = process.argv[1];
    const c = process.argv[2];
    const v = process.argv[3];
    let r = {};
    try { r = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
    const fmt = (x) => (x === null || x === undefined ? "–" : String(x));
    console.log(`| ${c} | ${v} | ${fmt(r.active)} | ${fmt(r.holdDurationMs)} | ${fmt(r.reasonLogMs)} | ${fmt(r.reportElapsedMs)} | ${fmt(r.continuationMs)} | ${fmt(r.counts)} |`);
  ' "$OUT_ROOT/run-$c/result.json" "$c" "$verdict" >> "$SUMMARY"
done

echo "" >> "$SUMMARY"
echo "pass=$PASS/$TOTAL" >> "$SUMMARY"
cat "$SUMMARY"
test "$PASS" -eq "$TOTAL"
