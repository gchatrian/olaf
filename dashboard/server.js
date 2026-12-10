// server.js — Olaf's web dashboard.
//
//   bun server.js                  serve the dashboard
//   bun server.js --set-password   read a new password from standard input and store its hash
//
// A thin web layer over the "olaf" command: every action on the components of Olaf and
// on its services is the same command a person would type in a terminal (olaf start,
// olaf nightly off, olaf service on NAME, ...), run as an argument list, never through
// a shell. Besides that, the server reads and writes a
// fixed set of files in the working folder: olaf.conf, CLAUDE.md, the instructions for
// the nightly summary, the scheduled activities, the journal, the logs. For the optional
// services it also writes their settings, serves their pages and passes the requests of
// those pages on to the service they belong to.
//
// Only built-in modules are used, so there is nothing to install: the server runs on Bun,
// which Olaf already requires for the Telegram plugin.
//
// Security model, in short:
//   - nothing but the sign-in page is served without a session;
//   - the password is stored as a scrypt hash in dashboard.auth and can only be set from
//     a terminal (olaf dashboard password);
//   - sessions live in memory, in an HttpOnly, SameSite=Strict cookie;
//   - requests that change something must be JSON, carry a custom header and come from
//     the same origin;
//   - text coming from files (journal, logs, rules) is sent as JSON and shown as plain
//     text by the page, never as HTML;
//   - the page of a service and the requests it makes are served to a session only, and
//     the value of a secret setting never leaves this server.

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const WINDOWS = process.platform === 'win32';

// The scheduled activities are read and written with the code the scheduler itself uses:
// script/scheduler/, next to this folder.
let schedule = null;
try {
    schedule = require('../scheduler/schedule.js');
} catch (e) {
    schedule = null;
}

// The services (optional additions with a process, settings and a page of their own) are
// read and reached with the code they use themselves: script/services/lib/, next to this
// folder.
let services = null;
try {
    services = require('../services/lib/services.js');
} catch (e) {
    services = null;
}

// Working folder: <dir>/script/dashboard/server.js -> <dir>.
// OLAF_TEST_DIR is a development override.
const WORK_DIR = process.env.OLAF_TEST_DIR || path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONF_FILE = path.join(WORK_DIR, 'olaf.conf');
const AUTH_FILE = path.join(WORK_DIR, 'dashboard.auth');
const RULES_FILE = path.join(WORK_DIR, 'CLAUDE.md');
const JOURNAL_DIR = path.join(WORK_DIR, 'journal', 'days');
const MEMORY_FILE = path.join(WORK_DIR, 'journal', 'recent.md');
const LOG_DIR = path.join(WORK_DIR, 'log');
const LOG_FILE = path.join(LOG_DIR, 'dashboard.log');
const TELEGRAM_DIR = path.join(os.homedir(), '.claude', 'channels', 'telegram');

// Text files that can be edited from the page. Each change keeps the previous version
// in log/<backup>.
const DOCUMENTS = {
    rules: {
        file: RULES_FILE,
        label: 'CLAUDE.md',
        backup: 'CLAUDE.previous.md',
        what: 'rules (CLAUDE.md)',
    },
    prompt: {
        file: path.join(WORK_DIR, 'script', 'compaction-prompt.md'),
        label: 'script/compaction-prompt.md',
        backup: 'compaction-prompt.previous.md',
        what: 'nightly summary instructions (script/compaction-prompt.md)',
    },
};

const LOGS = {
    service: path.join(LOG_DIR, 'service.log'),
    nightly: path.join(LOG_DIR, 'nightly.log'),
    schedule: path.join(LOG_DIR, 'schedule.log'),
    dashboard: LOG_FILE,
};

const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;
const SESSION_HOURS = 12;
const BODY_LIMIT = 400 * 1024;         // largest request body accepted
const RULES_LIMIT = 256 * 1024;        // largest editable document accepted
const TEXT_LIMIT = 2 * 1024 * 1024;    // largest journal or memory file sent to the page
const OUTPUT_LIMIT = 100 * 1024;       // output kept for one operation
const FAILURES_WINDOW_MS = 10 * 60 * 1000;
const FAILURES_PER_ADDRESS = 5;
const FAILURES_TOTAL = 30;

// --- Logging -----------------------------------------------------------------

function pad(n) { return String(n).padStart(2, '0'); }

function timestamp(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function log(message) {
    const line = timestamp() + '  dashboard: ' + String(message).replace(/[\r\n]+/g, ' ');
    console.log(line);
    try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fs.appendFileSync(LOG_FILE, line + '\n');
    } catch (e) {
        // The log is not worth stopping for.
    }
}

// Above ~1 MB, keep only the last 2000 lines (same rule as the other logs).
function trimLog() {
    try {
        if (fs.statSync(LOG_FILE).size <= 1048576) return;
        const lines = fs.readFileSync(LOG_FILE, 'utf8').split('\n');
        fs.writeFileSync(LOG_FILE + '.tmp', lines.slice(-2001).join('\n'));
        fs.renameSync(LOG_FILE + '.tmp', LOG_FILE);
    } catch (e) {
        // No log yet, or not writable.
    }
}

// --- olaf.conf ---------------------------------------------------------------

const DEFAULTS = {
    MODEL: 'opus',
    EFFORT: 'medium',
    PERMISSIONS: 'bypassPermissions',
    BROWSER: 'no',
    MEMORY_DAYS: '7',
    NIGHT_TIME: '03:45',
    ID: 'olaf',
    CLAUDE_COMMAND: 'claude',
    DASHBOARD_ADDRESS: '127.0.0.1',
    DASHBOARD_PORT: '8484',
};

