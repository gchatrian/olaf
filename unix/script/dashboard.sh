#!/bin/bash
# dashboard.sh — the process kept alive by systemd (Linux) or launchd (macOS) for
# Olaf's web dashboard.
#
# Sets the PATH (through common.sh), then replaces itself with the server:
#   bun <folder>/script/dashboard/server.js
# The server reads its address and port from olaf.conf and writes to
# log/dashboard.log. When it cannot start because of the configuration (no
# password, port in use) it logs the reason and exits with 0, and so does this
# script when Bun or the server file is missing: the service is then not relaunched
# in a loop.
# Turned on and off with "olaf dashboard on" and "olaf dashboard off".

set -u
# Never as root: this script lives in a folder the assistant can modify, so under
# sudo its content would run with administrator privileges.
if [ "$(id -u)" -eq 0 ]; then
    echo "Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo." >&2
    exit 1
fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

LOG_FILE="$WORK_DIR/log/dashboard.log"
SERVER_FILE="$WORK_DIR/script/dashboard/server.js"
mkdir -p "$WORK_DIR/log"
trim_log "$LOG_FILE"

if ! have_command bun; then
    write_log "$LOG_FILE" "dashboard: Bun not found, not starting."
    exit 0
fi
if [ ! -f "$SERVER_FILE" ]; then
    write_log "$LOG_FILE" "dashboard: $SERVER_FILE not found (run install.sh again), not starting."
    exit 0
fi

cd "$WORK_DIR" || exit 1
exec bun "$SERVER_FILE"
