#!/bin/bash
# common.sh — functions shared by Olaf's scripts on Linux and macOS.
#
# Sourced by the other scripts, never executed. Provides:
#   - platform detection (Linux or macOS) and PATH setup;
#   - olaf.conf parsing (the file is read, never sourced);
#   - helpers: timestamped logging, command execution with a time limit,
#     {{...}} placeholder substitution, unit/plist generation from the templates;
#   - service control:
#       systemd_*  Linux, user units
#       launchd_*  macOS, user LaunchAgents
#       service_*, autostart_*, nightly_*, dashboard_*, svc_*
#                  dispatch to the block for the current platform.
#
# Two different things are called "service" here. service_* is the session: the
# systemd/launchd service that keeps Olaf running. svc_* are Olaf's services: the
# optional additions under script/services/, each with a process of its own.
#
# Targets bash 3.2 (the macOS system shell) and BSD userland: no associative
# arrays, no "timeout", no "date -d", no "sed -i".
#
# Development overrides (shorten the waits): OLAF_TEST_WAIT, OLAF_TEST_LONG_WAIT,
# OLAF_TEST_MIN_RUNTIME, OLAF_TEST_FAST_EXITS (start.sh), OLAF_TEST_NIGHT_LIMIT (nightly.sh),
# OLAF_TEST_SEND_READY (olaf.sh).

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

# valid_service_name NAME : the ID rule of a service (an optional addition under
# script/services/): 2-24 characters, lowercase letters, digits and hyphens,
# starting with a letter, and not a command of Olaf.
valid_service_name() {
    case "$1" in
        ''|[!abcdefghijklmnopqrstuvwxyz]*|*[!abcdefghijklmnopqrstuvwxyz0123456789-]*) return 1 ;;
        status|start|stop|restart|show|compact|log|autostart|nightly|schedule|send) return 1 ;;
        dashboard|help|service|services|lib) return 1 ;;
    esac
    [ "${#1}" -ge 2 ] && [ "${#1}" -le 24 ]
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

# valid_address : an IPv4 or IPv6 address written in digits (no host names).
valid_address() {
    case "$1" in
        ''|*[!0123456789abcdefABCDEF:.]*) return 1 ;;
    esac
    return 0
}