// Settings that can be changed from the page, with the same checks the scripts apply.
//   restart:  takes effect when the assistant restarts
//   schedule: the nightly schedule must be applied again
const EDITABLE = {
    MODEL: { test: (v) => /^[A-Za-z0-9._:[\]-]{1,100}$/.test(v), restart: true },
    EFFORT: { test: (v) => ['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(v), restart: true },
    PERMISSIONS: { test: (v) => ['bypassPermissions', 'auto'].includes(v), restart: true },
    BROWSER: { test: (v) => ['yes', 'no'].includes(v), restart: true },
    MEMORY_DAYS: { test: (v) => /^[0-9]{1,4}$/.test(v) && Number(v) > 0 },
    NIGHT_TIME: { test: (v) => /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v), schedule: true },
};

// Same rules as the scripts: one KEY=value per line, the last line of a key wins,
// trailing whitespace is dropped. Returns null if the file cannot be read.
function readConfRaw() {
    let text;
    try {
        text = fs.readFileSync(CONF_FILE, 'utf8');
    } catch (e) {
        return null;
    }
    const values = {};
    for (const line of text.split(/\r?\n/)) {
        const m = /^([A-Z_]+)=(.*)$/.exec(line);
        if (m) values[m[1]] = m[2].replace(/\s+$/, '');
    }
    return values;
}

// The settings as the scripts see them: defaults filled in. EFFORT is the one key where
// "present but empty" has a meaning of its own (no effort option, the model's default).
function readSettings() {
    const raw = readConfRaw();
    if (raw === null) return null;
    const settings = {};
    for (const key of Object.keys(DEFAULTS)) {
        const present = Object.prototype.hasOwnProperty.call(raw, key);
        if (key === 'EFFORT') {
            settings[key] = present ? raw[key] : DEFAULTS[key];
        } else {
            settings[key] = present && raw[key] !== '' ? raw[key] : DEFAULTS[key];
        }
    }
    return settings;
}

function listenSettings() {
    const settings = readSettings() || DEFAULTS;
    let address = settings.DASHBOARD_ADDRESS;
    let port = Number(settings.DASHBOARD_PORT);
    if (!/^[0-9A-Fa-f:.]+$/.test(address)) {
        log('DASHBOARD_ADDRESS=' + address + ' in olaf.conf is not valid: using ' + DEFAULTS.DASHBOARD_ADDRESS + '.');
        address = DEFAULTS.DASHBOARD_ADDRESS;
    }
    if (!/^[0-9]{1,5}$/.test(settings.DASHBOARD_PORT) || port < 1024 || port > 65535) {
        log('DASHBOARD_PORT=' + settings.DASHBOARD_PORT + ' in olaf.conf is not valid: using ' + DEFAULTS.DASHBOARD_PORT + '.');
        port = Number(DEFAULTS.DASHBOARD_PORT);
    }
    return { address, port };
}

// Replaces a file through a temporary file and a rename, keeping the previous content
// in log/<backupName>. The file mode is preserved.
function replaceFile(file, content, backupName) {
    let mode = 0o600;
    try {
        mode = fs.statSync(file).mode & 0o777;
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fs.copyFileSync(file, path.join(LOG_DIR, backupName));
    } catch (e) {
        // No previous file: nothing to keep.
    }
    const tmp = file + '.new';
    fs.writeFileSync(tmp, content, { mode });
    fs.renameSync(tmp, file);
}

// Writes the given KEY=value pairs into olaf.conf. Comments and every other line are
// left as they are: the last line of each key is rewritten, a missing key is appended.
function writeConf(changes) {
    const text = fs.readFileSync(CONF_FILE, 'utf8');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    for (const key of Object.keys(changes)) {
        let last = -1;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith(key + '=')) last = i;
        }
        if (last >= 0) lines[last] = key + '=' + changes[key];
        else lines.push(key + '=' + changes[key]);
    }
    replaceFile(CONF_FILE, lines.join(eol) + eol, 'olaf.previous.conf');
}

// --- Password ----------------------------------------------------------------

const SCRYPT = { N: 16384, r: 8, p: 1, length: 32 };

function hashPassword(password, salt, params) {
    return crypto.scryptSync(password, salt, params.length, { N: params.N, r: params.r, p: params.p });
}

function readAuth() {
    try {
        const auth = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
        if (auth && auth.algorithm === 'scrypt' && auth.salt && auth.hash) return auth;
    } catch (e) {
        // Missing or unreadable: no password is set.
    }
    return null;
}

function passwordMatches(password) {
    const auth = readAuth();
    if (!auth || typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
    try {
        const expected = Buffer.from(auth.hash, 'hex');
        const params = { N: auth.N, r: auth.r, p: auth.p, length: expected.length };
        const actual = hashPassword(password, Buffer.from(auth.salt, 'hex'), params);
        return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch (e) {
        return false;
    }
}

function setPasswordFromStdin() {
    let input = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { input += chunk; });
    process.stdin.on('end', () => {
        const password = input.split(/\r?\n/)[0];
        if (password.length < PASSWORD_MIN) {
            console.error('Error: the password must be at least ' + PASSWORD_MIN + ' characters long. Nothing was changed.');
            process.exit(1);
        }
        if (password.length > PASSWORD_MAX) {
            console.error('Error: the password must be at most ' + PASSWORD_MAX + ' characters long. Nothing was changed.');
            process.exit(1);
        }
        if (!fs.existsSync(CONF_FILE)) {
            console.error('Error: ' + CONF_FILE + ' is missing: this is not an Olaf working folder.');
            process.exit(1);
        }
        const salt = crypto.randomBytes(16);
        const auth = {
            version: 1,
            algorithm: 'scrypt',
            N: SCRYPT.N,
            r: SCRYPT.r,
            p: SCRYPT.p,
            salt: salt.toString('hex'),
            hash: hashPassword(password, salt, SCRYPT).toString('hex'),
        };
        try {
            const tmp = AUTH_FILE + '.new';
            fs.writeFileSync(tmp, JSON.stringify(auth) + '\n', { mode: 0o600 });
            fs.chmodSync(tmp, 0o600);
            fs.renameSync(tmp, AUTH_FILE);
        } catch (e) {
            console.error('Error: cannot write ' + AUTH_FILE + ': ' + e.message);
            process.exit(1);
        }
        console.log('Dashboard password set.');
        process.exit(0);
    });
}

// --- Sessions and sign-in limits ---------------------------------------------

const sessions = new Map();   // token -> expiry (ms)
let failures = [];            // { time, address }
let authStamp = 0;            // mtime of dashboard.auth the sessions were created under
let cookieName = 'olaf_dashboard';

function authMtime() {
    try {
        return fs.statSync(AUTH_FILE).mtimeMs;
    } catch (e) {
        return 0;
    }
}

// A changed password signs everyone out.
function dropSessionsIfPasswordChanged() {
    const current = authMtime();
    if (current !== authStamp) {
        sessions.clear();
        authStamp = current;
    }
}

function readCookie(req) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i > 0 && part.slice(0, i).trim() === cookieName) return part.slice(i + 1).trim();
    }
    return '';
}

function signedIn(req) {
    dropSessionsIfPasswordChanged();
    const token = readCookie(req);
    if (!token) return false;
    const expiry = sessions.get(token);
    if (!expiry) return false;
    if (expiry < Date.now()) {
        sessions.delete(token);
        return false;
    }
    return true;
}

function sessionCookie(req, token, maxAge) {
    let cookie = cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge;
    if (req.headers['x-forwarded-proto'] === 'https') cookie += '; Secure';
    return cookie;
}

