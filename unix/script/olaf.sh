#!/bin/bash
# olaf.sh — the "olaf" command (installed as the symlink ~/.local/bin/<ID>).
#
#   olaf status | start | stop | restart | show | compact | log | help
#
# Same behavior on Linux (systemd) and macOS (launchd): the differences are in the
# systemd_* and launchd_* functions of common.sh.

set -u

# Never as root: this script lives in a folder the assistant can modify, so under
# sudo its content would run with administrator privileges.
if [ "$(id -u)" -eq 0 ]; then
    echo "Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo." >&2
    exit 1
fi

# Resolve the symlink to locate common.sh ("readlink -f" is not available on macOS).
self="$0"
while [ -L "$self" ]; do
    target=$(readlink "$self")
    case "$target" in
        /*) self="$target" ;;
        *)  self="$(dirname "$self")/$target" ;;
    esac
done
# shellcheck source=common.sh
. "$(dirname "$self")/common.sh"

SERVICE_LOG="$WORK_DIR/log/service.log"
NIGHTLY_LOG="$WORK_DIR/log/nightly.log"
STARTED_FILE="$WORK_DIR/log/claude.started"
TOKEN_FILE="$HOME/.claude/channels/telegram/.env"

if ! load_conf; then
    exit 1
fi

# --- Help --------------------------------------------------------------------

usage() {
    local when="the next reboot"
    [ "$PLATFORM" = macos ] && when="the next login"
    cat <<EOF
Usage: $ID COMMAND

  status     show whether Olaf is running, and its configuration state
  start      start Olaf and enable autostart
  stop       stop Olaf until "$ID start" or $when
  restart    stop and start Olaf (required after editing olaf.conf)
  show       attach to Olaf's session
  compact    run the nightly job now (compact memory and restart)
  log        show the last lines of the logs
  help       show this list

Working folder: $WORK_DIR
EOF
}

# --- Preflight checks --------------------------------------------------------

plugin_enabled() {
    grep -q "$TELEGRAM_PLUGIN" "$WORK_DIR/.claude/settings.json" 2>/dev/null
}

# Missing programs are errors; missing Telegram setup is only a warning.
preflight_checks() {
    local ok=0
    if ! have_command "$CLAUDE_COMMAND"; then
        error "Claude Code not found (command \"$CLAUDE_COMMAND\"). Install it (see the installation guide) and retry."
        ok=1
    fi
    if ! have_command bun; then
        error "Bun not found (required by the Telegram plugin). Install it (see the installation guide) and retry."
        ok=1
    fi
    if ! have_command tmux; then
        error "tmux not found. Install it (see the installation guide) and retry."
        ok=1
    fi
    [ "$ok" -eq 0 ] || return 1

    if ! plugin_enabled; then
        warn "the Telegram plugin is not enabled in $WORK_DIR."
        echo "  Olaf will start but receive no messages until you run:" >&2
        echo "    cd $WORK_DIR && claude plugin install $TELEGRAM_PLUGIN --scope project" >&2
    fi
    if [ ! -f "$TOKEN_FILE" ]; then
        warn "the Telegram bot token is not configured."
        echo "  Olaf will start but receive no messages until you run claude and enter /telegram:configure <token>." >&2
    fi
    return 0
}

# Waits up to 10 seconds for the tmux session to appear.
wait_for_session() {
    local n=0
    while [ "$n" -lt 10 ]; do
        session_exists && return 0
        sleep 1
        n=$((n + 1))
    done
    return 1
}

start_outcome() {
    if wait_for_session; then
        echo "Olaf is running."
        echo "  Attach to the session:  $ID show"
        echo "  Check its state:        $ID status"
    else
        warn "the service started but the session has not appeared yet."
        echo "  Check with \"$ID status\" and \"$ID log\"." >&2
        return 1
    fi
}

# --- Commands ----------------------------------------------------------------

cmd_start() {
    preflight_checks || return 1
    service_prepare || return 1
    if ! service_installed; then
        error "the \"$ID\" service is not installed: run install.sh again."
        return 1
    fi
    if service_active && session_exists; then
        # On Linux, make sure autostart is enabled anyway.
        [ "$PLATFORM" = linux ] && systemctl --user enable --quiet "$ID.service"
        echo "Olaf is already running. To restart it: $ID restart"
        return 0
    fi
    echo "Starting Olaf..."
    if ! service_start; then
        error "start failed. See \"$ID log\"."
        return 1
    fi
    start_outcome
}

cmd_stop() {
    service_prepare || return 1
    echo "Stopping Olaf..."
    if ! service_stop; then
        # The service is still up: closing the session here would only make it
        # reopen immediately.
        error "Olaf was not stopped. See \"$ID log\"."
        return 1
    fi
    # Close the session if it is still there.
    close_session
    if [ "$PLATFORM" = macos ]; then
        echo "Olaf is stopped. It starts again with \"$ID start\" or at the next login."
    else
        echo "Olaf is stopped. It starts again with \"$ID start\" or at the next reboot."
    fi
}

cmd_restart() {
    preflight_checks || return 1
    service_prepare || return 1
    if ! service_installed; then
        error "the \"$ID\" service is not installed: run install.sh again."
        return 1
    fi
    echo "Restarting Olaf..."
    if ! service_restart; then
        error "restart failed. See \"$ID log\"."
        return 1
    fi
    # Let the old session go away before waiting for the new one.
    sleep 2
    start_outcome
}

cmd_show() {
    if ! have_command tmux; then
        error "tmux not found."
        return 1
    fi
    if ! session_exists; then
        error "Olaf is not running. Start it with: $ID start"
        return 1
    fi
    echo "To detach and leave Olaf running: press Ctrl+b, release, then d"
    sleep 2
    exec tmux -u -L "$ID" attach-session -t "$ID"
}

cmd_compact() {
    local lines_before=0 code
    [ -f "$NIGHTLY_LOG" ] && lines_before=$(( $(wc -l < "$NIGHTLY_LOG") + 0 ))
    if service_prepare >/dev/null 2>&1; then
        if [ "$PLATFORM" = linux ] && systemd_nightly_installed; then
            echo "Running the nightly job (this can take a few minutes)..."
            systemd_nightly_now
            code=$?
            tail -n +"$((lines_before + 1))" "$NIGHTLY_LOG" 2>/dev/null
            if [ "$code" -ne 0 ]; then
                error "the nightly job reported errors: see the ERROR lines above or \"$ID log\"."
                return 1
            fi
            return 0
        fi
        if [ "$PLATFORM" = macos ] && launchd_nightly_installed; then
            if ! launchd_nightly_now; then
                error "could not launch the nightly job. Retry, or see \"$ID log\"."
                return 1
            fi
            echo "Nightly job launched (this can take a few minutes). Follow it with: $ID log"
            return 0
        fi
    fi
    # Service not available: run the job directly.
    echo "Running the nightly job (this can take a few minutes)..."
    "$WORK_DIR/script/nightly.sh"
}

cmd_log() {
    local f
    for f in "$SERVICE_LOG" "$NIGHTLY_LOG"; do
        echo "=== ${f#"$WORK_DIR"/} (last 40 lines) ==="
        if [ -s "$f" ]; then
            tail -n 40 "$f"
        else
            echo "(empty)"
        fi
        echo
    done
}

row() { printf '  %-23s %s\n' "$1" "$2"; }

# Prints only "Login method" and "Sign-in ends" (never email or organization).
login_status() {
    local tmp lines
    if ! have_command "$CLAUDE_COMMAND"; then
        row "Claude login:" "Claude Code not found (command \"$CLAUDE_COMMAND\")"
        return
    fi
    tmp=$(mktemp "${TMPDIR:-/tmp}/olaf-status.XXXXXX") || return
    run_with_limit 15 /dev/null "$tmp" "$CLAUDE_COMMAND" auth status --text
    lines=$(grep -E '^[[:space:]]*(Login method|Sign-in ends):' "$tmp" | sed 's/^[[:space:]]*//')
    rm -f "$tmp"
    if [ -z "$lines" ]; then
        row "Claude login:" "not detected (run: claude auth login)"
    else
        printf '%s\n' "$lines" | {
            label="Claude login:"
            while IFS= read -r r; do
                row "$label" "$r"
                label=""
            done
        }
    fi
}

