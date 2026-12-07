#!/bin/bash
# common.sh — functions shared by Olaf's scripts on Linux and macOS.
#
# Sourced by the other scripts, never executed. Provides:
#   - platform detection (Linux or macOS) and PATH setup;
#   - olaf.conf parsing (the file is read, never sourced);
#   - helpers: timestamped logging, command execution with a time limit,
#     {{...}} placeholder substitution;
#   - service control:
#       systemd_*  Linux, user units
#       launchd_*  macOS, user LaunchAgents
#       service_*  dispatch to the block for the current platform.
#
# Targets bash 3.2 (the macOS system shell) and BSD userland: no associative
# arrays, no "timeout", no "date -d", no "sed -i".
#
# Development overrides (shorten the waits): OLAF_TEST_WAIT, OLAF_TEST_LONG_WAIT,
# OLAF_TEST_MIN_RUNTIME, OLAF_TEST_FAST_EXITS (start.sh), OLAF_TEST_NIGHT_LIMIT (nightly.sh).

# Variables set here are used by the scripts that source this file.
# shellcheck disable=SC2034

# Working folder: the parent of script/.
WORK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)

TELEGRAM_PLUGIN="telegram@claude-plugins-official"

# --- Platform ----------------------------------------------------------------

case "$(uname -s)" in
    Linux)  PLATFORM=linux ;;
    Darwin) PLATFORM=macos ;;
    *)      PLATFORM=other ;;
esac

