#!/bin/bash
# olaf.sh — the "olaf" command (installed as the symlink ~/.local/bin/<ID>).
#
#   olaf status | start | stop | restart | show | compact | log | help
#   olaf autostart on|off
#   olaf nightly on|off
#   olaf schedule [list|show|add|on|off|run|remove|help]
#   olaf send TEXT...        (or "olaf send -": the text comes from standard input)
#   olaf dashboard [status|on|off|restart|password]
#   olaf service [list|status|on|off|restart|settings|set|log|help]
#   olaf NAME ...            (the command of the service NAME, when it has one)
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
SCHEDULE_LOG="$WORK_DIR/log/schedule.log"
DASHBOARD_LOG="$WORK_DIR/log/dashboard.log"
STARTED_FILE="$WORK_DIR/log/claude.started"
TOKEN_FILE="$HOME/.claude/channels/telegram/.env"
SERVER_FILE="$WORK_DIR/script/dashboard/server.js"
AUTH_FILE="$WORK_DIR/dashboard.auth"
SCHEDULE_CLI="$WORK_DIR/script/scheduler/cli.js"
SERVICES_CLI="$WORK_DIR/script/services/lib/cli.js"
SEND_LOCK="$WORK_DIR/log/send.lock"
# "olaf send" types into the session only when Claude has been running for at
# least this many seconds: before that it may not be reading its input yet.
SEND_READY=${OLAF_TEST_SEND_READY:-20}
# Claude Code shows a pasted block of more than 800 characters as a "[Pasted text]"
# placeholder and hands it to the model as pasted material, not as words typed by
# the user. A longer message is therefore pasted in pieces of at most this many
# bytes, a short pause apart: Claude Code shows them as one typed line.
SEND_PIECE=600
SEND_PIECE_PAUSE=0.2

if ! load_conf; then
    exit 1
fi

# --- Help --------------------------------------------------------------------