function tooManyFailures(address) {
    const limit = Date.now() - FAILURES_WINDOW_MS;
    failures = failures.filter((f) => f.time > limit);
    return failures.length >= FAILURES_TOTAL ||
        failures.filter((f) => f.address === address).length >= FAILURES_PER_ADDRESS;
}

// --- Running the olaf command ------------------------------------------------

function olafCommand(args) {
    if (WINDOWS) {
        return {
            file: 'powershell.exe',
            args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                path.join(WORK_DIR, 'script', 'olaf.ps1')].concat(args),
        };
    }
    return { file: path.join(WORK_DIR, 'script', 'olaf.sh'), args };
}

// Runs "olaf <args>" and resolves with { code, output }. Never rejects.
function runOlaf(args, timeoutSeconds, onData) {
    return new Promise((resolve) => {
        const command = olafCommand(args);
        let output = '';
        let done = false;
        let child;
        const finish = (code) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve({ code, output });
        };
        const collect = (chunk) => {
            output += chunk.toString('utf8');
            if (output.length > OUTPUT_LIMIT) output = output.slice(-OUTPUT_LIMIT);
            if (onData) onData(output);
        };
        const timer = setTimeout(() => {
            collect('\nError: the command did not finish within ' + timeoutSeconds + ' seconds and was stopped.\n');
            try { child.kill(); } catch (e) { /* already gone */ }
            finish(124);
        }, timeoutSeconds * 1000);
        try {
            // OLAF_OUTPUT_UTF8: the Windows script then writes UTF-8 instead of the console
            // code page, so its output is shown correctly in the page.
            child = spawn(command.file, command.args, {
                cwd: WORK_DIR,
                env: Object.assign({}, process.env, { OLAF_OUTPUT_UTF8: '1' }),
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } catch (e) {
            collect('Error: cannot run the olaf command: ' + e.message + '\n');
            finish(127);
            return;
        }
        child.stdout.on('data', collect);
        child.stderr.on('data', collect);
        child.on('error', (e) => {
            collect('Error: cannot run the olaf command: ' + e.message + '\n');
            finish(127);
        });
        child.on('close', (code) => finish(code === null ? 1 : code));
    });
}

// --- Status ------------------------------------------------------------------

function parseStatus(result) {
    const status = {};
    for (const line of result.output.split(/\r?\n/)) {
        const m = /^([a-z_]+)=(.*)$/.exec(line);
        if (m) status[m[1]] = m[2];
    }
    if (result.code !== 0 || !status.version) {
        return { error: result.output.trim() || 'The olaf command returned no status.' };
    }
    return status;
}

const statusCache = { time: 0, value: null, pending: null };

// At most one "olaf status --machine" every 2 seconds, shared by all requests.
function getStatus() {
    if (statusCache.value && Date.now() - statusCache.time < 2000) {
        return Promise.resolve(statusCache.value);
    }
    if (!statusCache.pending) {
        statusCache.pending = runOlaf(['status', '--machine'], 30).then((result) => {
            statusCache.value = parseStatus(result);
            statusCache.time = Date.now();
            statusCache.pending = null;
            return statusCache.value;
        });
    }
    return statusCache.pending;
}

function forgetStatus() { statusCache.time = 0; }

// Which services are on and which are running: "olaf service list --machine" prints one
// line per installed service, "NAME on|off running|stopped".
function parseServiceStates(result) {
    const states = { list: Object.create(null), error: '' };
    for (const line of result.output.split(/\r?\n/)) {
        const m = /^([a-z][a-z0-9-]{1,23}) (on|off) (running|stopped)$/.exec(line.trim());
        if (m) states.list[m[1]] = { on: m[2] === 'on', running: m[3] === 'running' };
    }
    if (result.code !== 0) {
        states.list = Object.create(null);
        states.error = result.output.trim() || 'The olaf command returned no list of services.';
    }
    return states;
}

const serviceStatesCache = { time: 0, value: null, pending: null };

// At most one "olaf service list --machine" every 3 seconds, shared by all requests.
function getServiceStates() {
    if (serviceStatesCache.value && Date.now() - serviceStatesCache.time < 3000) {
        return Promise.resolve(serviceStatesCache.value);
    }
    if (!serviceStatesCache.pending) {
        serviceStatesCache.pending = runOlaf(['service', 'list', '--machine'], 30).then((result) => {
            serviceStatesCache.value = parseServiceStates(result);
            serviceStatesCache.time = Date.now();
            serviceStatesCache.pending = null;
            return serviceStatesCache.value;
        });
    }
    return serviceStatesCache.pending;
}

function forgetServiceStates() { serviceStatesCache.time = 0; }

// The Claude sign-in is slow to read (it runs claude): it is refreshed in the background,
// at most every 15 minutes or when the page asks for it.
const loginInfo = { time: 0, method: '', ends: '', checked: '', pending: false };

function refreshLogin(force) {
    if (loginInfo.pending) return;
    if (!force && Date.now() - loginInfo.time < 15 * 60 * 1000) return;
    loginInfo.pending = true;
    runOlaf(['status', '--machine-login'], 60).then((result) => {
        const status = parseStatus(result);
        loginInfo.pending = false;
        loginInfo.time = Date.now();
        loginInfo.checked = timestamp();
        loginInfo.method = status.claude_login || '';
        loginInfo.ends = status.claude_login_ends || '';
    });
}

// Who may write to the bot is managed by the Telegram plugin, from a terminal. Only
// the policy and the counts are shown: never the accounts themselves, never the token.
function telegramAccess() {
    try {
        const access = JSON.parse(fs.readFileSync(path.join(TELEGRAM_DIR, 'access.json'), 'utf8'));
        const count = (value) => {
            if (Array.isArray(value)) return value.length;
            if (value && typeof value === 'object') return Object.keys(value).length;
            return 0;
        };
        const policy = typeof access.dmPolicy === 'string' && /^[A-Za-z_-]{1,30}$/.test(access.dmPolicy)
            ? access.dmPolicy : '';
        return {
            policy,
            allowed: count(access.allowFrom),
            groups: count(access.groups),
            pending: count(access.pending),
        };
    } catch (e) {
        return null;
    }
}

// --- Operations --------------------------------------------------------------
// One at a time. The page polls the state to follow the output.

const ACTIONS = {
    'start': { args: ['start'], timeout: 180 },
    'stop': { args: ['stop'], timeout: 180 },
    'restart': { args: ['restart'], timeout: 180 },
    'compact': { args: ['compact'], timeout: 3600 },
    'autostart-on': { args: ['autostart', 'on'], timeout: 120 },
    'autostart-off': { args: ['autostart', 'off'], timeout: 120 },
    'nightly-on': { args: ['nightly', 'on'], timeout: 120 },
    'nightly-off': { args: ['nightly', 'off'], timeout: 120 },
};

let job = null;
let jobCounter = 0;
let settingsChangedAt = 0;   // last change, from this page, to a setting that needs a restart

function busy() { return job !== null && job.running; }

// custom: { args, timeout, done } for an operation that is not in the list above; done()
// is called when the command ends with exit code 0.
function startJob(name, address, custom) {
    const action = custom || ACTIONS[name];
    // Shown as a person would type it: the command has the name of the installation.
    const settings = readSettings();
    const id = settings && /^[a-z0-9-]{1,40}$/.test(settings.ID) ? settings.ID : 'olaf';
    const command = id + ' ' + action.args.join(' ');
    const current = {
        id: ++jobCounter,
        name,
        command,
        running: true,
        code: null,
        output: '',
        started: timestamp(),
        finished: '',
    };
    job = current;
    log('running "' + command + '" (requested from ' + address + ')');
    runOlaf(action.args, action.timeout, (output) => { current.output = output; }).then((result) => {
        current.output = result.output;
        current.code = result.code;
        current.running = false;
        current.finished = timestamp();
        log('"' + command + '" finished with exit code ' + result.code);
        if (result.code === 0 && action.done) action.done();
        forgetStatus();
        forgetServiceStates();
    });
    forgetStatus();
    forgetServiceStates();
    return current;
}

// --- Files shown in the page -------------------------------------------------

function readText(file) {
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile()) return null;
        let text;
        let truncated = false;
        if (stat.size > TEXT_LIMIT) {
            const fd = fs.openSync(file, 'r');
            const buffer = Buffer.alloc(TEXT_LIMIT);
            fs.readSync(fd, buffer, 0, TEXT_LIMIT, stat.size - TEXT_LIMIT);
            fs.closeSync(fd);
            text = buffer.toString('utf8');
            truncated = true;
        } else {
            text = fs.readFileSync(file, 'utf8');
        }
        return { text, truncated, modified: timestamp(stat.mtime), mtime: stat.mtimeMs };
    } catch (e) {
        return null;
    }
}

