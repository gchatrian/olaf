// Olaf dashboard: the page.
//
// Everything that comes from the server is written with textContent: journal, logs,
// rules and scheduled activities are plain text and are never interpreted as HTML.

'use strict';

const $ = (id) => document.getElementById(id);

let state = null;            // last answer of /api/state
let tab = 'overview';
let pollTimer = null;
let logTimer = null;
let hiddenJob = 0;           // id of the operation panel that was closed
let actionError = '';
let settingsShown = null;    // the settings last copied into the form
let rules = null;            // { name, text, hash, modified } as last loaded
let days = [];               // journal days, newest first
let scheduleData = null;     // last answer of /api/schedule
let scheduleDrawn = '';      // what the list shows: it is redrawn only when this changes
let editing = null;          // the activity in the form: null, { create: true } or one of the list
let editorClean = '';        // the form as it was when it was opened
let previewTimer = null;

const KNOWN_MODELS = ['opus', 'sonnet', 'haiku', 'fable'];

// --- Server ------------------------------------------------------------------

async function api(method, path, body) {
    const options = { method, credentials: 'same-origin', headers: {} };
    if (method === 'POST') {
        options.headers['Content-Type'] = 'application/json';
        options.headers['X-Olaf-Dashboard'] = '1';
        options.body = JSON.stringify(body || {});
    }
    let response;
    try {
        response = await fetch(path, options);
    } catch (e) {
        throw new Error('The dashboard does not answer. Check that Olaf\'s computer is on and reachable.');
    }
    let data = {};
    try {
        data = await response.json();
    } catch (e) {
        data = {};
    }
    if (response.status === 401 && path !== '/api/login') {
        showLogin();
        throw new Error(data.error || 'Sign in first.');
    }
    if (!response.ok) {
        throw new Error(data.error || 'Error ' + response.status + '.');
    }
    return data;
}

// --- Sign-in -----------------------------------------------------------------

function showLogin() {
    clearTimeout(pollTimer);
    clearInterval(logTimer);
    $('loading').hidden = true;
    $('app').hidden = true;
    $('login').hidden = false;
    $('login-password').focus();
}

function showApp() {
    $('loading').hidden = true;
    $('login').hidden = true;
    $('login-error').hidden = true;
    $('app').hidden = false;
    refresh();
}

$('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const field = $('login-password');
    try {
        await api('POST', '/api/login', { password: field.value });
        field.value = '';
        showApp();
    } catch (e) {
        $('login-error').textContent = e.message;
        $('login-error').hidden = false;
        field.select();
    }
});

$('logout').addEventListener('click', async () => {
    try {
        await api('POST', '/api/logout');
    } catch (e) {
        // Signed out either way.
    }
    state = null;
    settingsShown = null;
    rules = null;
    scheduleData = null;
    scheduleDrawn = '';
    closeEditor();
    showLogin();
});

// --- State -------------------------------------------------------------------

function jobRunning() {
    return Boolean(state && state.job && state.job.running);
}

function schedule() {
    clearTimeout(pollTimer);
    if (document.hidden || $('app').hidden) return;
    pollTimer = setTimeout(refresh, jobRunning() ? 1500 : 5000);
}

async function refresh(checkLogin) {
    clearTimeout(pollTimer);
    try {
        state = await api('GET', '/api/state' + (checkLogin ? '?login=1' : ''));
        render();
    } catch (e) {
        if ($('app').hidden) return;
        showProblem(e.message);
    }
    schedule();
}

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('app').hidden) refresh();
});

function showProblem(text) {
    $('problem').textContent = text;
    $('problem').hidden = text === '';
}

function setPill(element, kind, text) {
    element.className = 'pill' + (kind ? ' ' + kind : '');
    element.textContent = text;
}

const SERVICE = {
    running: ['good', 'Running'],
    stopped: ['', 'Stopped'],
    failed: ['bad', 'Failed'],
    starting: ['warn', 'Starting'],
    stopping: ['warn', 'Stopping'],
    unknown: ['', 'Unknown'],
};

function reachText(address) {
    if (address === '127.0.0.1' || address === '::1') return 'this computer only';
    if (address === '0.0.0.0' || address === '::') return 'every network this computer is connected to';
    return 'the address ' + address + ' only';
}

function platformName(platform) {
    return { linux: 'Linux', macos: 'macOS', windows: 'Windows' }[platform] || platform || '';
}