usage() {
    local when="the next reboot" boot="boot"
    if [ "$PLATFORM" = macos ]; then
        when="the next login"
        boot="login"
    fi
    cat <<EOF
Usage: $ID COMMAND

  status              show whether Olaf is running, and its configuration state
  start               start Olaf and enable autostart
  stop                stop Olaf until "$ID start" or $when
  restart             stop and start Olaf (required after editing olaf.conf)
  show                attach to Olaf's session
  compact             run the nightly job now (compact memory and restart)
  log                 show the last lines of the logs
  autostart on|off    enable or disable the start of Olaf at $boot
  nightly on|off      enable or disable the scheduled nightly job
                      ("on" also applies a new NIGHT_TIME)
  schedule            list the scheduled activities ("$ID schedule help" for the other commands)
  send TEXT           type a message into Olaf's session
  dashboard           show the state of the web dashboard
  dashboard on|off    start and enable the web dashboard, or stop and disable it
  dashboard restart   restart the web dashboard
  dashboard password  set the password of the web dashboard
  service             list the services ("$ID service help" for the other commands)
  help                show this list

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
    # "start" also enables autostart. On macOS that means writing the session
    # plist again if "autostart off" removed it.
    if [ "$PLATFORM" = macos ] && ! launchd_installed; then
        launchd_autostart_on || return 1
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
    if ! autostart_enabled; then
        echo "Olaf is stopped. It starts again with \"$ID start\" (autostart is off)."
    elif [ "$PLATFORM" = macos ]; then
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
    for f in "$SERVICE_LOG" "$NIGHTLY_LOG" "$SCHEDULE_LOG" "$DASHBOARD_LOG"; do
        # The schedule and dashboard logs are shown only once they have content.
        if [ "$f" != "$SERVICE_LOG" ] && [ "$f" != "$NIGHTLY_LOG" ] && [ ! -s "$f" ]; then
            continue
        fi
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

# login_lines : prints the "Login method" and "Sign-in ends" lines of
# "claude auth status" (never email or organization). Empty if not detected.
login_lines() {
    local tmp
    tmp=$(mktemp "${TMPDIR:-/tmp}/olaf-status.XXXXXX") || return
    run_with_limit 15 /dev/null "$tmp" "$CLAUDE_COMMAND" auth status --text
    grep -E '^[[:space:]]*(Login method|Sign-in ends):' "$tmp" | sed 's/^[[:space:]]*//'
    rm -f "$tmp"
}

login_status() {
    local lines
    if ! have_command "$CLAUDE_COMMAND"; then
        row "Claude login:" "Claude Code not found (command \"$CLAUDE_COMMAND\")"
        return
    fi
    lines=$(login_lines)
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

# nightly_last : start time of the last nightly job (empty if it never ran).
nightly_last() {
    grep 'Nightly job started' "$NIGHTLY_LOG" 2>/dev/null | tail -n 1 | cut -c1-19
}

# nightly_errors : number of ERROR lines of the last run (after the last "started" line).
nightly_errors() {
    awk '/Nightly job started/ { n = 0 } /^[0-9-]+ [0-9:]+  ERROR/ { n++ } END { print n + 0 }' "$NIGHTLY_LOG" 2>/dev/null \
        || echo 0
}

# nightly_next : when the nightly job runs next, as text. Assumes the job is on.
nightly_next() {
    if [ "$PLATFORM" = linux ]; then
        systemd_next_nightly
    elif launchd_nightly_installed; then
        echo "every day at $NIGHT_TIME (if the Mac is on)"
    else
        echo "not scheduled (run: $ID nightly on)"
    fi
}

nightly_status() {
    local last
    last=$(nightly_last)
    if [ -z "$last" ]; then
        row "Last nightly job:" "never run"
    elif [ "$(nightly_errors)" -gt 0 ]; then
        row "Last nightly job:" "$last (with errors: see \"$ID log\")"
    else
        row "Last nightly job:" "$last"
    fi
    if nightly_enabled; then
        row "Next nightly job:" "$(nightly_next)"
    else
        row "Next nightly job:" "disabled (enable with: $ID nightly on)"
    fi
}

# claude_started : prints "EPOCH DATE TIME" of the running Claude, from
# log/claude.started; nothing if the file is missing or not valid.
# Digits only: the epoch is used in $((...)), where arbitrary text could execute
# commands (the file is in log/, writable by the assistant).
claude_started() {
    local start="" when=""
    [ -f "$STARTED_FILE" ] && read -r start when < "$STARTED_FILE"
    case "$start" in
        ''|*[!0123456789]*) return 0 ;;
    esac
    echo "$start $when"
}

# --- Dashboard: addresses ----------------------------------------------------

# dashboard_scope : local (this computer only), all (every interface) or one.
dashboard_scope() {
    case "$DASHBOARD_ADDRESS" in
        0.0.0.0|::)  echo all ;;
        127.*|::1)   echo local ;;
        *)           echo one ;;
    esac
}

# url_of HOST : http URL of the dashboard on HOST (IPv6 addresses in brackets).
url_of() {
    case "$1" in
        *:*) echo "http://[$1]:$DASHBOARD_PORT" ;;
        *)   echo "http://$1:$DASHBOARD_PORT" ;;
    esac
}

# dashboard_url : the address to open. Listening on every interface, the address
# depends on where the browser is: a placeholder is printed.
dashboard_url() {
    if [ "$(dashboard_scope)" = all ]; then
        echo "http://<address of this computer>:$DASHBOARD_PORT"
    else
        url_of "$DASHBOARD_ADDRESS"
    fi
}

