// services.js — shared library of Olaf's services.
//
// A service is an optional addition to Olaf: a folder beside this one, with a
// manifest (service.json), a process, settings, and optionally a page for the web
// dashboard, a command and a skill for Olaf. This library is used by:
//   - cli.js            the parts of "olaf service" that do not touch the operating system
//   - run.js            the entry that starts the process of one service
//   - the dashboard     to list the services, change their settings, reach their API
//   - every service     through start(), which returns the context of the process
//
// Plain CommonJS, only built-in modules: it runs under Bun and under Node.js.

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');

const WINDOWS = process.platform === 'win32';

// Words that cannot be the ID of a service: they are commands of "olaf", or folders.
const RESERVED = ['status', 'start', 'stop', 'restart', 'show', 'compact', 'log', 'autostart',
    'nightly', 'schedule', 'send', 'console-input', 'dashboard', 'help', 'service', 'services', 'lib'];
const ID_RULE = 'The ID of a service is 2-24 characters: lowercase letters, digits and hyphens, ' +
    'starting with a letter. It cannot be a command of Olaf.';
const SETTING_TYPES = ['text', 'integer', 'decimal', 'choice', 'yesno', 'port', 'address', 'time', 'secret'];
const TEXT_MAX = 200;
const BODY_LIMIT = 1024 * 1024;        // largest request body accepted by a service
const RUN_FRESH_MS = 60 * 1000;        // run.json older than this: the process is gone
const HEARTBEAT_MS = 15 * 1000;
const STOP_PATH = '/-/stop';            // reserved path of the local API: ends the process
const LOG_LIMIT = 1024 * 1024;         // the log is cut back to half of this at start
const EVENT_MAX = 1000;                // characters of one event for Olaf
const EVENTS_PER_HOUR = 12;
const EVENT_ATTEMPTS = 5;              // deliveries that fail for a reason other than "Olaf is not ready"
const OUTBOX_EVERY_MS = 30 * 1000;
const SKILL_MARK = '.olaf-service';    // file that marks a skill folder installed by a service

class ServiceError extends Error {
    constructor(status, message, details) {
        super(message);
        this.status = status;
        this.details = details || null;
    }
}

// --- Places ------------------------------------------------------------------

// Olaf's working folder. Installed, this file is <folder>/script/services/lib/services.js.
function workDir() {
    return process.env.OLAF_TEST_DIR || path.resolve(__dirname, '..', '..', '..');
}

// The folder that holds the services (the parent of this one).
function codeRoot() {
    return process.env.OLAF_TEST_SERVICES_DIR || path.resolve(__dirname, '..');
}

function validId(id) {
    return typeof id === 'string' && /^[a-z][a-z0-9-]{1,23}$/.test(id) && !RESERVED.includes(id);
}

function locations(id) {
    const work = workDir();
    const data = path.join(work, 'services', id);
    return {
        work,
        code: path.join(codeRoot(), id),
        data,
        settings: path.join(data, 'settings.conf'),
        run: path.join(data, 'run.json'),
        enabled: path.join(data, 'enabled'),
        outbox: path.join(data, 'outbox.json'),
        activities: path.join(data, 'activities.json'),
        log: path.join(work, 'log', 'service-' + id + '.log'),
        skill: path.join(work, '.claude', 'skills', id),
    };
}

// The name of the installation (the "olaf" command), for the messages that name it.
function installationId() {
    try {
        const text = fs.readFileSync(path.join(workDir(), 'olaf.conf'), 'utf8');
        const match = /^[ \t]*ID[ \t]*=[ \t]*["']?([a-z0-9-]{1,40})["']?[ \t]*$/m.exec(text);
        if (match) return match[1];
    } catch (e) { /* no file: the default name */ }
    return 'olaf';
}

// --- Small file helpers ------------------------------------------------------

function pad(n) { return String(n).padStart(2, '0'); }

function timestamp(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function readText(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (e) {
        return null;
    }
}

// Writes a file so that a reader never sees it half written.
function writeText(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + '.new';
    fs.writeFileSync(temporary, text, { mode: 0o600 });
    fs.renameSync(temporary, file);
}

function readJson(file, fallback) {
    const text = readText(file);
    if (text === null) return fallback;
    try {
        const value = JSON.parse(text);
        return value === null || typeof value !== 'object' ? fallback : value;
    } catch (e) {
        return fallback;
    }
}

function writeJson(file, value) {
    writeText(file, JSON.stringify(value, null, 1) + '\n');
}

function appendLine(file, line) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file, line + '\n', { mode: 0o600 });
}

function textHash(text) {
    return crypto.createHash('sha256').update(text || '', 'utf8').digest('hex').slice(0, 16);
}

function haveCommand(name) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9._+-]{1,60}$/.test(name)) return false;
    const folders = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const endings = WINDOWS ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
    for (const folder of folders) {
        for (const ending of endings) {
            try {
                if (fs.statSync(path.join(folder, name + ending)).isFile()) return true;
            } catch (e) { /* not here */ }
        }
    }
    return false;
}