function render() {
    const status = state.status || {};
    const settings = state.settings || {};
    const running = jobRunning();
    const broken = Boolean(status.error);

    showProblem(broken ? 'The state could not be read:\n' + status.error : actionError);

    $('head-id').textContent = status.id || settings.ID || '';
    const service = SERVICE[status.service] || SERVICE.unknown;
    setPill($('head-state'), service[0], service[1]);
    $('foot-time').textContent = 'Updated at ' + state.time + ' (clock of Olaf\'s computer)';

    // Changes not loaded yet by the running assistant.
    const pending = state.pending || {};
    let what = '';
    if (pending.rules && pending.settings) what = 'The rules and the settings were';
    else if (pending.rules) what = 'The rules were';
    else if (pending.settings) what = 'The settings were';
    $('pending').hidden = what === '';
    $('pending-text').textContent = what + ' changed after the assistant started: the change takes effect at the next restart.';
    $('pending-restart').disabled = running;

    // Operation in progress, or the last one.
    const job = state.job;
    if (job && job.id !== hiddenJob) {
        const output = $('job-output');
        const atEnd = output.scrollTop + output.clientHeight >= output.scrollHeight - 8;
        $('job-command').textContent = job.command;
        if (job.running) setPill($('job-state'), 'warn', 'Running…');
        else if (job.code === 0) setPill($('job-state'), 'good', 'Done');
        else setPill($('job-state'), 'bad', 'Failed (exit code ' + job.code + ')');
        output.textContent = job.output || (job.running ? 'Waiting for the output…' : '(no output)');
        if (atEnd) output.scrollTop = output.scrollHeight;
        $('job').hidden = false;
    } else {
        $('job').hidden = true;
    }

    // Assistant.
    setPill($('service-pill'), service[0], service[1]);
    $('service-text').textContent = status.service === 'failed'
        ? 'failed (see the Logs section)' : (status.service || 'unknown');
    $('session-text').textContent = status.session || 'unknown';
    if (state.since) {
        $('since-text').textContent = state.since.text + ' (' + Math.floor(state.since.minutes / 60) + ' h ' +
            (state.since.minutes % 60) + ' min)';
    } else if (status.session === 'present') {
        $('since-text').textContent = 'waiting to be relaunched (see the Logs section)';
    } else {
        $('since-text').textContent = 'not running';
    }
    const up = status.service === 'running' && status.session === 'present';
    const down = status.service === 'stopped' && status.session !== 'present';
    $('act-start').disabled = running || broken || up;
    $('act-restart').disabled = running || broken;
    $('act-stop').disabled = running || broken || down;

    const atBoot = status.platform === 'linux';
    $('autostart-label').textContent = atBoot ? 'Start at boot' : 'Start at login';
    $('autostart').checked = status.autostart === 'on' || status.autostart === 'login';
    $('autostart').disabled = running || broken;
    $('autostart-note').textContent = status.autostart === 'login'
        ? 'Enabled, but on this computer Olaf starts only after you log in. The installation guide explains how to enable the start at boot.'
        : '';

    // Nightly job.
    const nightlyOn = status.nightly === 'on';
    setPill($('nightly-pill'), nightlyOn ? 'good' : '', nightlyOn ? 'Scheduled' : 'Off');
    $('nightly-time').textContent = 'every day at ' + (settings.NIGHT_TIME || '');
    let last = status.nightly_last || 'never';
    if (Number(status.nightly_errors) > 0) last += ' (with errors: see the nightly job log)';
    $('nightly-last').textContent = last;
    $('nightly-next').textContent = nightlyOn ? (status.nightly_next || 'unknown') : 'not scheduled';
    $('nightly-days').textContent = settings.MEMORY_DAYS || '';
    $('nightly').checked = nightlyOn;
    $('nightly').disabled = running || broken;
    $('act-compact').disabled = running || broken;

    // Telegram.
    const tokenOk = status.telegram_token === 'configured';
    const pluginOk = status.telegram_plugin === 'enabled';
    setPill($('telegram-pill'), tokenOk && pluginOk ? 'good' : 'bad', tokenOk && pluginOk ? 'Configured' : 'Not configured');
    $('telegram-token').textContent = tokenOk ? 'configured' : 'missing (connect the bot from a terminal: see the installation guide)';
    $('telegram-plugin').textContent = pluginOk ? 'enabled in the working folder' : 'not enabled (see the installation guide)';
    const telegram = state.telegram;
    $('telegram-policy').textContent = telegram ? (telegram.policy || 'unknown') : 'not available';
    $('telegram-allowed').textContent = telegram ? String(telegram.allowed) : 'not available';
    $('telegram-pending').textContent = telegram ? String(telegram.pending) : 'not available';

    // Claude.
    const claude = state.claude || {};
    $('claude-model').textContent = settings.MODEL || '';
    $('claude-effort').textContent = settings.EFFORT || 'default of the model';
    $('claude-permissions').textContent = settings.PERMISSIONS || '';
    $('claude-browser').textContent = settings.BROWSER || '';
    if (claude.method) {
        $('claude-login').textContent = claude.method;
        $('claude-ends').textContent = claude.ends || 'not reported';
    } else {
        const text = claude.checking ? 'checking…' : 'not detected (sign in from a terminal: claude auth login)';
        $('claude-login').textContent = text;
        $('claude-ends').textContent = claude.checking ? 'checking…' : 'not available';
    }
    $('claude-checked').textContent = claude.checking ? 'Checking…' : (claude.checked ? 'Checked at ' + claude.checked : '');
    $('act-login').disabled = Boolean(claude.checking);

    // Dashboard.
    $('dash-address').textContent = settings.DASHBOARD_ADDRESS || '';
    $('dash-port').textContent = settings.DASHBOARD_PORT || '';
    $('dash-reach').textContent = reachText(settings.DASHBOARD_ADDRESS || '');
    $('dash-dir').textContent = status.dir || '';
    $('dash-platform').textContent = platformName(status.platform) + (status.id ? ', ID ' + status.id : '');

    // Settings: the form follows the file until someone starts editing it.
    if (settingsShown === null || sameSettings(formSettings(), settingsShown)) {
        fillSettings(settings);
    }
    $('fixed-id').textContent = settings.ID || '';
    $('fixed-command').textContent = settings.CLAUDE_COMMAND || '';
    $('fixed-dir').textContent = status.dir || '';

    // The list of activities follows the files while its section is open.
    if (tab === 'schedule') loadSchedule();
}