cmd_status() {
    local state start when current minutes started service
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
        started=$(claude_started)
        if [ -n "$started" ]; then
            start=${started%% *}
            when=${started#* }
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
            row "Autostart:" "disabled (enable with: $ID autostart on)"
        fi
    elif [ "$PLATFORM" = macos ]; then
        if launchd_installed; then
            row "Autostart:" "enabled (starts at login)"
        else
            row "Autostart:" "disabled (enable with: $ID autostart on)"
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

    if ! dashboard_enabled; then
        row "Dashboard:" "off"
    elif dashboard_running; then
        row "Dashboard:" "on - $(dashboard_url)"
    else
        row "Dashboard:" "on, but not running (see log/dashboard.log)"
    fi

    # One row for every service that is on.
    for service in $(svc_names); do
        if svc_enabled "$service"; then
            if svc_active "$service"; then
                row "Service $service:" "on, running"
            else
                row "Service $service:" "on, but not running (see log/service-$service.log)"
            fi
        fi
    done
}

# cmd_status_machine [login] : the state as "key=value" lines, read by the
# dashboard. Nothing else goes to standard output. Claude Code is run only with
# "login" (it takes a few seconds).
cmd_status_machine() {
    local service=unknown session=absent started="" autostart=off nightly=off
    local last errors=0 next="" token=missing plugin=missing dashboard=off lines
    if service_prepare >/dev/null 2>&1; then
        case "$(service_state)" in
            active)       service=running ;;
            inactive)     service=stopped ;;
            failed)       service=failed ;;
            deactivating) service=stopping ;;
            # "loaded but not running": on macOS, between two launches.
            activating|reloading|"loaded but not running") service=starting ;;
        esac
        if autostart_enabled; then
            autostart=on
            if [ "$PLATFORM" = linux ] && ! systemd_linger; then
                autostart=login
            fi
        fi
        if nightly_enabled; then
            nightly=on
            next=$(nightly_next)
        fi
        dashboard_enabled && dashboard=on
    fi
    if session_exists; then
        session=present
        started=$(claude_started)
        started=${started%% *}
    fi
    last=$(nightly_last)
    [ -n "$last" ] && errors=$(nightly_errors)
    [ -f "$TOKEN_FILE" ] && token=configured
    plugin_enabled && plugin=enabled

    echo "version=1"
    echo "id=$ID"
    echo "dir=$WORK_DIR"
    echo "platform=$PLATFORM"
    echo "service=$service"
    echo "session=$session"
    echo "claude_started=$started"
    echo "autostart=$autostart"
    echo "nightly=$nightly"
    echo "nightly_last=$last"
    echo "nightly_errors=$errors"
    echo "nightly_next=$next"
    echo "telegram_token=$token"
    echo "telegram_plugin=$plugin"
    echo "dashboard=$dashboard"
    if [ "${1:-}" = login ]; then
        lines=""
        have_command "$CLAUDE_COMMAND" && lines=$(login_lines)
        echo "claude_login=$(printf '%s\n' "$lines" | sed -n 's/^Login method:[[:space:]]*//p' | head -n 1)"
        echo "claude_login_ends=$(printf '%s\n' "$lines" | sed -n 's/^Sign-in ends:[[:space:]]*//p' | head -n 1)"
    fi
    return 0
}

# --- Autostart and nightly job: on/off ---------------------------------------

# on_or_off COMMAND VALUE : checks the argument of an on/off command.
on_or_off() {
    case "$2" in
        on|off) return 0 ;;
    esac
    error "use: $ID $1 on  or  $ID $1 off"
    return 1
}

cmd_autostart() {
    local when="boot"
    [ "$PLATFORM" = macos ] && when="login"
    on_or_off autostart "${1:-}" || return 1
    service_prepare || return 1
    if [ "$1" = on ]; then
        if ! autostart_on; then
            error "could not enable autostart."
            return 1
        fi
        echo "Autostart enabled: Olaf starts at the next $when."
        if [ "$PLATFORM" = linux ] && ! systemd_linger; then
            warn "without one more step Olaf starts only after you log in. To start at boot run:"
            echo "  sudo loginctl enable-linger $(id -un)" >&2
        fi
    else
        if ! autostart_off; then
            error "could not disable autostart."
            return 1
        fi
        echo "Autostart disabled: Olaf will not start at the next $when."
    fi
}