// --- Manifests ---------------------------------------------------------------

function isText(value, max) {
    return typeof value === 'string' && value.trim() !== '' && value.length <= max &&
        !/[\u0000-\u001f\u007f]/.test(value);
}

function checkSettingEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'a setting is not an object.';
    if (typeof entry.key !== 'string' || !/^[A-Z][A-Z0-9_]{1,39}$/.test(entry.key)) {
        return 'the key of a setting must be 2-40 characters: capital letters, digits and "_", starting with a letter.';
    }
    const where = 'the setting ' + entry.key + ' ';
    if (!isText(entry.label, 80)) return where + 'needs a "label" of at most 80 characters.';
    if (entry.help !== undefined && !isText(entry.help, 400)) return where + 'has a "help" that is empty or longer than 400 characters.';
    if (!SETTING_TYPES.includes(entry.type)) return where + 'has an unknown "type": use one of ' + SETTING_TYPES.join(', ') + '.';
    if (entry.type === 'choice') {
        if (!Array.isArray(entry.options) || entry.options.length === 0) return where + 'needs a list of "options".';
        for (const option of entry.options) {
            if (!option || typeof option.value !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(option.value) ||
                !isText(option.label, 80)) {
                return where + 'has an option that is not { "value", "label" }.';
            }
        }
    }
    for (const bound of ['min', 'max']) {
        if (entry[bound] !== undefined && (typeof entry[bound] !== 'number' || !isFinite(entry[bound]))) {
            return where + 'has a "' + bound + '" that is not a number.';
        }
    }
    if (entry.unit !== undefined && !isText(entry.unit, 20)) return where + 'has a "unit" that is empty or too long.';
    const value = entry.default === undefined ? '' : String(entry.default);
    if (entry.type === 'secret' && value !== '') return where + 'is a secret: it cannot have a default.';
    const error = checkSetting(entry, value);
    if (error && !(value === '' && entry.type === 'secret')) return where + 'has a default that is not valid. ' + error;
    return '';
}

// checkManifest(object, folderName) : '' when the manifest is valid, else what is wrong.
function checkManifest(manifest, folderName) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return 'service.json is not an object.';
    if (!validId(manifest.id)) return 'the "id" is not valid. ' + ID_RULE;
    if (folderName !== undefined && manifest.id !== folderName) {
        return 'the "id" (' + manifest.id + ') must be the name of the folder (' + folderName + ').';
    }
    if (!isText(manifest.name, 40)) return 'the "name" is missing or longer than 40 characters.';
    if (/["\[\]]/.test(manifest.name)) return 'the "name" cannot contain quotes or square brackets.';
    if (!isText(manifest.summary, 200)) return 'the "summary" is missing or longer than 200 characters.';
    if (typeof manifest.version !== 'string' || !/^[0-9]+(\.[0-9]+){0,3}$/.test(manifest.version)) {
        return 'the "version" must be numbers separated by dots, such as 1.0.0.';
    }
    for (const field of ['start', 'command']) {
        const value = manifest[field];
        if (value === undefined && field === 'command') continue;
        if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.js$/.test(value)) {
            return 'the "' + field + '" must be a .js file of the service, such as server.js.';
        }
    }
    for (const field of ['page', 'skill']) {
        if (manifest[field] !== undefined && typeof manifest[field] !== 'boolean') {
            return 'the "' + field + '" must be true or false.';
        }
    }
    if (manifest.requires !== undefined) {
        if (!Array.isArray(manifest.requires)) return 'the "requires" must be a list.';
        for (const item of manifest.requires) {
            if (!item || typeof item.command !== 'string' || !/^[A-Za-z0-9._+-]{1,60}$/.test(item.command) ||
                !isText(item.why, 200)) {
                return 'every entry of "requires" needs a "command" and a "why".';
            }
        }
    }
    const keys = new Set();
    if (manifest.settings !== undefined) {
        if (!Array.isArray(manifest.settings) || manifest.settings.length > 60) {
            return 'the "settings" must be a list of at most 60 entries.';
        }
        for (const entry of manifest.settings) {
            const error = checkSettingEntry(entry);
            if (error) return error;
            if (keys.has(entry.key)) return 'the setting ' + entry.key + ' is declared twice.';
            keys.add(entry.key);
        }
    }
    if (manifest.activities !== undefined) {
        if (!Array.isArray(manifest.activities) || manifest.activities.length > 10) {
            return 'the "activities" must be a list of at most 10 entries.';
        }
        for (const activity of manifest.activities) {
            if (!activity || typeof activity.id !== 'string' || !activity.id.startsWith(manifest.id + '-') ||
                !/^[a-z0-9][a-z0-9-]{0,39}$/.test(activity.id)) {
                return 'the ID of every activity must start with "' + manifest.id + '-".';
            }
            if (!isText(activity.name, 80) || typeof activity.when !== 'string' || typeof activity.text !== 'string' ||
                activity.text.trim() === '') {
                return 'the activity ' + activity.id + ' needs "name", "when" and "text".';
            }
        }
    }
    return '';
}