// --- Operations --------------------------------------------------------------

async function act(name, question) {
    if (question && !window.confirm(question)) return false;
    try {
        const data = await api('POST', '/api/action', { name });
        actionError = '';
        hiddenJob = 0;
        if (state) state.job = data.job;
        refresh();
        return true;
    } catch (e) {
        actionError = e.message;
        showProblem(actionError);
        setTimeout(() => { actionError = ''; }, 8000);
        return false;
    }
}

$('act-start').addEventListener('click', () => act('start'));
$('act-restart').addEventListener('click', () =>
    act('restart', 'Restart the assistant? A task in progress is interrupted.'));
$('pending-restart').addEventListener('click', () =>
    act('restart', 'Restart the assistant? A task in progress is interrupted.'));
$('act-stop').addEventListener('click', () =>
    act('stop', 'Stop the assistant? It will not answer on Telegram until it is started again.'));
$('act-compact').addEventListener('click', () =>
    act('compact', 'Run the nightly job now? It rewrites the compact memory and restarts the assistant. It can take a few minutes.'));
$('act-login').addEventListener('click', () => refresh(true));
$('job-dismiss').addEventListener('click', () => {
    if (state && state.job) hiddenJob = state.job.id;
    $('job').hidden = true;
});

async function toggle(box, onName, offName, offQuestion) {
    const wanted = box.checked;
    const done = await act(wanted ? onName : offName, wanted ? '' : offQuestion);
    if (!done) box.checked = !wanted;
}

$('autostart').addEventListener('change', (event) => toggle(event.target, 'autostart-on', 'autostart-off',
    'Disable the automatic start? After the next restart of the computer Olaf stays off until it is started by hand.'));
$('nightly').addEventListener('change', (event) => toggle(event.target, 'nightly-on', 'nightly-off',
    'Disable the nightly job? The compact memory is no longer updated every night and the assistant is no longer restarted every night.'));

// --- Settings ----------------------------------------------------------------

function formSettings() {
    return {
        MODEL: $('set-model').value || $('set-model-other').value.trim(),
        EFFORT: $('set-effort').value,
        PERMISSIONS: $('set-permissions').value,
        BROWSER: $('set-browser').value,
        MEMORY_DAYS: String(Number($('set-days').value) || ''),
        NIGHT_TIME: $('set-time').value.slice(0, 5),
    };
}

function sameSettings(a, b) {
    return Object.keys(a).every((key) => a[key] === b[key]);
}

function setSelect(select, value) {
    for (const option of select.options) {
        if (option.value === value) {
            select.value = value;
            return true;
        }
    }
    return false;
}