cmd_nightly() {
    on_or_off nightly "${1:-}" || return 1
    service_prepare || return 1
    if [ "$1" = on ]; then
        if ! nightly_on; then
            error "could not enable the nightly job."
            return 1
        fi
        echo "Nightly job enabled: every day at $NIGHT_TIME."
    else
        if ! nightly_off; then
            error "could not disable the nightly job."
            return 1
        fi
        echo "Nightly job disabled. Run it by hand with: $ID compact"
    fi
}

# --- Messages typed into the session -----------------------------------------

# count_bytes : number of bytes on standard input.
count_bytes() { echo $(( $(LC_ALL=C wc -c) + 0 )); }

# Only one message at a time is typed into the session. The lock is a folder
# (mkdir is atomic) that holds the process ID of its owner. A lock left behind
# is removed: its owner no longer exists, or it is more than a minute old.
send_lock() {
    local n=0 owner
    mkdir -p "$WORK_DIR/log"
    while ! mkdir "$SEND_LOCK" 2>/dev/null; do
        owner=$(cat "$SEND_LOCK/pid" 2>/dev/null)
        case "$owner" in
            *[!0123456789]*) owner="" ;;
        esac
        if { [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; } \
                || [ -n "$(find "$SEND_LOCK" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then
            rm -f "$SEND_LOCK/pid"
            rmdir "$SEND_LOCK" 2>/dev/null
            mkdir "$SEND_LOCK" 2>/dev/null && break
        fi
        if [ "$n" -ge 20 ]; then
            return 1
        fi
        sleep 1
        n=$((n + 1))
    done
    echo "$$" > "$SEND_LOCK/pid"
    return 0
}
# Releases the lock only if this process owns it.
send_unlock() {
    [ "$(cat "$SEND_LOCK/pid" 2>/dev/null)" = "$$" ] || return 0
    rm -f "$SEND_LOCK/pid"
    rmdir "$SEND_LOCK" 2>/dev/null
}

# send_paste TEXT : types TEXT into the session as one bracketed paste.
send_paste() {
    local buffer="olaf-send-$$"
    if ! printf '%s' "$1" | tmux -L "$ID" load-buffer -b "$buffer" - \
            || ! tmux -L "$ID" paste-buffer -p -d -b "$buffer" -t "$ID"; then
        tmux -L "$ID" delete-buffer -b "$buffer" 2>/dev/null
        return 1
    fi
    return 0
}

# send_text TEXT : types TEXT into the session, in pieces of at most SEND_PIECE
# bytes. The body runs in a subshell with the C locale, where lengths and
# positions are counted in bytes whatever the locale of the caller; the change of
# locale ends with the subshell.
send_text() (
    LC_ALL=C
    rest=$1
    while [ "${#rest}" -gt "$SEND_PIECE" ]; do
        n=$SEND_PIECE
        # Prefer a cut with no space on either side: a program that trims what is
        # pasted would otherwise join two words. Not further back than 100 bytes.
        while [ "$n" -gt $((SEND_PIECE - 100)) ]; do
            case "${rest:$((n - 1)):2}" in
                ' '?|?' ') n=$((n - 1)) ;;
                *) break ;;
            esac
        done
        # Never cut inside a UTF-8 character: step back while the byte after the
        # cut is a continuation byte (10xxxxxx), which tr deletes.
        while [ "$n" -gt 1 ] \
                && [ -z "$(printf '%s' "${rest:$n:1}" | LC_ALL=C tr -d '\200-\277')" ]; do
            n=$((n - 1))
        done
        send_paste "${rest:0:$n}" || exit 1
        rest=${rest:$n}
        sleep "$SEND_PIECE_PAUSE"
    done
    send_paste "$rest"
)

