// schedule.js — scheduled activities: files, schedules and state.
//
// Shared by the scheduler (scheduler.js), the "olaf schedule" command (cli.js) and the
// web dashboard. Built-in modules only.
//
// An activity is a text file, schedule/<id>.md, in the working folder:
//
//     name: Morning email summary
//     when: 0 8 * * 1-5
//     enabled: yes
//
//     Check my email and send me a summary of the messages that arrived since yesterday.
//
// Header ("key: value" lines up to the first empty line):
//     name     optional display name
//     when     five-field cron expression, local time: minute hour day-of-month month day-of-week
//     once     instead of "when": YYYY-MM-DD HH:MM, local time; the activity runs one time
//     enabled  yes or no (default yes)
// The rest of the file is the request delivered to the assistant.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME_PATTERN = /^[^"[\]\r\n]{1,80}$/;
const TEXT_LIMIT = 4000;
const GRACE_MINUTES = 15;          // a run at most this late is still delivered
const LOOK_BACK_MINUTES = 7 * 24 * 60;

const ID_RULE = 'The ID must be 1-40 characters: lowercase letters, digits and hyphens, starting with a letter or a digit. ' +
    'The names con, prn, aux, nul, com0-com9 and lpt0-lpt9 cannot be used.';

function locations(workDir) {
    return {
        folder: path.join(workDir, 'schedule'),
        state: path.join(workDir, 'log', 'schedule.state'),
        log: path.join(workDir, 'log', 'schedule.log'),
        pid: path.join(workDir, 'log', 'scheduler.pid'),
    };
}

// Names that Windows reserves for devices cannot be file names there.
const RESERVED_IDS = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

function validId(id) {
    return typeof id === 'string' && ID_PATTERN.test(id) && !RESERVED_IDS.test(id);
}

// --- Time --------------------------------------------------------------------
// Everything is local time with one-minute resolution. A minute is written as
// "YYYY-MM-DD HH:MM".

function pad(n) { return String(n).padStart(2, '0'); }

function minuteKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' +
        pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function timestamp(date) {
    const d = date || new Date();
    return minuteKey(d) + ':' + pad(d.getSeconds());
}

function floorToMinute(date) {
    const d = new Date(date.getTime());
    d.setSeconds(0, 0);
    return d;
}

// "YYYY-MM-DD HH:MM" -> Date, or null if the text is not a real local date and time.
function parseMinute(text) {
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})[ T]([0-9]{2}):([0-9]{2})$/.exec(String(text).trim());
    if (!m) return null;
    const [year, month, day, hour, minute] = m.slice(1).map(Number);
    const date = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
        date.getHours() !== hour || date.getMinutes() !== minute) {
        return null;
    }
    return date;
}

// --- Cron expressions --------------------------------------------------------

const FIELDS = [
    { name: 'minute', min: 0, max: 59 },
    { name: 'hour', min: 0, max: 23 },
    { name: 'day of the month', min: 1, max: 31 },
    { name: 'month', min: 1, max: 12 },
    { name: 'day of the week', min: 0, max: 7 },
];

function parseField(text, field) {
    const values = new Set();
    const fail = () => {
        throw new Error('the ' + field.name + ' must be between ' + field.min + ' and ' + field.max +
            ' (a number, a list "1,3", a range "1-5", "*" or a step "*/2"), not "' + text + '"');
    };
    for (const part of text.split(',')) {
        const m = /^(\*|([0-9]{1,2})(?:-([0-9]{1,2}))?)(?:\/([0-9]{1,2}))?$/.exec(part);
        if (!m) fail();
        let first = field.min;
        let last = field.max;
        if (m[1] !== '*') {
            first = Number(m[2]);
            last = m[3] === undefined ? (m[4] === undefined ? first : field.max) : Number(m[3]);
        }
        const step = m[4] === undefined ? 1 : Number(m[4]);
        if (first < field.min || last > field.max || first > last || step < 1) fail();
        for (let value = first; value <= last; value += step) values.add(value);
    }
    return values;
}