function tail(file, count) {
    const content = readText(file);
    if (!content) return [];
    const lines = content.text.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines.slice(-count);
}

function journalDays() {
    try {
        return fs.readdirSync(JOURNAL_DIR)
            .filter((name) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}\.md$/.test(name))
            .sort()
            .reverse()
            .slice(0, 3000)
            .map((name) => name.slice(0, 10));
    } catch (e) {
        return [];
    }
}

function textHash(text) {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

// --- HTTP helpers ------------------------------------------------------------

class HttpError extends Error {
    constructor(status, message, details) {
        super(message);
        this.status = status;
        this.details = details || null;   // { field: message } when single values are refused
    }
}

const SECURITY_HEADERS = {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
        "media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
};

function send(res, status, type, body, extra) {
    const headers = Object.assign({ 'Content-Type': type }, SECURITY_HEADERS, extra || {});
    res.writeHead(status, headers);
    res.end(body);
}

function sendJson(res, status, value, extra) {
    send(res, status, 'application/json; charset=utf-8', JSON.stringify(value), extra);
}

const STATIC = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/app.css': ['app.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/service-kit.js': ['service-kit.js', 'text/javascript; charset=utf-8'],
};

// What the page of a service may be made of.
const PAGE_TYPES = {
    html: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
    woff2: 'font/woff2',
    json: 'application/json; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    py: 'text/plain; charset=utf-8',
};

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > BODY_LIMIT) {
                reject(new HttpError(413, 'The request is too large.'));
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
                reject(new HttpError(400, 'The request is not valid JSON.'));
            }
        });
        req.on('error', () => reject(new HttpError(400, 'The request could not be read.')));
    });
}

// A request that changes something must be JSON, carry the custom header (a page of
// another site cannot add it without the browser asking this server first) and, when
// the browser states where it comes from, come from this same address.
function checkWrite(req) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '') ||
        req.headers['x-olaf-dashboard'] !== '1') {
        throw new HttpError(403, 'Request refused.');
    }
    const origin = req.headers.origin;
    if (origin) {
        let host = '';
        try {
            host = new URL(origin).host;
        } catch (e) {
            host = '';
        }
        if (host === '' || (host !== req.headers.host && host !== req.headers['x-forwarded-host'])) {
            throw new HttpError(403, 'Request refused: it comes from another site.');
        }
    }
}

function clientAddress(req) {
    return (req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// --- API ---------------------------------------------------------------------

async function apiState(url) {
    const settings = readSettings();
    if (settings === null) throw new HttpError(500, CONF_FILE + ' is missing or cannot be read.');
    const status = await getStatus();
    refreshLogin(url.searchParams.get('login') === '1');

    // Changes the running assistant has not loaded yet: it reads its rules and its
    // settings only when it starts.
    const started = Number(status.claude_started || 0) * 1000;
    let rulesPending = false;
    if (started > 0) {
        try {
            rulesPending = fs.statSync(RULES_FILE).mtimeMs > started;
        } catch (e) {
            rulesPending = false;
        }
    }
    return {
        time: timestamp(),
        status,
        since: started > 0
            ? { text: timestamp(new Date(started)), minutes: Math.max(0, Math.floor((Date.now() - started) / 60000)) }
            : null,
        settings,
        claude: {
            method: loginInfo.method,
            ends: loginInfo.ends,
            checked: loginInfo.checked,
            checking: loginInfo.pending,
        },
        telegram: telegramAccess(),
        pending: {
            rules: rulesPending,
            settings: started > 0 && settingsChangedAt > started,
        },
        job,
    };
}

async function apiSettings(req, body) {
    const values = body.values;
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
        throw new HttpError(400, 'No settings were sent.');
    }
    const current = readSettings();
    if (current === null) throw new HttpError(500, CONF_FILE + ' is missing or cannot be read.');
    const changes = {};
    for (const key of Object.keys(values)) {
        const rule = EDITABLE[key];
        const value = values[key];
        if (!rule) throw new HttpError(400, key + ' cannot be changed from the dashboard.');
        if (typeof value !== 'string' || !rule.test(value)) {
            throw new HttpError(400, 'The value of ' + key + ' is not valid.');
        }
        if (value !== current[key]) changes[key] = value;
    }
    const changed = Object.keys(changes);
    if (changed.length === 0) return { changed: [], restart: false, job: null };

    const status = await getStatus();
    const reschedule = changed.some((key) => EDITABLE[key].schedule) && status.nightly === 'on';
    if (reschedule && busy()) {
        throw new HttpError(409, 'Another operation is still running. Wait for it to finish, then save again.');
    }
    writeConf(changes);
    log('settings changed from ' + clientAddress(req) + ': ' +
        changed.map((key) => key + '=' + changes[key]).join(', '));
    const restart = changed.some((key) => EDITABLE[key].restart);
    if (restart) settingsChangedAt = Date.now();
    // A new time is applied to the schedule at once.
    const started = reschedule ? startJob('nightly-on', clientAddress(req)) : null;
    return { changed, restart, job: started };
}

function documentNamed(name) {
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(DOCUMENTS, name)) {
        throw new HttpError(400, 'Unknown document.');
    }
    return DOCUMENTS[name];
}