# cmd_send TEXT... : types one message into the running session and submits it.
# With the single argument "-" the text is read from standard input and one final
# line break is removed: a program can then pass any text without quoting it for
# a command line (the scheduler does).
# Exit codes: 0 delivered; 3 the session is not ready (nothing is typed, the
# caller may retry later); 1 any other error.
#
# The text travels as a tmux bracketed paste: the program in the session takes it
# in as pasted text, all at once, and not as keys pressed one after the other.
# Control characters are refused, the escape character among them: the text
# cannot end the paste early and continue as key presses.
cmd_send() {
    local text bytes plain chars started
    if [ "$#" -eq 1 ] && [ "$1" = "-" ]; then
        # A command substitution drops the NUL bytes and every final line break.
        # Here a NUL becomes another control character, refused below like all the
        # others, and the added "x" keeps the line breaks, so that one is removed
        # and a second one is found by the check.
        text=$(LC_ALL=C tr '\000' '\001'; printf x)
        text=${text%x}
        case "$text" in
            *$'\r\n') text=${text%$'\r\n'} ;;
            *$'\n')   text=${text%$'\n'} ;;
        esac
    else
        text="$*"
    fi
    if [ -z "$text" ]; then
        error "no message given. Use: $ID send TEXT"
        return 1
    fi
    # Counted on bytes (LC_ALL=C), so that the result does not depend on the
    # locale of the caller: "plain" drops the ASCII control characters, "chars"
    # drops the continuation bytes of UTF-8 and so counts the characters.
    bytes=$(printf '%s' "$text" | count_bytes)
    plain=$(printf '%s' "$text" | LC_ALL=C tr -d '\000-\037\177' | count_bytes)
    chars=$(printf '%s' "$text" | LC_ALL=C tr -d '\200-\277' | count_bytes)
    # The second test finds the control characters U+0080-U+009F (bytes C2 80-9F).
    if [ "$bytes" -ne "$plain" ] \
            || printf '%s' "$text" | LC_ALL=C grep -q "$(printf '\302[\200-\237]')"; then
        error "the message must be a single line without control characters."
        return 1
    fi
    if [ "$chars" -gt 5000 ]; then
        error "the message is $chars characters long: the limit is 5000."
        return 1
    fi

    if ! have_command tmux; then
        error "tmux not found."
        return 1
    fi
    # Ready: the session exists, Claude is running and has had time to start.
    started=""
    session_exists && started=$(claude_started)
    if [ -z "$started" ] || [ $(( $(date +%s) - 10#${started%% *} )) -lt "$SEND_READY" ]; then
        echo "Olaf is not ready to receive messages (it is not running, or it has just started)." >&2
        return 3
    fi

    if ! send_lock; then
        error "another message is being typed into the session: retry in a moment."
        return 1
    fi
    trap send_unlock EXIT
    # In copy mode (someone attached and scrolled back) the Enter key would go to
    # tmux instead of the program: leave the mode first.
    if [ "$(tmux -L "$ID" display-message -p -t "$ID" '#{pane_in_mode}' 2>/dev/null)" = 1 ]; then
        tmux -L "$ID" send-keys -t "$ID" -X cancel 2>/dev/null
    fi
    if ! send_text "$text"; then
        error "tmux could not type the message into the session."
        return 1
    fi
    # The program needs a moment to take in the pasted text before the Enter key.
    sleep 1
    # A message that ends with a word starting with "@" can leave the program's list
    # of file suggestions open, and Enter would then choose a suggestion instead of
    # submitting the message: a typed space closes the list first.
    case "${text##* }" in
        @*)
            tmux -L "$ID" send-keys -t "$ID" -l ' ' 2>/dev/null
            sleep "$SEND_PIECE_PAUSE"
            ;;
    esac
    if ! tmux -L "$ID" send-keys -t "$ID" Enter; then
        error "the message was typed but tmux could not submit it."
        return 1
    fi
    send_unlock
    echo "Message delivered to Olaf's session."
}

# --- Scheduled activities ----------------------------------------------------

# The command itself is script/scheduler/cli.js: the arguments are passed on as
# they are and its exit code is kept.
cmd_schedule() {
    if ! have_command bun; then
        error "Bun not found (required by the scheduled activities). Install it (see the installation guide) and retry."
        return 1
    fi
    if [ ! -f "$SCHEDULE_CLI" ]; then
        error "$SCHEDULE_CLI not found: run install.sh again."
        return 1
    fi
    bun "$SCHEDULE_CLI" "$@"
}

# --- Dashboard ---------------------------------------------------------------

# Prints the "running" message with the address to open.
dashboard_announce() {
    echo "The dashboard is running: $(dashboard_url)"
    if [ "$(dashboard_scope)" = all ]; then
        echo "  This computer:  $(url_of 127.0.0.1)"
    fi
}

# dashboard_outcome TIME : waits for a dashboard started at TIME and reports.
dashboard_outcome() {
    if dashboard_wait "$1"; then
        dashboard_announce
        return 0
    fi
    error "the dashboard did not start. Last lines of log/dashboard.log:"
    tail -n 10 "$DASHBOARD_LOG" >&2 2>/dev/null
    return 1
}

# What the dashboard needs before it can be started.
dashboard_checks() {
    if ! have_command bun; then
        error "Bun not found (required by the dashboard). Install it (see the installation guide) and retry."
        return 1
    fi
    if [ ! -f "$SERVER_FILE" ]; then
        error "$SERVER_FILE not found: run install.sh again."
        return 1
    fi
    return 0
}

# Starts (or restarts) the dashboard service and reports the outcome.
# One second passes between the stop of a running dashboard and the start time
# used to recognise the new "listening on" line in the log.
dashboard_launch() {
    local since
    if dashboard_active; then
        if ! dashboard_service_off; then
            error "could not stop the dashboard."
            return 1
        fi
        sleep 1
    fi
    since=$(now)
    if ! dashboard_service_on; then
        error "could not start the dashboard service."
        return 1
    fi
    dashboard_outcome "$since"
}

cmd_dashboard_status() {
    echo "Dashboard \"$ID\" - folder $WORK_DIR"
    if ! service_prepare >/dev/null 2>&1; then
        row "State:" "unknown (systemd/launchd not reachable)"
    elif ! dashboard_enabled; then
        row "State:" "off"
    elif dashboard_running; then
        row "State:" "on, running"
    else
        row "State:" "on, but not running (see log/dashboard.log)"
    fi
    row "Address:" "$(dashboard_url)"
    case "$(dashboard_scope)" in
        local) row "Reachable from:" "this computer only" ;;
        all)   row "Reachable from:" "every network this computer is connected to" ;;
        *)     row "Reachable from:" "the address $DASHBOARD_ADDRESS only" ;;
    esac
    if [ -s "$AUTH_FILE" ]; then
        row "Password:" "set"
    else
        row "Password:" "not set (run: $ID dashboard password)"
    fi
}