// Returns { minute, hour, day, month, weekday (Sets), anyDay, anyWeekday } or throws an
// Error whose message says what is wrong.
function parseCron(expression) {
    const parts = String(expression).trim().split(/\s+/);
    if (parts.length !== 5 || parts[0] === '') {
        throw new Error('five fields are needed (minute hour day-of-month month day-of-week), for example "0 8 * * *"');
    }
    const sets = parts.map((part, i) => parseField(part, FIELDS[i]));
    const weekday = sets[4];
    if (weekday.has(7)) {
        weekday.delete(7);
        weekday.add(0);
    }
    return {
        minute: sets[0],
        hour: sets[1],
        day: sets[2],
        month: sets[3],
        weekday,
        anyDay: parts[2].startsWith('*'),
        anyWeekday: parts[4].startsWith('*'),
    };
}

// As in cron: when both day fields are restricted, either one may match.
function dayMatches(cron, date) {
    const byDay = cron.day.has(date.getDate());
    const byWeekday = cron.weekday.has(date.getDay());
    if (cron.anyDay && cron.anyWeekday) return true;
    if (cron.anyDay) return byWeekday;
    if (cron.anyWeekday) return byDay;
    return byDay || byWeekday;
}

// --- Activities --------------------------------------------------------------

function normalizeWhen(expression) {
    return String(expression).trim().split(/\s+/).join(' ');
}

// Checks the fields of an activity and fills in the parsed schedule. Returns the error
// text, or '' when everything is valid.
function checkActivity(activity) {
    if (!validId(activity.id)) return ID_RULE;
    if (typeof activity.name !== 'string' || !NAME_PATTERN.test(activity.name)) {
        return 'The name must be 1-80 characters, without double quotes or square brackets.';
    }
    if (typeof activity.text !== 'string' || activity.text.trim() === '') {
        return 'The request is empty: write what Olaf has to do.';
    }
    if (activity.text.trim().length > TEXT_LIMIT) {
        return 'The request is too long (the limit is ' + TEXT_LIMIT + ' characters).';
    }
    if (activity.when && activity.once) {
        return 'Use either "when" or "once", not both.';
    }
    if (activity.once) {
        activity.onceDate = parseMinute(activity.once);
        if (!activity.onceDate) {
            return '"' + activity.once + '" is not a valid date and time: use YYYY-MM-DD HH:MM.';
        }
        activity.once = minuteKey(activity.onceDate);
        return '';
    }
    if (!activity.when) {
        return 'The schedule is missing: add a "when" line (or a "once" line).';
    }
    try {
        activity.cron = parseCron(activity.when);
        activity.when = normalizeWhen(activity.when);
    } catch (e) {
        return '"' + activity.when + '" is not a valid schedule: ' + e.message + '.';
    }
    return '';
}

function parseActivity(id, content) {
    const lines = String(content).replace(/^﻿/, '').split(/\r?\n/);
    const activity = { id, name: id, when: '', once: '', enabled: true, text: '', error: '' };
    let i = 0;
    for (; i < lines.length; i++) {
        if (lines[i].trim() === '') break;
        const m = /^([A-Za-z]+):\s*(.*?)\s*$/.exec(lines[i]);
        if (!m) break;   // not a header line: the request starts here
        const key = m[1].toLowerCase();
        if (key === 'name' && m[2] !== '') activity.name = m[2];
        else if (key === 'when') activity.when = m[2];
        else if (key === 'once') activity.once = m[2];
        else if (key === 'enabled') activity.enabled = !/^(no|off|false|0)$/i.test(m[2]);
    }
    activity.text = lines.slice(i).join('\n').trim();
    activity.error = checkActivity(activity);
    return activity;
}

// True for a single run that is not in the future: its minute is over, or has already
// begun and may have been checked. It would never be delivered.
function alreadyPast(once, now) {
    const date = parseMinute(once);
    return date !== null && date.getTime() <= floorToMinute(now || new Date()).getTime();
}

function formatActivity(activity) {
    const header = ['name: ' + activity.name];
    header.push(activity.once ? 'once: ' + activity.once : 'when: ' + activity.when);
    header.push('enabled: ' + (activity.enabled ? 'yes' : 'no'));
    return header.join('\n') + '\n\n' + activity.text.trim() + '\n';
}

function activityFile(workDir, id) {
    return path.join(locations(workDir).folder, id + '.md');
}

// Returns the activity, or null if there is no such file.
function readActivity(workDir, id) {
    if (!validId(id)) return null;
    try {
        return parseActivity(id, fs.readFileSync(activityFile(workDir, id), 'utf8'));
    } catch (e) {
        return null;
    }
}

