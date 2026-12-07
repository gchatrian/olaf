#!/bin/bash
# nightly.sh — Olaf's nightly job.
#
# 1. If the journal has new entries, regenerates the compact memory
#    (journal/recent.md) with Claude Code in non-interactive mode, after saving a
#    backup copy in log/recent.previous.md. If recent.md ends up missing or empty
#    (also after an interruption), the backup copy is restored.
# 2. Restarts the always-on session, so that it reloads the memory and starts
#    with a clean context. A stopped session stays stopped.
# Everything is logged with a timestamp in log/nightly.log. Exits with 1 if the
# compaction or the restart failed.
#
# Launched by the systemd timer (Linux), by launchd (macOS) or by "olaf compact".

set -u
# Never as root: this script lives in a folder the assistant can modify, so under
# sudo its content would run with administrator privileges.
if [ "$(id -u)" -eq 0 ]; then
    echo "Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo." >&2
    exit 1
fi
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

LOG_FILE="$WORK_DIR/log/nightly.log"
RECENT="$WORK_DIR/journal/recent.md"
BACKUP="$WORK_DIR/log/recent.previous.md"
PROMPT_TEMPLATE="$WORK_DIR/script/compaction-prompt.md"
LOCK="$WORK_DIR/log/nightly.lock"
LIMIT=${OLAF_TEST_NIGHT_LIMIT:-1800}   # 30 minutes

# When "olaf compact" is issued by the assistant itself, the environment carries the
# variables of its session and the compaction Claude would detect a nested session.
# Remove them.
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT

mkdir -p "$WORK_DIR/log" "$WORK_DIR/journal/days"
trim_log "$LOG_FILE"
# Claude must run in the working folder: the paths in the prompt are relative to it.
cd "$WORK_DIR" || exit 1

log() { write_log "$LOG_FILE" "$@"; }

# --- Single instance ---------------------------------------------------------
# Lock by mkdir (atomic; "flock" is not available on macOS) with the PID inside.
# The PID alone is not enough: after a power loss the lock remains and the number
# may belong to another process, so the process must really be nightly.sh.
if ! mkdir "$LOCK" 2>/dev/null; then
    old_pid=$(cat "$LOCK/pid" 2>/dev/null)
    if [ -n "$old_pid" ] && ps -p "$old_pid" -o command= 2>/dev/null | grep -q 'nightly\.sh'; then
        log "Another nightly job is already running (PID $old_pid): exiting."
        exit 0
    fi
    # Stale lock from an interrupted job.
    rm -rf "$LOCK"
    if ! mkdir "$LOCK" 2>/dev/null; then
        log "Another nightly job has just started: exiting."
        exit 0
    fi
fi
echo $$ > "$LOCK/pid"
prompt_file=""
CHILD_PID=""

# restore_if_needed : if journal/recent.md is missing or empty and a non-empty
# backup copy exists, restores it. Returns 1 if there was nothing to restore.
# "cp -p" (here and for the backup) preserves the timestamp of the previous
# recent.md: the journal days not yet compacted stay newer, so the compaction is
# retried the following night.
restore_if_needed() {
    [ -s "$RECENT" ] && return 0
    if [ -s "$BACKUP" ] && cp -p "$BACKUP" "$RECENT"; then
        log "Backup copy restored: log/recent.previous.md -> journal/recent.md"
        return 0
    fi
    return 1
}

# (trap handlers)
# shellcheck disable=SC2317
cleanup() {
    rm -rf "$LOCK"
    [ -n "$prompt_file" ] && rm -f "$prompt_file"
}
trap cleanup EXIT
# Interruption (shutdown, "systemctl stop", Ctrl+C): stop Claude, wait until it no
# longer writes and, if it left recent.md empty, restore the backup copy. Otherwise
# the memory would stay empty and the next run would overwrite the good copy.
# shellcheck disable=SC2317
interrupted() {
    local n=0
    log "Nightly job interrupted by a signal."
    if [ -n "$CHILD_PID" ]; then
        pkill -TERM -P "$CHILD_PID" 2>/dev/null
        kill -TERM "$CHILD_PID" 2>/dev/null
        while [ "$n" -lt 10 ] && kill -0 "$CHILD_PID" 2>/dev/null; do
            sleep 1
            n=$((n + 1))
        done
        pkill -KILL -P "$CHILD_PID" 2>/dev/null
        kill -KILL "$CHILD_PID" 2>/dev/null
    fi
    restore_if_needed
    exit 1
}
trap interrupted TERM INT HUP

log "=== Nightly job started ==="

if ! load_conf; then
    log "olaf.conf missing or not valid: nightly job canceled."
    exit 1
fi

# --- 1. Memory compaction ----------------------------------------------------