# Services do not read the shell profile, so the usual locations of claude
# (~/.local/bin) and bun (~/.bun/bin) are put at the front of the PATH.
# prepend_path FOLDER : moves FOLDER to the front of the PATH, without duplicates.
prepend_path() {
    local rest=":$PATH:"
    rest=${rest//":$1:"/:}
    rest=${rest#:}
    rest=${rest%:}
    PATH="$1${rest:+:$rest}"
}
set_path() {
    if [ "$PLATFORM" = macos ]; then
        prepend_path /usr/local/bin
        prepend_path /opt/homebrew/bin
    fi
    prepend_path "$HOME/.bun/bin"
    prepend_path "$HOME/.local/bin"
    export PATH
}
set_path

# tmux puts its socket in $TMUX_TMPDIR if set, otherwise in /tmp. The service does
# not have this variable: unset it so that terminal and service use the same socket.
unset TMUX_TMPDIR

# --- Messages and logging ----------------------------------------------------

error() { echo "Error: $*" >&2; }
warn()  { echo "Warning: $*" >&2; }

now() { date '+%Y-%m-%d %H:%M:%S'; }

# write_log FILE MESSAGE... : appends a timestamped line to FILE and echoes it.
write_log() {
    local file="$1"
    shift
    local line
    line="$(now)  $*"
    echo "$line"
    echo "$line" >> "$file" 2>/dev/null
}

# trim_log FILE : above ~1 MB, keeps only the last 2000 lines.
trim_log() {
    local file="$1" size
    [ -f "$file" ] || return 0
    size=$(( $(wc -c < "$file") + 0 ))
    if [ "$size" -gt 1048576 ]; then
        tail -n 2000 "$file" > "$file.tmp" && mv -f "$file.tmp" "$file"
    fi
}

# --- olaf.conf ---------------------------------------------------------------

CONF_FILE="$WORK_DIR/olaf.conf"

# read_conf KEY : prints the value of the last "KEY=..." line, without \r and
# trailing whitespace. Returns 1 if the key is absent.
read_conf() {
    local key="$1" line
    [ -f "$CONF_FILE" ] || return 1
    line=$(grep "^$key=" "$CONF_FILE" 2>/dev/null | tail -n 1)
    [ -n "$line" ] || return 1
    printf '%s\n' "${line#*=}" | tr -d '\r' | sed 's/[[:space:]]*$//'
}

# conf_value KEY DEFAULT : like read_conf, but prints DEFAULT if the key is
# absent or empty.
conf_value() {
    local value
    value=$(read_conf "$1") || value=""
    if [ -z "$value" ]; then
        value="$2"
    fi
    printf '%s\n' "$value"
}

# Value checks. Explicit character lists: in some locales a range such as [a-z]
# also matches uppercase letters.
valid_id() {
    case "$1" in
        ''|-*|*[!abcdefghijklmnopqrstuvwxyz0123456789-]*) return 1 ;;
    esac
    return 0
}

valid_time() {
    case "$1" in
        [0-2][0-9]:[0-5][0-9]) ;;
        *) return 1 ;;
    esac
    [ $((10#${1%%:*})) -le 23 ]
}

positive_integer() {
    case "$1" in
        ''|*[!0123456789]*) return 1 ;;
    esac
    [ "${#1}" -le 5 ] && [ $((10#$1)) -gt 0 ]
}

# load_conf : reads olaf.conf and sets MODEL, EFFORT, PERMISSIONS, BROWSER,
# MEMORY_DAYS, NIGHT_TIME, ID, CLAUDE_COMMAND. Returns 1 if olaf.conf is missing
# or the ID is not valid.
load_conf() {
    # Without olaf.conf the ID would fall back to "olaf" and the scripts would
    # control a different installation.
    if [ ! -f "$CONF_FILE" ]; then
        error "$CONF_FILE is missing."
        echo "  Run the installer again from the repository folder: ./install.sh --dir $WORK_DIR" >&2
        echo "  (add --id <ID> if it was installed with an ID other than olaf)." >&2
        return 1
    fi
    MODEL=$(conf_value MODEL opus)
    # EFFORT: present but empty means no --effort flag (model default);
    # absent means medium.
    if EFFORT=$(read_conf EFFORT); then
        :
    else
        EFFORT=medium
    fi
    PERMISSIONS=$(conf_value PERMISSIONS bypassPermissions)
    BROWSER=$(conf_value BROWSER no)
    MEMORY_DAYS=$(conf_value MEMORY_DAYS 7)
    NIGHT_TIME=$(conf_value NIGHT_TIME 03:45)
    ID=$(conf_value ID olaf)
    CLAUDE_COMMAND=$(conf_value CLAUDE_COMMAND claude)

    if ! positive_integer "$MEMORY_DAYS"; then
        warn "MEMORY_DAYS=$MEMORY_DAYS in olaf.conf is not a positive integer: using 7."
        MEMORY_DAYS=7
    fi
    if ! valid_time "$NIGHT_TIME"; then
        warn "NIGHT_TIME=$NIGHT_TIME in olaf.conf is not a valid HH:MM time: using 03:45."
        NIGHT_TIME=03:45
    fi
    if ! valid_id "$ID"; then
        error "ID=$ID in olaf.conf is not valid (lowercase letters, digits and hyphens only)."
        return 1
    fi
    return 0
}

# browser_enabled : true if BROWSER is "yes".
browser_enabled() {
    case "$BROWSER" in
        yes|Yes|YES) return 0 ;;
    esac
    return 1
}

# --- Helpers -----------------------------------------------------------------

# substitute PLACEHOLDER VALUE : filter that replaces every PLACEHOLDER with VALUE.
# Uses awk index(), so no character of VALUE (/, &, \) is special.
substitute() {
    OLAF_PLACEHOLDER="$1" OLAF_VALUE="$2" awk '
        BEGIN { s = ENVIRON["OLAF_PLACEHOLDER"]; v = ENVIRON["OLAF_VALUE"] }
        {
            line = $0; out = ""
            while ((i = index(line, s)) > 0) {
                out = out substr(line, 1, i - 1) v
                line = substr(line, i + length(s))
            }
            print out line
        }'
}

# run_with_limit SECONDS INPUT OUTPUT COMMAND... :
# runs COMMAND with stdin from INPUT and output appended to OUTPUT. If it is still
# running after SECONDS, terminates it and returns 124 (like "timeout", which macOS
# lacks). Otherwise returns the exit code of COMMAND.
run_with_limit() {
    local limit="$1" input="$2" output="$3" pid start
    shift 3
    "$@" < "$input" >> "$output" 2>&1 &
    pid=$!
    CHILD_PID=$pid   # lets the caller terminate it on a signal
    start=$(date +%s)
    while kill -0 "$pid" 2>/dev/null; do
        if [ $(( $(date +%s) - start )) -ge "$limit" ]; then
            # TERM first, children included; then KILL.
            pkill -TERM -P "$pid" 2>/dev/null
            kill -TERM "$pid" 2>/dev/null
            sleep 5
            pkill -KILL -P "$pid" 2>/dev/null
            kill -KILL "$pid" 2>/dev/null
            wait "$pid" 2>/dev/null
            return 124
        fi
        sleep 1
    done
    wait "$pid"
}

# have_command NAME : true if NAME (a command or a path) is executable.
have_command() {
    command -v "$1" >/dev/null 2>&1
}

# --- tmux session (same on Linux and macOS) ----------------------------------
# Dedicated socket "-L <ID>": the user's default tmux server is never used.

session_exists() {
    tmux -L "$ID" has-session -t "$ID" 2>/dev/null
}

# close_session : graceful shutdown of the session.
# 1. SIGTERM to the loop (start.sh) and its children (Claude): the loop logs the
#    exit and does not relaunch, Claude shuts down cleanly;
# 2. waits up to 10 seconds for them to exit;
# 3. kills the tmux server, then SIGKILLs any survivor.
# Stopping the service is not enough: under systemd, tmux moves the pane processes
# to a separate scope ("tmux-spawn-*.scope").
close_session() {
    local pid pids="" n=0
    for pid in $(tmux -L "$ID" list-panes -a -F '#{pane_pid}' 2>/dev/null); do
        pids="$pids $pid $(pgrep -P "$pid" 2>/dev/null | tr '\n' ' ')"
    done
    for pid in $pids; do
        kill -TERM "$pid" 2>/dev/null
    done
    # $pids unquoted: a list of PIDs, one per word.
    # shellcheck disable=SC2086
    while [ "$n" -lt 10 ] && any_alive $pids; do
        sleep 1
        n=$((n + 1))
    done
    tmux -L "$ID" kill-server 2>/dev/null
    for pid in $pids; do
        kill -KILL "$pid" 2>/dev/null
    done
    return 0
}

# any_alive PID... : true if at least one of the processes is still alive.
any_alive() {
    local pid
    for pid in "$@"; do
        kill -0 "$pid" 2>/dev/null && return 0
    done
    return 1
}

# --- Linux: systemd (user units) ---------------------------------------------

UNIT_DIR="$HOME/.config/systemd/user"

# systemd_prepare : checks that "systemctl --user" works. Sets XDG_RUNTIME_DIR if
# it is missing (as with "su" or some ssh sessions). Returns 1 on failure.
systemd_prepare() {
    if ! have_command systemctl; then
        error "systemctl not found: this Linux system does not use systemd."
        return 1
    fi
    if [ -z "${XDG_RUNTIME_DIR:-}" ]; then
        XDG_RUNTIME_DIR="/run/user/$(id -u)"
        export XDG_RUNTIME_DIR
    fi
    if ! systemctl --user show-environment >/dev/null 2>&1; then
        error "cannot reach the user systemd instance (systemctl --user)."
        echo "  Log in directly as your user (not through \"su\" or \"sudo\") and retry." >&2
        return 1
    fi
    return 0
}

systemd_active()       { systemctl --user is-active --quiet "$ID.service"; }
systemd_state()        { systemctl --user is-active "$ID.service" 2>/dev/null; }
systemd_enabled()      { [ "$(systemctl --user is-enabled "$ID.service" 2>/dev/null)" = enabled ]; }
systemd_installed()    { [ -f "$UNIT_DIR/$ID.service" ]; }
systemd_start()        { systemctl --user enable --quiet "$ID.service" && systemctl --user start "$ID.service"; }
systemd_stop()         { systemctl --user stop "$ID.service"; }
systemd_restart()      { systemctl --user restart "$ID.service"; }
# try-restart restarts only a running service, atomically: an "olaf stop" issued
# just before is not undone by the nightly job.
systemd_restart_if_active() { systemctl --user try-restart "$ID.service"; }

# File where systemd records the last run of the nightly timer (Persistent=true).
systemd_nightly_stamp() { echo "$HOME/.local/share/systemd/timers/stamp-$ID-nightly.timer"; }

# A manually requested nightly job goes through systemd, so it runs outside the
# session and survives the restart even when the assistant itself requested it.
# "start" on a oneshot service waits for completion.
systemd_nightly_installed() { [ -f "$UNIT_DIR/$ID-nightly.service" ]; }
systemd_nightly_now()       { systemctl --user start "$ID-nightly.service"; }

systemd_linger() {
    [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" = yes ]
}

systemd_next_nightly() {
    local value
    value=$(systemctl --user show "$ID-nightly.timer" -p NextElapseUSecRealtime --value 2>/dev/null)
    if [ -n "$value" ] && [ "$value" != "n/a" ]; then
        echo "$value"
    else
        echo "not scheduled (timer not active)"
    fi
}

# --- macOS: launchd (user LaunchAgents) --------------------------------------

AGENTS_DIR="$HOME/Library/LaunchAgents"
launchd_domain()        { echo "gui/$(id -u)"; }
launchd_label()         { echo "local.$ID"; }
launchd_nightly_label() { echo "local.$ID.nightly"; }
launchd_plist()         { echo "$AGENTS_DIR/local.$ID.plist"; }
launchd_nightly_plist() { echo "$AGENTS_DIR/local.$ID.nightly.plist"; }

launchd_prepare() {
    if ! have_command launchctl; then
        error "launchctl not found."
        return 1
    fi
    return 0
}

# launchd_loaded LABEL : true if the job is loaded in launchd.
launchd_loaded() {
    launchctl print "$(launchd_domain)/$1" >/dev/null 2>&1
}

# launchd_load PLIST LABEL : loads the job, idempotently.
# "Bootstrap failed: 5" usually means "already loaded", hence the bootout first
# (errors ignored) and a short wait. "enable" precedes "bootstrap": a disabled job
# cannot be loaded.
launchd_load() {
    local plist="$1" label="$2" domain
    domain=$(launchd_domain)
    launchctl bootout "$domain/$label" >/dev/null 2>&1
    sleep 1
    launchctl enable "$domain/$label" >/dev/null 2>&1
    if ! launchctl bootstrap "$domain" "$plist"; then
        error "launchctl could not load $plist."
        echo "  The service can only be loaded from a graphical session: log in to the Mac as your user and retry." >&2
        return 1
    fi
    return 0
}

# launchd_unload LABEL : removes the job from launchd. The plist stays, so the job
# is loaded again at the next login. Returns 1 if the job is still loaded after
# 15 seconds: the caller must not report "stopped" (KeepAlive would relaunch it).
launchd_unload() {
    local n=0
    launchctl bootout "$(launchd_domain)/$1" >/dev/null 2>&1
    # service.sh needs a few seconds to close the session.
    while [ "$n" -lt 15 ] && launchd_loaded "$1"; do
        sleep 1
        n=$((n + 1))
    done
    if launchd_loaded "$1"; then
        error "launchctl could not stop $1."
        echo "  Retry shortly. If it keeps failing, retry from a terminal on the Mac itself (not over ssh)." >&2
        return 1
    fi
    return 0
}

launchd_active() {
    launchctl print "$(launchd_domain)/$(launchd_label)" 2>/dev/null | grep -q 'state = running'
}

launchd_state() {
    if launchd_active; then
        echo active
    elif launchd_loaded "$(launchd_label)"; then
        echo "loaded but not running"
    else
        echo inactive
    fi
}

launchd_installed() { [ -f "$(launchd_plist)" ]; }

launchd_start() {
    if launchd_loaded "$(launchd_label)"; then
        # Already loaded: kickstart it, leaving a running session untouched.
        launchctl kickstart "$(launchd_domain)/$(launchd_label)"
    else
        launchd_load "$(launchd_plist)" "$(launchd_label)"
    fi
}

# The tmux server detaches from the process that starts it (setsid) and can
# survive the bootout, so it is also closed explicitly. Only after a successful
# bootout: otherwise service.sh would still be alive and reopen the session.
launchd_stop() {
    launchd_unload "$(launchd_label)" || return 1
    close_session
    return 0
}

# launchd_terminate_service : SIGTERM to service.sh. Its trap closes the session
# (Claude first, then tmux) and exits; launchd relaunches it (KeepAlive) and it
# opens a new session. Closing and reopening are thus sequential, with no race,
# even when the command is issued from inside the session. (Killing tmux from
# outside while launchd relaunches service.sh could kill the new session too.)
launchd_terminate_service() {
    launchctl kill SIGTERM "$(launchd_domain)/$(launchd_label)"
}

# session_created : creation time of the tmux session (empty if there is none).
session_created() {
    tmux -L "$ID" display-message -p -t "$ID" '#{session_created}' 2>/dev/null
}

launchd_restart() {
    local before n=0
    if ! launchd_active; then
        launchd_start
        return
    fi
    before=$(session_created)
    launchd_terminate_service || return 1
    # Wait up to 20 seconds for the old session to go away or be replaced;
    # the caller then waits for the new one.
    while [ "$n" -lt 20 ] && [ -n "$before" ] && [ "$(session_created)" = "$before" ]; do
        sleep 1
        n=$((n + 1))
    done
    return 0
}

launchd_nightly_installed() { launchd_loaded "$(launchd_nightly_label)"; }
# kickstart returns immediately: progress is followed with "olaf log".
launchd_nightly_now()       { launchctl kickstart "$(launchd_domain)/$(launchd_nightly_label)"; }

# --- Platform dispatch -------------------------------------------------------

service_prepare() {
    case "$PLATFORM" in
        linux) systemd_prepare ;;
        macos) launchd_prepare ;;
        *) error "unsupported operating system: $(uname -s)"; return 1 ;;
    esac
}

service_active()    { if [ "$PLATFORM" = linux ]; then systemd_active;    else launchd_active;    fi; }
service_state()     { if [ "$PLATFORM" = linux ]; then systemd_state;     else launchd_state;     fi; }
service_installed() { if [ "$PLATFORM" = linux ]; then systemd_installed; else launchd_installed; fi; }
service_start()     { if [ "$PLATFORM" = linux ]; then systemd_start;     else launchd_start;     fi; }
service_stop()      { if [ "$PLATFORM" = linux ]; then systemd_stop;      else launchd_stop;      fi; }
service_restart()   { if [ "$PLATFORM" = linux ]; then systemd_restart;   else launchd_restart;   fi; }

# Restart requested by the nightly job; a stopped service stays stopped.
# Linux: try-restart. macOS: SIGTERM to service.sh, which closes the session and
# exits, and launchd relaunches it (KeepAlive).
service_nightly_restart() {
    if [ "$PLATFORM" = linux ]; then
        systemd_restart_if_active
    else
        launchd_terminate_service
    fi
}