function readManifest(id) {
    const file = path.join(codeRoot(), id, 'service.json');
    const text = readText(file);
    if (text === null) return { error: 'there is no service "' + id + '".' };
    let manifest;
    try {
        manifest = JSON.parse(text);
    } catch (e) {
        return { error: 'the file ' + file + ' is not valid JSON (' + e.message + ').' };
    }
    const error = checkManifest(manifest, id);
    if (error) return { error: 'the service "' + id + '" is not valid: ' + error };
    if (!Array.isArray(manifest.settings)) manifest.settings = [];
    if (!Array.isArray(manifest.requires)) manifest.requires = [];
    if (!Array.isArray(manifest.activities)) manifest.activities = [];
    return { manifest };
}

// manifest(id) : the manifest of an installed service. Throws with a sentence for the user.
function manifest(id) {
    if (!validId(id)) {
        throw new ServiceError(404, 'there is no service "' + String(id).slice(0, 40) + '". List the services with: ' +
            installationId() + ' service');
    }
    const result = readManifest(id);
    if (result.error) {
        const missing = result.error.startsWith('there is no service');
        throw new ServiceError(missing ? 404 : 400,
            missing ? result.error.slice(0, -1) + '. List the services with: ' + installationId() + ' service' : result.error);
    }
    return result.manifest;
}

// installed() : the manifests of the valid services, sorted by ID.
function installed() {
    let names;
    try {
        names = fs.readdirSync(codeRoot(), { withFileTypes: true });
    } catch (e) {
        return [];
    }
    const list = [];
    for (const entry of names) {
        if (!entry.isDirectory() || !validId(entry.name)) continue;
        const result = readManifest(entry.name);
        if (result.manifest) list.push(result.manifest);
    }
    return list.sort((a, b) => (a.id < b.id ? -1 : 1));
}

// --- Settings ----------------------------------------------------------------

function inRange(entry, number, low, high) {
    const min = typeof entry.min === 'number' ? entry.min : low;
    const max = typeof entry.max === 'number' ? entry.max : high;
    return { ok: number >= min && number <= max, min, max };
}

// checkSetting(entry, value) : '' when the value is valid for the setting, else a sentence.
function checkSetting(entry, value) {
    if (typeof value !== 'string') return 'It must be text.';
    if (/[\u0000-\u001f\u007f]/.test(value)) return 'It must be one line, without control characters.';
    if (value === '') return entry.optional || entry.type === 'secret' ? '' : 'A value is required.';
    switch (entry.type) {
        case 'text':
        case 'secret':
            return value.length <= TEXT_MAX ? '' : 'It must be at most ' + TEXT_MAX + ' characters.';
        case 'integer': {
            const range = inRange(entry, Number(value), -2147483648, 2147483647);
            if (/^-?[0-9]{1,10}$/.test(value) && range.ok) return '';
            return 'It must be a whole number between ' + range.min + ' and ' + range.max + '.';
        }
        case 'decimal': {
            const range = inRange(entry, Number(value), -1e9, 1e9);
            if (/^-?[0-9]{1,10}(\.[0-9]{1,8})?$/.test(value) && range.ok) return '';
            return 'It must be a number between ' + range.min + ' and ' + range.max + ', with a point for the decimals.';
        }
        case 'choice':
            return entry.options.some((option) => option.value === value) ? '' :
                'It must be one of: ' + entry.options.map((option) => option.value).join(', ') + '.';
        case 'yesno':
            return value === 'yes' || value === 'no' ? '' : 'It must be yes or no.';
        case 'port':
            return /^[0-9]{4,5}$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535 ? '' :
                'It must be a port number between 1024 and 65535.';
        case 'address': {
            const parts = value.split('.');
            const valid = parts.length === 4 && parts.every((part) => /^[0-9]{1,3}$/.test(part) && Number(part) <= 255);
            return valid ? '' : 'It must be an IPv4 address such as 192.168.1.10, or 0.0.0.0 for every network.';
        }
        case 'time':
            return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value) ? '' : 'It must be a time written as HH:MM, such as 07:30.';
        default:
            return 'The type of this setting is unknown.';
    }
}

function parseConf(text) {
    const values = {};
    for (const line of String(text || '').split(/\r?\n/)) {
        const match = /^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*=(.*)$/.exec(line);
        if (!match) continue;
        let value = match[2].trim();
        if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
            value = value.slice(1, -1);
        }
        values[match[1]] = value;
    }
    return values;
}

function defaultOf(entry) {
    return entry.default === undefined ? '' : String(entry.default);
}

function wrapComment(text) {
    const lines = [];
    let line = '#';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
        if (line.length + 1 + word.length > 88 && line !== '#') {
            lines.push(line);
            line = '#';
        }
        line += ' ' + word;
    }
    if (line !== '#') lines.push(line);
    return lines;
}

