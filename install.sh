#!/bin/bash
# install.sh — installs (or updates) Olaf on Linux or macOS.
#
#   ./install.sh [--dir DIR] [--name NAME] [--id ID]
#
# Steps:
#   1. checks the required programs (claude, bun, tmux);
#   2. creates the working folder (default ~/olaf), copies the scripts, the
#      scheduler, the web dashboard, the services and the service templates, and
#      creates from the templates ONLY the files that are missing (CLAUDE.md,
#      olaf.conf, journal/recent.md...): existing files, journal included, are never
#      overwritten;
#   3. registers autostart and the nightly job
#      (Linux: systemd user units; macOS: LaunchAgents);
#   4. creates the command ~/.local/bin/<ID> (normally "olaf").
# It does NOT start Olaf: run "olaf start" after connecting Telegram.
# The web dashboard is copied but stays off until "olaf dashboard on"; if it is
# already on, it is restarted with the new files. The same holds for each of the
# services (the optional additions in services/) and "olaf service on NAME"; their
# data, in the folder services/ of the working folder, is never touched.
# Safe to run again at any time, for example to update the scripts.

set -u

REPO=$(cd "$(dirname "$0")" && pwd -P)
ORIGINAL_PATH=$PATH   # to tell whether ~/.local/bin is already in the user's PATH

for required in unix/script/common.sh scheduler/scheduler.js dashboard/server.js \
        dashboard/public/index.html services/lib/services.js; do
    if [ ! -f "$REPO/$required" ]; then
        echo "Error: $REPO/$required not found. Run install.sh from the repository folder." >&2
        exit 1
    fi
done
# Shared functions (olaf.conf parsing, systemd/launchd control, ...).
# shellcheck source=unix/script/common.sh
. "$REPO/unix/script/common.sh"

usage() {
    cat <<'EOF'
Usage: ./install.sh [options]

  --dir DIR     Olaf's working folder (default: ~/olaf)
  --name NAME   name of the assistant (default: Olaf)
  --id ID       technical name of the services and of the command (default: olaf).
                Advanced option: for running more than one installation.
  --help        show this help

Can be run again to update: your files (rules, settings, journal) are never
overwritten.
EOF
}

# --- Options -----------------------------------------------------------------

dir="$HOME/olaf"
name="Olaf"
id="olaf"
id_given=no

need_value() {
    if [ "$2" -lt 2 ]; then
        echo "Error: option $1 requires a value." >&2
        exit 1
    fi
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --dir)    need_value "$1" "$#"; dir="$2"; shift 2 ;;
        --dir=*)  dir="${1#*=}"; shift ;;
        --name)   need_value "$1" "$#"; name="$2"; shift 2 ;;
        --name=*) name="${1#*=}"; shift ;;
        --id)     need_value "$1" "$#"; id="$2"; id_given=yes; shift 2 ;;
        --id=*)   id="${1#*=}"; id_given=yes; shift ;;
        --help|-h) usage; exit 0 ;;
        *) echo "Error: unknown option: $1" >&2; echo >&2; usage >&2; exit 1 ;;
    esac
done

# --- Preliminary checks ------------------------------------------------------

if [ "$(id -u)" -eq 0 ]; then
    error "do not run the installer as root or with sudo."
    echo "  Olaf is a service of your own user: run ./install.sh without sudo." >&2
    exit 1
fi

case "$PLATFORM" in
    linux) SYSTEM_NAME="Linux" ;;
    macos) SYSTEM_NAME="macOS" ;;
    *) error "unsupported operating system: $(uname -s). On Windows use install.ps1."; exit 1 ;;
esac

newline='
'
case "$name" in
    ''|*"$newline"*) name_ok=no ;;
    *) name_ok=yes ;;
esac
if [ "$name_ok" = no ]; then
    error "the assistant name cannot be empty or contain a line break."
    exit 1
fi