function fillSettings(settings) {
    const known = KNOWN_MODELS.includes(settings.MODEL);
    $('set-model').value = known ? settings.MODEL : '';
    $('set-model-other').value = known ? '' : settings.MODEL;
    $('set-model-other').hidden = known;
    setSelect($('set-effort'), settings.EFFORT);
    setSelect($('set-permissions'), settings.PERMISSIONS);
    setSelect($('set-browser'), settings.BROWSER === 'yes' ? 'yes' : 'no');
    $('set-days').value = settings.MEMORY_DAYS;
    $('set-time').value = settings.NIGHT_TIME;
    settingsShown = formSettings();
}

function settingsMessage(kind, text) {
    $('settings-message').className = 'message ' + kind;
    $('settings-message').textContent = text;
}

$('set-model').addEventListener('change', () => {
    $('set-model-other').hidden = $('set-model').value !== '';
    if (!$('set-model-other').hidden) $('set-model-other').focus();
});

$('settings-reset').addEventListener('click', () => {
    settingsShown = null;
    settingsMessage('', '');
    if (state) fillSettings(state.settings);
});

$('settings').addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = formSettings();
    if (values.MODEL === '') {
        settingsMessage('bad', 'Enter the name of the model.');
        return;
    }
    try {
        const answer = await api('POST', '/api/settings', { values });
        settingsShown = null;
        if (answer.changed.length === 0) {
            settingsMessage('', 'Nothing to save: the settings are unchanged.');
        } else if (answer.restart) {
            settingsMessage('good', 'Saved. Restart the assistant to apply the change.');
        } else {
            settingsMessage('good', 'Saved.');
        }
        if (answer.job) hiddenJob = 0;
        refresh();
    } catch (e) {
        settingsMessage('bad', e.message);
    }
});

function settingsDirty() {
    return settingsShown !== null && !sameSettings(formSettings(), settingsShown);
}

// --- Rules -------------------------------------------------------------------
// Two editable documents: the rules of the assistant and the instructions the nightly
// job follows to write the compact memory.

const DOCUMENTS = {
    rules: {
        hint: 'The rules the assistant follows. It reads them when it starts: restart it to apply a change. ' +
            'The previous version is kept in log/CLAUDE.previous.md.',
        saved: 'Saved. Restart the assistant to apply the new rules.',
    },
    prompt: {
        hint: 'The instructions the nightly job follows to write the compact memory. They are used at the next run. ' +
            'The words in double braces, such as {{TODAY}} and {{DAYS}}, are filled in by the nightly job: keep them. ' +
            'The previous version is kept in log/compaction-prompt.previous.md.',
        saved: 'Saved. The next nightly job uses the new instructions.',
    },
};

function rulesMessage(kind, text) {
    $('rules-message').className = 'message ' + kind;
    $('rules-message').textContent = text;
}

function rulesDirty() {
    return rules !== null && $('rules-text').value !== rules.text;
}

function showDocument(answer) {
    rules = answer;
    rules.text = rules.text.replace(/\r\n/g, '\n');
    $('rules-text').value = rules.text;
    $('rules-select').value = rules.name;
    $('rules-hint').textContent = DOCUMENTS[rules.name].hint;
}

async function loadRules() {
    const name = $('rules-select').value;
    $('rules-hint').textContent = DOCUMENTS[name].hint;
    try {
        showDocument(await api('GET', '/api/document?name=' + encodeURIComponent(name)));
        rulesMessage('', 'Last modified: ' + rules.modified);
    } catch (e) {
        rules = null;
        $('rules-text').value = '';
        rulesMessage('bad', e.message);
    }
}

$('rules-select').addEventListener('change', () => {
    if (rulesDirty() && !window.confirm('Discard the changes you have not saved?')) {
        $('rules-select').value = rules.name;
        return;
    }
    loadRules();
});

$('rules-reload').addEventListener('click', () => {
    if (rulesDirty() && !window.confirm('Discard the changes you have not saved?')) return;
    loadRules();
});

$('rules-save').addEventListener('click', async () => {
    if (rules === null) return;
    try {
        showDocument(await api('POST', '/api/document',
            { name: rules.name, text: $('rules-text').value, hash: rules.hash }));
        rulesMessage('good', DOCUMENTS[rules.name].saved);
        refresh();
    } catch (e) {
        rulesMessage('bad', e.message);
    }
});

window.addEventListener('beforeunload', (event) => {
    if (rulesDirty() || settingsDirty() || editorDirty()) {
        event.preventDefault();
        event.returnValue = '';
    }
});

// --- Scheduled activities ----------------------------------------------------
// Requests delivered to the assistant at a set time. Each one is a text file in the
// schedule folder; the form below writes the same file a person could write by hand.