function confBlock(entry, value) {
    let lines = wrapComment(entry.label + (entry.unit ? ' (' + entry.unit + ')' : '') + '.');
    if (entry.help) lines = lines.concat(wrapComment(entry.help));
    if (entry.type === 'choice') {
        lines = lines.concat(wrapComment('Values: ' + entry.options.map((o) => o.value + ' (' + o.label + ')').join(', ') + '.'));
    }
    lines.push(entry.key + '=' + value);
    return lines.join('\n') + '\n';
}

// Creates settings.conf with the defaults, or adds to it the settings it lacks.
function ensureSettingsFile(service) {
    const places = locations(service.id);
    // The data folder of a service is private, whoever creates it first.
    fs.mkdirSync(places.data, { recursive: true, mode: 0o700 });
    const current = readText(places.settings);
    if (current === null) {
        let text = '# Settings of the service "' + service.name + '".\n' +
            '# Change them from the dashboard (Services), with\n' +
            '#   ' + installationId() + ' service set ' + service.id + ' KEY VALUE\n' +
            '# or here. The service reads this file when it starts: restart it after a change.\n';
        for (const entry of service.settings) text += '\n' + confBlock(entry, defaultOf(entry));
        writeText(places.settings, text);
        return true;
    }
    const present = parseConf(current);
    let addition = '';
    for (const entry of service.settings) {
        if (!Object.prototype.hasOwnProperty.call(present, entry.key)) addition += '\n' + confBlock(entry, defaultOf(entry));
    }
    if (addition !== '') writeText(places.settings, current.replace(/\n*$/, '\n') + addition);
    return false;
}

// readSettings(id) : { values, errors, text } — values include the defaults.
function readSettings(id) {
    const service = manifest(id);
    const text = readText(locations(id).settings) || '';
    const stored = parseConf(text);
    const values = {};
    const errors = {};
    for (const entry of service.settings) {
        const value = Object.prototype.hasOwnProperty.call(stored, entry.key) ? stored[entry.key] : defaultOf(entry);
        values[entry.key] = value;
        const error = checkSetting(entry, value);
        if (error) errors[entry.key] = error;
    }
    return { values, errors, text };
}

function settingsHash(id) {
    return textHash(readText(locations(id).settings) || '');
}

// writeSettings(id, changes) : { errors } ; the file is written only when errors is empty.
function writeSettings(id, changes) {
    const service = manifest(id);
    const errors = {};
    const accepted = {};
    for (const key of Object.keys(changes || {})) {
        const entry = service.settings.find((item) => item.key === key);
        if (!entry) {
            errors[key] = 'This is not a setting of the service.';
            continue;
        }
        const value = typeof changes[key] === 'string' ? changes[key].trim() : changes[key];
        const error = checkSetting(entry, value);
        if (error) errors[key] = error;
        else accepted[key] = value;
    }
    if (Object.keys(errors).length > 0) return { errors };
    ensureSettingsFile(service);
    const places = locations(id);
    const lines = (readText(places.settings) || '').split('\n');
    for (const key of Object.keys(accepted)) {
        const pattern = new RegExp('^[ \\t]*' + key + '[ \\t]*=');
        let found = false;
        for (let i = 0; i < lines.length; i++) {
            if (pattern.test(lines[i])) {
                // The first line with the key takes the value; a repeated one is removed.
                if (found) lines.splice(i--, 1);
                else lines[i] = key + '=' + accepted[key];
                found = true;
            }
        }
        if (!found) {
            if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
            lines.push(key + '=' + accepted[key], '');
        }
    }
    writeText(places.settings, lines.join('\n'));
    return { errors: {} };
}

// --- On and off --------------------------------------------------------------

function isOn(id) {
    return validId(id) && fs.existsSync(locations(id).enabled);
}

function scheduleLibrary() {
    try {
        return require('../../scheduler/schedule.js');
    } catch (e) {
        return null;
    }
}

function copyFolder(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const source = path.join(from, entry.name);
        const target = path.join(to, entry.name);
        if (entry.isDirectory()) copyFolder(source, target);
        else if (entry.isFile()) fs.copyFileSync(source, target);
    }
}

function installSkill(service, notes) {
    const places = locations(service.id);
    const source = path.join(places.code, 'skill');
    if (!service.skill || !fs.existsSync(path.join(source, 'SKILL.md'))) return;
    const existed = fs.existsSync(places.skill);
    if (existed && !fs.existsSync(path.join(places.skill, SKILL_MARK))) {
        notes.push('A skill named "' + service.id + '" already exists in .claude/skills and was not replaced: ' +
            'Olaf does not have the rules of this service.');
        return;
    }
    if (existed) fs.rmSync(places.skill, { recursive: true, force: true });
    // The installer creates the skills folder, so that a running session already
    // watches it. When it had to be created here, the session may not see it.
    const watched = fs.existsSync(path.dirname(places.skill));
    copyFolder(source, places.skill);
    fs.writeFileSync(path.join(places.skill, SKILL_MARK),
        'Installed by the service "' + service.id + '". Removed when the service is turned off.\n');
    if (!existed) notes.push('Olaf now has the rules of this service (skill "' + service.id + '").');
    if (!watched) notes.push('If Olaf is running, restart it so that it reads them: ' + installationId() + ' restart');
}