nightly_status() {
    local last errors
    last=$(grep 'Nightly job started' "$NIGHTLY_LOG" 2>/dev/null | tail -n 1 | cut -c1-19)
    if [ -z "$last" ]; then
        row "Last nightly job:" "never run"
    else
        # Errors of the last run: ERROR lines after the last "started" line.
        errors=$(awk '/Nightly job started/ { n = 0 } /^[0-9-]+ [0-9:]+  ERROR/ { n++ } END { print n + 0 }' "$NIGHTLY_LOG")
        if [ "$errors" -gt 0 ]; then
            row "Last nightly job:" "$last (with errors: see \"$ID log\")"
        else
            row "Last nightly job:" "$last"
        fi
    fi
    if [ "$PLATFORM" = linux ]; then
        row "Next nightly job:" "$(systemd_next_nightly)"
    elif launchd_nightly_installed; then
        row "Next nightly job:" "every day at $NIGHT_TIME (if the Mac is on)"
    else
        row "Next nightly job:" "not scheduled (run install.sh again)"
    fi
}

cmd_status() {
    local state start when current minutes
    echo "Olaf \"$ID\" - folder $WORK_DIR"
    if ! service_prepare >/dev/null 2>&1; then
        row "Service:" "unknown (systemd/launchd not reachable)"
    else
        state=$(service_state)
        case "$state" in
            active)   row "Service:" "running" ;;
            inactive) row "Service:" "stopped" ;;
            failed)   row "Service:" "failed (see \"$ID log\")" ;;
            activating)   row "Service:" "starting (or waiting to restart)" ;;
            deactivating) row "Service:" "stopping" ;;
            reloading)    row "Service:" "reloading" ;;
            *)        row "Service:" "$state" ;;
        esac
    fi

    if session_exists; then
        row "tmux session:" "present (attach with: $ID show)"
        start="" when=""
        [ -f "$STARTED_FILE" ] && read -r start when < "$STARTED_FILE"
        # Digits only: the value is used in $((...)), where arbitrary text could
        # execute commands (the file is in log/, writable by the assistant).
        case "$start" in
            ''|*[!0123456789]*) start="" ;;
        esac
        if [ -n "$start" ]; then
            current=$(date +%s)
            minutes=$(( (current - 10#$start) / 60 ))
            row "Claude running since:" "$when ($((minutes / 60)) h $((minutes % 60)) min)"
        else
            row "Claude running since:" "waiting to be relaunched (see \"$ID log\")"
        fi
    else
        row "tmux session:" "absent"
    fi

    if [ "$PLATFORM" = linux ]; then
        if systemd_enabled; then
            if systemd_linger; then
                row "Autostart:" "enabled"
            else
                row "Autostart:" "enabled, but only after you log in (to start at boot: sudo loginctl enable-linger $(id -un))"
            fi
        else
            row "Autostart:" "disabled (enable with: $ID start)"
        fi
    elif [ "$PLATFORM" = macos ]; then
        if launchd_installed; then
            row "Autostart:" "enabled (starts at login)"
        else
            row "Autostart:" "disabled (run install.sh again)"
        fi
    fi

    nightly_status
    login_status

    if [ -f "$TOKEN_FILE" ]; then
        row "Telegram token:" "configured"
    else
        row "Telegram token:" "missing (in claude: /telegram:configure <token>)"
    fi
    if plugin_enabled; then
        row "Telegram plugin:" "enabled in this folder"
    else
        row "Telegram plugin:" "not enabled (cd $WORK_DIR && claude plugin install $TELEGRAM_PLUGIN --scope project)"
    fi
}

# --- Dispatch ----------------------------------------------------------------

case "${1:-help}" in
    status)    cmd_status ;;
    start)     cmd_start ;;
    stop)      cmd_stop ;;
    restart)   cmd_restart ;;
    show)      cmd_show ;;
    compact)   cmd_compact ;;
    log)       cmd_log ;;
    help|-h|--help) usage ;;
    *)
        echo "Unknown command: $1" >&2
        echo >&2
        usage
        exit 1
        ;;
esac
