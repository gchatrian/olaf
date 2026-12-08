// scheduler.js — delivers the scheduled activities to Olaf's session at their time.
//
//   bun scheduler.js
//
// Started by the service together with the session and stopped with it: activities run
// whenever Olaf is running. Every 15 seconds the files in schedule/ are read again (so a
// change needs no reload) and what is due is delivered with "olaf send", which types one
// message into the session.
//
// A run found overdue, because the scheduler was not running at that time or Olaf was
// not ready, is still delivered if it is at most 15 minutes late; otherwise it is
// recorded as missed and not delivered.
//
// Development overrides: OLAF_TEST_DIR (working folder), OLAF_TEST_TICK (seconds between
// checks).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const lib = require('./schedule.js');

const WORK_DIR = process.env.OLAF_TEST_DIR || path.resolve(__dirname, '..', '..');
const FILES = lib.locations(WORK_DIR);
const TICK_SECONDS = Number(process.env.OLAF_TEST_TICK) > 0 ? Number(process.env.OLAF_TEST_TICK) : 15;
const PARENT = process.ppid;

function log(message) {
    const line = lib.timestamp() + '  schedule: ' + String(message).replace(/[\r\n]+/g, ' ');
    try {
        fs.mkdirSync(path.dirname(FILES.log), { recursive: true });
        fs.appendFileSync(FILES.log, line + '\n');
    } catch (e) {
        // The log is not worth stopping for.
    }
}

// Above ~1 MB, keep only the last 2000 lines (same rule as the other logs).
function trimLog() {
    try {
        if (fs.statSync(FILES.log).size <= 1048576) return;
        const lines = fs.readFileSync(FILES.log, 'utf8').split('\n');
        fs.writeFileSync(FILES.log + '.tmp', lines.slice(-2001).join('\n'));
        fs.renameSync(FILES.log + '.tmp', FILES.log);
    } catch (e) {
        // No log yet, or not writable.
    }
}

// --- One scheduler per folder ------------------------------------------------
// The pid file is rewritten at every check. A file touched in the last minute by another
// process that is still alive means that a scheduler is already at work.

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return e.code !== 'ESRCH';
    }
}

function otherSchedulerRunning() {
    try {
        const stat = fs.statSync(FILES.pid);
        const pid = Number(fs.readFileSync(FILES.pid, 'utf8').trim());
        if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
        return Date.now() - stat.mtimeMs < 60000 && alive(pid);
    } catch (e) {
        return false;
    }
}

function writePid() {
    try {
        fs.mkdirSync(path.dirname(FILES.pid), { recursive: true });
        fs.writeFileSync(FILES.pid, process.pid + '\n');
    } catch (e) {
        // Checked again at the next tick.
    }
}

function ownsPid() {
    try {
        return fs.readFileSync(FILES.pid, 'utf8').trim() === String(process.pid);
    } catch (e) {
        return false;
    }
}

function removePid() {
    try {
        if (ownsPid()) fs.unlinkSync(FILES.pid);
    } catch (e) {
        // Nothing to remove.
    }
}

// The service that started the scheduler is gone: the session is being closed.
function parentGone() {
    return process.ppid !== PARENT || !alive(PARENT);
}

// --- Delivery ----------------------------------------------------------------