# Absolute path, without a trailing "/".
case "$dir" in
    /*) ;;
    *)  dir="$PWD/$dir" ;;
esac
while [ "${#dir}" -gt 1 ] && [ "${dir%/}" != "$dir" ]; do
    dir="${dir%/}"
done
# No spaces or special characters: the path is written into systemd/launchd files.
if printf '%s' "$dir" | LC_ALL=C grep -q '[^A-Za-z0-9._/@+-]'; then
    error "the path \"$dir\" contains spaces or special characters."
    echo "  Use only unaccented letters, digits, dots, hyphens and \"/\" (option --dir)." >&2
    exit 1
fi
if [ "$dir" = "/" ] || [ "$dir" = "$HOME" ]; then
    error "the working folder must be a dedicated folder (for example $HOME/olaf)."
    exit 1
fi

# Existing installation: ID and NIGHT_TIME come from its olaf.conf.
WORK_DIR="$dir"
CONF_FILE="$WORK_DIR/olaf.conf"
night_time="03:45"
claude_command="claude"
updating=no
if [ -f "$CONF_FILE" ]; then
    updating=yes
    conf_id=$(conf_value ID olaf)
    if [ "$id_given" = yes ] && [ "$id" != "$conf_id" ]; then
        error "this folder is already installed with ID=$conf_id (see $CONF_FILE), not $id."
        echo "  Drop the --id option, or choose another folder." >&2
        exit 1
    fi
    id="$conf_id"
    night_time=$(conf_value NIGHT_TIME 03:45)
    claude_command=$(conf_value CLAUDE_COMMAND claude)
fi

if ! valid_id "$id"; then
    if [ "$updating" = yes ]; then
        error "ID=$id in $CONF_FILE is not valid: use only lowercase letters, digits and hyphens."
    else
        error "invalid ID \"$id\": use only lowercase letters, digits and hyphens."
    fi
    exit 1
fi
if ! valid_time "$night_time"; then
    error "NIGHT_TIME=$night_time in $CONF_FILE is not a valid time (HH:MM format, for example 03:45)."
    exit 1
fi
ID="$id"
NIGHT_TIME="$night_time"   # read by generate (common.sh)

# The command ~/.local/bin/<ID> must not replace a program that is not Olaf's
# (for example with --id claude).
LINK="$HOME/.local/bin/$ID"
if [ -e "$LINK" ] || [ -L "$LINK" ]; then
    case "$(readlink "$LINK" 2>/dev/null)" in
        */script/olaf.sh) ;;
        *)
            error "$LINK already exists and is not an Olaf command."
            echo "  Choose another name with the --id option." >&2
            exit 1
            ;;
    esac
fi
# Nor shadow a command found elsewhere in the PATH: ~/.local/bin comes first, so
# with --id tmux, for example, Olaf's scripts would call themselves instead of tmux.
other_command=$(command -v "$ID" 2>/dev/null)
if [ -n "$other_command" ] && [ "$other_command" != "$LINK" ]; then
    error "a command named \"$ID\" already exists ($other_command): Olaf's command would shadow it."
    echo "  Choose another name with the --id option." >&2
    exit 1
fi

# One ID cannot serve two folders: installing on another folder without --id would
# move services and command to the new (empty) folder, and the existing assistant
# would lose its journal and memory. Checked against the command, the systemd unit
# (ExecStart) and the launchd plist of the existing installation.
real_path() { (cd "$1" 2>/dev/null && pwd -P) || printf '%s\n' "$1"; }
existing_dirs() {
    local target
    target=$(readlink "$LINK" 2>/dev/null)
    case "$target" in
        */script/olaf.sh) echo "${target%/script/olaf.sh}" ;;
    esac
    if [ "$PLATFORM" = linux ] && [ -f "$UNIT_DIR/$ID.service" ]; then
        sed -n 's#^ExecStart=\(.*\)/script/service\.sh$#\1#p' "$UNIT_DIR/$ID.service"
    fi
    if [ "$PLATFORM" = macos ] && [ -f "$(launchd_plist)" ]; then
        sed -n 's#^.*<string>\(.*\)/script/service\.sh</string>.*$#\1#p' "$(launchd_plist)"
    fi
}
for other in $(existing_dirs); do
    if [ "$(real_path "$other")" != "$(real_path "$WORK_DIR")" ]; then
        error "the ID \"$ID\" is already used by the installation in $other."
        echo "  To update that installation: ./install.sh --dir $other" >&2
        echo "  For a second installation choose another name with the --id option." >&2
        exit 1
    fi
done

echo "Installing Olaf ($SYSTEM_NAME)"
echo

# --- 1. Required programs ----------------------------------------------------

echo "Required programs:"
missing=""
check_program() {
    local label="$1" cmd="$2" location
    location=$(command -v "$cmd" 2>/dev/null)
    if [ -n "$location" ]; then
        printf '  [ok]      %-7s %s\n' "$label" "$location"
    else
        printf '  [missing] %s\n' "$label"
        missing="$missing $label"
    fi
}
check_program claude "$claude_command"
check_program bun bun
check_program tmux tmux
echo