function scheduleMessage(kind, text) {
    $('schedule-message').className = 'message ' + kind;
    $('schedule-message').textContent = text;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

async function loadSchedule() {
    try {
        scheduleData = await api('GET', '/api/schedule');
        drawSchedule();
    } catch (e) {
        if (!$('app').hidden) scheduleMessage('bad', e.message);
    }
}

function runsLine(activity) {
    const line = element('div', 'activity-runs');
    let next = 'Next run: ' + activity.next;
    if (!activity.next) {
        if (activity.error) next = '';
        else if (!activity.enabled) next = 'Next run: none, the activity is off';
        else if (activity.once) next = 'Next run: none, its time is past';
        else next = 'Next run: none';
    }
    line.appendChild(document.createTextNode(next === '' ? '' : next + ' · '));
    const last = activity.last;
    if (!last) {
        line.appendChild(document.createTextNode('Last run: never'));
    } else {
        line.appendChild(document.createTextNode('Last run: ' + last.time + ', '));
        const failed = last.result !== 'delivered';
        let result = last.result;
        if (failed && last.detail) result += ' (' + last.detail + ')';
        else if (last.detail) result += ', ' + last.detail;
        line.appendChild(element('span', failed ? 'bad' : '', result));
    }
    return line;
}

// The activity in the form keeps up with the list when only its on/off state changed.
function syncEditing() {
    if (!editing || editing.create || !scheduleData) return;
    const fresh = scheduleData.activities.find((activity) => activity.id === editing.id);
    if (fresh && fresh.name === editing.name && fresh.when === editing.when && fresh.once === editing.once &&
        fresh.text === editing.text) {
        editing = fresh;
    }
}

function drawSchedule() {
    const data = scheduleData;
    if (!data) return;
    syncEditing();
    const running = jobRunning();
    const key = JSON.stringify([data, running]);
    if (key === scheduleDrawn) return;
    scheduleDrawn = key;

    setPill($('schedule-pill'), data.scheduler ? 'good' : '',
        data.scheduler ? 'Scheduler running' : 'Scheduler not running');
    $('schedule-hint').textContent = 'A scheduled activity is a request Olaf receives at a set time, as if you ' +
        'had sent it on Telegram. Activities run while Olaf is running. A run more than ' + data.grace +
        ' minutes late is skipped and shown as missed.';

    const list = $('schedule-list');
    list.textContent = '';
    if (data.activities.length === 0) {
        list.appendChild(element('p', 'empty', 'No scheduled activities yet.'));
        return;
    }
    for (const activity of data.activities) {
        const valid = activity.error === '';
        const row = element('div', 'activity' + (valid && activity.enabled ? '' : ' off'));

        const main = element('div', 'activity-main');
        const head = element('div');
        head.appendChild(element('span', 'activity-name', activity.name));
        head.appendChild(element('span', 'tag', activity.id));
        main.appendChild(head);
        main.appendChild(valid
            ? element('div', 'activity-when', capitalize(activity.description))
            : element('div', 'activity-when bad', 'Not valid, it does not run. ' + activity.error));
        if (activity.text) main.appendChild(element('div', 'activity-text', activity.text));
        main.appendChild(runsLine(activity));
        row.appendChild(main);

        const side = element('div', 'activity-side');
        const label = element('label', 'switch');
        const box = element('input');
        box.type = 'checkbox';
        box.checked = valid && activity.enabled;
        box.disabled = !valid;
        box.setAttribute('aria-label', 'Run "' + activity.name + '" at its time');
        box.addEventListener('change', () => enableActivity(activity, box));
        label.appendChild(box);
        const slider = element('span', 'slider');
        slider.setAttribute('aria-hidden', 'true');
        label.appendChild(slider);
        label.appendChild(element('span', '', box.checked ? 'On' : 'Off'));
        side.appendChild(label);

        const run = element('button', '', 'Run now');
        run.type = 'button';
        run.disabled = !valid || running;
        run.addEventListener('click', () => runActivity(activity));
        side.appendChild(run);
        const edit = element('button', '', 'Edit');
        edit.type = 'button';
        edit.addEventListener('click', () => openEditor(activity));
        side.appendChild(edit);
        const remove = element('button', 'danger', 'Delete');
        remove.type = 'button';
        remove.addEventListener('click', () => removeActivity(activity));
        side.appendChild(remove);
        row.appendChild(side);

        list.appendChild(row);
    }
}

async function scheduleChange(path, body) {
    try {
        scheduleData = await api('POST', path, body);
        scheduleMessage('', '');
        drawSchedule();
        return true;
    } catch (e) {
        scheduleMessage('bad', e.message);
        return false;
    }
}

async function enableActivity(activity, box) {
    const done = await scheduleChange('/api/schedule/enable', { id: activity.id, enabled: box.checked });
    if (!done) box.checked = !box.checked;
}

async function removeActivity(activity) {
    if (!window.confirm('Delete the activity "' + activity.name + '"? Its file is removed from the schedule folder.')) return;
    const done = await scheduleChange('/api/schedule/remove', { id: activity.id });
    if (done && editing && editing.id === activity.id) closeEditor();
}

async function runActivity(activity) {
    if (!window.confirm('Send "' + activity.name + '" to Olaf now? It is delivered as a request, whatever its schedule.')) return;
    try {
        const data = await api('POST', '/api/schedule/run', { id: activity.id });
        scheduleMessage('', '');
        hiddenJob = 0;
        if (state) state.job = data.job;
        await refresh();
        $('job').scrollIntoView({ block: 'nearest' });
    } catch (e) {
        scheduleMessage('bad', e.message);
    }
}

$('schedule-refresh').addEventListener('click', loadSchedule);
$('schedule-new').addEventListener('click', () => openEditor(null));

// The form. "When" is chosen in words; the file stores it as a cron expression
// (minute hour day-of-month month day-of-week) or, for a single run, as a date and time.

const KIND_FIELDS = {
    daily: ['time'],
    weekdays: ['time'],
    days: ['days', 'time'],
    monthly: ['monthday', 'time'],
    hourly: ['minute'],
    once: ['date', 'time'],
    custom: ['cron'],
};

function dayBoxes() {
    return Array.from($('activity-days').querySelectorAll('input'));
}

function showKind() {
    const fields = KIND_FIELDS[$('activity-kind').value];
    $('activity-days').hidden = !fields.includes('days');
    $('activity-monthday-box').hidden = !fields.includes('monthday');
    $('activity-date-box').hidden = !fields.includes('date');
    $('activity-time-box').hidden = !fields.includes('time');
    $('activity-minute-box').hidden = !fields.includes('minute');
    $('activity-cron').hidden = !fields.includes('cron');
}

// What the form says: { when, once } or { problem }.
function formSchedule() {
    const kind = $('activity-kind').value;
    const time = $('activity-time').value.slice(0, 5);
    const needsTime = KIND_FIELDS[kind].includes('time');
    if (needsTime && !/^[0-9]{2}:[0-9]{2}$/.test(time)) return { problem: 'Enter the time.' };
    const at = needsTime ? Number(time.slice(3)) + ' ' + Number(time.slice(0, 2)) : '';
    if (kind === 'daily') return { when: at + ' * * *', once: '' };
    if (kind === 'weekdays') return { when: at + ' * * 1-5', once: '' };
    if (kind === 'days') {
        const chosen = dayBoxes().filter((box) => box.checked).map((box) => box.value);
        if (chosen.length === 0) return { problem: 'Choose at least one day of the week.' };
        return { when: at + ' * * ' + chosen.join(','), once: '' };
    }
    if (kind === 'monthly') {
        const day = Number($('activity-monthday').value);
        if (!Number.isInteger(day) || day < 1 || day > 31) return { problem: 'The day of the month must be between 1 and 31.' };
        return { when: at + ' ' + day + ' * *', once: '' };
    }
    if (kind === 'hourly') {
        const minute = Number($('activity-minute').value);
        if ($('activity-minute').value === '' || !Number.isInteger(minute) || minute < 0 || minute > 59) {
            return { problem: 'The minute must be between 0 and 59.' };
        }
        return { when: minute + ' * * * *', once: '' };
    }
    if (kind === 'once') {
        const date = $('activity-date').value;
        if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)) return { problem: 'Enter the date.' };
        return { when: '', once: date + ' ' + time };
    }
    const cron = $('activity-cron').value.trim();
    if (cron === '') return { problem: 'Enter the cron expression: minute hour day-of-month month day-of-week.' };
    return { when: cron, once: '' };
}