function removeSkill(id) {
    const places = locations(id);
    if (fs.existsSync(path.join(places.skill, SKILL_MARK))) {
        fs.rmSync(places.skill, { recursive: true, force: true });
        return true;
    }
    return false;
}

function prepareActivities(service, notes) {
    if (service.activities.length === 0) return;
    const lib = scheduleLibrary();
    if (!lib) {
        notes.push('The scheduled activities of this service were not created: the scheduler is not installed.');
        return;
    }
    const places = locations(service.id);
    const record = readJson(places.activities, {});
    const created = Array.isArray(record.created) ? record.created : [];
    const paused = Array.isArray(record.paused) ? record.paused : [];
    for (const wanted of service.activities) {
        let existing = null;
        try {
            existing = lib.readActivity(places.work, wanted.id);
        } catch (e) {
            existing = null;
        }
        if (!existing) {
            // Created once: an activity the user deleted afterwards is not created again.
            if (created.includes(wanted.id)) continue;
            try {
                const activity = lib.writeActivity(places.work, {
                    id: wanted.id, name: wanted.name, when: wanted.when, enabled: true, text: wanted.text,
                });
                created.push(wanted.id);
                notes.push('Scheduled activity "' + wanted.id + '" created: ' + lib.describe(activity) + '.');
            } catch (e) {
                notes.push('The scheduled activity "' + wanted.id + '" was not created: ' + e.message);
            }
        } else if (paused.includes(wanted.id) && !existing.error && existing.enabled === false) {
            try {
                lib.writeActivity(places.work, Object.assign({}, existing, { enabled: true }));
                notes.push('Scheduled activity "' + wanted.id + '" enabled again.');
            } catch (e) {
                notes.push('The scheduled activity "' + wanted.id + '" was not enabled: ' + e.message);
            }
        }
    }
    writeJson(places.activities, { created, paused: [] });
}

// releaseActivities(id, service, notes) : disables the activities of a service and
// remembers which, so that the next prepare() enables only those again. Without the
// manifest (service is null) the activities are those this library created.
function releaseActivities(id, service, notes) {
    const places = locations(id);
    const record = readJson(places.activities, {});
    const created = Array.isArray(record.created) ? record.created.filter((item) => typeof item === 'string') : [];
    const wanted = service ? service.activities.map((activity) => activity.id) : created;
    if (wanted.length === 0) return;
    const lib = scheduleLibrary();
    if (!lib) return;
    // Those disabled by an earlier release stay remembered: releasing twice changes nothing.
    const paused = Array.isArray(record.paused) ? record.paused.filter((item) => wanted.includes(item)) : [];
    for (const activityId of wanted) {
        let existing = null;
        try {
            existing = lib.readActivity(places.work, activityId);
        } catch (e) {
            existing = null;
        }
        if (existing && !existing.error && existing.enabled !== false) {
            try {
                lib.writeActivity(places.work, Object.assign({}, existing, { enabled: false }));
                if (!paused.includes(activityId)) paused.push(activityId);
                notes.push('Scheduled activity "' + activityId + '" disabled.');
            } catch (e) {
                notes.push('The scheduled activity "' + activityId + '" was not disabled: ' + e.message);
            }
        }
    }
    writeJson(places.activities, { created, paused });
}

// prepare(id) : everything a service needs before its process starts.
// Returns { errors: [sentence...], notes: [sentence...] }.
function prepare(id) {
    const notes = [];
    let service;
    try {
        service = manifest(id);
    } catch (e) {
        return { errors: [e.message], notes };
    }
    const places = locations(id);
    const errors = [];
    if (!fs.existsSync(path.join(places.code, service.start))) {
        errors.push('the file ' + path.join(places.code, service.start) + ' is missing: run the installer again.');
    }
    for (const item of service.requires) {
        if (!haveCommand(item.command)) {
            errors.push('the program "' + item.command + '" was not found. It is required ' + item.why + '.');
        }
    }
    if (errors.length > 0) return { errors, notes };

    fs.mkdirSync(places.data, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.dirname(places.log), { recursive: true });
    if (service.settings.length > 0 && ensureSettingsFile(service)) {
        notes.push('Settings created with the default values: ' + places.settings);
    }
    const settings = readSettings(id);
    for (const key of Object.keys(settings.errors)) {
        errors.push('the setting ' + key + ' is not valid. ' + settings.errors[key] + ' Change it with: ' +
            installationId() + ' service set ' + id + ' ' + key + ' VALUE');
    }
    if (errors.length > 0) return { errors, notes };

    installSkill(service, notes);
    prepareActivities(service, notes);
    writeText(places.enabled, 'on since ' + timestamp() + '\n');
    return { errors, notes };
}

// release(id) : what is undone when a service is turned off. Returns { notes }.
function release(id) {
    const notes = [];
    if (!validId(id)) return { notes };
    let service = null;
    try {
        service = manifest(id);
    } catch (e) {
        // The code of the service is gone: what it left behind is removed all the same.
        service = null;
    }
    const places = locations(id);
    if (removeSkill(id)) notes.push('Olaf no longer has the rules of this service.');
    releaseActivities(id, service, notes);
    fs.rmSync(places.enabled, { force: true });
    return { notes };
}