valid_port() {
    case "$1" in
        ''|*[!0123456789]*) return 1 ;;
    esac
    [ "${#1}" -le 5 ] && [ $((10#$1)) -ge 1024 ] && [ $((10#$1)) -le 65535 ]
}

# load_conf : reads olaf.conf and sets MODEL, EFFORT, PERMISSIONS, BROWSER, REMOTE_CONTROL,
# MEMORY_DAYS, NIGHT_TIME, ID, CLAUDE_COMMAND, DASHBOARD_ADDRESS, DASHBOARD_PORT.
# Returns 1 if olaf.conf is missing or the ID is not valid.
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
    REMOTE_CONTROL=$(conf_value REMOTE_CONTROL no)
    MEMORY_DAYS=$(conf_value MEMORY_DAYS 7)
    NIGHT_TIME=$(conf_value NIGHT_TIME 03:45)
    ID=$(conf_value ID olaf)
    CLAUDE_COMMAND=$(conf_value CLAUDE_COMMAND claude)
    DASHBOARD_ADDRESS=$(conf_value DASHBOARD_ADDRESS 127.0.0.1)
    DASHBOARD_PORT=$(conf_value DASHBOARD_PORT 8484)

    if ! positive_integer "$MEMORY_DAYS"; then
        warn "MEMORY_DAYS=$MEMORY_DAYS in olaf.conf is not a positive integer: using 7."
        MEMORY_DAYS=7
    fi
    if ! valid_time "$NIGHT_TIME"; then
        warn "NIGHT_TIME=$NIGHT_TIME in olaf.conf is not a valid HH:MM time: using 03:45."
        NIGHT_TIME=03:45
    fi
    if ! valid_address "$DASHBOARD_ADDRESS"; then
        warn "DASHBOARD_ADDRESS=$DASHBOARD_ADDRESS in olaf.conf is not a valid address: using 127.0.0.1."
        DASHBOARD_ADDRESS=127.0.0.1
    fi
    if ! valid_port "$DASHBOARD_PORT"; then
        warn "DASHBOARD_PORT=$DASHBOARD_PORT in olaf.conf is not a port between 1024 and 65535: using 8484."
        DASHBOARD_PORT=8484
    fi
    DASHBOARD_PORT=$((10#$DASHBOARD_PORT))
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

# remote_control_enabled : true if REMOTE_CONTROL is "yes".
remote_control_enabled() {
    case "$REMOTE_CONTROL" in
        yes|Yes|YES) return 0 ;;
    esac
    return 1
}

# remote_control_name : name of the session in Remote Control, "<ID>-<host name>".
remote_control_name() {
    local host
    host=$(hostname -s 2>/dev/null || hostname)
    printf '%s-%s\n' "$ID" "$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')"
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

# template_dir : folder with the installed copies of the unit/plist templates.
template_dir() { echo "$WORK_DIR/script/templates"; }

# generate TEMPLATE DEST [xml|plain] [NAME] : copies a unit/plist template to DEST,
# filling in {{ID}}, {{DIR}}, {{HOME}}, from NIGHT_TIME {{NIGHT_TIME}}, {{HOUR}} and
# {{MINUTE}}, and with NAME (the name of one of Olaf's services) {{NAME}}. With
# "xml" the paths are escaped for the plist XML (& < >).
# Explicit mode 644: launchd rejects a plist writable by others (for example with
# umask 002), with an error that does not say so.
generate() {
    local d="$WORK_DIR" h="$HOME" hour="${NIGHT_TIME%%:*}" minute="${NIGHT_TIME#*:}"
    if [ ! -f "$1" ]; then
        error "template $1 not found: run install.sh again."
        return 1
    fi
    if [ "${3:-}" = xml ]; then
        d=$(printf '%s' "$d" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g')
        h=$(printf '%s' "$h" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g')
    fi
    substitute '{{ID}}' "$ID" < "$1" \
        | substitute '{{DIR}}' "$d" \
        | substitute '{{NAME}}' "${4:-}" \
        | substitute '{{NIGHT_TIME}}' "$NIGHT_TIME" \
        | substitute '{{HOME}}' "$h" \
        | substitute '{{HOUR}}' "$((10#$hour))" \
        | substitute '{{MINUTE}}' "$((10#$minute))" > "$2.new" \
        && chmod 644 "$2.new" && mv -f "$2.new" "$2"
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

# Autostart: the session unit enabled or disabled; a running session is not touched.
systemd_autostart_on()  { systemctl --user enable --quiet "$ID.service"; }
systemd_autostart_off() { systemctl --user disable --quiet "$ID.service"; }

systemd_nightly_enabled() { [ "$(systemctl --user is-enabled "$ID-nightly.timer" 2>/dev/null)" = enabled ]; }

# systemd_nightly_on : writes the timer again with the time in NIGHT_TIME and
# enables it. The stamp file where systemd records the last run (Persistent=true)
# is first set to "now": the next run is computed from it, and with an old stamp
# (time just changed, or timer off for days) the nightly job would run at once and
# restart a running session.
systemd_nightly_on() {
    mkdir -p "$UNIT_DIR" || return 1
    if [ ! -f "$UNIT_DIR/$ID-nightly.service" ]; then
        generate "$(template_dir)/nightly.service" "$UNIT_DIR/$ID-nightly.service" || return 1
    fi
    generate "$(template_dir)/nightly.timer" "$UNIT_DIR/$ID-nightly.timer" || return 1
    systemctl --user daemon-reload || return 1
    systemctl --user enable --quiet "$ID-nightly.timer" || return 1
    touch "$(systemd_nightly_stamp)" 2>/dev/null
    systemctl --user restart "$ID-nightly.timer"
}

systemd_nightly_off() { systemctl --user disable --now --quiet "$ID-nightly.timer"; }

# Dashboard: the unit exists only while the dashboard is on.
systemd_dashboard_unit()    { echo "$UNIT_DIR/$ID-dashboard.service"; }
systemd_dashboard_active()  { systemctl --user is-active --quiet "$ID-dashboard.service"; }
systemd_dashboard_enabled() {
    [ -f "$(systemd_dashboard_unit)" ] \
        && [ "$(systemctl --user is-enabled "$ID-dashboard.service" 2>/dev/null)" = enabled ]
}

# restart, not start: a dashboard that is already running loads the new unit and
# the new files.
systemd_dashboard_on() {
    mkdir -p "$UNIT_DIR" || return 1
    generate "$(template_dir)/dashboard.service" "$(systemd_dashboard_unit)" || return 1
    systemctl --user daemon-reload || return 1
    systemctl --user enable --quiet "$ID-dashboard.service" || return 1
    systemctl --user restart "$ID-dashboard.service"
}

systemd_dashboard_off() {
    if [ -f "$(systemd_dashboard_unit)" ]; then
        systemctl --user disable --now --quiet "$ID-dashboard.service" || return 1
        rm -f "$(systemd_dashboard_unit)"
        systemctl --user daemon-reload
        systemctl --user reset-failed "$ID-dashboard.service" >/dev/null 2>&1
    fi
    return 0
}

# Olaf's services: one unit each, which exists only while the service is on.
systemd_svc_name()    { echo "$ID-service-$1.service"; }
systemd_svc_unit()    { echo "$UNIT_DIR/$ID-service-$1.service"; }
systemd_svc_active()  { systemctl --user is-active --quiet "$(systemd_svc_name "$1")"; }
# systemd_svc_ours NAME : the unit file was written from the template for this
# service. A file with the same name can also be the session unit of another
# installation whose ID is "<ID>-service-NAME": that one is never touched.
systemd_svc_ours() {
    grep -q "^ExecStart=.*/script/run-service\.sh $1\$" "$(systemd_svc_unit "$1")" 2>/dev/null
}
systemd_svc_enabled() {
    systemd_svc_ours "$1" \
        && [ "$(systemctl --user is-enabled "$(systemd_svc_name "$1")" 2>/dev/null)" = enabled ]
}

# restart, not start: a service that is already running loads the new unit and the
# new files.
systemd_svc_on() {
    mkdir -p "$UNIT_DIR" || return 1
    if [ -f "$(systemd_svc_unit "$1")" ] && ! systemd_svc_ours "$1"; then
        error "$(systemd_svc_unit "$1") already exists and does not belong to the service \"$1\"."
        return 1
    fi
    generate "$(template_dir)/service.service" "$(systemd_svc_unit "$1")" plain "$1" || return 1
    systemctl --user daemon-reload || return 1
    systemctl --user enable --quiet "$(systemd_svc_name "$1")" || return 1
    systemctl --user restart "$(systemd_svc_name "$1")"
}

systemd_svc_off() {
    if systemd_svc_ours "$1"; then
        systemctl --user disable --now --quiet "$(systemd_svc_name "$1")" || return 1
        rm -f "$(systemd_svc_unit "$1")"
        systemctl --user daemon-reload
        systemctl --user reset-failed "$(systemd_svc_name "$1")" >/dev/null 2>&1
    fi
    return 0
}

# systemd_svc_registered : the names of the services that have a unit, one per line.
systemd_svc_registered() {
    local file name
    for file in "$UNIT_DIR/$ID-service-"*.service; do
        [ -f "$file" ] || continue
        name=${file##*/"$ID"-service-}
        name=${name%.service}
        if valid_service_name "$name" && systemd_svc_ours "$name"; then
            echo "$name"
        fi
    done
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
launchd_domain()          { echo "gui/$(id -u)"; }
launchd_label()           { echo "local.$ID"; }
launchd_nightly_label()   { echo "local.$ID.nightly"; }
launchd_dashboard_label() { echo "local.$ID.dashboard"; }
launchd_plist()           { echo "$AGENTS_DIR/local.$ID.plist"; }
launchd_nightly_plist()   { echo "$AGENTS_DIR/local.$ID.nightly.plist"; }
launchd_dashboard_plist() { echo "$AGENTS_DIR/local.$ID.dashboard.plist"; }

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

# The session plist is what makes launchd start Olaf at login: it exists while
# autostart is on. With autostart off the job can still be loaded (until logout)
# and the plist is written again from the installed template when needed.
launchd_installed() { [ -f "$(launchd_plist)" ]; }
launchd_available() {
    launchd_installed || launchd_loaded "$(launchd_label)" || [ -f "$(template_dir)/session.plist" ]
}

# launchd_generate TEMPLATE PLIST [NAME] : writes a LaunchAgent from a template and
# checks it. NAME is the name of one of Olaf's services, for its plist.
launchd_generate() {
    mkdir -p "$AGENTS_DIR" || return 1
    generate "$1" "$2" xml "${3:-}" || return 1
    if have_command plutil; then
        plutil -lint "$2" >/dev/null || return 1
    fi
    return 0
}

launchd_autostart_on()  { launchd_generate "$(template_dir)/session.plist" "$(launchd_plist)"; }
launchd_autostart_off() { rm -f "$(launchd_plist)"; }

launchd_start() {
    if launchd_loaded "$(launchd_label)"; then
        # Already loaded: kickstart it, leaving a running session untouched.
        launchctl kickstart "$(launchd_domain)/$(launchd_label)"
    else
        if ! launchd_installed; then
            launchd_autostart_on || return 1
        fi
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

# The nightly plist exists only while the nightly job is on.
launchd_nightly_enabled() { [ -f "$(launchd_nightly_plist)" ]; }
launchd_nightly_on() {
    launchd_generate "$(template_dir)/nightly.plist" "$(launchd_nightly_plist)" || return 1
    launchd_load "$(launchd_nightly_plist)" "$(launchd_nightly_label)"
}
# The plist is removed only after a successful unload: otherwise the job would
# still run tonight while the state reads "off".
launchd_nightly_off() {
    launchd_unload "$(launchd_nightly_label)" || return 1
    rm -f "$(launchd_nightly_plist)"
}

# Dashboard: same mechanism, the plist exists only while the dashboard is on.
launchd_dashboard_enabled() { [ -f "$(launchd_dashboard_plist)" ]; }
launchd_dashboard_active() {
    launchctl print "$(launchd_domain)/$(launchd_dashboard_label)" 2>/dev/null | grep -q 'state = running'
}
launchd_dashboard_on() {
    launchd_unload "$(launchd_dashboard_label)" || return 1
    launchd_generate "$(template_dir)/dashboard.plist" "$(launchd_dashboard_plist)" || return 1
    launchd_load "$(launchd_dashboard_plist)" "$(launchd_dashboard_label)"
}
launchd_dashboard_off() {
    launchd_unload "$(launchd_dashboard_label)" || return 1
    rm -f "$(launchd_dashboard_plist)"
}

# Olaf's services: same mechanism, one plist each, which exists only while the
# service is on. An ID has no dots, so the labels of two installations never mix.
launchd_svc_label()   { echo "local.$ID.service.$1"; }
launchd_svc_plist()   { echo "$AGENTS_DIR/local.$ID.service.$1.plist"; }
launchd_svc_enabled() { [ -f "$(launchd_svc_plist "$1")" ]; }
launchd_svc_active() {
    launchctl print "$(launchd_domain)/$(launchd_svc_label "$1")" 2>/dev/null | grep -q 'state = running'
}
launchd_svc_on() {
    launchd_unload "$(launchd_svc_label "$1")" || return 1
    launchd_generate "$(template_dir)/service.plist" "$(launchd_svc_plist "$1")" "$1" || return 1
    launchd_load "$(launchd_svc_plist "$1")" "$(launchd_svc_label "$1")"
}
launchd_svc_off() {
    launchd_unload "$(launchd_svc_label "$1")" || return 1
    rm -f "$(launchd_svc_plist "$1")"
}
launchd_svc_registered() {
    local file name
    for file in "$AGENTS_DIR/local.$ID.service."*.plist; do
        [ -f "$file" ] || continue
        name=${file##*/local."$ID".service.}
        name=${name%.plist}
        if valid_service_name "$name"; then
            echo "$name"
        fi
    done
}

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
service_installed() { if [ "$PLATFORM" = linux ]; then systemd_installed; else launchd_available; fi; }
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

# Autostart of the session, schedule of the nightly job, dashboard service.
autostart_enabled() { if [ "$PLATFORM" = linux ]; then systemd_enabled;       else launchd_installed;     fi; }
autostart_on()      { if [ "$PLATFORM" = linux ]; then systemd_autostart_on;  else launchd_autostart_on;  fi; }
autostart_off()     { if [ "$PLATFORM" = linux ]; then systemd_autostart_off; else launchd_autostart_off; fi; }

nightly_enabled()   { if [ "$PLATFORM" = linux ]; then systemd_nightly_enabled; else launchd_nightly_enabled; fi; }
nightly_on()        { if [ "$PLATFORM" = linux ]; then systemd_nightly_on;      else launchd_nightly_on;      fi; }
nightly_off()       { if [ "$PLATFORM" = linux ]; then systemd_nightly_off;     else launchd_nightly_off;     fi; }

dashboard_enabled() { if [ "$PLATFORM" = linux ]; then systemd_dashboard_enabled; else launchd_dashboard_enabled; fi; }
dashboard_active()  { if [ "$PLATFORM" = linux ]; then systemd_dashboard_active;  else launchd_dashboard_active;  fi; }
# dashboard_service_on : (re)generates the service definition and (re)starts it.
dashboard_service_on()  { if [ "$PLATFORM" = linux ]; then systemd_dashboard_on;  else launchd_dashboard_on;  fi; }
dashboard_service_off() { if [ "$PLATFORM" = linux ]; then systemd_dashboard_off; else launchd_dashboard_off; fi; }

# Olaf's services (NAME is the name of the service).
svc_enabled()    { if [ "$PLATFORM" = linux ]; then systemd_svc_enabled "$1"; else launchd_svc_enabled "$1"; fi; }
svc_active()     { if [ "$PLATFORM" = linux ]; then systemd_svc_active "$1";  else launchd_svc_active "$1";  fi; }
# svc_on NAME : (re)generates the registration of the service and (re)starts it.
svc_on()         { if [ "$PLATFORM" = linux ]; then systemd_svc_on "$1";      else launchd_svc_on "$1";      fi; }
# svc_off NAME : stops the service and removes its registration.
svc_off()        { if [ "$PLATFORM" = linux ]; then systemd_svc_off "$1";     else launchd_svc_off "$1";     fi; }
# svc_registered : the names of the services that are on, one per line.
svc_registered() { if [ "$PLATFORM" = linux ]; then systemd_svc_registered;   else launchd_svc_registered;   fi; }

# --- Dashboard: is it answering? ---------------------------------------------
# The server writes "dashboard: listening on <url>" to log/dashboard.log once it
# accepts connections, and "..., not starting." when it gives up.

# dashboard_logged_since TEXT TIME : true if the last line of the log that contains
# TEXT was written at TIME ("YYYY-MM-DD HH:MM:SS") or later.
dashboard_logged_since() {
    local last
    last=$(grep -F "$1" "$WORK_DIR/log/dashboard.log" 2>/dev/null | tail -n 1 | cut -c1-19)
    [ -n "$last" ] && [ ! "$last" \< "$2" ]
}

# dashboard_wait TIME : waits for a dashboard started at TIME to accept
# connections. The server retries a busy port for 10 seconds before giving up: the
# wait is a little longer, and ends at once when the server logs that it gave up.
dashboard_wait() {
    local n=0
    while [ "$n" -lt 12 ]; do
        if dashboard_active && dashboard_logged_since 'dashboard: listening on ' "$1"; then
            return 0
        fi
        if dashboard_logged_since 'not starting' "$1"; then
            return 1
        fi
        sleep 1
        n=$((n + 1))
    done
    return 1
}

# dashboard_running : the service is active and its last word in the log is not
# "not starting".
dashboard_running() {
    dashboard_active || return 1
    ! grep -E 'dashboard: (listening on |.*not starting)' "$WORK_DIR/log/dashboard.log" 2>/dev/null \
        | tail -n 1 | grep -q 'not starting'
}

# --- Olaf's services ---------------------------------------------------------
# The optional additions under script/services/: one folder each, with a manifest
# (service.json). The process of a service writes "<name>: ready." to
# log/service-<name>.log once it works, and "..., not starting." when it gives up.

services_dir() { echo "$WORK_DIR/script/services"; }

# svc_installed NAME : true if NAME is a service copied by the installer.
svc_installed() {
    valid_service_name "$1" && [ -f "$(services_dir)/$1/service.json" ]
}

# svc_names : the installed services, one per line.
svc_names() {
    local file name
    for file in "$(services_dir)"/*/service.json; do
        [ -f "$file" ] || continue
        name=${file%/service.json}
        name=${name##*/}
        if valid_service_name "$name"; then
            echo "$name"
        fi
    done
}

# svc_logged_since NAME TEXT TIME : true if the last line of the log of the service
# that contains TEXT was written at TIME ("YYYY-MM-DD HH:MM:SS") or later.
svc_logged_since() {
    local last
    last=$(grep -F "$2" "$WORK_DIR/log/service-$1.log" 2>/dev/null | tail -n 1 | cut -c1-19)
    [ -n "$last" ] && [ ! "$last" \< "$3" ]
}

# svc_start_time NAME : prints a start time that is later than every line already in
# the log of the service, waiting one second if a line was written in this very
# second: a line left by the previous run is then never taken for the new one.
svc_start_time() {
    local last
    last=$(tail -n 1 "$WORK_DIR/log/service-$1.log" 2>/dev/null | cut -c1-19)
    if [ -n "$last" ] && [ ! "$last" \< "$(now)" ]; then
        sleep 1
    fi
    now
}

# svc_wait NAME TIME : waits up to 30 seconds for a service started at TIME to be
# ready. Ends at once when the service logs that it gave up.
svc_wait() {
    local n=0
    while [ "$n" -lt 30 ]; do
        if svc_active "$1" && svc_logged_since "$1" "$1: ready." "$2"; then
            return 0
        fi
        if svc_logged_since "$1" 'not starting' "$2"; then
            return 1
        fi
        sleep 1
        n=$((n + 1))
    done
    return 1
}