function fillSchedule(activity) {
    const pad = (text) => String(text).padStart(2, '0');
    let kind = 'daily';
    let time = '08:00';
    let monthday = '1';
    let minute = '0';
    let date = '';
    let cron = '';
    let chosen = [];
    const when = activity.when || '';
    let m;
    if (activity.once) {
        kind = 'once';
        if (!activity.error) {
            date = activity.once.slice(0, 10);
            time = activity.once.slice(11);
        }
    } else if (activity.error) {
        kind = when ? 'custom' : 'daily';
        cron = when;
    } else if ((m = /^([0-9]{1,2}) ([0-9]{1,2}) \* \* \*$/.exec(when))) {
        time = pad(m[2]) + ':' + pad(m[1]);
    } else if ((m = /^([0-9]{1,2}) ([0-9]{1,2}) \* \* 1-5$/.exec(when))) {
        kind = 'weekdays';
        time = pad(m[2]) + ':' + pad(m[1]);
    } else if ((m = /^([0-9]{1,2}) ([0-9]{1,2}) \* \* ([0-7](?:,[0-7])*)$/.exec(when))) {
        kind = 'days';
        time = pad(m[2]) + ':' + pad(m[1]);
        chosen = m[3].split(',').map((day) => (day === '7' ? '0' : day));
    } else if ((m = /^([0-9]{1,2}) ([0-9]{1,2}) ([0-9]{1,2}) \* \*$/.exec(when))) {
        kind = 'monthly';
        time = pad(m[2]) + ':' + pad(m[1]);
        monthday = String(Number(m[3]));
    } else if ((m = /^([0-9]{1,2}) \* \* \* \*$/.exec(when))) {
        kind = 'hourly';
        minute = String(Number(m[1]));
    } else if (when) {
        kind = 'custom';
        cron = when;
    }
    $('activity-kind').value = kind;
    $('activity-time').value = time;
    $('activity-monthday').value = monthday;
    $('activity-minute').value = minute;
    $('activity-date').value = date;
    $('activity-cron').value = cron;
    for (const box of dayBoxes()) box.checked = chosen.includes(box.value);
    showKind();
}

