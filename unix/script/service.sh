#!/bin/bash
# service.sh — the process kept alive by systemd (Linux) or launchd (macOS).
#
# Starts Olaf's tmux session (unless it already exists), which runs start.sh, then
# polls every 5 seconds and exits when the session is gone, so that systemd/launchd
# relaunch it.
# On SIGTERM/SIGINT ("olaf stop"; on macOS also "olaf restart" and the nightly job,
# after which launchd relaunches it) it closes the session and exits.
#
# Together with the session it starts the scheduler of the scheduled activities
# (script/scheduler/scheduler.js, run with Bun) as a child process, and stops it
# when it exits. The scheduler is optional for the service: if it cannot be
# started, or stops, the session keeps running.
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
SCHEDULER_FILE="$WORK_DIR/script/scheduler/scheduler.js"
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
scheduler_pid=""
scheduler_started=0
scheduler_relaunches=0

# start_scheduler : launches the scheduler in the background, output discarded
# (it writes its own log/schedule.log). Never fails: without the scheduler the
# session runs all the same, only the scheduled activities do not.
start_scheduler() {
    scheduler_pid=""
    if [ ! -f "$SCHEDULER_FILE" ]; then
        write_log "$LOG_FILE" "service: $SCHEDULER_FILE not found, scheduled activities will not run (run install.sh again)."
        return 0
    fi
    if ! have_command bun; then
        write_log "$LOG_FILE" "service: Bun not found, scheduled activities will not run."
        return 0
    fi
    bun "$SCHEDULER_FILE" > /dev/null 2>&1 &
    scheduler_pid=$!
    scheduler_started=$(date +%s)
    return 0
}

stop_scheduler() {
    [ -n "$scheduler_pid" ] && kill "$scheduler_pid" 2>/dev/null
    scheduler_pid=""
    return 0
}

# watch_scheduler : if the scheduler has exited, starts it again, not earlier than
# a minute after its start. It exits by itself, for example, when the scheduler of
# a service that was killed is still running: a minute later that one is gone.
# After three relaunches in a row, each within ten minutes of the previous start,
# it is left stopped: the reason is in log/schedule.log.
watch_scheduler() {
    local ran
    [ -n "$scheduler_pid" ] || return 0
    kill -0 "$scheduler_pid" 2>/dev/null && return 0
    ran=$(( $(date +%s) - scheduler_started ))
    [ "$ran" -ge 60 ] || return 0
    if [ "$ran" -ge 600 ]; then
        scheduler_relaunches=0
    fi
    scheduler_relaunches=$((scheduler_relaunches + 1))
    if [ "$scheduler_relaunches" -gt 3 ]; then
        write_log "$LOG_FILE" "service: the scheduler keeps stopping: scheduled activities will not run until Olaf is restarted (see log/schedule.log)."
        scheduler_pid=""
        return 0
    fi
    write_log "$LOG_FILE" "service: the scheduler has stopped, starting it again."
    start_scheduler
}

# shellcheck disable=SC2317  # called by the trap
close() {
    write_log "$LOG_FILE" "service: stop signal received, closing the session."
    [ -n "$wait_pid" ] && kill "$wait_pid" 2>/dev/null
    stop_scheduler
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

start_scheduler

# Background sleep + wait: a stop signal is handled at once instead of after the sleep.
while session_exists; do
    sleep 5 &
    wait_pid=$!
    wait "$wait_pid"
    wait_pid=""
    watch_scheduler
done

stop_scheduler
write_log "$LOG_FILE" "service: tmux session ended, exiting (it will be relaunched)."
exit 0
