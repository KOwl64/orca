#!/usr/bin/env bash
# Attaches this project's stations to the Orca Bots team (bots are shared by every project; see PLAYBOOK §The bot team).
# Stations, schedules, models and prechecks live in factory/stations.tsv. Safe to rerun. One automation "<project> · Nhịp" on Laurie,
# whose precheck dispatches each station run (#118): $STATE/bin/nhip.sh, installed here from origin/main, moves
# <checkout>-wt/factory-live to origin/main and runs its tick.sh (#255); removes old per-station automations named in the table.
# Also one "Watch: <project> Nhịp switched off" (nhip-watch.sh). There is no per-station mode: only the tick holds the weekly
# limit on Claude runs (#25).
. "$(dirname "$0")/lib.sh"
ORCA="${ORCA:-/Applications/Orca.app/Contents/Resources/bin/orca}"
M="$FACTORY_MAIN_CHECKOUT"; B="$M/factory/bin"; TZ_="${FACTORY_TZ:-UTC}"; P="$(basename "$M")"
[ "${FACTORY_SCHEDULER:-nhip}" = nhip ] || die "the per-station mode is retired: its runs would not count against the weekly Claude limit (#25). Unset FACTORY_SCHEDULER."
existing="$("$ORCA" automations list --json 2>/dev/null || echo '{}')"
id_of() { echo "$existing" | jq -r --arg n "$1" '[.. | objects | select(.name? == $n) | .id][0] // empty'; }
rm_auto() { # full name
	local id; id="$(id_of "$1")"; [ -n "$id" ] || return 0
	"$ORCA" automations remove --id "$id" --json >/dev/null && echo "removed $1"
}
suffix() { case "$1" in codex) echo " (GPT fallback)" ;; omp) echo " (API key fallback)" ;; opus) echo " (Opus fallback)" ;; *) echo " ($1 fallback)" ;; esac; }
rows() { grep -v '^#' "$FACTORY_DIR/stations.tsv" | grep -v '^$'; }

# Remove the old station automations first, then turn on Nhịp, so two schedules never dispatch at once.
while IFS=$'\t' read -r key bot name chain eff cron grace pre sec task; do
	IFS=, read -r -a parts <<<"$chain"; i=0
	for p in "${parts[@]}"; do
		n="$name"; [ "$i" = 0 ] || n="$name$(suffix "${p%%:*}")"
		rm_auto "$P · $n"; i=$((i + 1))
	done
done < <(rows)
"$B/tick.sh" --seed # stations without a .slot get the latest slot: a job the old schedule just ran is not dispatched again
bash "$FACTORY_DIR/bin/nhip.sh" install || die "could not install $STATE_DIR/bin/nhip.sh from origin/$FACTORY_BASE"
L="$STATE_DIR/bin/nhip.sh"; name="$P · Nhịp"; id="$(id_of "$name")"
prompt="Nhịp alarm run ($P). Read the last 20 lines of $STATE_DIR/nhip/error.log if it exists; if not, report \"the Nhịp precheck could not run\", with the output of \`git -C $M-wt/factory-live log -1 --oneline\` and the paths $L and $M-wt/factory-live/factory/bin/tick.sh. Send the owner 3 lines in ${FACTORY_CHAT_LANGUAGE:-English}: what happened, since when, what to do. Change nothing."
pc=(--precheck "\"$L\"; [ \$? -eq 1 ] && exit 1; exit 0" --precheck-timeout 120 --missed-run-grace-minutes 10)
if [ -n "$id" ]; then
	"$ORCA" automations edit "$id" --prompt "$prompt" --agent opencode --model opencode-go/deepseek-v4.1-flash --trigger "*/5 * * * *" \
		--timezone "$TZ_" "${pc[@]}" --json >/dev/null && echo "updated $name"
else
	"$ORCA" automations create --bot Laurie --name "$name" --agent opencode --model opencode-go/deepseek-v4.1-flash --runs-in new \
		--results-to chat --trigger "*/5 * * * *" --timezone "$TZ_" "${pc[@]}" --enabled --prompt "$prompt" --json >/dev/null &&
		echo "created $name"
fi
# The watch: Nhịp cannot report that its own automation was switched off, so a second one looks from outside (nhip-watch.sh).
W="$HOME/.orca/factory-watch/$P"; name="Watch: $P Nhịp switched off"; id="$(id_of "$name")"
mkdir -p "$W" && cp "$FACTORY_DIR/bin/nhip-watch.sh" "$W/nhip-watch.sh.tmp" && mv "$W/nhip-watch.sh.tmp" "$W/nhip-watch.sh" ||
	die "could not install $W/nhip-watch.sh"
prompt="Nhịp watch ($P). Read $W/nhip.state (first_seen, last_run, alarmed) and \`orca automations list --json\`; find the automation named exactly \"$P · Nhịp\". If it is disabled or missing, send the owner one short message in ${FACTORY_CHAT_LANGUAGE:-English}: which one is off or missing, last_run, and first_seen (say it is only an upper bound, not the moment it was switched off), and how to fix it: turn it on again in Orca, or run factory/bin/setup-bots.sh if it is missing. If \`orca automations list\` fails or is unreadable, say instead that the watch could not read Orca, so Nhịp's state is unknown. If Nhịp is enabled, reply NO_REPLY. Change nothing and do not re-enable anything."
pc=(--precheck "TELL_REPO=\"$FACTORY_REPO\" TELL_ISSUE=\"${FACTORY_DIGEST_ISSUE:-}\" NHIP_NAME=\"$P · Nhịp\" WATCH_DIR=\"$W\" ORCA=\"$ORCA\" bash \"$W/nhip-watch.sh\"" --precheck-timeout 60 --missed-run-grace-minutes 10)
if [ -n "$id" ]; then
	"$ORCA" automations edit "$id" --prompt "$prompt" --agent opencode --model opencode-go/deepseek-v4.1-flash --trigger "*/30 8-22 * * *" \
		--timezone "$TZ_" "${pc[@]}" --json >/dev/null && echo "updated $name"
else
	"$ORCA" automations create --bot Laurie --name "$name" --agent opencode --model opencode-go/deepseek-v4.1-flash --runs-in new \
		--results-to chat --trigger "*/30 8-22 * * *" --timezone "$TZ_" "${pc[@]}" --enabled --prompt "$prompt" --json >/dev/null &&
		echo "created $name"
fi