cmd_dashboard_on() {
    service_prepare || return 1
    dashboard_checks || return 1
    if [ ! -s "$AUTH_FILE" ]; then
        error "no dashboard password is set. Run: $ID dashboard password"
        return 1
    fi
    if dashboard_enabled && dashboard_running; then
        dashboard_announce
        return 0
    fi
    echo "Starting the dashboard..."
    dashboard_launch
}

cmd_dashboard_off() {
    service_prepare || return 1
    if ! dashboard_service_off; then
        error "the dashboard was not turned off."
        return 1
    fi
    echo "The dashboard is off."
}

cmd_dashboard_restart() {
    service_prepare || return 1
    if ! dashboard_enabled; then
        error "the dashboard is off. Turn it on with: $ID dashboard on"
        return 1
    fi
    dashboard_checks || return 1
    echo "Restarting the dashboard..."
    dashboard_launch
}

# The password never appears on the command line: it reaches the server, which
# stores only a hash, through standard input.
cmd_dashboard_password() {
    local first second
    dashboard_checks || return 1
    if [ -t 0 ]; then
        IFS= read -r -s -p "New dashboard password (at least 10 characters): " first
        echo >&2
        IFS= read -r -s -p "Repeat the password: " second
        echo >&2
        if [ "$first" != "$second" ]; then
            error "the two passwords are different. Nothing was changed."
            return 1
        fi
    else
        # Not a terminal (a pipe): one line, no confirmation.
        IFS= read -r first
    fi
    if ! printf '%s\n' "$first" | bun "$SERVER_FILE" --set-password; then
        return 1
    fi
    # A running dashboard keeps the old password until it is restarted; the
    # restart also signs out every open browser session.
    if service_prepare >/dev/null 2>&1 && dashboard_enabled; then
        echo "Restarting the dashboard..."
        dashboard_launch
    fi
}