function editorText() {
    return JSON.stringify([$('activity-name').value, $('activity-id').value, $('activity-text').value, formSchedule()]);
}

function editorDirty() {
    return editing !== null && editorText() !== editorClean;
}

function activityMessage(kind, text) {
    $('activity-message').className = 'message ' + kind;
    $('activity-message').textContent = text;
}

function closeEditor() {
    editing = null;
    clearTimeout(previewTimer);
    $('activity').hidden = true;
}

function openEditor(activity) {
    if (editorDirty() && !window.confirm('Discard the changes you have not saved?')) return;
    editing = activity || { create: true };
    $('activity-title').textContent = activity ? 'Edit "' + activity.name + '"' : 'New activity';
    $('activity-name').value = activity ? activity.name : '';
    $('activity-id').value = activity ? activity.id : '';
    $('activity-id').readOnly = Boolean(activity);
    $('activity-id').dataset.typed = activity ? '1' : '';
    $('activity-text').value = activity ? activity.text : '';
    fillSchedule(activity || {});
    activityMessage('', '');
    editorClean = editorText();
    $('activity').hidden = false;
    $('activity').scrollIntoView({ block: 'nearest' });
    $('activity-name').focus();
    preview();
}

// Until an ID is typed, it follows the name: "Morning email" gives "morning-email".
$('activity-name').addEventListener('input', () => {
    if (!editing || !editing.create || $('activity-id').dataset.typed) return;
    $('activity-id').value = $('activity-name').value.toLowerCase().normalize('NFD')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
});
$('activity-id').addEventListener('input', () => { $('activity-id').dataset.typed = '1'; });

// Says in words what the chosen schedule means and when it runs next.
async function preview() {
    const output = $('activity-preview');
    const chosen = formSchedule();
    if (chosen.problem) {
        output.className = 'hint';
        output.textContent = chosen.problem;
        return;
    }
    try {
        const answer = await api('POST', '/api/schedule/check', chosen);
        if (JSON.stringify(formSchedule()) !== JSON.stringify(chosen)) return;   // changed meanwhile
        if (answer.error) {
            output.className = 'message bad';
            output.textContent = answer.error;
        } else {
            output.className = 'hint';
            output.textContent = capitalize(answer.description) + '. ' + (answer.next.length
                ? 'Next runs: ' + answer.next.join(', ') + '.'
                : 'Its time is already past: it will not run.');
        }
    } catch (e) {
        output.className = 'message bad';
        output.textContent = e.message;
    }
}

function previewSoon() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(preview, 300);
}

$('activity-kind').addEventListener('change', () => { showKind(); preview(); });
for (const id of ['activity-time', 'activity-monthday', 'activity-minute', 'activity-date', 'activity-cron']) {
    $(id).addEventListener('input', previewSoon);
}
$('activity-days').addEventListener('change', preview);

$('activity-cancel').addEventListener('click', () => {
    if (editorDirty() && !window.confirm('Discard the changes you have not saved?')) return;
    closeEditor();
});