// --- Run information and the local API ---------------------------------------

function pidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return e.code === 'EPERM';
    }
}

// runInfo(id) : { pid, port, token, started } while the process of the service lives, else null.
function runInfo(id) {
    if (!validId(id)) return null;
    const file = locations(id).run;
    let age;
    try {
        age = Date.now() - fs.statSync(file).mtimeMs;
    } catch (e) {
        return null;
    }
    if (age > RUN_FRESH_MS) return null;
    const info = readJson(file, null);
    if (!info || !Number.isInteger(info.port) || typeof info.token !== 'string' || !pidAlive(info.pid)) return null;
    return info;
}

function running(id) {
    return runInfo(id) !== null;
}

// open(id, method, path, body, headers, timeoutMs) : sends one request to the local
// API of the service and resolves with the response (a readable stream with
// statusCode and headers). Rejects with a ServiceError 503 when the service is not
// running or does not answer.
function open(id, method, requestPath, body, headers, timeoutMs) {
    return new Promise((resolve, reject) => {
        const info = runInfo(id);
        if (!info) {
            reject(new ServiceError(503, 'The service is not running.'));
            return;
        }
        const payload = body === undefined || body === null ? null : Buffer.from(JSON.stringify(body), 'utf8');
        const requestHeaders = Object.assign({}, headers || {}, { 'X-Olaf-Service-Token': info.token });
        if (payload) {
            requestHeaders['Content-Type'] = 'application/json';
            requestHeaders['Content-Length'] = String(payload.length);
        }
        const request = http.request({
            host: '127.0.0.1', port: info.port, method, path: requestPath, headers: requestHeaders,
        }, resolve);
        request.setTimeout(timeoutMs || 30000, () => {
            request.destroy(new Error('no answer in time'));
        });
        request.on('error', (e) => {
            reject(new ServiceError(503, 'The service does not answer (' + e.message + ').'));
        });
        request.end(payload || undefined);
    });
}

// fileAnswer(file, type, request) : what the handler of an API returns to send a
// file with that content type: the whole file or, when the request asks for a part
// of it (request.range, as a browser does to play a video), that part. Throws
// ServiceError 404 when the file is not there.
function fileAnswer(file, type, request) {
    let size;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile()) throw new Error('not a file');
        size = stat.size;
    } catch (e) {
        throw new ServiceError(404, 'Not found.');
    }
    const asked = request && typeof request.range === 'string' ? request.range.trim() : '';
    const match = /^bytes=([0-9]{0,15})-([0-9]{0,15})$/.exec(asked);
    if (!match || (match[1] === '' && match[2] === '') || size === 0) {
        return { stream: fs.createReadStream(file), type, length: size, ranges: true };
    }
    let first;
    let last;
    if (match[1] === '') {
        // "bytes=-N": the last N bytes.
        first = Math.max(0, size - Number(match[2]));
        last = size - 1;
    } else {
        first = Number(match[1]);
        last = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
    }
    if (first > last || first >= size) {
        // Nothing of the file is in the part asked for: an answer without a body.
        return { status: 416, stream: Readable.from([]), type, length: 0, range: 'bytes */' + size, ranges: true };
    }
    return {
        status: 206, stream: fs.createReadStream(file, { start: first, end: last }), type,
        length: last - first + 1, range: 'bytes ' + first + '-' + last + '/' + size, ranges: true,
    };
}

// call(id, method, path, body, options) : like open(), with the answer read and
// parsed: resolves with { status, body }. Never rejects.
function call(id, method, requestPath, body, options) {
    return open(id, method, requestPath, body, null, options && options.timeout).then((response) => {
        return new Promise((resolve) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let value;
                try {
                    value = JSON.parse(text);
                } catch (e) {
                    value = { error: 'The service answered something that is not JSON.' };
                }
                resolve({ status: response.statusCode, body: value });
            });
            response.on('error', () => resolve({ status: 503, body: { error: 'The answer of the service was cut off.' } }));
        });
    }, (e) => ({ status: e.status || 503, body: { error: e.message } }));
}