function apiDocumentRead(name) {
    const doc = documentNamed(name);
    const content = readText(doc.file);
    if (!content) throw new HttpError(404, doc.label + ' was not found in the working folder.');
    if (content.truncated) throw new HttpError(500, doc.label + ' is too large to be edited here.');
    return { name, text: content.text, hash: textHash(content.text), modified: content.modified };
}

function apiDocumentWrite(req, body) {
    const doc = documentNamed(body.name);
    if (typeof body.text !== 'string' || typeof body.hash !== 'string') {
        throw new HttpError(400, 'No text was sent.');
    }
    if (Buffer.byteLength(body.text, 'utf8') > RULES_LIMIT) {
        throw new HttpError(413, 'The text is too long (the limit is 256 KB).');
    }
    if (body.text.trim() === '') {
        throw new HttpError(400, doc.label + ' cannot be empty.');
    }
    const current = readText(doc.file);
    if (!current) throw new HttpError(404, doc.label + ' was not found in the working folder.');
    if (textHash(current.text) !== body.hash) {
        throw new HttpError(409, doc.label + ' was changed in the meantime, by Olaf or from a terminal. ' +
            'Reload it, then make your change again.');
    }
    // The page works with plain line feeds: keep the line endings the file had.
    let text = body.text.replace(/\r\n/g, '\n');
    if (current.text.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
    if (text !== current.text) {
        replaceFile(doc.file, text, doc.backup);
        log(doc.what + ' changed from ' + clientAddress(req));
    }
    return apiDocumentRead(body.name);
}

function apiJournalDay(url) {
    const date = url.searchParams.get('date') || '';
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)) throw new HttpError(400, 'The date is not valid.');
    const content = readText(path.join(JOURNAL_DIR, date + '.md'));
    if (!content) throw new HttpError(404, 'There is no journal for ' + date + '.');
    return { date, text: content.text, truncated: content.truncated, modified: content.modified };
}

function apiMemory() {
    const content = readText(MEMORY_FILE);
    if (!content) return { text: '', truncated: false, modified: '' };
    return { text: content.text, truncated: content.truncated, modified: content.modified };
}

// The file of a log: one of LOGS, or "service-<id>" for the log of an installed service.
function logFile(name) {
    if (Object.prototype.hasOwnProperty.call(LOGS, name)) return LOGS[name];
    if (services && name.startsWith('service-')) {
        const id = name.slice('service-'.length);
        if (services.validId(id) && services.installed().some((service) => service.id === id)) {
            return path.join(LOG_DIR, 'service-' + id + '.log');
        }
    }
    return null;
}

function apiLog(url) {
    const name = url.searchParams.get('name') || 'service';
    const file = logFile(name);
    if (file === null) throw new HttpError(400, 'Unknown log.');
    let count = Number(url.searchParams.get('lines') || 200);
    if (!Number.isInteger(count) || count < 1) count = 200;
    return { name, lines: tail(file, Math.min(count, 2000)) };
}

// The logs of the installed services, for the list of the Logs section.
function apiLogs() {
    const list = services ? services.installed() : [];
    return {
        logs: list.map((service) => ({
            name: 'service-' + service.id,
            label: service.name + ' service (log/service-' + service.id + '.log)',
        })),
    };
}

// --- Scheduled activities ----------------------------------------------------

function scheduleLibrary() {
    if (!schedule) {
        throw new HttpError(500, 'The scheduler files are missing from the script folder: run the installer again.');
    }
    return schedule;
}

function asText(value) { return typeof value === 'string' ? value : ''; }

// Changes with every field the page can edit: used to notice that a file was changed
// by someone else between the reading and the saving.
function activityHash(activity) {
    return textHash(JSON.stringify([activity.name, activity.when, activity.once, activity.enabled, activity.text]));
}

function apiScheduleList() {
    const lib = scheduleLibrary();
    const state = lib.readState(WORK_DIR);
    const now = new Date();
    const activities = lib.listActivities(WORK_DIR).map((activity) => {
        const last = state.activities[activity.id];
        const next = !activity.error && activity.enabled ? lib.nextRun(activity, now) : null;
        return {
            id: activity.id,
            name: activity.name,
            when: activity.when,
            once: activity.once,
            enabled: activity.enabled,
            text: activity.text,
            error: activity.error,
            description: lib.describe(activity),
            next: next ? lib.minuteKey(next) : '',
            last: last && typeof last.time === 'string'
                ? { time: last.time, result: asText(last.result), detail: asText(last.detail) }
                : null,
            hash: activityHash(activity),
        };
    });
    return { scheduler: lib.schedulerRunning(WORK_DIR), grace: lib.GRACE_MINUTES, activities };
}

// Says what a schedule means and when it runs next, before anything is saved.
function apiScheduleCheck(body) {
    const lib = scheduleLibrary();
    const activity = {
        id: 'check',
        name: 'check',
        when: asText(body.when).trim(),
        once: asText(body.once).trim(),
        enabled: true,
        text: 'check',
    };
    const error = lib.checkActivity(activity);
    if (error) return { error, description: '', next: [] };
    return {
        error: '',
        description: lib.describe(activity),
        next: lib.nextRuns(activity, new Date(), 3).map((run) => lib.minuteKey(run)),
    };
}

function existingActivity(lib, id) {
    if (!lib.validId(id)) throw new HttpError(400, lib.ID_RULE);
    const activity = lib.readActivity(WORK_DIR, id);
    if (!activity) throw new HttpError(404, 'The activity "' + id + '" no longer exists. Reload the list.');
    return activity;
}

function saveActivity(lib, fields) {
    try {
        return lib.writeActivity(WORK_DIR, fields);
    } catch (e) {
        if (e && e.code) throw e;              // the file could not be written
        throw new HttpError(400, e.message);   // a field is not valid
    }
}