$('activity').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (editing === null) return;
    const chosen = formSchedule();
    if (chosen.problem) {
        activityMessage('bad', chosen.problem);
        return;
    }
    try {
        scheduleData = await api('POST', '/api/schedule/save', {
            create: editing.create === true,
            id: $('activity-id').value.trim(),
            name: $('activity-name').value.trim(),
            when: chosen.when,
            once: chosen.once,
            text: $('activity-text').value,
            hash: editing.hash || '',
        });
        const created = editing.create === true;
        closeEditor();
        drawSchedule();
        scheduleMessage('good', created ? 'Activity created.' : 'Activity saved.');
    } catch (e) {
        activityMessage('bad', e.message);
    }
});

// --- Journal and memory ------------------------------------------------------

async function loadJournalList() {
    const select = $('journal-select');
    const previous = select.value;
    try {
        days = (await api('GET', '/api/journal')).days;
    } catch (e) {
        $('journal-meta').textContent = e.message;
        return;
    }
    select.textContent = '';
    const memory = document.createElement('option');
    memory.value = 'memory';
    memory.textContent = 'Compact memory (journal/recent.md)';
    select.appendChild(memory);
    for (const day of days) {
        const option = document.createElement('option');
        option.value = day;
        option.textContent = 'Journal of ' + day;
        select.appendChild(option);
    }
    if (!setSelect(select, previous)) select.value = days.length ? days[0] : 'memory';
    await loadDocument();
}

async function loadDocument() {
    const choice = $('journal-select').value;
    const index = days.indexOf(choice);
    $('journal-newer').disabled = choice === 'memory' || index <= 0;
    $('journal-older').disabled = choice === 'memory' ? days.length === 0 : index >= days.length - 1;
    try {
        const doc = choice === 'memory'
            ? await api('GET', '/api/memory')
            : await api('GET', '/api/journal/day?date=' + encodeURIComponent(choice));
        $('journal-text').textContent = doc.text || '(empty)';
        let meta = doc.modified ? 'Last modified: ' + doc.modified + '.' : '';
        if (doc.truncated) meta += ' The file is long: only its last part is shown.';
        if (choice === 'memory') meta += ' Rewritten by the nightly job.';
        $('journal-meta').textContent = meta.trim();
    } catch (e) {
        $('journal-text').textContent = '';
        $('journal-meta').textContent = e.message;
    }
}

function moveDay(step) {
    const choice = $('journal-select').value;
    const index = choice === 'memory' ? -1 : days.indexOf(choice);
    const next = index + step;
    if (next < 0 || next >= days.length) return;
    $('journal-select').value = days[next];
    loadDocument();
}

$('journal-select').addEventListener('change', loadDocument);
$('journal-newer').addEventListener('click', () => moveDay(-1));
$('journal-older').addEventListener('click', () => moveDay(1));
$('journal-refresh').addEventListener('click', loadJournalList);

// --- Logs --------------------------------------------------------------------

async function loadLog() {
    const output = $('log-text');
    try {
        const answer = await api('GET', '/api/log?name=' + encodeURIComponent($('log-select').value) +
            '&lines=' + encodeURIComponent($('log-lines').value));
        output.textContent = answer.lines.length ? answer.lines.join('\n') : '(empty)';
        output.scrollTop = output.scrollHeight;
    } catch (e) {
        output.textContent = e.message;
    }
}

function logAuto() {
    clearInterval(logTimer);
    if ($('log-auto').checked && tab === 'logs') logTimer = setInterval(loadLog, 5000);
}

$('log-select').addEventListener('change', loadLog);
$('log-lines').addEventListener('change', loadLog);
$('log-refresh').addEventListener('click', loadLog);
$('log-auto').addEventListener('change', logAuto);

// --- Sections ----------------------------------------------------------------

function showTab(name) {
    tab = name;
    for (const button of $('tabs').querySelectorAll('button')) {
        button.classList.toggle('active', button.dataset.tab === name);
    }
    for (const id of ['overview', 'schedule', 'settings', 'rules', 'journal', 'logs']) {
        $('tab-' + id).hidden = id !== name;
    }
    if (name === 'schedule') loadSchedule();
    if (name === 'rules' && !rulesDirty()) loadRules();
    if (name === 'journal') loadJournalList();
    if (name === 'logs') loadLog();
    logAuto();
}

$('tabs').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button && button.dataset.tab) showTab(button.dataset.tab);
});

// --- Start -------------------------------------------------------------------

(async () => {
    try {
        const session = await api('GET', '/api/session');
        if (session.signedIn) showApp();
        else showLogin();
    } catch (e) {
        $('loading').textContent = e.message;
    }
})();