function listActivities(workDir) {
    let names;
    try {
        names = fs.readdirSync(locations(workDir).folder);
    } catch (e) {
        return [];
    }
    return names
        .filter((name) => name.endsWith('.md') && validId(name.slice(0, -3)))
        .sort()
        .map((name) => readActivity(workDir, name.slice(0, -3)))
        .filter((activity) => activity !== null);
}

// Validates and writes the activity (through a temporary file and a rename). Throws an
// Error with a message for the user if a field is not valid.
function writeActivity(workDir, fields) {
    const activity = {
        id: fields.id,
        name: typeof fields.name === 'string' && fields.name.trim() !== '' ? fields.name.trim() : fields.id,
        when: String(fields.when || '').trim(),
        once: String(fields.once || '').trim(),
        enabled: fields.enabled !== false,
        text: typeof fields.text === 'string' ? fields.text.replace(/\r\n/g, '\n') : '',
    };
    const error = checkActivity(activity);
    if (error) throw new Error(error);
    const folder = locations(workDir).folder;
    fs.mkdirSync(folder, { recursive: true });
    const file = activityFile(workDir, activity.id);
    fs.writeFileSync(file + '.new', formatActivity(activity), { mode: 0o600 });
    fs.renameSync(file + '.new', file);
    return activity;
}

function removeActivity(workDir, id) {
    if (!validId(id)) return false;
    try {
        fs.unlinkSync(activityFile(workDir, id));
        return true;
    } catch (e) {
        return false;
    }
}

// --- When an activity runs ---------------------------------------------------

// True if the activity is scheduled for the minute of `date`.
function runsAt(activity, date) {
    if (activity.error) return false;
    if (activity.onceDate) return minuteKey(activity.onceDate) === minuteKey(date);
    const cron = activity.cron;
    return cron.minute.has(date.getMinutes()) && cron.hour.has(date.getHours()) &&
        cron.month.has(date.getMonth() + 1) && dayMatches(cron, date);
}

// The first run after `after` (a Date), or null if there is none in the next five years.
function nextRun(activity, after) {
    if (activity.error) return null;
    if (activity.onceDate) return activity.onceDate.getTime() > after.getTime() ? activity.onceDate : null;
    const cron = activity.cron;
    const hours = Array.from(cron.hour).sort((a, b) => a - b);
    const minutes = Array.from(cron.minute).sort((a, b) => a - b);
    for (let offset = 0; offset <= 366 * 5; offset++) {
        const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset);
        if (!cron.month.has(day.getMonth() + 1) || !dayMatches(cron, day)) continue;
        for (const hour of hours) {
            for (const minute of minutes) {
                const run = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
                // A time skipped by the change to summer time does not exist that day.
                if (run.getHours() !== hour || run.getMinutes() !== minute) continue;
                if (run.getTime() > after.getTime()) return run;
            }
        }
    }
    return null;
}

function nextRuns(activity, after, count) {
    const runs = [];
    let from = after;
    while (runs.length < count) {
        const run = nextRun(activity, from);
        if (!run) break;
        runs.push(run);
        from = run;
    }
    return runs;
}

// The most recent run in the interval (after, until], or null. Both are Dates on a
// minute boundary. At most the last seven days are examined.
function lastRunBetween(activity, after, until) {
    if (activity.error) return null;
    const earliest = Math.max(after.getTime(), until.getTime() - LOOK_BACK_MINUTES * 60000);
    if (activity.onceDate) {
        const time = activity.onceDate.getTime();
        return time > earliest && time <= until.getTime() ? activity.onceDate : null;
    }
    for (let time = until.getTime(); time > earliest; time -= 60000) {
        const date = new Date(time);
        if (runsAt(activity, date)) return date;
    }
    return null;
}