cmd_dashboard() {
    case "${1:-status}" in
        status)   cmd_dashboard_status ;;
        on)       cmd_dashboard_on ;;
        off)      cmd_dashboard_off ;;
        restart)  cmd_dashboard_restart ;;
        password) cmd_dashboard_password ;;
        *)
            error "use: $ID dashboard [status|on|off|restart|password]"
            return 1
            ;;
    esac
}

# --- Services ----------------------------------------------------------------
# The optional additions under script/services/. What touches systemd or launchd is
# here and in common.sh (svc_*); the rest is in script/services/lib/cli.js.

# What every command on a service needs.
svc_checks() {
    if ! have_command bun; then
        error "Bun not found (required by the services). Install it (see the installation guide) and retry."
        return 1
    fi
    if [ ! -f "$SERVICES_CLI" ]; then
        error "$SERVICES_CLI not found: run install.sh again."
        return 1
    fi
    return 0
}

# svc_cli ARGS... : runs the part of "olaf service" written in JavaScript.
svc_cli() {
    svc_checks || return 1
    bun "$SERVICES_CLI" "$@"
}

# svc_known NAME : true if NAME is an installed service; otherwise says so.
svc_known() {
    if svc_installed "$1"; then
        return 0
    fi
    error "there is no service \"$1\". List the services with: $ID service"
    return 1
}

# svc_state NAME : prints "on" or "off" (the registration exists and is enabled),
# then "running" or "stopped" (the registration is active).
svc_state() {
    if ! svc_enabled "$1"; then
        echo "off stopped"
    elif svc_active "$1"; then
        echo "on running"
    else
        echo "on stopped"
    fi
}

# svc_state_from_files NAME : the same, when systemd/launchd cannot be reached, from
# the files the service keeps: the "enabled" marker, and run.json, which a live
# process rewrites every 15 seconds.
svc_state_from_files() {
    local folder="$WORK_DIR/services/$1"
    if [ ! -f "$folder/enabled" ]; then
        echo "off stopped"
    elif [ -n "$(find "$folder/run.json" -mmin -1 2>/dev/null)" ]; then
        echo "on running"
    else
        echo "on stopped"
    fi
}

# svc_launch NAME : (re)starts the service, waits for it to be ready and reports a
# failure with the last lines of its log.
svc_launch() {
    local since
    since=$(svc_start_time "$1")
    if ! svc_on "$1"; then
        error "could not start the service \"$1\"."
        # Not registered: what "prepare" added for Olaf is taken away again, so that
        # the service is off in every respect.
        if ! svc_enabled "$1"; then
            svc_cli release "$1" >/dev/null 2>&1
        fi
        return 1
    fi
    if svc_wait "$1" "$since"; then
        return 0
    fi
    error "the service \"$1\" did not start. Last lines of log/service-$1.log:"
    tail -n 10 "$WORK_DIR/log/service-$1.log" >&2 2>/dev/null
    return 1
}

# cmd_service_list [--machine] : with --machine, one line per installed service
# ("NAME on|off running|stopped") and nothing else, for the dashboard.
cmd_service_list() {
    local name state states="" reachable=no
    if service_prepare >/dev/null 2>&1; then
        reachable=yes
    fi
    for name in $(svc_names); do
        if [ "$reachable" = yes ]; then
            state=$(svc_state "$name")
        else
            state=$(svc_state_from_files "$name")
        fi
        if [ "${1:-}" = --machine ]; then
            echo "$name $state"
        else
            states="${states:+$states,}$name:${state% *}:${state#* }"
        fi
    done
    if [ "${1:-}" = --machine ]; then
        return 0
    fi
    svc_cli list "$states"
}

