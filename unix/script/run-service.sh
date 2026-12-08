#!/bin/bash
# run-service.sh — the process kept alive by systemd (Linux) or launchd (macOS) for
# one of Olaf's services (the optional additions under script/services/).
#
#   run-service.sh NAME
#
# Sets the PATH (through common.sh), then replaces itself with the process of the
# service:
#   bun <folder>/script/services/lib/run.js NAME
# The service reads its settings from services/NAME/settings.conf and writes to
# log/service-NAME.log. When it cannot start because of how it is configured or
# installed (a setting that is not valid, a missing file) it logs the reason and
# exits with 0, and so does this script when the name is not valid or Bun or run.js
# is missing: the service is then not relaunched in a loop.
# Turned on and off with "olaf service on NAME" and "olaf service off NAME".

set -u
# Never as root: this script lives in a folder the assistant can modify, so under
# sudo its content would run with administrator privileges.
if [ "$(id -u)" -eq 0 ]; then
    echo "Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo." >&2
    exit 1
fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

NAME="${1:-}"
# The name becomes part of a path: checked before it is used.
if ! valid_service_name "$NAME"; then
    error "run-service.sh needs the name of a service (see: olaf service)."
    exit 0
fi

LOG_FILE="$WORK_DIR/log/service-$NAME.log"
RUN_FILE="$WORK_DIR/script/services/lib/run.js"
mkdir -p "$WORK_DIR/log"
trim_log "$LOG_FILE"

if ! have_command bun; then
    write_log "$LOG_FILE" "$NAME: Bun not found, not starting."
    exit 0
fi
if [ ! -f "$RUN_FILE" ]; then
    write_log "$LOG_FILE" "$NAME: $RUN_FILE not found (run install.sh again), not starting."
    exit 0
fi

cd "$WORK_DIR" || exit 1
exec bun "$RUN_FILE" "$NAME"
