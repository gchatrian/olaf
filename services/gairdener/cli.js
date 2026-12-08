// cli.js — the "olaf gairdener" command.
//
// Run by "olaf gairdener ARGS..." through script/services/lib/cli.js. Every
// subcommand asks the running Gairdener service through its local API: the limits
// and the checks are in the service, not here.

'use strict';

const lib = require('../lib/services.js');

const ID = lib.installationId();
const SERVICE = 'gairdener';
const VALUE_OPTIONS = ['--hours', '--why', '--until', '--device', '--after', '--battery'];
const FLAG_OPTIONS = ['--json', '--no-wait', '--manual'];
const OPENING_WAIT_SECONDS = 45;
const CLOSING_WAIT_SECONDS = 15;

class Failure extends Error {}

function out(text) { process.stdout.write(text + '\n'); }

function fail(message) { throw new Failure(message); }

function usage(text) { fail('use: ' + ID + ' gairdener ' + text); }

function help() {
    const c = ID + ' gairdener';
    out('Usage: ' + c + ' COMMAND');
    out('');
    out('  (no command), status             the devices, their sensors, valves and plans');
    out('  sensors [DEVICE]                 every sensor with its value, label and thresholds');
    out('  history DEVICE SENSOR [--hours N]   the readings of one sensor (default: 24 hours)');
    out('  weather [--hours N]              the weather forecast (default: 24 hours)');
    out('  water DEVICE SECONDS [--why TEXT]   open the valve for a number of seconds');
    out('  close DEVICE                     close the valve now');
    out('  measure DEVICE                   ask the device for a reading now');
    out('  plan [DEVICE]                    show the active plans');
    out('  plan set DEVICE [--until "YYYY-MM-DD HH:MM"] [--why TEXT] ACTION...');
    out('                                   replace the plan of a device. ACTION is');
    out('                                   "YYYY-MM-DD HH:MM water SECONDS" or "YYYY-MM-DD HH:MM measure"');
    out('  plan cancel DEVICE [--why TEXT]  cancel the plan of a device');
    out('  journal [--hours N]              what happened (default: 24 hours)');
    out('  note [--device DEVICE] TEXT...   add a line to the journal');
    out('  device [list]                    list the devices');
    out('  device add NAME [LABEL...]       add a device: gives the pairing code to type on its setup page');
    out('  device pair NAME                 a new pairing code, to set a device up again or to replace it');
    out('  device add --manual NAME [LABEL...]   add a device set up with a file: shows its password, once');
    out('  device password NAME             a new password for a device set up with a file');
    out('  device remove NAME               remove a device (its readings stay on disk)');
    out('  device label NAME LABEL...       change the label of a device');
    out('  device interval NAME SECONDS     seconds between two readings (60-3600)');
    out('  device calibrate NAME SENSOR DRY WET   raw values of a moisture sensor in dry air and in water');
    out('  device failsafe NAME off');
    out('  device failsafe NAME on SENSOR PERCENT SECONDS [--after HOURS] [--battery MILLIVOLTS]');
    out('                                   what the device does on its own when it cannot reach this computer');
    out('  sensor DEVICE SENSOR on|off      count a sensor, or ignore it');
    out('  sensor DEVICE SENSOR label TEXT...     what the sensor measures, such as "Tomatoes"');
    out('  sensor DEVICE SENSOR note TEXT...      a note about the sensor');
    out('  sensor DEVICE SENSOR limits DRY WET    moisture thresholds, in percent');
    out('  help                             show this list');
    out('');
    out('Times are local times of this computer. Add --json to any command for the raw answer.');
    out('Turn the service on or off, and change its settings, with: ' + ID + ' service help');
}

// --- Arguments ---------------------------------------------------------------

function parseArguments(list) {
    const words = [];
    const options = {};
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (VALUE_OPTIONS.includes(item)) {
            if (i + 1 >= list.length) fail('the option ' + item + ' needs a value.');
            options[item.slice(2)] = list[++i];
        } else if (item === '--help') {
            words.unshift('help');
        } else if (FLAG_OPTIONS.includes(item)) {
            options[item.slice(2)] = true;
        } else if (/^--[a-z]/.test(item)) {
            fail('unknown option ' + item + '. See: ' + ID + ' gairdener help');
        } else {
            words.push(item);
        }
    }
    return { words, options };
}

