#!/bin/bash
set -euo pipefail
[[ $DBUS_SESSION_BUS_ADDRESS == unix:path=/tmp/dbus-* ]] || exit 8; echo private-bus
: "${DBUS_SESSION_BUS_ADDRESS:?Use the sealed test bus first}"
: "${XDG_RUNTIME_DIR:?Use the private runtime directory first}"
if busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetConnectionUnixProcessID s org.freedesktop.secrets >/dev/null 2>&1; then
  echo 'Refusing an already-owned secret service'
  exit 2
fi
mkdir -m 700 -p "$XDG_RUNTIME_DIR/keyring"
gnome-keyring-daemon --foreground --unlock --components=secrets --control-directory="$XDG_RUNTIME_DIR/keyring" <<< 'invented-qa-keyring-password' >"$XDG_RUNTIME_DIR/keyring-daemon.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for ((i=0;i<35;i++)); do
  if busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetConnectionUnixProcessID s org.freedesktop.secrets 2>/dev/null | grep -q "^u $pid$"; then break; fi
  kill -0 "$pid"
  sleep .1
done
busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetConnectionUnixProcessID s org.freedesktop.secrets | grep -q "^u $pid$"
echo "Private GNOME keyring verified"
"$@"