// --- Description in words ----------------------------------------------------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function describe(activity) {
    if (activity.error) return '';
    if (activity.onceDate) {
        return 'once, on ' + activity.once.slice(0, 10) + ' at ' + activity.once.slice(11);
    }
    const parts = activity.when.split(' ');
    const [minute, hour, day, month, weekday] = parts;
    const plain = (text) => /^[0-9]{1,2}$/.test(text);
    if (plain(minute) && plain(hour) && month === '*') {
        const time = pad(Number(hour)) + ':' + pad(Number(minute));
        if (day === '*' && weekday === '*') return 'every day at ' + time;
        if (day === '*') {
            const days = Array.from(activity.cron.weekday).sort((a, b) => a - b);
            if (days.length === 7) return 'every day at ' + time;
            if (days.join(',') === '1,2,3,4,5') return 'Monday to Friday at ' + time;
            if (days.join(',') === '0,6') return 'Saturday and Sunday at ' + time;
            // Monday first, Sunday last.
            const ordered = days.filter((d) => d !== 0).concat(days.includes(0) ? [0] : []);
            const names = ordered.map((d) => WEEKDAYS[d]);
            const listed = names.length === 1 ? names[0]
                : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
            return 'every ' + listed + ' at ' + time;
        }
        if (weekday === '*' && plain(day)) return 'on day ' + Number(day) + ' of every month at ' + time;
    }
    if (plain(minute) && day === '*' && month === '*' && weekday === '*') {
        if (hour === '*') return 'every hour, at minute ' + pad(Number(minute));
        const step = /^\*\/([0-9]{1,2})$/.exec(hour);
        if (step) return 'every ' + Number(step[1]) + ' hours, at minute ' + pad(Number(minute));
    }
    return 'cron schedule ' + activity.when;
}

// --- Delivery ----------------------------------------------------------------

// The single line typed into the session.
function deliveryLine(activity) {
    return '[Scheduled activity "' + activity.name + '"] ' + activity.text.replace(/\s+/g, ' ').trim();
}

// --- State -------------------------------------------------------------------
// { checkedUntil: "YYYY-MM-DD HH:MM", pending: { id: "YYYY-MM-DD HH:MM" },
//   activities: { id: { time, result, detail } } }      result: delivered | missed | failed

function readState(workDir) {
    const empty = { checkedUntil: '', pending: {}, activities: {} };
    try {
        const state = JSON.parse(fs.readFileSync(locations(workDir).state, 'utf8'));
        if (!state || typeof state !== 'object') return empty;
        return {
            checkedUntil: typeof state.checkedUntil === 'string' ? state.checkedUntil : '',
            pending: state.pending && typeof state.pending === 'object' ? state.pending : {},
            activities: state.activities && typeof state.activities === 'object' ? state.activities : {},
        };
    } catch (e) {
        return empty;
    }
}

function writeState(workDir, state) {
    const file = locations(workDir).state;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.new', JSON.stringify(state, null, 1) + '\n', { mode: 0o600 });
    fs.renameSync(file + '.new', file);
}

function recordRun(workDir, id, time, result, detail) {
    const state = readState(workDir);
    state.activities[id] = { time, result, detail: detail || '' };
    writeState(workDir, state);
}

// The scheduler rewrites its pid file at every check: a file touched in the last minute
// means that a scheduler is running.
function schedulerRunning(workDir) {
    try {
        return Date.now() - fs.statSync(locations(workDir).pid).mtimeMs < 60000;
    } catch (e) {
        return false;
    }
}

// --- The olaf command --------------------------------------------------------

// OLAF_OUTPUT_UTF8 asks the Windows script to write its output as UTF-8 instead of the
// console code page, so that it can be read here whatever the language of the system.
function olafEnvironment() {
    return Object.assign({}, process.env, { OLAF_OUTPUT_UTF8: '1' });
}

function olafCommand(workDir, args) {
    if (process.platform === 'win32') {
        return {
            file: 'powershell.exe',
            args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                path.join(workDir, 'script', 'olaf.ps1')].concat(args),
        };
    }
    return { file: path.join(workDir, 'script', 'olaf.sh'), args };
}

module.exports = {
    GRACE_MINUTES,
    ID_RULE,
    TEXT_LIMIT,
    alreadyPast,
    checkActivity,
    deliveryLine,
    describe,
    floorToMinute,
    lastRunBetween,
    listActivities,
    locations,
    minuteKey,
    nextRun,
    nextRuns,
    olafCommand,
    olafEnvironment,
    parseActivity,
    parseCron,
    parseMinute,
    readActivity,
    readState,
    recordRun,
    removeActivity,
    runsAt,
    schedulerRunning,
    timestamp,
    validId,
    writeActivity,
    writeState,
};