# Needed if recent.md is missing or empty, or if a journal day is newer than it.
compaction_needed() {
    [ -s "$RECENT" ] || return 0
    [ -n "$(find "$WORK_DIR/journal/days" -type f -name '*.md' -newer "$RECENT" 2>/dev/null | head -n 1)" ]
}

compact() {
    local today code
    if [ ! -f "$PROMPT_TEMPLATE" ]; then
        log "ERROR: $PROMPT_TEMPLATE is missing (run the installer again)."
        return 1
    fi
    if ! have_command "$CLAUDE_COMMAND"; then
        log "ERROR: Claude Code not found (command \"$CLAUDE_COMMAND\")."
        return 1
    fi

    # Backup copy, written atomically (temporary file + mv) and only from a
    # non-empty recent.md. If recent.md is empty or missing, the existing backup is
    # the only good memory left: it is kept, and restored before compacting.
    if [ -s "$RECENT" ]; then
        if ! { cp -p "$RECENT" "$BACKUP.tmp" && mv -f "$BACKUP.tmp" "$BACKUP"; }; then
            rm -f "$BACKUP.tmp"
            log "ERROR: backup copy failed, compaction canceled."
            return 1
        fi
        log "Backup copy: journal/recent.md -> log/recent.previous.md"
    else
        restore_if_needed
    fi

    # Prompt with the placeholders filled in.
    today=$(date +%F)
    prompt_file=$(mktemp "$WORK_DIR/log/prompt.XXXXXX") || { log "ERROR: cannot create the temporary file."; return 1; }
    substitute '{{TODAY}}' "$today" < "$PROMPT_TEMPLATE" | substitute '{{DAYS}}' "$MEMORY_DAYS" > "$prompt_file"

    # --safe-mode: no plugins and no CLAUDE.md, so the compaction does not start a
    # second instance of the Telegram plugin (it would take the bot away from the
    # main session).
    # The journal also contains third-party text (web pages, emails, messages) and
    # the CLAUDE.md rules do not apply here: Claude is therefore limited to reading,
    # and to editing journal/recent.md. "dontAsk" denies everything else (other
    # files, olaf.conf, the scripts, shell commands) without prompting.
    log "Compaction: $CLAUDE_COMMAND -p --safe-mode --model $MODEL --permission-mode dontAsk --allowedTools Read,Glob,Grep,Edit(journal/recent.md) (time limit $LIMIT seconds)"
    echo "--- Claude output ---" >> "$LOG_FILE"
    run_with_limit "$LIMIT" "$prompt_file" "$LOG_FILE" \
        "$CLAUDE_COMMAND" -p --safe-mode --model "$MODEL" --permission-mode dontAsk --allowedTools "Read,Glob,Grep,Edit(journal/recent.md)"
    code=$?
    CHILD_PID=""   # the process has exited: its PID may be reused
    echo "--- end of output ---" >> "$LOG_FILE"
    rm -f "$prompt_file"
    prompt_file=""

    if [ "$code" -eq 124 ]; then
        log "ERROR: the compaction exceeded the time limit and was terminated."
    elif [ "$code" -ne 0 ]; then
        log "ERROR: Claude exited with code $code."
    fi

    # The result counts more than the exit code: a non-empty recent.md is a success.
    if [ -s "$RECENT" ]; then
        if [ -f "$BACKUP" ] && cmp -s "$RECENT" "$BACKUP"; then
            log "Warning: journal/recent.md is unchanged (Claude did not rewrite it)."
            # Unchanged and Claude failed: the compaction failed (retried the next night).
            [ "$code" -eq 0 ] || return 1
        else
            log "Compact memory updated: journal/recent.md ($(wc -l < "$RECENT" | tr -d ' ') lines)."
        fi
        return 0
    fi

    if [ -s "$BACKUP" ] && cp -p "$BACKUP" "$RECENT"; then
        log "ERROR: journal/recent.md missing or empty after the compaction: backup copy restored."
    else
        log "ERROR: journal/recent.md missing or empty after the compaction, and no backup copy to restore."
    fi
    return 1
}

result=0
if compaction_needed; then
    compact || result=1
else
    log "No new journal entries: compaction skipped."
fi

# --- 2. Session restart ------------------------------------------------------
# service_nightly_restart restarts only a running service, atomically: the check
# below only selects the log message.

if ! service_prepare >/dev/null 2>&1; then
    log "Cannot check the service: restart skipped."
    result=1
elif ! service_active; then
    log "The session was not running: not starting it."
else
    log "Restarting the session to reload the memory."
    if service_nightly_restart; then
        log "Session restarted."
    else
        log "ERROR: session restart failed."
        result=1
    fi
fi

log "=== Nightly job finished ==="
exit "$result"