function apiScheduleSave(req, body) {
    const lib = scheduleLibrary();
    const id = asText(body.id);
    let enabled = true;
    if (body.create === true) {
        if (!lib.validId(id)) throw new HttpError(400, lib.ID_RULE);
        if (lib.readActivity(WORK_DIR, id)) {
            throw new HttpError(409, 'An activity with the ID "' + id + '" already exists. Choose another ID.');
        }
    } else {
        const current = existingActivity(lib, id);
        if (activityHash(current) !== body.hash) {
            throw new HttpError(409, 'The activity "' + id + '" was changed in the meantime, by Olaf or from a terminal. ' +
                'Reload the list, then make your change again.');
        }
        enabled = current.enabled;
    }
    if (lib.alreadyPast(asText(body.once))) {
        throw new HttpError(400, 'The date and time are already past: choose a later moment.');
    }
    const saved = saveActivity(lib, {
        id,
        name: asText(body.name),
        when: asText(body.when),
        once: asText(body.once),
        enabled,
        text: asText(body.text),
    });
    log('scheduled activity "' + id + '" ' + (body.create === true ? 'created' : 'changed') + ' from ' +
        clientAddress(req) + ': ' + (saved.once ? 'once ' + saved.once : saved.when));
    return apiScheduleList();
}

function apiScheduleEnable(req, body) {
    const lib = scheduleLibrary();
    const current = existingActivity(lib, asText(body.id));
    if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'The request is not valid.');
    if (current.error) {
        throw new HttpError(400, 'The activity "' + current.id + '" is not valid: correct it first. ' + current.error);
    }
    if (current.enabled !== body.enabled) {
        saveActivity(lib, Object.assign({}, current, { enabled: body.enabled }));
        log('scheduled activity "' + current.id + '" ' + (body.enabled ? 'enabled' : 'disabled') + ' from ' +
            clientAddress(req));
    }
    return apiScheduleList();
}

function apiScheduleRemove(req, body) {
    const lib = scheduleLibrary();
    const current = existingActivity(lib, asText(body.id));
    if (!lib.removeActivity(WORK_DIR, current.id)) {
        throw new HttpError(500, 'The file of the activity "' + current.id + '" could not be deleted.');
    }
    log('scheduled activity "' + current.id + '" removed from ' + clientAddress(req));
    return apiScheduleList();
}

function apiScheduleRun(req, body) {
    const lib = scheduleLibrary();
    const current = existingActivity(lib, asText(body.id));
    if (current.error) {
        throw new HttpError(400, 'The activity "' + current.id + '" is not valid: correct it first. ' + current.error);
    }
    if (busy()) throw new HttpError(409, 'Another operation is still running. Wait for it to finish.');
    return { job: startJob('schedule-run', clientAddress(req), { args: ['schedule', 'run', current.id], timeout: 120 }) };
}

// --- Services ----------------------------------------------------------------
// A service is turned on, turned off and restarted with the olaf command, like every
// other operation. Its settings are a file of its own, written with the library of the
// services, which also checks every value.

function servicesLibrary() {
    if (!services) {
        throw new HttpError(500, 'The files of the services are missing from the script folder: run the installer again.');
    }
    return services;
}

function installedService(lib, id) {
    const service = lib.validId(id) ? lib.installed().find((item) => item.id === id) : null;
    if (!service) throw new HttpError(404, 'There is no service "' + asText(id).slice(0, 40) + '". Reload the list.');
    return service;
}

async function apiServicesList() {
    const lib = servicesLibrary();
    const states = await getServiceStates();
    const list = lib.installed().map((service) => {
        const stored = lib.readSettings(service.id);
        // Without an answer of the olaf command, what the files of the service say.
        const state = states.list[service.id] ||
            { on: lib.isOn(service.id), running: lib.running(service.id) };
        return {
            id: service.id,
            name: service.name,
            summary: service.summary,
            version: service.version,
            on: state.on,
            running: state.running,
            page: service.page === true,
            settings: service.settings.map((entry) => {
                const secret = entry.type === 'secret';
                const value = stored.values[entry.key];
                return {
                    key: entry.key,
                    label: entry.label,
                    help: entry.help || '',
                    type: entry.type,
                    default: entry.default === undefined ? '' : String(entry.default),
                    // The value of a secret stays here: the page only learns whether there is one.
                    value: secret ? '' : value,
                    min: typeof entry.min === 'number' ? entry.min : null,
                    max: typeof entry.max === 'number' ? entry.max : null,
                    options: entry.type === 'choice' ? entry.options : [],
                    unit: entry.unit || '',
                    optional: entry.optional === true,
                    set: value !== '',
                };
            }),
            errors: stored.errors,
            hash: lib.textHash(stored.text),
        };
    });
    return { services: list, error: states.error };
}

function serviceJob(req, body, verb, done) {
    const lib = servicesLibrary();
    const service = installedService(lib, body.id);
    if (busy()) throw new HttpError(409, 'Another operation is still running. Wait for it to finish.');
    const address = clientAddress(req);
    return {
        job: startJob('service-' + verb, address, {
            args: ['service', verb, service.id],
            timeout: 120,
            done: () => log('service "' + service.id + '" ' + done + ' from ' + address),
        }),
    };
}

function apiServiceSwitch(req, body) {
    if (typeof body.on !== 'boolean') throw new HttpError(400, 'The request is not valid.');
    return serviceJob(req, body, body.on ? 'on' : 'off', body.on ? 'turned on' : 'turned off');
}

function apiServiceRestart(req, body) {
    return serviceJob(req, body, 'restart', 'restarted');
}

