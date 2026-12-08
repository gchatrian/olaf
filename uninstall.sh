#!/bin/bash
# uninstall.sh — removes Olaf from Linux or macOS.
#
#   ./uninstall.sh [--id ID]
#
# Stops Olaf and removes autostart, the nightly job, the web dashboard service and
# the command ~/.local/bin/<ID>.
# The working folder is NOT touched: journal, memory, rules and settings stay in place.

set -u

REPO=$(cd "$(dirname "$0")" && pwd -P)
if [ ! -f "$REPO/unix/script/common.sh" ]; then
    echo "Error: $REPO/unix/script/common.sh not found. Run uninstall.sh from the repository folder." >&2
    exit 1
fi
# shellcheck source=unix/script/common.sh
. "$REPO/unix/script/common.sh"

usage() {
    cat <<'EOF'
Usage: ./uninstall.sh [options]

  --id ID     technical name of the installation to remove (default: olaf)
  --help      show this help

The working folder (journal, memory, rules) is not touched.
EOF
}

ID="olaf"
while [ "$#" -gt 0 ]; do
    case "$1" in
        --id)   [ "$#" -ge 2 ] || { echo "Error: option --id requires a value." >&2; exit 1; }
                ID="$2"; shift 2 ;;
        --id=*) ID="${1#*=}"; shift ;;
        --help|-h) usage; exit 0 ;;
        *) echo "Error: unknown option: $1" >&2; echo >&2; usage >&2; exit 1 ;;
    esac
done

if [ "$(id -u)" -eq 0 ]; then
    error "do not run the uninstaller as root or with sudo: Olaf is a service of your own user."
    exit 1
fi
if ! valid_id "$ID"; then
    error "invalid ID \"$ID\": use only lowercase letters, digits and hyphens."
    exit 1
fi
if [ "$PLATFORM" = other ]; then
    error "unsupported operating system: $(uname -s). On Windows use uninstall.ps1."
    exit 1
fi
service_prepare || exit 1

LINK="$HOME/.local/bin/$ID"
found=no
problems=no

# The working folder is derived from the olaf command (used only in the final messages).
dir=""
case "$(readlink "$LINK" 2>/dev/null)" in
    */script/olaf.sh)
        dir=$(readlink "$LINK")
        dir=${dir%/script/olaf.sh}
        ;;
esac

echo "Uninstalling Olaf \"$ID\""
echo

# Linux: stops and removes the systemd user units.
uninstall_systemd() {
    local unit
    for unit in "$ID-dashboard.service" "$ID-nightly.timer" "$ID-nightly.service" "$ID.service"; do
        if [ -f "$UNIT_DIR/$unit" ]; then
            found=yes
            systemctl --user disable --now --quiet "$unit" >/dev/null 2>&1
            rm -f "$UNIT_DIR/$unit"
            echo "  [removed] $UNIT_DIR/$unit"
        fi
    done
    systemctl --user daemon-reload
    systemctl --user reset-failed "$ID.service" "$ID-nightly.service" "$ID-nightly.timer" \
        "$ID-dashboard.service" >/dev/null 2>&1
    # The file where systemd records the last timer run: left in place, it would
    # make a new installation run the nightly job at once.
    rm -f "$(systemd_nightly_stamp)"
    return 0
}

# macOS: unloads the LaunchAgents from launchd and deletes the plists.
uninstall_launchd() {
    local plist
    # If launchctl cannot unload a job, the plist is removed anyway (so the job does
    # not start at the next login) and the problem is reported at the end.
    launchd_unload "$(launchd_dashboard_label)" || problems=yes
    launchd_unload "$(launchd_nightly_label)" || problems=yes
    launchd_unload "$(launchd_label)" || problems=yes
    for plist in "$(launchd_dashboard_plist)" "$(launchd_nightly_plist)" "$(launchd_plist)"; do
        if [ -f "$plist" ]; then
            found=yes
            rm -f "$plist"
            echo "  [removed] $plist"
        fi
    done
    return 0
}

if [ "$PLATFORM" = linux ]; then
    uninstall_systemd
else
    uninstall_launchd
fi

# The tmux session (dedicated server "-L <ID>"), if it is still running.
if session_exists; then
    found=yes
    echo "  [removed] tmux session \"$ID\""
fi
close_session

# The command, only if it really is an Olaf command.
if [ -L "$LINK" ]; then
    case "$(readlink "$LINK")" in
        */script/olaf.sh)
            found=yes
            rm -f "$LINK"
            echo "  [removed] command $LINK"
            ;;
        *)
            warn "$LINK is not an Olaf command: left in place."
            ;;
    esac
fi

echo
if [ "$found" = no ]; then
    echo "Nothing to remove for the ID \"$ID\"."
    echo "If it was installed with another ID, run: ./uninstall.sh --id <ID>"
    exit 0
fi

if [ "$problems" = yes ]; then
    warn "Olaf \"$ID\" was removed, but launchd did not stop everything (see the messages above)."
    echo "  Log out of the Mac and back in (or restart it): Olaf will not start again." >&2
    echo
else
    echo "Olaf \"$ID\" has been uninstalled."
    echo
fi
if [ -n "$dir" ]; then
    echo "The working folder $dir was NOT touched:"
else
    echo "The working folder (normally ~/olaf) was NOT touched:"
fi
echo "it contains the journal, the compact memory, the rules and the settings."
echo "To delete it (this also deletes the journal), run:"
if [ -n "$dir" ]; then
    echo "  rm -rf $dir"
else
    echo "  rm -rf ~/olaf"
fi
echo "The Telegram bot token (in ~/.claude/channels/telegram/) and Claude Code were not touched."
[ "$problems" = no ]