if [ -n "$missing" ]; then
    for program in $missing; do
        case "$program" in
            claude) error "Claude Code is missing. Install it (see the installation guide), then run ./install.sh again." ;;
            bun)    error "Bun is missing (required by the Telegram plugin). Install it (see the installation guide), then run ./install.sh again." ;;
            tmux)   error "tmux is missing. Install it (see the installation guide), then run ./install.sh again." ;;
        esac
    done
    echo "No changes were made." >&2
    exit 1
fi

# systemd/launchd must respond before anything is modified.
if ! service_prepare; then
    echo "No changes were made." >&2
    exit 1
fi

# On Linux, a unit with the same name shipped by the system (for example --id dbus)
# would be overridden by ours in ~/.config/systemd/user.
if [ "$PLATFORM" = linux ]; then
    service_units=""
    for manifest in "$REPO"/services/*/service.json; do
        [ -f "$manifest" ] || continue
        service=${manifest%/service.json}
        service_units="$service_units $ID-service-${service##*/}.service"
    done
    for unit in "$ID.service" "$ID-nightly.service" "$ID-nightly.timer" "$ID-dashboard.service" \
            $service_units; do
        if [ ! -f "$UNIT_DIR/$unit" ] && systemctl --user cat "$unit" >/dev/null 2>&1; then
            error "a system service named \"$unit\" already exists: Olaf's unit would override it."
            echo "  Choose another name with the --id option. No changes were made." >&2
            exit 1
        fi
    done
fi

# An installation that is already registered (its command points to this folder)
# keeps the choices made with "olaf autostart off" and "olaf nightly off".
# Linux: the unit is there but disabled. macOS: the plist was removed, and the
# installed templates show that the folder already has the on/off commands.
keep_autostart_off=no
keep_nightly_off=no
registered=$(readlink "$LINK" 2>/dev/null)
registered=${registered%/script/olaf.sh}
if [ "$updating" = yes ] && [ -n "$registered" ] \
        && [ "$(real_path "$registered")" = "$(real_path "$WORK_DIR")" ]; then
    if [ "$PLATFORM" = linux ]; then
        if [ -f "$UNIT_DIR/$ID.service" ] && ! systemd_enabled; then
            keep_autostart_off=yes
        fi
        if [ -f "$UNIT_DIR/$ID-nightly.timer" ] && ! systemd_nightly_enabled; then
            keep_nightly_off=yes
        fi
    elif [ -f "$(template_dir)/session.plist" ]; then
        launchd_installed || keep_autostart_off=yes
        launchd_nightly_enabled || keep_nightly_off=yes
    fi
fi

# --- 2. Working folder -------------------------------------------------------

describe_system() {
    local model="" os=""
    if [ "$PLATFORM" = macos ]; then
        os="$(sw_vers -productName 2>/dev/null) $(sw_vers -productVersion 2>/dev/null)"
        [ "$os" = " " ] && os="macOS"
        echo "$os"
        return
    fi
    # Linux: hardware model (when available, as on a Raspberry Pi) + system name.
    # Never the host name or the user name.
    if [ -r /proc/device-tree/model ]; then
        model=$(tr -d '\000' < /proc/device-tree/model)
    fi
    if [ -r /etc/os-release ]; then
        os=$(grep '^PRETTY_NAME=' /etc/os-release | head -n 1 | cut -d= -f2- | tr -d '"')
    fi
    [ -n "$os" ] || os="Linux"
    if [ -n "$model" ]; then
        echo "$model, $os"
    else
        echo "$os"
    fi
}

# safe_copy SOURCE DEST MODE : copies through a temporary file and a rename, so a
# running script (start.sh in the session) keeps reading the old version instead
# of a file that changes underneath it.
safe_copy() {
    cp "$1" "$2.new" && chmod "$3" "$2.new" && mv -f "$2.new" "$2"
}

# create_if_missing DEST DESCRIPTION : content from standard input; prints the
# outcome. True if the file was created.
create_if_missing() {
    local dest="$1" description="$2"
    if [ -e "$dest" ]; then
        cat > /dev/null
        printf '  [kept]    %s (already exists, not modified)\n' "$description"
        return 1
    fi
    cat > "$dest"
    printf '  [created] %s\n' "$description"
    return 0
}