// Resolves with { code, output } of "olaf send -", which reads the line from its standard
// input: the text never goes through a command line. Never rejects.
function send(line) {
    return new Promise((resolve) => {
        const command = lib.olafCommand(WORK_DIR, ['send', '-']);
        let output = '';
        let done = false;
        let child;
        const finish = (code) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve({ code, output: output.trim() });
        };
        const timer = setTimeout(() => {
            try { child.kill(); } catch (e) { /* already gone */ }
            output += ' the command did not finish within 60 seconds';
            finish(124);
        }, 60000);
        try {
            child = spawn(command.file, command.args, {
                cwd: WORK_DIR,
                env: lib.olafEnvironment(),
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } catch (e) {
            output = e.message;
            finish(127);
            return;
        }
        child.stdin.on('error', () => { /* the command ended before reading: its exit code says why */ });
        child.stdin.end(line + '\n', 'utf8');
        child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
        child.stderr.on('data', (chunk) => { output += chunk.toString('utf8'); });
        child.on('error', (e) => { output += e.message; finish(127); });
        child.on('close', (code) => finish(code === null ? 1 : code));
    });
}

// --- The check ---------------------------------------------------------------

const reported = new Map();   // id -> error already written to the log
const waiting = new Set();    // "id time" already logged as waiting for Olaf
let checking = false;

async function check() {
    if (checking) return;
    checking = true;
    try {
        if (parentGone()) {
            log('the service is gone, stopping.');
            removePid();
            process.exit(0);
        }
        if (!ownsPid()) {
            if (otherSchedulerRunning()) {
                log('another scheduler took over, stopping.');
                process.exit(0);
            }
        }
        writePid();

        const now = lib.floorToMinute(new Date());
        const state = lib.readState(WORK_DIR);
        const changed = {};   // results recorded during this check
        const activities = lib.listActivities(WORK_DIR);
        const byId = new Map(activities.map((activity) => [activity.id, activity]));

        // Say once, in the log, that a file is not valid.
        for (const activity of activities) {
            if (activity.error && reported.get(activity.id) !== activity.error) {
                log('"' + activity.id + '" is not valid and will not run: ' + activity.error);
                reported.set(activity.id, activity.error);
            } else if (!activity.error) {
                reported.delete(activity.id);
            }
        }

        // What became due since the last check. On the very first run nothing is
        // recovered from the past; a clock set back does not repeat what already ran.
        let from = lib.parseMinute(state.checkedUntil);
        if (!from || from.getTime() > now.getTime()) from = new Date(now.getTime() - 60000);
        for (const activity of activities) {
            if (activity.error || !activity.enabled) continue;
            const run = lib.lastRunBetween(activity, from, now);
            if (!run) continue;
            const time = lib.minuteKey(run);
            const last = state.activities[activity.id];
            if (last && last.time === time) continue;
            state.pending[activity.id] = time;
        }
        state.checkedUntil = lib.minuteKey(now);

        for (const id of Object.keys(state.pending)) {
            const time = state.pending[id];
            const activity = byId.get(id);
            const due = lib.parseMinute(time);
            if (!activity || activity.error || !activity.enabled || !due) {
                delete state.pending[id];
                continue;
            }
            const late = (Date.now() - due.getTime()) / 60000;
            if (late > lib.GRACE_MINUTES) {
                log('missed "' + id + '" (it was due at ' + time + '): Olaf was not ready in time.');
                changed[id] = { time, result: 'missed', detail: 'Olaf was not ready in time.' };
                delete state.pending[id];
                waiting.delete(id + ' ' + time);
                continue;
            }
            const result = await send(lib.deliveryLine(activity));
            if (result.code === 0) {
                log('delivered "' + id + '" (due at ' + time + ').');
                changed[id] = { time, result: 'delivered', detail: '' };
                delete state.pending[id];
                waiting.delete(id + ' ' + time);
            } else if (result.code === 3) {
                // Olaf is not running or has just started: try again at the next check.
                if (!waiting.has(id + ' ' + time)) {
                    log('"' + id + '" is due (' + time + ') but Olaf is not ready: waiting up to ' +
                        lib.GRACE_MINUTES + ' minutes.');
                    waiting.add(id + ' ' + time);
                }
            } else {
                log('failed "' + id + '" (due at ' + time + '): ' + (result.output || 'exit code ' + result.code));
                changed[id] = { time, result: 'failed', detail: result.output.slice(0, 300) };
                delete state.pending[id];
            }
        }
        // A delivery takes a moment, and "olaf schedule run" may have recorded a run in the
        // meantime: apply the results of this check to the state as it is now.
        const current = lib.readState(WORK_DIR);
        current.checkedUntil = state.checkedUntil;
        current.pending = state.pending;
        Object.assign(current.activities, changed);
        lib.writeState(WORK_DIR, current);
    } catch (e) {
        log('error during the check: ' + (e && e.message));
    } finally {
        checking = false;
    }
}

// --- Start -------------------------------------------------------------------

// Never as root: the scheduler runs scripts from a folder the assistant can modify.
if (typeof process.getuid === 'function' && process.getuid() === 0) {
    console.error('Error: do not run the scheduler with sudo: it belongs to your own user.');
    process.exit(1);
}

if (!fs.existsSync(path.join(WORK_DIR, 'olaf.conf'))) {
    log(path.join(WORK_DIR, 'olaf.conf') + ' is missing, not starting.');
    process.exit(0);
}
if (otherSchedulerRunning()) {
    log('another scheduler is already running for this folder, not starting.');
    process.exit(0);
}

trimLog();
writePid();
{
    const activities = lib.listActivities(WORK_DIR);
    const enabled = activities.filter((activity) => !activity.error && activity.enabled).length;
    log('started (' + activities.length + ' activities, ' + enabled + ' enabled).');
}

const stop = () => {
    log('stopping.');
    removePid();
    process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('SIGHUP', stop);

check();
setInterval(check, TICK_SECONDS * 1000);
setInterval(trimLog, 3600 * 1000).unref();