function wholeNumber(text, what) {
    if (typeof text !== 'string' || !/^-?[0-9]{1,7}$/.test(text)) fail(what + ' must be a whole number, not "' + text + '".');
    return Number(text);
}

function hoursOption(options, fallback) {
    if (options.hours === undefined) return fallback;
    const hours = wholeNumber(options.hours, 'the number of hours');
    if (hours < 1 || hours > 24 * 366) fail('the number of hours must be between 1 and ' + 24 * 366 + '.');
    return hours;
}

// "YYYY-MM-DD HH:MM", local time -> Unix seconds.
function localTime(date, time) {
    const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date);
    const t = /^(\d\d):(\d\d)$/.exec(time);
    if (!d || !t) return null;
    const value = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0);
    if (value.getFullYear() !== Number(d[1]) || value.getMonth() !== Number(d[2]) - 1 || value.getDate() !== Number(d[3]) ||
        value.getHours() !== Number(t[1]) || value.getMinutes() !== Number(t[2])) {
        return null;
    }
    return Math.floor(value.getTime() / 1000);
}

// --- Text ----------------------------------------------------------------------

function pad(n) { return String(n).padStart(2, '0'); }

function stamp(seconds) {
    const d = new Date(seconds * 1000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function plural(count, word) { return count + ' ' + word + (count === 1 ? '' : 's'); }

function ago(seconds, now) {
    if (!seconds) return 'never';
    const passed = Math.max(0, now - seconds);
    if (passed < 60) return 'just now';
    if (passed < 3600) return plural(Math.floor(passed / 60), 'minute') + ' ago';
    if (passed < 2 * 86400) return plural(Math.floor(passed / 3600), 'hour') + ' ago';
    return plural(Math.floor(passed / 86400), 'day') + ' ago';
}

function valueText(sensor) {
    if (sensor.value === null) return 'no reading yet';
    return sensor.value + (sensor.unit === '%' ? ' %' : ' ' + sensor.unit);
}

function row(label, text) { out('      ' + label.padEnd(10) + ' ' + text); }

function lowerFirst(text) {
    return /^Gairdener/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

// --- The service -----------------------------------------------------------------

async function api(method, path, body) {
    const answer = await lib.call(SERVICE, method, path, body);
    if (answer.status === 200) return answer.body;
    const message = answer.body && typeof answer.body.error === 'string' ? answer.body.error : 'the service answered ' + answer.status + '.';
    if (answer.status === 503 && message === 'The service is not running.') {
        fail('Gairdener is not running. Turn it on with: ' + ID + ' service on gairdener');
    }
    return fail(lowerFirst(message));
}

function query(values) {
    return Object.keys(values).map((key) => key + '=' + encodeURIComponent(values[key])).join('&');
}

async function deviceOf(id) {
    const state = await api('GET', '/state');
    const device = state.devices.find((item) => item.id === id);
    if (!device) fail('there is no device "' + id + '". List them with: ' + ID + ' gairdener device');
    return { state, device };
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// --- status, sensors -------------------------------------------------------------

function weatherLine(weather) {
    if (!weather.configured) return 'no forecast: the position is not set (LATITUDE and LONGITUDE in the settings)';
    if (!weather.available) return 'the forecast could not be read';
    return weather.rain12 + ' mm of rain in the next 12 hours, ' + weather.rain24 + ' mm in the next 24 hours' +
        (weather.maxTemperature === null ? '' : ', up to ' + weather.maxTemperature + ' \u00b0C');
}

function planLine(plan) {
    const left = plan.actions.filter((action) => action.status === 'pending' || action.status === 'running').length;
    return 'plan ' + plan.id + ', until ' + stamp(plan.until) + ': ' + left + ' of ' + plural(plan.actions.length, 'action') + ' still to run';
}

// What to say of a device that has no hardware paired with it yet.
function waitingText(device) {
    return device.pairing ? 'waiting for its device (pairing code valid until ' + stamp(device.pairing.until).slice(11) + ')' :
        'waiting for its device (get a pairing code with: ' + ID + ' gairdener device pair ' + device.id + ')';
}

function showDevice(device, now) {
    if (!device.paired) {
        out('  ' + device.id + (device.label !== device.id ? ' - "' + device.label + '"' : '') + ': ' + waitingText(device));
        return;
    }
    const link = device.connected ? 'connected' : 'NOT connected';
    out('  ' + device.id + (device.label !== device.id ? ' - "' + device.label + '"' : '') + ': ' + link +
        ', last reading ' + ago(device.lastSeen, now) + (device.silent ? ' (SILENT)' : '') +
        (device.firmware ? ', firmware ' + device.firmware : '') + (device.legacy ? ' (earlier protocol)' : ''));
    if (device.battery) {
        row('Battery', device.battery.mv + ' mV (' + device.battery.percent + '%)' + (device.battery.charging ? ', charging' : ''));
    }
    let valve = device.valve.state;
    if (device.valve.state === 'open') valve = 'OPEN since ' + stamp(device.valve.since).slice(11) + ', until ' + stamp(device.valve.until).slice(11);
    else if (device.valve.busy) valve = 'opening';
    row('Valve', valve + '; today ' + device.today.seconds + ' s in ' + plural(device.today.count, 'watering') + ', ' +
        device.today.left + ' s left' + (device.lastWatering ? '; last watering ' + ago(device.lastWatering, now) : ''));
    for (const sensor of device.sensors) {
        if (!sensor.enabled || ['signal', 'seconds', 'voltage'].includes(sensor.kind)) continue;
        row(sensor.id, valueText(sensor) + (sensor.level ? ' (' + sensor.level + ')' : '') +
            (sensor.label !== sensor.id ? ' - "' + sensor.label + '"' : ''));
    }
    if (device.plan) row('Plan', planLine(device.plan));
    const rule = device.config && device.config.failsafe;
    if (rule) {
        row('Failsafe', rule.enabled ? 'on: after ' + plural(rule.after_h, 'hour') + ' without this computer, ' + rule.dose_s +
            ' s at most once a day when ' + rule.sensor + ' is below ' + rule.below_pct + '%' :
            'off: the device never waters on its own');
    }
    if (device.pairing) row('Pairing', 'a new pairing code is valid until ' + stamp(device.pairing.until).slice(11));
}

function showStatus(state) {
    const s = state.settings;
    out('Gairdener ' + state.version + ' - ' + plural(state.devices.length, 'device') + '; the devices connect to port ' +
        state.broker.port + (state.broker.addresses.length > 0 ? ' of ' + state.broker.addresses.join(' or ') : ''));
    out('  Limits:    ' + s.MAX_DOSE_SECONDS + ' s per watering, ' + s.MAX_DAILY_SECONDS + ' s per device per day' +
        (s.MIN_INTERVAL_MINUTES > 0 ? ', ' + s.MIN_INTERVAL_MINUTES + ' min between two waterings' : '') +
        (s.MIN_BATTERY_MV > 0 ? ', battery at least ' + s.MIN_BATTERY_MV + ' mV' : ''));
    out('  Autonomy:  ' + (s.AUTONOMY === 'auto' ? 'auto (Olaf waters on its own within the limits, then reports)' :
        'ask (Olaf proposes a watering and waits for the OK)'));
    out('  Weather:   ' + weatherLine(state.weather));
    out('');
    if (state.devices.length === 0) {
        out('No device yet. Add one with: ' + ID + ' gairdener device add NAME');
        return;
    }
    for (const device of state.devices) showDevice(device, state.time);
}

function showSensors(state, only) {
    const devices = only ? state.devices.filter((device) => device.id === only) : state.devices;
    if (only && devices.length === 0) fail('there is no device "' + only + '". List them with: ' + ID + ' gairdener device');
    if (devices.length === 0) {
        out('No device yet. Add one with: ' + ID + ' gairdener device add NAME');
        return;
    }
    for (const device of devices) {
        out('Sensors of ' + device.id + (device.label !== device.id ? ' ("' + device.label + '")' : '') +
            ' - last reading ' + ago(device.lastSeen, state.time));
        if (device.sensors.length === 0) out('  (none yet: they appear with the first reading of the device)');
        const idWidth = Math.max(6, ...device.sensors.map((sensor) => sensor.id.length));
        const labelWidth = Math.max(5, ...device.sensors.map((sensor) => sensor.label.length));
        for (const sensor of device.sensors) {
            let text = '  ' + sensor.id.padEnd(idWidth) + '  ' + sensor.label.padEnd(labelWidth) + '  ';
            if (!sensor.enabled) text += '(off)';
            else {
                text += valueText(sensor).padEnd(12) + (sensor.level || '').padEnd(9);
                if (sensor.kind === 'moisture') text += ' dry below ' + sensor.dryBelow + ', wet above ' + sensor.wetAbove;
                if (sensor.raw !== null) text += '; raw ' + sensor.raw;
            }
            if (sensor.notes) text += '; note: ' + sensor.notes;
            out(text.replace(/\s+$/, ''));
        }
    }
}

// --- history, weather, journal ---------------------------------------------------

function showHistory(data) {
    const unit = data.unit === '%' ? ' %' : ' ' + data.unit;
    out('History of ' + data.sensor + (data.label !== data.sensor ? ' ("' + data.label + '")' : '') + ' of ' + data.device +
        ', last ' + plural(data.hours, 'hour') + ': ' + plural(data.stats.count, 'reading'));
    if (data.stats.count === 0) return;
    const change = Math.round((data.stats.last - data.stats.first) * 100) / 100;
    out('  Now ' + data.stats.last + unit + ', at the start ' + data.stats.first + unit + ' (change ' + (change > 0 ? '+' : '') + change +
        '); lowest ' + data.stats.min + ', highest ' + data.stats.max + ', average ' + data.stats.mean);
    out('  Waterings in the period: ' + data.waterings.length);
    for (const watering of data.waterings) out('    ' + stamp(watering.t) + '   ' + watering.seconds + ' s (' + watering.by + ')');
    // At most 24 lines: averages over equal intervals of a quarter of an hour or more.
    const step = Math.max(900, Math.ceil(data.hours * 3600 / 24 / 900) * 900);
    const buckets = new Map();
    for (const [time, value] of data.points) {
        const key = Math.floor(time / step) * step;
        const bucket = buckets.get(key) || { sum: 0, count: 0 };
        bucket.sum += value;
        bucket.count++;
        buckets.set(key, bucket);
    }
    out('  Averages over ' + (step >= 3600 ? plural(Math.round(step / 360) / 10, 'hour') : (step / 60) + ' minutes') + ':');
    for (const key of Array.from(buckets.keys()).sort((a, b) => a - b)) {
        const bucket = buckets.get(key);
        out('    ' + stamp(key) + '   ' + (Math.round(bucket.sum / bucket.count * 10) / 10));
    }
}

function showWeather(data) {
    if (!data.available) {
        out('No weather forecast. ' + data.reason);
        return;
    }
    const s = data.summary;
    out('Weather forecast (Open-Meteo, read at ' + stamp(data.read).slice(11) + ')');
    out('  Next 12 hours: ' + s.rain12 + ' mm of rain. Next 24 hours: ' + s.rain24 + ' mm of rain' +
        (s.maxTemperature === null ? '' : ', up to ' + s.maxTemperature + ' \u00b0C') + ', evapotranspiration ' + s.et024 + ' mm.');
    out('');
    const cell = (value, width, suffix) => (value === null ? '-' : value + (suffix || '')).padStart(width);
    out('  ' + 'Hour'.padEnd(16) + cell('\u00b0C', 7) + cell('Rain mm', 10) + cell('Chance', 8) + cell('ET0 mm', 9));
    for (const hour of data.hours) {
        out('  ' + stamp(hour.t) + cell(hour.temperature, 7) + cell(hour.rain, 10) + cell(hour.probability, 8, '%') + cell(hour.et0, 9));
    }
}

function showJournal(entries) {
    if (entries.length === 0) {
        out('Nothing in the journal in this period.');
        return;
    }
    for (const entry of entries) {
        out(stamp(entry.t) + '  ' + entry.kind.padEnd(8) + ' ' + (entry.device ? entry.device + ': ' : '') + entry.text);
    }
}

// --- plans -------------------------------------------------------------------------

function showPlan(device) {
    const plan = device.plan;
    if (!plan) {
        out('The device "' + device.id + '" has no active plan.');
        return;
    }
    out('Plan ' + plan.id + ' of ' + device.id + ' (' + plan.by + ', saved ' + stamp(plan.created) + ', until ' + stamp(plan.until) + ')');
    if (plan.why) out('  Reason: ' + plan.why);
    for (const action of plan.actions) {
        const what = action.type === 'water' ? 'water ' + action.seconds + ' s' : 'measure';
        out(('  ' + String(action.n).padStart(2) + '  ' + stamp(action.at) + '  ' + what.padEnd(12) + ' ' + action.status.padEnd(8) + ' ' +
            (action.result || '')).replace(/\s+$/, ''));
    }
}

function parseActions(words) {
    const text = words.join(' ').replace(/,/g, ' ').trim();
    if (text === '') usage('plan set DEVICE [--until "YYYY-MM-DD HH:MM"] [--why TEXT] ACTION...');
    const pattern = /^\s*(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)\s+(?:(water)\s+(\d{1,5})|(measure))(?=\s|$)/;
    const actions = [];
    let rest = text;
    while (rest.trim() !== '') {
        const match = pattern.exec(rest);
        if (!match) {
            fail('this is not an action: "' + rest.trim().slice(0, 60) + '". An action is "YYYY-MM-DD HH:MM water SECONDS" or "YYYY-MM-DD HH:MM measure".');
        }
        const at = localTime(match[1], match[2]);
        if (at === null) fail('"' + match[1] + ' ' + match[2] + '" is not a date and a time.');
        actions.push(match[3] ? { at, type: 'water', seconds: Number(match[4]) } : { at, type: 'measure' });
        rest = rest.slice(match[0].length);
    }
    return actions;
}

async function planCommand(words, options) {
    if (words[0] === 'set') {
        const id = words[1];
        if (!id) usage('plan set DEVICE [--until "YYYY-MM-DD HH:MM"] [--why TEXT] ACTION...');
        const body = { device: id, actions: parseActions(words.slice(2)), why: options.why || '' };
        if (options.until !== undefined) {
            const parts = String(options.until).trim().split(/[ T]/);
            const until = parts.length === 2 ? localTime(parts[0], parts[1]) : null;
            if (until === null) fail('"' + options.until + '" is not a date and a time (YYYY-MM-DD HH:MM).');
            body.until = until;
        }
        const answer = await api('POST', '/plan', body);
        if (options.json) return out(JSON.stringify(answer));
        out('Plan ' + answer.id + ' saved.');
        return showPlan((await deviceOf(id)).device);
    }
    if (words[0] === 'cancel') {
        if (!words[1]) usage('plan cancel DEVICE [--why TEXT]');
        const answer = await api('POST', '/plan/cancel', { device: words[1], why: options.why || '' });
        return out(options.json ? JSON.stringify(answer) : 'Plan ' + answer.id + ' of "' + words[1] + '" cancelled.');
    }
    const state = await api('GET', '/state');
    if (words[0]) {
        const device = state.devices.find((item) => item.id === words[0]);
        if (!device) fail('there is no device "' + words[0] + '". List them with: ' + ID + ' gairdener device');
        return options.json ? out(JSON.stringify({ plan: device.plan })) : showPlan(device);
    }
    if (options.json) return out(JSON.stringify(state.devices.map((device) => ({ device: device.id, plan: device.plan }))));
    if (state.devices.length === 0) return out('No device yet.');
    for (const device of state.devices) showPlan(device);
    return undefined;
}

// --- valve -------------------------------------------------------------------------

async function waterCommand(words, options) {
    const id = words[0];
    if (!id || words.length !== 2) usage('water DEVICE SECONDS [--why TEXT]');
    const seconds = wholeNumber(words[1], 'the number of seconds');
    const started = Math.floor(Date.now() / 1000);
    const answer = await api('POST', '/water', { device: id, seconds, why: options.why || '' });
    if (options.json) return out(JSON.stringify(answer));
    if (options['no-wait']) return out('Watering of "' + id + '" requested: ' + seconds + ' seconds.');
    // The device confirms the opening within some seconds; a short dose may already be over.
    for (let i = 0; i < OPENING_WAIT_SECONDS; i++) {
        await sleep(1000);
        const { state, device } = await deviceOf(id);
        if (device.valve.state === 'open' && device.valve.busy) {
            return out('The valve of "' + id + '" is open: it closes after ' + seconds + ' seconds.');
        }
        if (!device.valve.busy) {
            const recent = state.journal.filter((entry) => entry.device === id && entry.t >= started - 1);
            const failed = recent.find((entry) => entry.text.startsWith('Watering failed: '));
            if (failed) fail('the watering failed: ' + failed.text.slice('Watering failed: '.length));
            const done = recent.find((entry) => entry.text.startsWith('Watering done: '));
            if (done) return out(done.text);
            fail('the watering did not start. See: ' + ID + ' gairdener journal');
        }
    }
    return fail('the device has not confirmed the opening yet. See: ' + ID + ' gairdener status');
}

async function closeCommand(words, options) {
    const id = words[0];
    if (!id) usage('close DEVICE');
    const answer = await api('POST', '/close', { device: id });
    if (options.json) return out(JSON.stringify(answer));
    for (let i = 0; i < CLOSING_WAIT_SECONDS; i++) {
        await sleep(1000);
        const { device } = await deviceOf(id);
        if (device.valve.state === 'closed' && !device.valve.busy) return out('The valve of "' + id + '" is closed.');
    }
    return fail('the device has not confirmed the closing yet: the service keeps asking. See: ' + ID + ' gairdener status');
}

// --- devices and sensors -------------------------------------------------------------

// The pairing code and what to do with it.
function showPairing(answer, title) {
    out(title);
    out('');
    out('  Pairing code:  ' + answer.code + '   (valid until ' + stamp(answer.until).slice(11) + ')');
    out('');
    out('On the device:');
    out('  1. Power it. A device that was never set up opens the Wi-Fi network "Gairdener-XXXX".');
    out('     To set up again a device that already was: power it first, then, while its light');
    out('     blinks fast (the first 5 seconds), hold its BOOTSEL button for 3 seconds.');
    out('  2. Join that network with a phone or a computer and open http://192.168.4.1');
    out('  3. Enter the name and the password of your Wi-Fi network, and the pairing code.');
    out('');
    out('The device finds this computer by itself and shows as connected in:');
    out('  ' + ID + ' gairdener status');
    if (answer.addresses.length > 0) {
        out('If it does not find it, enter under "Advanced" on that page the address ' + answer.addresses.join(' or ') +
            ' and the port ' + answer.port + '.');
    }
    out('A new code, when this one has expired:');
    out('  ' + ID + ' gairdener device pair ' + answer.id);
}

function showCredentials(answer, title) {
    out(title);
    out('');
    out('  Device name:  ' + answer.id);
    out('  Password:     ' + answer.password);
    out('  Server:       ' + (answer.addresses.length > 0 ? answer.addresses.join(' or ') : 'the address of this computer') +
        ', port ' + answer.port);
    out('');
    out('The password is shown only now: copy it into the file settings.py of the device');
    out('(see the firmware guide of Gairdener). A lost password is replaced with:');
    out('  ' + ID + ' gairdener device password ' + answer.id);
}

async function deviceCommand(words, options) {
    const action = words[0] || 'list';
    const id = words[1];
    const json = (answer) => out(JSON.stringify(answer));
    switch (action) {
        case 'list': {
            const state = await api('GET', '/state');
            if (options.json) return json(state.devices);
            if (state.devices.length === 0) return out('No device yet. Add one with: ' + ID + ' gairdener device add NAME');
            const width = Math.max(...state.devices.map((device) => device.id.length));
            for (const device of state.devices) {
                const label = device.label !== device.id ? ' - "' + device.label + '"' : '';
                if (!device.paired) {
                    out('  ' + device.id.padEnd(width) + '   ' + waitingText(device) + label);
                    continue;
                }
                out('  ' + device.id.padEnd(width) + '   ' + (device.connected ? 'connected    ' : 'not connected') + '   last reading ' +
                    ago(device.lastSeen, state.time) + (device.firmware ? ', firmware ' + device.firmware : '') + label);
            }
            return undefined;
        }
        case 'add': {
            if (!id) usage('device add [--manual] NAME [LABEL...]');
            const answer = await api('POST', '/device/add', { id, label: words.slice(2).join(' '), manual: options.manual === true });
            if (options.json) return json(answer);
            return options.manual ? showCredentials(answer, 'Device "' + id + '" added.') :
                showPairing(answer, 'Device "' + id + '" added. It waits for its hardware.');
        }
        case 'pair': {
            if (!id) usage('device pair NAME');
            const answer = await api('POST', '/device/pair', { id });
            return options.json ? json(answer) : showPairing(answer, 'New pairing code for the device "' + id + '".');
        }
        case 'remove': {
            if (!id) usage('device remove NAME');
            const answer = await api('POST', '/device/remove', { id });
            return options.json ? json(answer) : out('Device "' + id + '" removed. Its readings stay in the data folder of the service.');
        }
        case 'password': {
            if (!id) usage('device password NAME');
            const answer = await api('POST', '/device/password', { id });
            return options.json ? json(answer) : showCredentials(answer, 'New password for the device "' + id + '". The previous one no longer works.');
        }
        case 'label': {
            if (!id || words.length < 3) usage('device label NAME LABEL...');
            const answer = await api('POST', '/device/label', { id, label: words.slice(2).join(' ') });
            return options.json ? json(answer) : out('Label of "' + id + '" saved.');
        }
        case 'interval': {
            if (!id || words.length !== 3) usage('device interval NAME SECONDS');
            const answer = await api('POST', '/device/config', { id, publish_s: wholeNumber(words[2], 'the number of seconds') });
            return options.json ? json(answer) : out('The device "' + id + '" confirmed: one reading every ' + words[2] + ' seconds.');
        }
        case 'calibrate': {
            if (!id || words.length !== 5) usage('device calibrate NAME SENSOR DRY WET');
            const answer = await api('POST', '/device/config', {
                id, soil: { [words[2]]: [wholeNumber(words[3], 'the dry value'), wholeNumber(words[4], 'the wet value')] },
            });
            return options.json ? json(answer) : out('The device "' + id + '" confirmed the calibration of ' + words[2] + '.');
        }
        case 'failsafe': {
            if (!id || (words[2] !== 'on' && words[2] !== 'off')) {
                usage('device failsafe NAME off | on SENSOR PERCENT SECONDS [--after HOURS] [--battery MILLIVOLTS]');
            }
            const { device } = await deviceOf(id);
            const current = device.config && device.config.failsafe ? device.config.failsafe : null;
            let failsafe;
            if (words[2] === 'off') {
                failsafe = Object.assign({ after_h: 24, sensor: 'soil1', below_pct: 30, dose_s: 45, min_vbat_mv: 3300 }, current, { enabled: false });
            } else {
                if (words.length !== 6) usage('device failsafe NAME on SENSOR PERCENT SECONDS [--after HOURS] [--battery MILLIVOLTS]');
                failsafe = {
                    enabled: true, sensor: words[3],
                    below_pct: wholeNumber(words[4], 'the moisture threshold'),
                    dose_s: wholeNumber(words[5], 'the number of seconds'),
                    after_h: options.after !== undefined ? wholeNumber(options.after, 'the number of hours') : (current ? current.after_h : 24),
                    min_vbat_mv: options.battery !== undefined ? wholeNumber(options.battery, 'the battery voltage') :
                        (current ? current.min_vbat_mv : 3300),
                };
            }
            const answer = await api('POST', '/device/config', { id, failsafe });
            if (options.json) return json(answer);
            return out(failsafe.enabled ?
                'The device "' + id + '" confirmed: after ' + plural(failsafe.after_h, 'hour') + ' without this computer, it waters for ' +
                    failsafe.dose_s + ' seconds, at most once a day, when ' + failsafe.sensor + ' is below ' + failsafe.below_pct + '%.' :
                'The device "' + id + '" confirmed: it never waters on its own.');
        }
        default:
            return usage('device [list|add|pair|remove|password|label|interval|calibrate|failsafe]');
    }
}

async function sensorCommand(words, options) {
    const [device, sensor, action] = words;
    const rest = words.slice(3);
    const text = 'sensor DEVICE SENSOR on|off | label TEXT... | note TEXT... | limits DRY WET';
    if (!device || !sensor || !action) usage(text);
    const body = { device, sensor };
    let done;
    switch (action) {
        case 'on': case 'off':
            body.enabled = action === 'on';
            done = 'Sensor ' + sensor + ' of "' + device + '" is ' + action + '.';
            break;
        case 'label':
            if (rest.length === 0) usage(text);
            body.label = rest.join(' ');
            done = 'Label of ' + sensor + ' saved.';
            break;
        case 'note':
            body.notes = rest.join(' ');
            done = rest.length === 0 ? 'Note of ' + sensor + ' removed.' : 'Note of ' + sensor + ' saved.';
            break;
        case 'limits':
            if (rest.length !== 2) usage(text);
            body.dryBelow = wholeNumber(rest[0], 'the dry threshold');
            body.wetAbove = wholeNumber(rest[1], 'the wet threshold');
            done = 'Thresholds of ' + sensor + ' saved: dry below ' + rest[0] + '%, wet above ' + rest[1] + '%.';
            break;
        default:
            usage(text);
    }
    const answer = await api('POST', '/sensor', body);
    return out(options.json ? JSON.stringify(answer) : done);
}

// --- Main ------------------------------------------------------------------------

async function main() {
    const { words, options } = parseArguments(process.argv.slice(2));
    const command = words.shift() || 'status';
    switch (command) {
        case 'status': {
            const state = await api('GET', '/state');
            return options.json ? out(JSON.stringify(state)) : showStatus(state);
        }
        case 'sensors': {
            const state = await api('GET', '/state');
            if (options.json) {
                const devices = words[0] ? state.devices.filter((device) => device.id === words[0]) : state.devices;
                return out(JSON.stringify(devices.map((device) => ({ device: device.id, lastSeen: device.lastSeen, sensors: device.sensors }))));
            }
            return showSensors(state, words[0]);
        }
        case 'history': {
            if (words.length !== 2) usage('history DEVICE SENSOR [--hours N]');
            const data = await api('GET', '/history?' + query({ device: words[0], sensor: words[1], hours: hoursOption(options, 24) }));
            return options.json ? out(JSON.stringify(data)) : showHistory(data);
        }
        case 'weather': {
            const hours = hoursOption(options, 24);
            if (hours > 72) fail('the forecast covers at most 72 hours.');
            const data = await api('GET', '/weather?' + query({ hours }));
            return options.json ? out(JSON.stringify(data)) : showWeather(data);
        }
        case 'journal': {
            const data = await api('GET', '/journal?' + query({ hours: hoursOption(options, 24) }));
            return options.json ? out(JSON.stringify(data)) : showJournal(data.entries);
        }
        case 'note': {
            if (words.length === 0) usage('note [--device DEVICE] TEXT...');
            const answer = await api('POST', '/note', { device: options.device || '', text: words.join(' ') });
            return out(options.json ? JSON.stringify(answer) : 'Note added to the journal.');
        }
        case 'water': return waterCommand(words, options);
        case 'close': return closeCommand(words, options);
        case 'measure': {
            if (!words[0]) usage('measure DEVICE');
            const answer = await api('POST', '/measure', { device: words[0] });
            return out(options.json ? JSON.stringify(answer) : 'Reading requested from "' + words[0] + '": it arrives within a few seconds.');
        }
        case 'plan': return planCommand(words, options);
        case 'device': return deviceCommand(words, options);
        case 'sensor': return sensorCommand(words, options);
        case 'help': case '-h': return help();
        default:
            return fail('unknown command "' + command + '". See: ' + ID + ' gairdener help');
    }
}

main().catch((e) => {
    if (e instanceof Failure || e instanceof lib.ServiceError) {
        process.stderr.write('Error: ' + e.message + '\n');
        process.exitCode = 1;
        return;
    }
    process.stderr.write('Error: ' + (e && e.stack ? e.stack : e) + '\n');
    process.exitCode = 1;
});