echo "Working folder: $WORK_DIR"
new_dir=no
[ -d "$WORK_DIR" ] || new_dir=yes
new_schedule=no
[ -d "$WORK_DIR/schedule" ] || new_schedule=yes
if ! mkdir -p "$WORK_DIR/journal/days" "$WORK_DIR/schedule" "$WORK_DIR/script/scheduler" \
        "$WORK_DIR/script/dashboard/public" "$WORK_DIR/script/templates" "$WORK_DIR/log" \
        "$WORK_DIR/.claude/skills"; then
    error "cannot create the folder $WORK_DIR."
    exit 1
fi
# .claude/skills is where a service that is on puts its rules for Olaf: the folder
# exists from the start, so that a running session already watches it.
# The journal is personal: a new folder is accessible to your user only.
# The permissions of an existing folder are left unchanged.
if [ "$new_dir" = yes ]; then
    chmod 700 "$WORK_DIR"
fi

for script in common.sh start.sh service.sh nightly.sh olaf.sh dashboard.sh run-service.sh; do
    if ! safe_copy "$REPO/unix/script/$script" "$WORK_DIR/script/$script" 755; then
        error "cannot copy $script to $WORK_DIR/script/."
        exit 1
    fi
done
echo "  [copied]  script/ (common.sh start.sh service.sh nightly.sh olaf.sh dashboard.sh run-service.sh)"

