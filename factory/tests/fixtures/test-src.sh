# Sets src to the factory folder above the calling test, refusing any other folder (#33).
src="$(cd "$(dirname "$0")/.." && pwd -P)"
if [ ! -f "$src/bin/tick.sh" ] || [ ! -f "$src/config.sh" ]; then
	echo "refusing to copy $src: not a factory folder (expected bin/tick.sh and config.sh)" >&2
	exit 1
fi