cmd_service_status() {
    local state
    svc_known "$1" || return 1
    if service_prepare >/dev/null 2>&1; then
        state=$(svc_state "$1")
    else
        state=$(svc_state_from_files "$1")
    fi
    svc_cli status "$1" "${state% *}" "${state#* }"
}

cmd_service_on() {
    service_prepare || return 1
    svc_checks || return 1
    svc_known "$1" || return 1
    if svc_enabled "$1" && svc_active "$1"; then
        echo "The service \"$1\" is already on."
        return 0
    fi
    svc_cli prepare "$1" || return 1
    svc_launch "$1" || return 1
    echo "The service \"$1\" is on."
}

# A service whose folder is gone (removed by an update) can still be turned off.
cmd_service_off() {
    local code=0
    service_prepare || return 1
    if ! svc_installed "$1" && ! svc_enabled "$1"; then
        svc_known "$1"
        return 1
    fi
    if ! svc_off "$1"; then
        error "the service \"$1\" was not turned off."
        return 1
    fi
    # What "on" added for Olaf is taken away: the skill, the scheduled activities.
    svc_cli release "$1" || code=1
    echo "The service \"$1\" is off."
    return "$code"
}

cmd_service_restart() {
    service_prepare || return 1
    svc_checks || return 1
    svc_known "$1" || return 1
    if ! svc_enabled "$1"; then
        error "the service \"$1\" is off. Turn it on with: $ID service on $1"
        return 1
    fi
    svc_cli prepare "$1" || return 1
    svc_launch "$1" || return 1
    echo "The service \"$1\" was restarted."
}

# cmd_service COMMAND [NAME] [ARGS...]
cmd_service() {
    local command="${1:-list}" name="${2:-}"
    case "$command" in
        status|on|off|restart)
            # The name becomes part of the name of a unit and of a path.
            if ! valid_service_name "$name"; then
                if [ -z "$name" ]; then
                    error "use: $ID service $command NAME"
                else
                    error "there is no service \"$name\". List the services with: $ID service"
                fi
                return 1
            fi
            ;;
    esac
    case "$command" in
        list)
            case "$name" in
                ''|--machine) cmd_service_list "$name" ;;
                *)
                    error "unknown option for service list: $name"
                    return 1
                    ;;
            esac
            ;;
        status)  cmd_service_status "$name" ;;
        on)      cmd_service_on "$name" ;;
        off)     cmd_service_off "$name" ;;
        restart) cmd_service_restart "$name" ;;
        settings|set|log|help|-h|--help)
            svc_cli "$@"
            ;;
        *)
            error "use: $ID service [list|status|on|off|restart|settings|set|log|help]"
            return 1
            ;;
    esac
}

# --- Dispatch ----------------------------------------------------------------

case "${1:-help}" in
    status)
        case "${2:-}" in
            '')              cmd_status ;;
            --machine)       cmd_status_machine ;;
            --machine-login) cmd_status_machine login ;;
            *)
                error "unknown option for status: $2"
                exit 1
                ;;
        esac
        ;;
    start)     cmd_start ;;
    stop)      cmd_stop ;;
    restart)   cmd_restart ;;
    show)      cmd_show ;;
    compact)   cmd_compact ;;
    log)       cmd_log ;;
    autostart) cmd_autostart "${2:-}" ;;
    nightly)   cmd_nightly "${2:-}" ;;
    schedule)  shift; cmd_schedule "$@" ;;
    send)      shift; cmd_send "$@" ;;
    dashboard) cmd_dashboard "${2:-}" ;;
    service)   shift; cmd_service "$@" ;;
    help|-h|--help) usage ;;
    *)
        # The name of an installed service: the rest goes to its own command.
        if svc_installed "$1"; then
            name="$1"
            shift
            svc_cli run "$name" "$@"
            exit $?
        fi
        echo "Unknown command: $1" >&2
        echo >&2
        usage
        exit 1
        ;;
esac