# The scheduler of the scheduled activities. The dashboard loads one of its files
# (../scheduler/schedule.js): the two folders sit side by side under script/.
scheduler_files=""
for file in "$REPO"/scheduler/*.js; do
    [ -f "$file" ] || continue
    if ! safe_copy "$file" "$WORK_DIR/script/scheduler/$(basename "$file")" 644; then
        error "cannot copy $(basename "$file") to $WORK_DIR/script/scheduler/."
        exit 1
    fi
    scheduler_files="${scheduler_files:+$scheduler_files }$(basename "$file")"
done
echo "  [copied]  script/scheduler/ ($scheduler_files)"

# The web dashboard: the server and the files of its pages.
if ! safe_copy "$REPO/dashboard/server.js" "$WORK_DIR/script/dashboard/server.js" 644; then
    error "cannot copy server.js to $WORK_DIR/script/dashboard/."
    exit 1
fi
for page in "$REPO"/dashboard/public/*; do
    [ -f "$page" ] || continue
    if ! safe_copy "$page" "$WORK_DIR/script/dashboard/public/$(basename "$page")" 644; then
        error "cannot copy $(basename "$page") to $WORK_DIR/script/dashboard/public/."
        exit 1
    fi
done
echo "  [copied]  script/dashboard/ (server.js public/)"

# A service that is on but is no longer part of Olaf is turned off first, while its
# files are still there: the rules it gave to Olaf and its scheduled activities go
# with it. Its data stays.
for service in $(svc_registered); do
    [ -f "$REPO/services/$service/service.json" ] && continue
    if svc_off "$service"; then
        if [ -f "$WORK_DIR/script/services/lib/cli.js" ]; then
            bun "$WORK_DIR/script/services/lib/cli.js" release "$service" >/dev/null 2>&1
        fi
        echo "  [removed] service \"$service\": it is no longer part of Olaf and was turned off"
    fi
done

# The services: the whole folder, their shared library included. The copy is made
# beside the installed one and then takes its place, so that the files a service no
# longer has disappear and a running service never reads a file half written. The
# data of the services is elsewhere (services/ in the working folder) and is not
# touched. The library loads ../../scheduler/schedule.js: the folders sit side by
# side under script/.
copy_services() {
    local target="$WORK_DIR/script/services"
    rm -rf "$target.new" "$target.old" || return 1
    cp -R "$REPO/services" "$target.new" || return 1
    find "$target.new" -name '.DS_Store' -exec rm -f {} + 2>/dev/null
    find "$target.new" -type d -exec chmod 755 {} + || return 1
    find "$target.new" -type f -exec chmod 644 {} + || return 1
    if [ -d "$target" ]; then
        mv "$target" "$target.old" || return 1
    fi
    if ! mv "$target.new" "$target"; then
        # Put the previous copy back rather than leave no services at all.
        [ -d "$target.old" ] && mv "$target.old" "$target"
        return 1
    fi
    rm -rf "$target.old"
    return 0
}
if ! copy_services; then
    error "cannot copy the services to $WORK_DIR/script/services/."
    exit 1
fi
service_names=$(svc_names | tr '\n' ' ')
service_names=${service_names% }
echo "  [copied]  script/services/ (${service_names:-none})"

# The service templates of this system: the olaf command writes the services again
# from these copies ("olaf autostart", "olaf nightly", "olaf dashboard",
# "olaf service").
if [ "$PLATFORM" = linux ]; then
    templates="session.service nightly.service nightly.timer dashboard.service service.service"
    template_source="$REPO/unix/systemd"
else
    templates="session.plist nightly.plist dashboard.plist service.plist"
    template_source="$REPO/unix/launchd"
fi
for template in $templates; do
    if ! safe_copy "$template_source/$template" "$WORK_DIR/script/templates/$template" 644; then
        error "cannot copy $template to $WORK_DIR/script/templates/."
        exit 1
    fi
done
echo "  [copied]  script/templates/ ($templates)"

create_if_missing "$WORK_DIR/script/compaction-prompt.md" "script/compaction-prompt.md" \
    < "$REPO/template/compaction-prompt.md"

OLAF_ID="$ID" awk '/^ID=/ { print "ID=" ENVIRON["OLAF_ID"]; next } { print }' \
    < "$REPO/template/olaf.conf" | create_if_missing "$CONF_FILE" "olaf.conf"

substitute '{{NAME}}' "$name" < "$REPO/template/CLAUDE.md" \
    | substitute '{{SYSTEM}}' "$(describe_system)" \
    | substitute '{{DIR}}' "$WORK_DIR" \
    | create_if_missing "$WORK_DIR/CLAUDE.md" "CLAUDE.md"

create_if_missing "$WORK_DIR/journal/recent.md" "journal/recent.md" < "$REPO/template/recent.md"
if [ "$new_schedule" = yes ]; then
    echo "  [created] schedule/"
fi
# Rules written before the scheduled activities existed do not mention them.
# CLAUDE.md belongs to the user and is never modified: only a note.
if ! grep -q '^# Scheduled activities' "$WORK_DIR/CLAUDE.md" 2>/dev/null; then
    echo "  [note]    CLAUDE.md has no rules for scheduled activities: see the usage guide to add them."
fi
# The same for rules written before the services existed.
if ! grep -q '^# Services' "$WORK_DIR/CLAUDE.md" 2>/dev/null; then
    echo "  [note]    CLAUDE.md has no rules for services: see the usage guide to add them."
fi
echo

# --- 3. Autostart and nightly job --------------------------------------------

# Linux: systemd user units.
install_systemd() {
    mkdir -p "$UNIT_DIR" || return 1
    generate "$REPO/unix/systemd/session.service" "$UNIT_DIR/$ID.service" || return 1
    generate "$REPO/unix/systemd/nightly.service" "$UNIT_DIR/$ID-nightly.service" || return 1
    generate "$REPO/unix/systemd/nightly.timer"   "$UNIT_DIR/$ID-nightly.timer" || return 1
    systemctl --user daemon-reload || return 1
    echo "  [ok]      systemd units in $UNIT_DIR: $ID.service, $ID-nightly.service, $ID-nightly.timer"
    if [ "$keep_autostart_off" = yes ]; then
        echo "  [kept]    autostart is off (enable it with: $ID autostart on)"
    else
        # The session is enabled (it starts at the next boots) but NOT started now.
        systemctl --user enable --quiet "$ID.service" || return 1
    fi
    if [ "$keep_nightly_off" = yes ]; then
        echo "  [kept]    the nightly job is off (enable it with: $ID nightly on)"
    else
        systemctl --user enable --quiet "$ID-nightly.timer" || return 1
        # restart: a changed time takes effect immediately.
        # The stamp file where systemd records the last run (Persistent=true) is first
        # set to "now": the next run is computed from it, and with an old stamp (time
        # just changed, or stamp left by a previous installation) the nightly job would
        # run at once and restart a running session.
        touch "$(systemd_nightly_stamp)" 2>/dev/null
        systemctl --user restart "$ID-nightly.timer" || return 1
    fi

    # Linger: without it, user services start only after a login.
    if ! systemd_linger; then
        loginctl enable-linger "$(id -un)" >/dev/null 2>&1
    fi
    if systemd_linger; then
        echo "  [ok]      start at boot (linger enabled)"
    else
        echo "  [missing] start at boot: to enable it run"
        echo "              sudo loginctl enable-linger $(id -un)"
        echo "            (without it, Olaf starts only after you log in)"
    fi
}

# macOS: LaunchAgents. Only the nightly job is loaded here; the session is loaded
# by "olaf start".
install_launchd() {
    local agents=""
    mkdir -p "$AGENTS_DIR" || return 1
    if [ "$keep_autostart_off" = no ]; then
        launchd_generate "$REPO/unix/launchd/session.plist" "$(launchd_plist)" || return 1
        agents="local.$ID.plist"
    fi
    if [ "$keep_nightly_off" = no ]; then
        launchd_generate "$REPO/unix/launchd/nightly.plist" "$(launchd_nightly_plist)" || return 1
        agents="${agents:+$agents, }local.$ID.nightly.plist"
    fi
    if [ -n "$agents" ]; then
        echo "  [ok]      LaunchAgents in $AGENTS_DIR: $agents"
    fi
    if [ "$keep_autostart_off" = yes ]; then
        echo "  [kept]    autostart is off (enable it with: $ID autostart on)"
    fi
    if [ "$keep_nightly_off" = yes ]; then
        echo "  [kept]    the nightly job is off (enable it with: $ID nightly on)"
    else
        launchd_load "$(launchd_nightly_plist)" "$(launchd_nightly_label)" || return 1
        echo "  [ok]      nightly job loaded in launchd"
    fi
    if [ "$keep_autostart_off" = no ]; then
        echo "  [note]    Olaf now starts automatically at every login."
    fi
}

echo "Autostart and nightly job (every day at $night_time):"
if [ "$PLATFORM" = linux ]; then
    install_systemd
    result=$?
else
    install_launchd
    result=$?
fi
if [ "$result" -ne 0 ]; then
    error "service registration failed (see the messages above)."
    exit 1
fi
already_running=no
if service_active; then
    already_running=yes
fi

# The dashboard is registered only by "olaf dashboard on". If it is on, its service
# is written again and restarted, so that it runs the files just copied.
if dashboard_enabled; then
    restarted_at=$(now)
    if dashboard_service_on && dashboard_wait "$restarted_at"; then
        echo "  [ok]      dashboard restarted with the new files"
    else
        echo "  [missing] the dashboard did not restart: run"
        echo "              $ID dashboard restart"
    fi
fi

# A service is registered only by "olaf service on". Each one that is on is
# prepared again (a new version may bring new settings, rules for Olaf or scheduled
# activities) and restarted, so that it runs the files just copied.
for service in $(svc_registered); do
    if ! svc_installed "$service" || ! svc_enabled "$service"; then
        continue
    fi
    restarted_at=$(svc_start_time "$service")
    if notes=$(bun "$WORK_DIR/script/services/lib/cli.js" prepare "$service") \
            && svc_on "$service" && svc_wait "$service" "$restarted_at"; then
        echo "  [ok]      service \"$service\" restarted with the new files"
    else
        echo "  [missing] the service \"$service\" did not restart: run"
        echo "              $ID service restart $service"
    fi
    if [ -n "$notes" ]; then
        printf '%s\n' "$notes" | sed 's/^/  [note]    /'
    fi
done
echo

# --- 4. The olaf command -----------------------------------------------------

mkdir -p "$HOME/.local/bin"
if ! ln -sfn "$WORK_DIR/script/olaf.sh" "$LINK"; then
    error "cannot create the command $LINK."
    exit 1
fi
echo "Command: $ID  ($LINK)"
case ":$ORIGINAL_PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *)
        echo "  [note]    $HOME/.local/bin is not in the PATH of this terminal."
        echo "            To use the \"$ID\" command, add it to the shell startup file:"
        if [ "$PLATFORM" = macos ]; then
            echo "              echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc"
        else
            echo "              echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.bashrc"
        fi
        echo "            then open a new terminal. Until then, use: $LINK"
        ;;
esac
echo

# --- 5. Summary --------------------------------------------------------------

if [ "$updating" = yes ]; then
    echo "Update complete."
else
    echo "Installation complete. Olaf is NOT running yet."
fi
if [ "$already_running" = yes ]; then
    echo
    echo "Olaf is still running the previous scripts. To load the new ones run"
    if [ "$PLATFORM" = macos ]; then
        # On macOS only a stop and start makes launchd read the updated plist.
        echo "  $ID stop"
        echo "  $ID start"
    else
        echo "  $ID restart"
    fi
fi
echo
echo "Next steps:"
echo "  1. Enable the Telegram plugin in the working folder:"
echo "       cd $WORK_DIR"
echo "       claude plugin install $TELEGRAM_PLUGIN --scope project"
echo "  2. Connect the bot: run \"claude\" in that folder, enter"
echo "       /telegram:configure <token>"
echo "     then /exit"
echo "  3. Start Olaf and pair it with your Telegram account:"
echo "       $ID start"
echo "       $ID show"
