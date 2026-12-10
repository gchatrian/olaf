#!/bin/bash
# start.sh — the loop that keeps Claude Code running. Runs inside the tmux session.
#
# Launches Claude Code with the Telegram channel; when Claude exits, waits 10 seconds
# and relaunches it. After 5 consecutive runs shorter than 30 seconds (for example
# when the login is missing) the wait becomes 60 seconds.
# olaf.conf is read again at every iteration, so "olaf restart" applies its changes.
# Every start and every exit is recorded in log/service.log.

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
STARTED_FILE="$WORK_DIR/log/claude.started"   # Claude start time, read by "olaf status"
mkdir -p "$WORK_DIR/log"

WAIT=${OLAF_TEST_WAIT:-10}
LONG_WAIT=${OLAF_TEST_LONG_WAIT:-60}
MIN_RUNTIME=${OLAF_TEST_MIN_RUNTIME:-30}
FAST_EXITS=${OLAF_TEST_FAST_EXITS:-5}

# When the loop is started by an "olaf" command issued by the assistant itself, the
# environment carries the variables of its session and the new Claude would detect
# a nested session. Remove them.
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT

if ! cd "$WORK_DIR"; then
    write_log "$LOG_FILE" "loop: cannot enter $WORK_DIR."
    exit 1
fi

# pause SECONDS : an interruptible sleep (with a trap set, bash would otherwise
# wait for a foreground sleep to finish before handling the signal).
pause() {
    sleep "$1" &
    pause_pid=$!
    wait "$pause_pid"
    pause_pid=""
}

# Stop (olaf stop/restart, nightly job): close_session sends SIGTERM to this loop
# and to Claude. Bash runs the handler as soon as Claude has exited: the exit is
# logged and the loop ends without relaunching.
# TERM only: on SIGHUP (tmux closing) bash must die at once, so that the system
# delivers SIGHUP to Claude too; Ctrl+C in the session must reach Claude only.
start=""
pause_pid=""
# shellcheck disable=SC2317  # called by the trap
stop() {
    local code=$?
    if [ -n "$start" ]; then
        write_log "$LOG_FILE" "loop: stop requested; Claude exited (code $code) after $(( $(date +%s) - start )) seconds."
    else
        write_log "$LOG_FILE" "loop: stop requested."
    fi
    [ -n "$pause_pid" ] && kill "$pause_pid" 2>/dev/null
    rm -f "$STARTED_FILE"
    exit 0
}
trap stop TERM

fast=0
while true; do
    trim_log "$LOG_FILE"

    if ! load_conf; then
        write_log "$LOG_FILE" "loop: olaf.conf missing or not valid, retrying in $LONG_WAIT seconds."
        pause "$LONG_WAIT"
        continue
    fi

    # Claude Code arguments.
    arguments=(--model "$MODEL")
    if [ -n "$EFFORT" ]; then
        arguments+=(--effort "$EFFORT")
    fi
    if [ "$PERMISSIONS" = bypassPermissions ]; then
        arguments+=(--dangerously-skip-permissions)
    else
        arguments+=(--permission-mode "$PERMISSIONS")
    fi
    if browser_enabled; then
        arguments+=(--chrome)
    fi
    arguments+=(--channels "plugin:$TELEGRAM_PLUGIN")
    if remote_control_enabled; then
        arguments+=(--remote-control "$(remote_control_name)")
    fi

    write_log "$LOG_FILE" "loop: starting $CLAUDE_COMMAND ${arguments[*]}"
    start=$(date +%s)
    echo "$start $(now)" > "$STARTED_FILE"

    "$CLAUDE_COMMAND" "${arguments[@]}"
    code=$?

    runtime=$(( $(date +%s) - start ))
    start=""
    rm -f "$STARTED_FILE"

    if [ "$runtime" -lt "$MIN_RUNTIME" ]; then
        fast=$((fast + 1))
    else
        fast=0
    fi
    if [ "$fast" -ge "$FAST_EXITS" ]; then
        delay=$LONG_WAIT
        write_log "$LOG_FILE" "loop: Claude exited (code $code) after $runtime seconds; $fast fast exits in a row (login missing? check \"claude auth status\"): retrying in $delay seconds."
    else
        delay=$WAIT
        write_log "$LOG_FILE" "loop: Claude exited (code $code) after $runtime seconds; retrying in $delay seconds."
    fi
    pause "$delay"
done