async function apiServiceSettings(req, body) {
    const lib = servicesLibrary();
    const service = installedService(lib, body.id);
    const values = body.values;
    if (!values || typeof values !== 'object' || Array.isArray(values) || typeof body.hash !== 'string') {
        throw new HttpError(400, 'No settings were sent.');
    }
    const before = lib.settingsHash(service.id);
    if (before !== body.hash) {
        throw new HttpError(409, 'The settings of "' + service.name + '" were changed in the meantime, by Olaf or ' +
            'from a terminal. Reload them, then make your change again.');
    }
    // The secrets whose stored value is to be removed: asked for by name, never by an empty field.
    const clear = body.clear === undefined ? [] : body.clear;
    if (!Array.isArray(clear) || clear.some((key) => typeof key !== 'string')) {
        throw new HttpError(400, 'No settings were sent.');
    }
    const changes = {};
    const refused = {};
    for (const key of Object.keys(values)) {
        const entry = service.settings.find((item) => item.key === key);
        // A secret left empty is not a change: the page never receives its value.
        if (entry && entry.type === 'secret' && values[key] === '') continue;
        changes[key] = values[key];
    }
    for (const key of clear) {
        const entry = service.settings.find((item) => item.key === key);
        if (!entry || entry.type !== 'secret') refused[key] = 'Only the stored value of a secret can be removed.';
        else if (entry.optional !== true) refused[key] = 'This value is required: it can be replaced, not removed.';
        else if (Object.prototype.hasOwnProperty.call(changes, key)) refused[key] = 'Either type a new value or remove the stored one.';
        else changes[key] = '';
    }
    let errors;
    try {
        errors = Object.keys(refused).length > 0 ? refused : lib.writeSettings(service.id, changes).errors;
    } catch (e) {
        if (e instanceof lib.ServiceError) throw new HttpError(e.status, e.message);
        throw e;
    }
    if (Object.keys(errors).length > 0) {
        throw new HttpError(400, 'Nothing was saved: correct the values that are not valid.', errors);
    }
    const changed = lib.settingsHash(service.id) !== before;
    if (changed) log('service "' + service.id + '" settings changed from ' + clientAddress(req));
    // The process of a service reads its settings when it starts.
    const state = (await getServiceStates()).list[service.id];
    const on = state ? state.on : lib.isOn(service.id);
    return { saved: true, changed, restartNeeded: changed && on };
}

// The page of a service: script/services/<id>/public/, index.html and what it loads.
// Names are letters, digits, "." "_" "-" and never start with a dot, so no part of the
// path can be ".." or a hidden file; a link that leads out of the folder is not followed.
function sendServiceFile(res, lib, service, parts) {
    if (service.page !== true) throw new HttpError(404, 'Not found.');
    const names = parts.length === 1 && parts[0] === '' ? ['index.html'] : parts;
    const valid = (name) => /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/.test(name) && !name.includes('..');
    if (names.length > 8 || !names.every(valid)) throw new HttpError(404, 'Not found.');
    const last = names[names.length - 1];
    const ending = last.includes('.') ? last.slice(last.lastIndexOf('.') + 1).toLowerCase() : '';
    if (!Object.prototype.hasOwnProperty.call(PAGE_TYPES, ending)) throw new HttpError(404, 'Not found.');
    const type = PAGE_TYPES[ending];
    let file;
    let size;
    try {
        const folder = fs.realpathSync(path.join(lib.locations(service.id).code, 'public'));
        file = fs.realpathSync(path.join(folder, ...names));
        const stat = fs.statSync(file);
        if (!file.startsWith(folder + path.sep) || !stat.isFile()) throw new Error('not a file of the page');
        size = stat.size;
    } catch (e) {
        throw new HttpError(404, 'Not found.');
    }
    res.writeHead(200, Object.assign({ 'Content-Type': type, 'Content-Length': size }, SECURITY_HEADERS));
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
}

// A request of the page of a service to the service itself: passed on to its local API,
// which listens on this computer only, and answered with what the service answers.
async function forwardToService(req, res, lib, service, requestPath) {
    const body = req.method === 'POST' ? await readBody(req) : null;
    // Every change asked of a service is written to the log: its path and the status of
    // the answer. What was sent and what was answered are never written: they can hold
    // a password or a pairing code.
    const audit = (status) => {
        if (req.method !== 'POST') return;
        const shown = requestPath.split('?')[0].replace(/[^A-Za-z0-9._~\/-]/g, '?').slice(0, 120);
        log('service ' + service.id + ': POST ' + shown + ' -> ' + status + ' from ' + clientAddress(req));
    };
    let answer;
    try {
        const passed = { 'X-Olaf-Client': clientAddress(req) };
        // A browser asks for a video in parts: the part it wants goes on to the service.
        if (req.method === 'GET' && typeof req.headers.range === 'string') passed.Range = req.headers.range.slice(0, 100);
        answer = await lib.open(service.id, req.method, requestPath, body, passed);
    } catch (e) {
        if (e instanceof lib.ServiceError) {
            audit(e.status);
            throw new HttpError(e.status, e.message);
        }
        audit('error');
        throw e;
    }
    audit(answer.statusCode);
    const headers = Object.assign({}, SECURITY_HEADERS);
    headers['Content-Type'] = answer.headers['content-type'] || 'application/octet-stream';
    if (answer.headers['content-length'] !== undefined) headers['Content-Length'] = answer.headers['content-length'];
    if (answer.headers['content-range'] !== undefined) headers['Content-Range'] = answer.headers['content-range'];
    if (answer.headers['accept-ranges'] !== undefined) headers['Accept-Ranges'] = answer.headers['accept-ranges'];
    res.writeHead(answer.statusCode, headers);
    answer.on('error', () => res.destroy());
    res.on('close', () => answer.destroy());   // the browser left: stop reading from the service
    answer.pipe(res);
}

// /services/<id>/...        the page of the service
// /services/<id>/api/...    its local API
async function handleService(req, res, url) {
    const parts = url.pathname.split('/').slice(2);
    const id = parts[0];
    const api = parts[1] === 'api';
    if (!api && req.method !== 'GET') throw new HttpError(404, 'Not found.');
    if (!signedIn(req)) {
        if (api) throw new HttpError(401, 'Sign in first.');
        return send(res, 302, 'text/plain; charset=utf-8', 'Sign in first.\n', { Location: '/' });
    }
    if (api && req.method === 'POST') checkWrite(req);
    const lib = servicesLibrary();
    const service = lib.validId(id) ? lib.installed().find((item) => item.id === id) : null;
    if (!service) throw new HttpError(404, 'Not found.');
    if (api) {
        return forwardToService(req, res, lib, service, '/' + parts.slice(2).join('/') + url.search);
    }
    // Without the final "/" the files of the page would be looked for one level up.
    if (parts.length === 1) {
        return send(res, 302, 'text/plain; charset=utf-8', '', { Location: '/services/' + id + '/' });
    }
    return sendServiceFile(res, lib, service, parts.slice(1));
}

