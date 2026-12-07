#!/bin/bash
# service.sh — the process kept alive by systemd (Linux) or launchd (macOS).
#
# Starts Olaf's tmux session (unless it already exists), which runs start.sh, then
# polls every 5 seconds and exits when the session is gone, so that systemd/launchd
# relaunch it.
# On SIGTERM/SIGINT ("olaf stop"; on macOS also "olaf restart" and the nightly job,
# after which launchd relaunches it) it closes the session and exits.
#
# The session uses a dedicated tmux server ("tmux -L <ID>"): the user's default
# tmux server is never touched.

set -u
# Never as root: this script lives in a folder the assistant can modify, so under
# sudo its content would run with administrator privileges.
if [ "$(id -u)" -eq 0 ]; then
    echo "Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo." >&2
    exit 1
fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

LOG_FILE="$WORK_DIR/log/service.log"
mkdir -p "$WORK_DIR/log"
# The start.sh loop normally trims the log; if service.sh fails repeatedly
# (relaunched every 15-30 seconds) the loop never runs, so trim here as well.
trim_log "$LOG_FILE"

if ! load_conf; then
    write_log "$LOG_FILE" "service: olaf.conf missing or not valid, not starting."
    exit 1
fi

if ! have_command tmux; then
    write_log "$LOG_FILE" "service: tmux not found, cannot start the session."
    exit 1
fi

wait_pid=""

# shellcheck disable=SC2317  # called by the trap
close() {
    write_log "$LOG_FILE" "service: stop signal received, closing the session."
    [ -n "$wait_pid" ] && kill "$wait_pid" 2>/dev/null
    close_session
    exit 0
}
trap close TERM INT HUP

if session_exists; then
    write_log "$LOG_FILE" "service: tmux session \"$ID\" already exists, monitoring it."
else
    write_log "$LOG_FILE" "service: starting tmux session \"$ID\"."
    if ! tmux -u -L "$ID" new-session -d -s "$ID" -x 200 -y 50 "$WORK_DIR/script/start.sh"; then
        write_log "$LOG_FILE" "service: tmux could not create the session."
        exit 1
    fi
fi

# Background sleep + wait: a stop signal is handled at once instead of after the sleep.
while session_exists; do
    sleep 5 &
    wait_pid=$!
    wait "$wait_pid"
    wait_pid=""
done

write_log "$LOG_FILE" "service: tmux session ended, exiting (it will be relaunched)."
exit 0