// requestStop(id, waitMs) : asks the running process of a service to end, as a
// SIGTERM does, and waits for it. Resolves with true when the process is gone (or
// was not running), false when it is still there after waitMs.
async function requestStop(id, waitMs) {
    const info = runInfo(id);
    if (!info) return true;
    await call(id, 'POST', STOP_PATH, {}, { timeout: 5000 });
    const end = Date.now() + (waitMs || 8000);
    while (Date.now() < end) {
        if (!pidAlive(info.pid)) return true;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return !pidAlive(info.pid);
}

// --- The process of a service ------------------------------------------------

function trimLog(file) {
    try {
        if (fs.statSync(file).size <= LOG_LIMIT) return;
        const text = fs.readFileSync(file, 'utf8');
        const cut = text.indexOf('\n', text.length - LOG_LIMIT / 2);
        fs.writeFileSync(file, cut < 0 ? '' : text.slice(cut + 1), { mode: 0o600 });
    } catch (e) { /* no log yet */ }
}

function olafSend(places, line) {
    return new Promise((resolve) => {
        const lib = scheduleLibrary();
        if (!lib) {
            resolve({ code: 127, output: 'the scheduler library is not installed' });
            return;
        }
        const command = lib.olafCommand(places.work, ['send', '-']);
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
                cwd: places.work, env: lib.olafEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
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

// start(id) : called by the process of a service. Returns its context.
function start(id) {
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
        process.stderr.write('Error: do not run Olaf with sudo: it is a service of your own user.\n');
        process.exit(1);
    }
    let service;
    try {
        service = manifest(id);
    } catch (e) {
        process.stderr.write('Error: ' + e.message + '\n');
        process.exit(0);
    }
    const places = locations(id);
    fs.mkdirSync(places.data, { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.dirname(places.log), { recursive: true });
    trimLog(places.log);

    const stopHandlers = [];
    let server = null;
    let heartbeat = null;
    let outboxTimer = null;
    let delivering = false;
    let stopping = false;

    const log = (message) => {
        try {
            fs.appendFileSync(places.log, timestamp() + '  ' + id + ': ' + message + '\n', { mode: 0o600 });
        } catch (e) { /* a log line that cannot be written must not stop the service */ }
    };
    const fail = (message) => {
        log(String(message).replace(/[.\s]+$/, '') + ', not starting.');
        process.exit(0);
    };

    const other = runInfo(id);
    if (other && other.pid !== process.pid) fail('another process of this service is already running');
    const settings = readSettings(id);
    for (const key of Object.keys(settings.errors)) {
        const reason = settings.errors[key];
        fail('the setting ' + key + ' is not valid: ' + reason.charAt(0).toLowerCase() + reason.slice(1));
    }

    // --- Events for Olaf ---
    const readOutbox = () => {
        const box = readJson(places.outbox, {});
        return {
            events: Array.isArray(box.events) ? box.events : [],
            accepted: Array.isArray(box.accepted) ? box.accepted : [],
        };
    };
    const deliver = async () => {
        if (delivering || stopping) return;
        delivering = true;
        try {
            // The file is the reference: it is read again after every delivery, because
            // notify() may have changed it meanwhile.
            for (;;) {
                const box = readOutbox();
                const now = Date.now();
                const waiting = [];
                for (const event of box.events) {
                    if (now - event.created > (event.keepHours || 6) * 3600 * 1000) {
                        log('event not delivered in time: ' + event.text);
                    } else {
                        waiting.push(event);
                    }
                }
                if (waiting.length !== box.events.length) {
                    box.events = waiting;
                    writeJson(places.outbox, box);
                }
                if (waiting.length === 0 || stopping) break;
                const event = waiting[0];
                const result = await olafSend(places, '[Service event "' + service.name + '"] ' + event.text);
                const fresh = readOutbox();
                const index = fresh.events.findIndex((item) => item.n === event.n);
                if (result.code === 0) {
                    log('event delivered to Olaf: ' + event.text);
                    if (index >= 0) fresh.events.splice(index, 1);
                    writeJson(places.outbox, fresh);
                    continue;
                }
                if (result.code === 3 || index < 0) break;      // Olaf is not ready: try again later
                fresh.events[index].attempts = (fresh.events[index].attempts || 0) + 1;
                const lost = fresh.events[index].attempts >= EVENT_ATTEMPTS;
                if (lost) {
                    log('event not delivered (' + (result.output || 'exit code ' + result.code) + '): ' + event.text);
                    fresh.events.splice(index, 1);
                }
                writeJson(places.outbox, fresh);
                if (!lost) break;
            }
        } catch (e) {
            log('the events for Olaf could not be delivered: ' + e.message);
        }
        delivering = false;
    };
    const notify = (text, options) => {
        const clean = String(text).replace(/\s+/g, ' ').trim().slice(0, EVENT_MAX);
        if (clean === '') return false;
        const box = readOutbox();
        const now = Date.now();
        box.accepted = box.accepted.filter((time) => now - time < 3600 * 1000);
        if (box.accepted.length >= EVENTS_PER_HOUR) {
            log('too many events, dropped: ' + clean);
            writeJson(places.outbox, box);
            return false;
        }
        const key = options && typeof options.key === 'string' ? options.key : '';
        if (key !== '') box.events = box.events.filter((event) => event.key !== key);
        box.events.push({
            n: now + '-' + crypto.randomBytes(3).toString('hex'),
            key,
            text: clean,
            created: now,
            keepHours: options && Number(options.keepHours) > 0 ? Number(options.keepHours) : 6,
            attempts: 0,
        });
        box.accepted.push(now);
        writeJson(places.outbox, box);
        setTimeout(deliver, 50);
        return true;
    };

    // --- Local API ---
    const answer = (res, status, value) => {
        const body = Buffer.from(JSON.stringify(value), 'utf8');
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
        res.end(body);
    };
    const readBody = (req) => new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > BODY_LIMIT) {
                reject(new ServiceError(413, 'The request is too large.'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
                resolve(value);
            } catch (e) {
                reject(new ServiceError(400, 'The request is not valid JSON.'));
            }
        });
        req.on('error', () => reject(new ServiceError(400, 'The request could not be read.')));
    });
    const api = (handler) => new Promise((resolve, reject) => {
        const token = crypto.randomBytes(32).toString('hex');
        const expected = Buffer.from(token, 'utf8');
        server = http.createServer(async (req, res) => {
            try {
                const given = Buffer.from(String(req.headers['x-olaf-service-token'] || ''), 'utf8');
                if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
                    throw new ServiceError(403, 'Request refused.');
                }
                if (req.method !== 'GET' && req.method !== 'POST') throw new ServiceError(405, 'Method not allowed.');
                const url = new URL(req.url, 'http://localhost');
                if (req.method === 'POST' && url.pathname === STOP_PATH) {
                    // The clean way to end the process where it cannot be sent a signal
                    // (Windows): the same as SIGTERM.
                    req.resume();
                    answer(res, 200, { stopping: true });
                    setTimeout(() => { stop('stopping.'); }, 50);
                    return;
                }
                const request = {
                    method: req.method,
                    path: url.pathname,
                    query: url.searchParams,
                    body: req.method === 'POST' ? await readBody(req) : {},
                    client: String(req.headers['x-olaf-client'] || 'this computer').slice(0, 60),
                    range: String(req.headers.range || '').slice(0, 100),
                };
                const result = await handler(request);
                if (result && result.stream) {
                    const headers = { 'Content-Type': result.type || 'application/octet-stream' };
                    if (Number.isInteger(result.length)) headers['Content-Length'] = result.length;
                    if (typeof result.range === 'string') headers['Content-Range'] = result.range;
                    if (result.ranges === true) headers['Accept-Ranges'] = 'bytes';
                    res.writeHead(result.status || 200, headers);
                    result.stream.pipe(res);
                    result.stream.on('error', () => res.destroy());
                    return;
                }
                answer(res, (result && result.status) || 200, result && result.body !== undefined ? result.body : {});
            } catch (e) {
                if (e instanceof ServiceError) {
                    const body = { error: e.message };
                    if (e.details) body.errors = e.details;
                    answer(res, e.status, body);
                    return;
                }
                log('error while answering ' + req.method + ' ' + req.url + ': ' + (e && e.stack ? e.stack : e));
                if (!res.headersSent) answer(res, 500, { error: 'Internal error: see log/service-' + id + '.log.' });
                else res.destroy();
            }
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const info = { pid: process.pid, port: server.address().port, token, started: Math.floor(Date.now() / 1000) };
            writeJson(places.run, info);
            heartbeat = setInterval(() => {
                try {
                    const now = new Date();
                    fs.utimesSync(places.run, now, now);
                } catch (e) {
                    try { writeJson(places.run, info); } catch (e2) { /* next round */ }
                }
            }, HEARTBEAT_MS);
            resolve(info);
        });
    });

    const stop = async (reason) => {
        if (stopping) return;
        stopping = true;
        log(reason);
        clearInterval(heartbeat);
        clearInterval(outboxTimer);
        const limit = new Promise((resolve) => setTimeout(resolve, 5000));
        try {
            await Promise.race([Promise.all(stopHandlers.map((fn) => Promise.resolve().then(fn))), limit]);
        } catch (e) {
            log('error while stopping: ' + e.message);
        }
        try {
            const info = readJson(places.run, null);
            if (info && info.pid === process.pid) fs.rmSync(places.run, { force: true });
        } catch (e) { /* nothing to remove */ }
        process.exit(0);
    };
    process.on('SIGTERM', () => { stop('stopping.'); });
    process.on('SIGINT', () => { stop('stopping.'); });
    // An error nobody handled: it goes to the log of the service, where "olaf service
    // log" shows it, and the process ends with a failure so that the system restarts it.
    const crash = (error) => {
        log('stopped by an error: ' + (error && error.stack ? error.stack : error));
        process.exit(1);
    };
    process.on('uncaughtException', crash);
    process.on('unhandledRejection', crash);

    outboxTimer = setInterval(deliver, OUTBOX_EVERY_MS);
    setTimeout(deliver, 2000);

    return {
        id,
        manifest: service,
        dirs: places,
        settings: settings.values,
        installation: installationId(),
        log,
        fail,
        api,
        ready: () => log('ready.'),
        notify,
        onStop: (fn) => { stopHandlers.push(fn); },
        stop,
    };
}

module.exports = {
    ID_RULE, RESERVED, ServiceError,
    appendLine, call, checkManifest, checkSetting, fileAnswer, haveCommand, installationId, installed, isOn, locations,
    manifest, open, prepare, readJson, readSettings, readText, release, requestStop, runInfo, running,
    settingsHash, start,
    textHash, timestamp, validId, workDir, writeJson, writeSettings, writeText,
};