async function handleApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    const address = clientAddress(req);

    if (route === 'GET /api/session') {
        return sendJson(res, 200, { signedIn: signedIn(req) });
    }

    if (route === 'POST /api/login') {
        checkWrite(req);
        const body = await readBody(req);
        if (tooManyFailures(address)) {
            throw new HttpError(429, 'Too many failed attempts. Wait ten minutes and try again.');
        }
        if (!passwordMatches(body.password)) {
            failures.push({ time: Date.now(), address });
            log('failed sign-in from ' + address);
            await sleep(1000);
            throw new HttpError(401, 'Wrong password.');
        }
        dropSessionsIfPasswordChanged();
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, Date.now() + SESSION_HOURS * 3600 * 1000);
        log('sign-in from ' + address);
        return sendJson(res, 200, { signedIn: true },
            { 'Set-Cookie': sessionCookie(req, token, SESSION_HOURS * 3600) });
    }

    if (!signedIn(req)) throw new HttpError(401, 'Sign in first.');
    if (req.method === 'POST') checkWrite(req);

    switch (route) {
        case 'POST /api/logout':
            sessions.delete(readCookie(req));
            return sendJson(res, 200, { signedIn: false }, { 'Set-Cookie': sessionCookie(req, '', 0) });
        case 'GET /api/state':
            return sendJson(res, 200, await apiState(url));
        case 'POST /api/action': {
            const body = await readBody(req);
            if (typeof body.name !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, body.name)) {
                throw new HttpError(400, 'Unknown operation.');
            }
            if (busy()) throw new HttpError(409, 'Another operation is still running. Wait for it to finish.');
            return sendJson(res, 200, { job: startJob(body.name, address) });
        }
        case 'POST /api/settings':
            return sendJson(res, 200, await apiSettings(req, await readBody(req)));
        case 'GET /api/document':
            return sendJson(res, 200, apiDocumentRead(url.searchParams.get('name') || 'rules'));
        case 'POST /api/document':
            return sendJson(res, 200, apiDocumentWrite(req, await readBody(req)));
        case 'GET /api/journal':
            return sendJson(res, 200, { days: journalDays() });
        case 'GET /api/journal/day':
            return sendJson(res, 200, apiJournalDay(url));
        case 'GET /api/memory':
            return sendJson(res, 200, apiMemory());
        case 'GET /api/log':
            return sendJson(res, 200, apiLog(url));
        case 'GET /api/logs':
            return sendJson(res, 200, apiLogs());
        case 'GET /api/schedule':
            return sendJson(res, 200, apiScheduleList());
        case 'POST /api/schedule/check':
            return sendJson(res, 200, apiScheduleCheck(await readBody(req)));
        case 'POST /api/schedule/save':
            return sendJson(res, 200, apiScheduleSave(req, await readBody(req)));
        case 'POST /api/schedule/enable':
            return sendJson(res, 200, apiScheduleEnable(req, await readBody(req)));
        case 'POST /api/schedule/remove':
            return sendJson(res, 200, apiScheduleRemove(req, await readBody(req)));
        case 'POST /api/schedule/run':
            return sendJson(res, 200, apiScheduleRun(req, await readBody(req)));
        case 'GET /api/services':
            return sendJson(res, 200, await apiServicesList());
        case 'POST /api/services/switch':
            return sendJson(res, 200, apiServiceSwitch(req, await readBody(req)));
        case 'POST /api/services/restart':
            return sendJson(res, 200, apiServiceRestart(req, await readBody(req)));
        case 'POST /api/services/settings':
            return sendJson(res, 200, await apiServiceSettings(req, await readBody(req)));
        default:
            throw new HttpError(404, 'Not found.');
    }
}

async function handle(req, res) {
    let url;
    try {
        url = new URL(req.url, 'http://localhost');
    } catch (e) {
        return sendJson(res, 400, { error: 'Bad request.' });
    }
    try {
        if (req.method !== 'GET' && req.method !== 'POST') {
            throw new HttpError(405, 'Method not allowed.');
        }
        if (url.pathname.startsWith('/api/')) {
            return await handleApi(req, res, url);
        }
        if (url.pathname.startsWith('/services/')) {
            return await handleService(req, res, url);
        }
        const entry = req.method === 'GET' ? STATIC[url.pathname] : null;
        if (!entry) throw new HttpError(404, 'Not found.');
        return send(res, 200, entry[1], fs.readFileSync(path.join(PUBLIC_DIR, entry[0])));
    } catch (e) {
        if (e instanceof HttpError) {
            const body = { error: e.message };
            if (e.details) body.errors = e.details;
            return sendJson(res, e.status, body);
        }
        log('error while serving ' + req.method + ' ' + url.pathname + ': ' + (e && e.message));
        if (!res.headersSent) return sendJson(res, 500, { error: 'Internal error: see log/dashboard.log.' });
        res.end();
        return undefined;
    }
}

// --- Start -------------------------------------------------------------------

function serve() {
    trimLog();
    if (!fs.existsSync(CONF_FILE)) {
        log(CONF_FILE + ' is missing, not starting.');
        process.exit(0);
    }
    if (!readAuth()) {
        log('no password is set (run: olaf dashboard password), not starting.');
        process.exit(0);
    }
    const { address, port } = listenSettings();
    // One cookie per port: two installations on the same computer do not sign each other out.
    cookieName = 'olaf_dashboard_' + port;
    authStamp = authMtime();

    const server = http.createServer((req, res) => { handle(req, res); });
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;

    let attempts = 0;
    let waits = 0;
    server.on('error', (e) => {
        if (e.code === 'EADDRINUSE' && attempts < 10) {
            attempts++;
            setTimeout(() => server.listen(port, address), 1000);
            return;
        }
        // An address of a network that is not connected yet (a VPN that comes up after
        // the boot, for example): wait for it for two minutes before giving up.
        if (e.code === 'EADDRNOTAVAIL' && waits < 24) {
            if (waits === 0) {
                log('the address ' + address + ' is not available on this computer yet: trying again for two minutes.');
            }
            waits++;
            setTimeout(() => server.listen(port, address), 5000);
            return;
        }
        if (e.code === 'EADDRINUSE') {
            log('port ' + port + ' is already used by another program, not starting.');
        } else if (e.code === 'EADDRNOTAVAIL') {
            log('the address ' + address + ' does not belong to this computer, not starting.');
        } else {
            log('cannot listen on ' + address + ':' + port + ' (' + e.message + '), not starting.');
        }
        process.exit(0);
    });
    server.listen(port, address, () => {
        const host = address.includes(':') ? '[' + address + ']' : address;
        log('listening on http://' + host + ':' + port);
        refreshLogin(true);
    });

    const stop = () => {
        log('stopping.');
        server.close(() => process.exit(0));
        // Open connections must not delay the stop.
        setTimeout(() => process.exit(0), 2000);
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    process.on('uncaughtException', (e) => {
        log('unexpected error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
        process.exit(1);
    });
    setInterval(trimLog, 3600 * 1000).unref();
}

// Never as root: the server runs commands and scripts from a folder the assistant can modify.
if (typeof process.getuid === 'function' && process.getuid() === 0) {
    console.error('Error: do not run the dashboard with sudo: it is a service of your own user.');
    process.exit(1);
}

if (process.argv.includes('--set-password')) {
    setPasswordFromStdin();
} else {
    serve();
}
