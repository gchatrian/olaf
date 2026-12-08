// garden.js — what the Gairdener service does with its devices.
//
//   readings   every message of a device becomes a line of its data file and the
//              current value of its sensors
//   valve      every opening passes the limits of the settings, whoever asks; the
//              service follows it until the device confirms the closing
//   plans      one active plan per device: timed waterings and readings
//   alerts     silent device, low battery, failed watering, valve that may be open
//   pairing    a new device proves who it is with a code typed by its owner, and
//              receives its name and its password
//
// The protocol with the devices is described in docs/gairdener-firmware.md.

'use strict';

const crypto = require('node:crypto');
const os = require('node:os');
const { dayOf } = require('./store.js');

const DEVICE_ID = /^[a-z][a-z0-9-]{1,23}$/;
const SENSOR_ID = /^[a-z][a-z0-9]{0,15}$/;
const FIELD = /^([a-z][a-z0-9]{0,15})_(raw|pct|mV|dBm|C|hPa|s)$/;
const KINDS = {
    pct: { kind: 'moisture', unit: '%' },
    mV: { kind: 'voltage', unit: 'mV' },
    dBm: { kind: 'signal', unit: 'dBm' },
    C: { kind: 'temperature', unit: '°C' },
    hPa: { kind: 'pressure', unit: 'hPa' },
    s: { kind: 'seconds', unit: 's' },
};
const CAPABILITIES = ['water', 'config'];
const BY = ['command', 'dashboard', 'plan', 'device'];
const DEVICES_MAX = 16;
const SENSORS_MAX = 24;
const PAYLOAD_MAX = 2048;
const CONFIRM_SECONDS = 40;        // time a device has to confirm an opening or a closing
const RETRY_SECONDS = 20;          // between two "close" commands that were not confirmed
const CLOSE_ATTEMPTS = 4;
const PLAN_ACTIONS_MAX = 48;
const PLAN_DAYS_MAX = 7;
const PLAN_LATE_SECONDS = 600;     // an action is still run when it is this late
const ACK_SECONDS = 10;
const PAIR_USER = '$pair';         // the user name of a device that is being paired
const PAIR_PREFIX = PAIR_USER + '/';
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I: read aloud, typed on a phone
const PAIR_MINUTES = 15;
const PAIR_HELLO_SECONDS = 30;

// Voltage of a single lithium cell at rest, in millivolts, and the charge left.
const BATTERY_CURVE = [[4200, 100], [4100, 90], [4000, 80], [3900, 70], [3800, 60], [3700, 45],
    [3600, 35], [3500, 25], [3400, 15], [3300, 10], [3200, 5], [3000, 0]];
const CHARGING_MARGIN_MV = 200;    // the panel charges when it is this much above the battery

// "1 watering", "2 waterings".
function counted(count, word) { return count + ' ' + word + (count === 1 ? '' : 's'); }

function batteryPercent(mv) {
    if (typeof mv !== 'number') return null;
    if (mv >= BATTERY_CURVE[0][0]) return 100;
    for (let i = 0; i < BATTERY_CURVE.length - 1; i++) {
        const [high, highPercent] = BATTERY_CURVE[i];
        const [low, lowPercent] = BATTERY_CURVE[i + 1];
        if (mv >= low) return Math.round(lowPercent + (mv - low) / (high - low) * (highPercent - lowPercent));
    }
    return 0;
}

function pad(n) { return String(n).padStart(2, '0'); }

function clock(seconds) {
    const d = new Date(seconds * 1000);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function dayAndClock(seconds) {
    return dayOf(seconds) + ' ' + clock(seconds);
}

function oneLine(value, max) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function createGarden(parts) {
    const { lib, ctx, store, weather } = parts;
    const { registry, state } = store;
    const ServiceError = lib.ServiceError;
    let broker = null;
    const live = {};                   // per device, not kept across restarts
    const pairings = new Map();        // device ID -> { code, until }: in memory only
    const pairTimers = new Map();      // name of a pairing connection -> its timer

    const limits = {
        dose: Number(ctx.settings.MAX_DOSE_SECONDS),
        daily: Number(ctx.settings.MAX_DAILY_SECONDS),
        interval: Number(ctx.settings.MIN_INTERVAL_MINUTES),
        battery: Number(ctx.settings.MIN_BATTERY_MV),
        silent: Number(ctx.settings.SILENT_MINUTES),
    };
    const reportAll = ctx.settings.REPORT === 'all';

    function now() { return Math.floor(Date.now() / 1000); }

    function refuse(message, transient) {
        const error = new ServiceError(409, message);
        error.transient = transient === true;
        return error;
    }

    function invalid(message) { return new ServiceError(400, message); }

    function need(id) {
        if (typeof id !== 'string' || id === '') throw invalid('The name of the device is missing.');
        if (!Object.prototype.hasOwnProperty.call(registry.devices, id)) {
            throw new ServiceError(404, 'There is no device "' + oneLine(String(id), 30) + '".');
        }
        return registry.devices[id];
    }

    function labelOf(id) { return registry.devices[id].label || id; }

    function liveOf(id) {
        if (!live[id]) live[id] = { hello: false, maxOpen: 0, op: null, acks: new Map() };
        return live[id];
    }

    function stateOf(id) {
        let st = state.devices[id];
        if (!st) {
            st = state.devices[id] = {};
        }
        if (!st.values || typeof st.values !== 'object') st.values = {};
        if (!st.valve || typeof st.valve !== 'object') st.valve = { state: 'unknown', since: 0, until: 0, by: '' };
        if (!st.today || typeof st.today !== 'object') st.today = { day: '', seconds: 0, count: 0 };
        const today = dayOf(now());
        if (st.today.day !== today) st.today = { day: today, seconds: 0, count: 0 };
        return st;
    }

    function capable(id, capability) {
        const device = registry.devices[id];
        return liveOf(id).hello && Array.isArray(device.caps) && device.caps.includes(capability);
    }

    function send(id, topic, payload) {
        return broker !== null && broker.publish(id, id + '/control/' + topic, payload);
    }

    function commandId() { return crypto.randomBytes(4).toString('hex'); }

    // --- Plans: the action a watering belongs to ---

    function updateAction(id, reference, status, result) {
        if (!reference) return;
        const plan = store.readPlan(id);
        if (!plan || plan.id !== reference.plan) return;
        const action = plan.actions.find((item) => item.n === reference.n);
        if (!action) return;
        action.status = status;
        action.result = result;
        action.doneAt = now();
        store.writePlan(plan);
    }

    // --- Valve -------------------------------------------------------------------

    function valveAlert(id, reason) {
        const st = stateOf(id);
        if (st.valveAlerted) return;
        st.valveAlerted = true;
        store.journal('alert', id, 'The valve may still be open: ' + reason);
        ctx.notify('the valve of "' + labelOf(id) + '" may still be open: ' + reason + ' Check it.',
            { key: 'valve-' + id, keepHours: 24 });
        store.saveState();
    }

    function finishWatering(id, op, time) {
        const st = stateOf(id);
        const actual = Math.max(1, time - op.openedAt);
        // The dose was counted when the watering was accepted: what counts is how long
        // the valve really stayed open.
        st.today.seconds = Math.max(0, st.today.seconds + actual - op.seconds);
        st.countedOpen = 0;
        st.lastEnd = time;
        store.journal('watering', id, 'Watering done: ' + actual + ' seconds (' + op.by + ').');
        if (reportAll) {
            ctx.notify('watering of "' + labelOf(id) + '" done: ' + actual + ' seconds (' + op.by + ').');
        }
        updateAction(id, op.action, 'done', actual + ' seconds');
        liveOf(id).op = null;
    }

    function failWatering(id, op, reason) {
        const st = stateOf(id);
        if (op.phase === 'opening') {
            // The valve never opened: the dose does not count.
            st.today.seconds = Math.max(0, st.today.seconds - op.seconds);
            st.today.count = Math.max(0, st.today.count - 1);
        }
        store.journal('alert', id, 'Watering failed: ' + reason);
        ctx.notify('watering of "' + labelOf(id) + '" failed: ' + reason, { key: 'water-' + id });
        updateAction(id, op.action, 'failed', reason);
        liveOf(id).op = null;
        store.saveState();
    }

    // water(id, seconds, by, why, options) : starts a watering, or throws the reason of the refusal.
    function water(id, seconds, by, why, options) {
        need(id);
        const quiet = options && options.quiet;
        const st = stateOf(id);
        const lv = liveOf(id);
        const time = now();
        if (!Number.isInteger(seconds) || seconds < 1) {
            throw invalid('The dose must be a whole number of seconds, at least 1.');
        }
        let refusal = null;
        const battery = st.values.vbat;
        if (seconds > limits.dose) {
            refusal = refuse('The dose is longer than the limit of ' + limits.dose + ' seconds.');
        } else if (!broker.connected(id)) {
            refusal = refuse('The device "' + id + '" is not connected.', true);
        } else if (lv.op || st.valve.state === 'open') {
            refusal = refuse('The valve of "' + id + '" is already open.', true);
        } else if (lv.maxOpen > 0 && seconds > lv.maxOpen) {
            // The device has a limit of its own, which it tells when it connects.
            refusal = refuse('The device "' + id + '" keeps its valve open for ' + lv.maxOpen + ' seconds at most.');
        } else if (st.today.seconds + seconds > limits.daily) {
            refusal = refuse('The daily limit of ' + limits.daily + ' seconds would be exceeded: ' +
                st.today.seconds + ' used today.');
        } else if (limits.interval > 0 && st.lastEnd && time - st.lastEnd < limits.interval * 60) {
            refusal = refuse('The previous watering ended ' + Math.floor((time - st.lastEnd) / 60) +
                ' minutes ago: the minimum interval is ' + limits.interval + ' minutes.');
        } else if (limits.battery > 0 && battery && time - battery.time <= 3600 && battery.value < limits.battery) {
            refusal = refuse('The battery is low (' + Math.round(battery.value) + ' mV): the minimum is ' +
                limits.battery + ' mV.');
        }
        if (!refusal) {
            const legacy = !capable(id, 'water');
            const command = commandId();
            const sent = legacy ? send(id, 'valve', 'open') : send(id, 'water', JSON.stringify({ id: command, seconds }));
            if (!sent) refusal = refuse('The device "' + id + '" is not connected.', true);
            else {
                lv.op = {
                    id: command, seconds, by, why: why || '', phase: 'opening', sentAt: time, legacy,
                    action: options && options.action ? options.action : null, attempts: 0,
                };
                st.today.seconds += seconds;
                st.today.count += 1;
                store.journal('watering', id, 'Watering requested: ' + seconds + ' seconds (' + by + ')' +
                    (why ? ': ' + why : '.'));
                store.saveState();
                return { ok: true, id: command, seconds };
            }
        }
        if (!quiet) store.journal('refused', id, 'Watering of ' + seconds + ' seconds refused (' + by + '): ' + refusal.message);
        throw refusal;
    }

    // close(id, by) : asks the device to close its valve now.
    function close(id, by) {
        need(id);
        const st = stateOf(id);
        const lv = liveOf(id);
        const time = now();
        if (!send(id, 'valve', 'close')) {
            // Remembered: the command is sent as soon as the device is connected again.
            const remembered = lv.op !== null || st.valve.state === 'open';
            if (lv.op) lv.op.stop = true;
            else if (remembered) st.closeDue = time;
            store.saveState();
            throw refuse('The device "' + id + '" is not connected' +
                (remembered ? ': the valve will be closed as soon as it reconnects.' : '.'), true);
        }
        if (lv.op && lv.op.phase !== 'opening') {
            lv.op.phase = 'closing';
            lv.op.closeDeadline = time + CONFIRM_SECONDS;
            lv.op.attempts = 1;
        } else if (lv.op) {
            failWatering(id, lv.op, 'it was stopped before the valve opened.');
        } else if (st.valve.state !== 'closed') {
            st.closeDue = time + RETRY_SECONDS;
            st.closeAttempts = 1;
        }
        store.journal('valve', id, 'Closing requested (' + by + ').');
        store.saveState();
        return { ok: true };
    }

    function onValveEvent(id, data) {
        if (data.valve_state !== 0 && data.valve_state !== 1) return;
        const time = now();
        const st = stateOf(id);
        const lv = liveOf(id);
        const op = lv.op;
        const origin = typeof data.by === 'string' && /^[a-z]{1,12}$/.test(data.by) ? data.by : 'device';
        store.appendData(id, { t: time, valve: data.valve_state, by: op ? op.by : origin });
        if (data.valve_state === 1) {
            st.valveAlerted = false;
            if (op && op.phase === 'opening') {
                op.phase = 'open';
                op.openedAt = time;
                op.closeAt = time + op.seconds;
                st.valve = { state: 'open', since: time, until: op.closeAt, by: op.by };
                st.countedOpen = op.seconds;
                // When nobody follows the watering any more (a restart of the service),
                // this is when a "close" is sent anyway.
                st.closeDue = op.legacy ? op.closeAt : op.closeAt + CONFIRM_SECONDS;
            } else if (!op && st.valve.state !== 'open') {
                // Opened by the device itself: its failsafe, or its console. No opening
                // lasts longer than the limit, whoever started it. A device that repeats
                // "open" while it is open does not move that limit.
                st.valve = { state: 'open', since: time, until: time + limits.dose, by: 'device' };
                st.openedBy = origin;
                st.countedOpen = 0;
                st.closeDue = time + limits.dose;
                store.journal('valve', id, 'The valve was opened by the device itself (' + origin + ').');
            }
        } else {
            const wasOpen = st.valve.state === 'open';
            const since = st.valve.since;
            st.valve = { state: 'closed', since: time, until: 0, by: op ? op.by : origin };
            st.closeDue = 0;
            st.closeAttempts = 0;
            st.valveAlerted = false;
            if (op && (op.phase === 'open' || op.phase === 'closing')) {
                finishWatering(id, op, time);
            } else if (!op && wasOpen && since > 0) {
                const seconds = Math.max(1, time - since);
                if (st.countedOpen) {
                    // A watering of the service that it stopped following (a restart, a
                    // confirmation that came late): its dose was already counted.
                    st.today.seconds = Math.max(0, st.today.seconds + seconds - st.countedOpen);
                    store.journal('watering', id, 'Watering ended: ' + seconds + ' seconds.');
                } else {
                    // What started it is what the device said when it opened, not who closed it.
                    st.today.seconds += seconds;
                    st.today.count += 1;
                    store.journal('watering', id, 'Watering by the device itself: ' + seconds + ' seconds (' +
                        (st.openedBy || origin) + ').');
                }
                st.lastEnd = time;
            }
            st.countedOpen = 0;
            st.openedBy = '';
        }
        store.saveState();
    }

    // Once a second: follows the waterings in progress.
    function valveTick() {
        const time = now();
        for (const id of Object.keys(registry.devices)) {
            const st = stateOf(id);
            const lv = liveOf(id);
            const op = lv.op;
            if (op) {
                if (op.stop && op.phase === 'open' && send(id, 'valve', 'close')) {
                    // A closing that was asked while the device was away.
                    op.stop = false;
                    op.phase = 'closing';
                    op.attempts = 1;
                    op.closeDeadline = time + CONFIRM_SECONDS;
                }
                if (op.phase === 'opening' && time - op.sentAt > CONFIRM_SECONDS) {
                    send(id, 'valve', 'close');
                    failWatering(id, op, 'the device did not confirm the opening.');
                } else if (op.phase === 'open' && time >= op.closeAt + (op.legacy ? 0 : CONFIRM_SECONDS)) {
                    // An earlier firmware is closed by the service; a current one closes on
                    // its own, and is told to close only if it did not report it.
                    send(id, 'valve', 'close');
                    op.phase = 'closing';
                    op.attempts = 1;
                    op.closeDeadline = time + (op.legacy ? CONFIRM_SECONDS : RETRY_SECONDS);
                } else if (op.phase === 'closing' && time > op.closeDeadline) {
                    if (op.attempts < CLOSE_ATTEMPTS) {
                        send(id, 'valve', 'close');
                        op.attempts++;
                        op.closeDeadline = time + RETRY_SECONDS;
                    } else {
                        updateAction(id, op.action, 'failed', 'The closing was not confirmed.');
                        lv.op = null;
                        st.closeDue = time;
                        st.closeAttempts = 0;
                        valveAlert(id, broker.connected(id) ? 'the device did not confirm the closing.' :
                            'the device disconnected during a watering.');
                    }
                }
            } else if (st.closeDue && time >= st.closeDue && st.valve.state !== 'closed') {
                // An opening nobody follows: keep asking for the closing.
                if (send(id, 'valve', 'close')) st.closeAttempts = (st.closeAttempts || 0) + 1;
                st.closeDue = time + RETRY_SECONDS;
                if ((st.closeAttempts || 0) >= CLOSE_ATTEMPTS) {
                    // Asked several times, never confirmed: stop asking until the device reconnects.
                    st.closeDue = 0;
                    valveAlert(id, 'the device did not confirm the closing.');
                } else if (st.valve.state === 'open' && st.valve.until > 0 && time - st.valve.until > 120 &&
                    !broker.connected(id)) {
                    valveAlert(id, 'the device is not connected.');
                }
                store.touchState();
            }
        }
    }

    // --- Messages of the devices -------------------------------------------------

    function onTelemetry(id, data) {
        const time = now();
        const device = registry.devices[id];
        const st = stateOf(id);
        const lv = liveOf(id);
        const values = {};
        const raws = {};
        let registryChanged = false;
        if (!device.sensors || typeof device.sensors !== 'object') device.sensors = {};
        for (const key of Object.keys(data)) {
            const value = data[key];
            if (key === 'fw') {
                if (typeof value === 'string' && /^[0-9A-Za-z.-]{1,20}$/.test(value) && device.firmware !== value) {
                    device.firmware = value;
                    registryChanged = true;
                }
                continue;
            }
            if (typeof value !== 'number' || !isFinite(value)) continue;
            const match = FIELD.exec(key);
            if (!match) continue;
            const sensor = match[1];
            if (match[2] === 'raw') {
                raws[sensor] = Math.round(value);
                continue;
            }
            if (!Object.prototype.hasOwnProperty.call(device.sensors, sensor)) {
                if (Object.keys(device.sensors).length >= SENSORS_MAX) continue;
                const entry = { label: sensor, kind: KINDS[match[2]].kind, unit: KINDS[match[2]].unit, enabled: true, notes: '' };
                if (entry.kind === 'moisture') {
                    entry.dryBelow = 40;
                    entry.wetAbove = 85;
                }
                device.sensors[sensor] = entry;
                registryChanged = true;
            }
            values[sensor] = Math.round(value * 100) / 100;
        }
        // A device that did not introduce itself runs an earlier firmware.
        if (!lv.hello && Array.isArray(device.caps) && device.caps.length > 0) {
            device.caps = [];
            registryChanged = true;
        }
        if (registryChanged) store.saveDevices();
        if (Object.keys(values).length === 0) return;

        const record = { t: time, v: values };
        if (Object.keys(raws).length > 0) record.r = raws;
        store.appendData(id, record);
        for (const sensor of Object.keys(values)) {
            st.values[sensor] = { value: values[sensor], raw: Object.prototype.hasOwnProperty.call(raws, sensor) ? raws[sensor] : null, time };
        }
        if (st.silentFrom) {
            const minutes = Math.max(1, Math.round((time - st.silentFrom) / 60));
            store.journal('device', id, 'The device is back after ' + minutes + ' minutes of silence.');
            ctx.notify('device "' + labelOf(id) + '" is back after ' + minutes + ' minutes of silence.', { key: 'silent-' + id });
            st.silentFrom = 0;
        }
        st.lastSeen = time;
        const battery = values.vbat;
        if (limits.battery > 0 && typeof battery === 'number' && battery < limits.battery && st.lowBatteryDay !== dayOf(time)) {
            st.lowBatteryDay = dayOf(time);
            const text = Math.round(battery) + ' mV (' + batteryPercent(battery) + '%)';
            store.journal('alert', id, 'The battery is low: ' + text + '.');
            ctx.notify('the battery of "' + labelOf(id) + '" is low: ' + text + '.', { key: 'battery-' + id });
        }
        store.touchState();
    }

    // The settings a device reports in its "hello", read leniently: what cannot be
    // understood is left out, and null means that nothing usable was reported.
    function reportedConfig(given) {
        if (!given || typeof given !== 'object' || Array.isArray(given)) return null;
        const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
        const config = {};
        if (whole(given.publish_s, 1, 86400)) config.publish_s = given.publish_s;
        if (given.soil && typeof given.soil === 'object' && !Array.isArray(given.soil)) {
            const soil = {};
            for (const sensor of Object.keys(given.soil).slice(0, 16)) {
                const pair = given.soil[sensor];
                if (SENSOR_ID.test(sensor) && Array.isArray(pair) && pair.length === 2 &&
                    whole(pair[0], 0, 65535) && whole(pair[1], 0, 65535)) soil[sensor] = [pair[0], pair[1]];
            }
            if (Object.keys(soil).length > 0) config.soil = soil;
        }
        const rule = given.failsafe;
        if (rule && typeof rule === 'object' && typeof rule.enabled === 'boolean' &&
            typeof rule.sensor === 'string' && (rule.sensor === '' || SENSOR_ID.test(rule.sensor)) &&
            whole(rule.after_h, 1, 8760) && whole(rule.below_pct, 0, 100) && whole(rule.dose_s, 1, 86400) &&
            whole(rule.min_vbat_mv, 0, 10000)) {
            config.failsafe = {
                enabled: rule.enabled, after_h: rule.after_h, sensor: rule.sensor,
                below_pct: rule.below_pct, dose_s: rule.dose_s, min_vbat_mv: rule.min_vbat_mv,
            };
        }
        return Object.keys(config).length > 0 ? config : null;
    }

    function onHello(id, data) {
        const device = registry.devices[id];
        const lv = liveOf(id);
        lv.hello = true;
        const caps = Array.isArray(data.caps) ? CAPABILITIES.filter((item) => data.caps.includes(item)) : [];
        lv.maxOpen = Number.isInteger(data.max_open_s) && data.max_open_s > 0 ? data.max_open_s : 0;
        let changed = JSON.stringify(device.caps || []) !== JSON.stringify(caps);
        device.caps = caps;
        if (typeof data.fw === 'string' && /^[0-9A-Za-z.-]{1,20}$/.test(data.fw) && device.firmware !== data.fw) {
            device.firmware = data.fw;
            changed = true;
        }
        // The device says which settings it keeps: what it says replaces what was known here.
        const reported = reportedConfig(data.config);
        if (reported && JSON.stringify(reported) !== JSON.stringify(device.config || null)) {
            device.config = reported;
            changed = true;
        }
        if (changed) store.saveDevices();
        if (Number.isInteger(data.failsafe_doses) && data.failsafe_doses > 0 && data.failsafe_doses < 1000) {
            store.journal('alert', id, 'The device watered on its own ' + counted(data.failsafe_doses, 'time') +
                ' while this computer was unreachable.');
            ctx.notify('"' + labelOf(id) + '" watered on its own ' + counted(data.failsafe_doses, 'time') +
                ' while this computer was unreachable.', { key: 'failsafe-' + id, keepHours: 24 });
        }
    }

    function onAck(id, data) {
        if (typeof data.id !== 'string' || !/^[0-9a-f]{8}$/.test(data.id)) return;
        const lv = liveOf(id);
        const waiting = lv.acks.get(data.id);
        if (waiting) {
            lv.acks.delete(data.id);
            waiting(data.ok === true);
            return;
        }
        const op = lv.op;
        if (op && op.id === data.id && data.ok === false && op.phase === 'opening') {
            failWatering(id, op, data.error === 'busy' ? 'the device was busy.' : 'the device refused the command.');
        }
    }

    function onMessage(id, topic, payload) {
        if (id.startsWith(PAIR_PREFIX)) {
            if (topic === PAIR_USER + '/hello' && payload.length <= PAYLOAD_MAX) {
                let hello = null;
                try {
                    hello = JSON.parse(payload.toString('utf8'));
                } catch (e) {
                    hello = null;
                }
                completePairing(id, hello && typeof hello === 'object' ? hello : {}).catch((e) => {
                    ctx.log('the pairing could not be completed (' + e.message + ').');
                });
            }
            return;
        }
        if (!Object.prototype.hasOwnProperty.call(registry.devices, id)) return;
        if (payload.length > PAYLOAD_MAX) return;
        let data;
        try {
            data = JSON.parse(payload.toString('utf8'));
        } catch (e) {
            return;
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return;
        switch (topic.slice(id.length + 1)) {
            case 'sensors/all': onTelemetry(id, data); break;
            case 'sensors/valve': onValveEvent(id, data); break;
            case 'status/hello': onHello(id, data); break;
            case 'status/ack': onAck(id, data); break;
            default: break;
        }
    }

    function onConnect(id) {
        if (id.startsWith(PAIR_PREFIX)) {
            // A pairing connection has one thing to say, and little time to say it.
            clearTimeout(pairTimers.get(id));
            pairTimers.set(id, setTimeout(() => {
                pairTimers.delete(id);
                broker.disconnect(id, 'no pairing request');
            }, PAIR_HELLO_SECONDS * 1000));
            return;
        }
        const lv = liveOf(id);
        lv.hello = false;
        lv.maxOpen = 0;
        // A valve recorded as open, with nobody following it: ask for the closing as
        // soon as its time has passed (at once, if it already has).
        const st = stateOf(id);
        if (st.valve.state === 'open' && !lv.op) {
            st.closeAttempts = 0;
            st.closeDue = Math.max(now(), st.closeDue || 0, st.valve.until || 0);
            store.touchState();
        }
    }

    function onDisconnect(id) {
        if (id.startsWith(PAIR_PREFIX)) {
            clearTimeout(pairTimers.get(id));
            pairTimers.delete(id);
            return;
        }
        if (live[id]) live[id].hello = false;
    }

    // --- Pairing -----------------------------------------------------------------
    //
    // "Add a device" gives a code. The person types it on the setup page of the
    // device, together with the Wi-Fi. The device connects with the user name
    // "$pair" and the code as password, says which hardware it is, and receives
    // its name and a password made for it, which nobody ever sees.

    function pairingOf(id) {
        const pairing = pairings.get(id);
        if (!pairing) return null;
        if (pairing.until <= now()) {
            pairings.delete(id);
            return null;
        }
        return pairing;
    }

    function newPairing(id) {
        let code = '';
        for (let i = 0; i < 8; i++) code += PAIR_ALPHABET[crypto.randomInt(PAIR_ALPHABET.length)];
        const pairing = { code, until: now() + PAIR_MINUTES * 60 };
        pairings.set(id, pairing);
        return {
            id, code: code.slice(0, 4) + '-' + code.slice(4), until: pairing.until,
            port: Number(ctx.settings.PORT), addresses: addresses(),
        };
    }

    // The device a typed code belongs to, or ''. Hyphens, spaces and case do not count.
    function pairingFor(typed) {
        const given = Buffer.from(String(typed).toUpperCase().replace(/[^A-Z0-9]/g, ''), 'latin1');
        let found = '';
        for (const id of Array.from(pairings.keys())) {
            const pairing = pairingOf(id);
            if (!pairing) continue;
            const expected = Buffer.from(pairing.code, 'latin1');
            if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) found = id;
        }
        return found;
    }

    async function completePairing(session, hello) {
        const id = session.slice(PAIR_PREFIX.length);
        const device = Object.prototype.hasOwnProperty.call(registry.devices, id) ? registry.devices[id] : null;
        if (!device || !pairingOf(id)) {
            broker.disconnect(session, 'the pairing code is no longer valid');
            return;
        }
        // The code works once: it is taken away before anything else happens.
        const pairing = pairings.get(id);
        pairings.delete(id);
        const fresh = {};
        const password = await store.setPassword(fresh);
        const sent = broker.publish(session, PAIR_USER + '/reply',
            JSON.stringify({ device: id, password, port: Number(ctx.settings.PORT) }));
        if (!sent) {
            // The device went away before the answer: nothing changes, the code is still good.
            if (pairing.until > now() && !pairings.has(id) && registry.devices[id] === device) pairings.set(id, pairing);
            return;
        }
        if (registry.devices[id] !== device) return;       // removed meanwhile
        const text = (value, rule) => (typeof value === 'string' && rule.test(value) ? value : '');
        device.salt = fresh.salt;
        device.hash = fresh.hash;
        device.hardware = text(hello.hw, /^[0-9a-fA-F]{4,32}$/).toLowerCase();
        device.model = text(hello.model, /^[A-Za-z0-9-]{1,20}$/);
        const firmware = text(hello.fw, /^[0-9A-Za-z.-]{1,20}$/);
        if (firmware) device.firmware = firmware;
        // The settings known here were those of the board paired before: this one reports its own.
        delete device.config;
        store.saveDevices();
        // A device that was using the previous password has to be paired again.
        broker.disconnect(id, 'another device was paired in its place');
        store.journal('device', id, 'Device paired' + (device.hardware ? ' (hardware ' + device.hardware +
            (firmware ? ', firmware ' + firmware : '') + ').' : '.'));
        setTimeout(() => broker.disconnect(session, 'pairing completed'), 5000);
    }

    function pair(request) {
        need(request.id);
        const answer = newPairing(request.id);
        store.journal('device', request.id, 'Pairing code created.');
        return answer;
    }

    // Twice a minute: devices that stopped talking.
    function silenceTick() {
        const time = now();
        for (const id of Object.keys(registry.devices)) {
            const st = stateOf(id);
            if (!st.lastSeen || st.silentFrom) continue;
            // After a start of the service the devices get the same time to show up:
            // the silence of this computer is not theirs.
            if (time - Math.max(st.lastSeen, parts.started) <= limits.silent * 60) continue;
            st.silentFrom = st.lastSeen;
            const minutes = Math.round((time - st.lastSeen) / 60);
            store.journal('alert', id, 'The device has been silent for ' + minutes + ' minutes.');
            ctx.notify('device "' + labelOf(id) + '" has been silent for ' + minutes + ' minutes.', { key: 'silent-' + id });
            store.touchState();
        }
    }

    // --- Plans -------------------------------------------------------------------

    function endPlan(plan, status, reason) {
        for (const action of plan.actions) {
            if (action.status === 'pending') {
                action.status = 'skipped';
                action.result = reason;
            }
        }
        plan.status = status;
        plan.ended = now();
        store.archivePlan(plan);
    }

    function setPlan(id, request) {
        need(id);
        const time = now();
        const by = BY.includes(request.by) ? request.by : 'command';
        if (!Array.isArray(request.actions) || request.actions.length < 1 || request.actions.length > PLAN_ACTIONS_MAX) {
            throw invalid('A plan needs between 1 and ' + PLAN_ACTIONS_MAX + ' actions.');
        }
        const actions = [];
        const perDay = {};
        request.actions.forEach((item, index) => {
            const where = 'Action ' + (index + 1) + ': ';
            if (!item || (item.type !== 'water' && item.type !== 'measure')) {
                throw invalid(where + 'the type must be "water" or "measure".');
            }
            if (!Number.isInteger(item.at) || item.at > time + (PLAN_DAYS_MAX + 1) * 86400) throw invalid(where + 'the time is not valid.');
            if (item.at < time - 60) throw invalid(where + 'the time (' + dayAndClock(item.at) + ') is already past.');
            const action = { n: 0, at: item.at, type: item.type, status: 'pending', result: '' };
            if (item.type === 'water') {
                if (!Number.isInteger(item.seconds) || item.seconds < 1 || item.seconds > limits.dose) {
                    throw invalid(where + 'the dose must be between 1 and ' + limits.dose + ' seconds.');
                }
                action.seconds = item.seconds;
                const day = dayOf(item.at);
                perDay[day] = (perDay[day] || 0) + item.seconds;
            }
            actions.push(action);
        });
        for (const day of Object.keys(perDay)) {
            if (perDay[day] > limits.daily) {
                throw invalid('The plan waters for ' + perDay[day] + ' seconds on ' + day + ': the daily limit is ' +
                    limits.daily + ' seconds.');
            }
        }
        actions.sort((a, b) => a.at - b.at);
        actions.forEach((action, index) => { action.n = index + 1; });
        const last = actions[actions.length - 1].at;
        let until = last + 3600;
        if (request.until !== undefined && request.until !== null) {
            if (!Number.isInteger(request.until)) throw invalid('The end of the plan is not valid.');
            if (request.until < last) throw invalid('The plan ends before its last action.');
            until = request.until;
        }
        if (until > time + PLAN_DAYS_MAX * 86400) throw invalid('A plan cannot end more than ' + PLAN_DAYS_MAX + ' days from now.');

        const previous = store.readPlan(id);
        if (previous) endPlan(previous, 'superseded', 'Replaced by a newer plan.');
        state.planCounter += 1;
        const plan = {
            id: state.planCounter, device: id, created: time, until, why: oneLine(request.why, 300), by,
            status: 'active', actions,
        };
        store.writePlan(plan);
        store.saveState();
        const waterings = actions.filter((action) => action.type === 'water');
        store.journal('plan', id, 'Plan ' + plan.id + ' saved (' + by + '): ' + counted(waterings.length, 'watering') + ', ' +
            waterings.reduce((sum, action) => sum + action.seconds, 0) + ' seconds in all, until ' + dayAndClock(until) +
            (plan.why ? '. Reason: ' + plan.why : '.'));
        return { ok: true, id: plan.id };
    }

    function cancelPlan(id, request) {
        need(id);
        const plan = store.readPlan(id);
        if (!plan) throw new ServiceError(404, 'The device "' + id + '" has no active plan.');
        const by = BY.includes(request.by) ? request.by : 'command';
        const why = oneLine(request.why, 300);
        plan.cancelWhy = why;
        endPlan(plan, 'cancelled', 'The plan was cancelled.');
        store.journal('plan', id, 'Plan ' + plan.id + ' cancelled (' + by + ')' + (why ? ': ' + why : '.'));
        return { ok: true, id: plan.id };
    }

    // Every five seconds: runs the actions that are due.
    function planTick() {
        const time = now();
        for (const id of Object.keys(registry.devices)) {
            const plan = store.readPlan(id);
            if (!plan) continue;
            let changed = false;
            for (const action of plan.actions) {
                if (action.status !== 'pending' || action.at > time) continue;
                if (time - action.at > PLAN_LATE_SECONDS) {
                    action.status = 'missed';
                    action.result = action.reason || 'The service was not running at that time.';
                    delete action.reason;
                    changed = true;
                    if (action.type === 'water') {
                        store.journal('alert', id, 'Planned watering of ' + clock(action.at) + ' missed: ' + action.result);
                        ctx.notify('planned watering of "' + labelOf(id) + '" at ' + clock(action.at) + ' was missed: ' +
                            action.result);
                    }
                    continue;
                }
                if (action.type === 'measure') {
                    if (send(id, 'measure_now', '1')) {
                        action.status = 'done';
                        action.doneAt = time;
                        delete action.reason;
                        changed = true;
                    } else if (action.reason === undefined) {
                        action.reason = 'The device "' + id + '" was not connected.';
                        changed = true;
                    }
                    continue;
                }
                try {
                    // The action is marked before the watering starts: its end looks for it in the file.
                    action.status = 'running';
                    delete action.reason;
                    store.writePlan(plan);
                    water(id, action.seconds, 'plan', plan.why, { quiet: true, action: { plan: plan.id, n: action.n } });
                    changed = false;
                } catch (e) {
                    if (e.transient) {
                        action.status = 'pending';
                        action.reason = e.message;
                    } else {
                        action.status = 'failed';
                        action.result = e.message;
                        action.doneAt = time;
                        store.journal('refused', id, 'Planned watering of ' + clock(action.at) + ' refused: ' + e.message);
                        ctx.notify('watering of "' + labelOf(id) + '" failed: ' + e.message, { key: 'water-' + id });
                    }
                    changed = true;
                }
                break;                 // one watering at a time
            }
            if (changed) store.writePlan(plan);
            const open = plan.actions.some((action) => action.status === 'pending' || action.status === 'running');
            if (plan.until <= time && !open) {
                const current = store.readPlan(id);
                if (current && current.id === plan.id) endPlan(current, 'completed', '');
            }
        }
    }

    // --- Devices and sensors -----------------------------------------------------

    function checkLabel(value, fallback) {
        const label = value === undefined || value === null || value === '' ? fallback : oneLine(String(value), 60);
        if (label.length < 1 || label.length > 40 || /["\[\]]/.test(label)) {
            throw invalid('A label is 1-40 characters, without quotes or square brackets.');
        }
        return label;
    }

    // The addresses a device can use to reach this computer.
    function addresses() {
        if (ctx.settings.ADDRESS !== '0.0.0.0') return [ctx.settings.ADDRESS];
        const list = [];
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
            for (const item of interfaces[name] || []) {
                if (item.family === 'IPv4' && !item.internal) list.push(item.address);
            }
        }
        return list;
    }

    async function addDevice(request) {
        const id = request.id;
        if (typeof id !== 'string' || !DEVICE_ID.test(id)) {
            throw invalid('The name of a device is 2-24 characters: lowercase letters, digits and hyphens, starting with a letter.');
        }
        if (Object.prototype.hasOwnProperty.call(registry.devices, id)) throw refuse('A device "' + id + '" already exists.');
        if (Object.keys(registry.devices).length >= DEVICES_MAX) throw refuse('There are already ' + DEVICES_MAX + ' devices.');
        const device = {
            label: checkLabel(request.label, id), created: now(), caps: [], firmware: '', hardware: '', model: '',
            sensors: {}, config: null,
        };
        if (request.manual === true) {
            // For a device set up with a file: its password is shown once, to be copied there.
            const password = await store.setPassword(device);
            registry.devices[id] = device;
            store.saveDevices();
            store.journal('device', id, 'Device added.');
            return { id, password, port: Number(ctx.settings.PORT), addresses: addresses() };
        }
        // The device has no password yet: its hardware gets one when it is paired.
        registry.devices[id] = device;
        store.saveDevices();
        store.journal('device', id, 'Device added.');
        return newPairing(id);
    }

    function removeDevice(request) {
        const id = request.id;
        need(id);
        if (broker) broker.disconnect(id, 'the device was removed');
        const plan = store.readPlan(id);
        if (plan) endPlan(plan, 'cancelled', 'The device was removed.');
        pairings.delete(id);
        if (broker) broker.disconnect(PAIR_PREFIX + id, 'the device was removed');
        delete registry.devices[id];
        delete state.devices[id];
        delete live[id];
        store.saveDevices();
        store.saveState();
        store.journal('device', id, 'Device removed. Its readings stay in the data folder.');
        return { ok: true };
    }

    async function changePassword(request) {
        const device = need(request.id);
        const password = await store.setPassword(device);
        store.saveDevices();
        if (broker) broker.disconnect(request.id, 'its password was changed');
        store.journal('device', request.id, 'Password changed.');
        return { id: request.id, password, port: Number(ctx.settings.PORT), addresses: addresses() };
    }

    function setLabel(request) {
        const device = need(request.id);
        device.label = checkLabel(request.label, request.id);
        store.saveDevices();
        return { ok: true, label: device.label };
    }

    function integer(value, low, high, what) {
        if (!Number.isInteger(value) || value < low || value > high) {
            throw invalid(what + ' must be a whole number between ' + low + ' and ' + high + '.');
        }
        return value;
    }

    // Settings kept on the device itself: sent to it, and stored here when it confirms.
    async function pushConfig(request) {
        const id = request.id;
        const device = need(id);
        if (!broker.connected(id)) throw refuse('The device "' + id + '" is not connected.', true);
        if (!capable(id, 'config')) {
            throw refuse('The firmware of "' + id + '" does not take settings from the service: change them on the device.');
        }
        const config = {};
        if (request.publish_s !== undefined) config.publish_s = integer(request.publish_s, 60, 3600, 'The interval between readings');
        if (request.soil !== undefined) {
            if (!request.soil || typeof request.soil !== 'object' || Array.isArray(request.soil)) throw invalid('The calibration is not valid.');
            config.soil = {};
            for (const sensor of Object.keys(request.soil)) {
                const pair = request.soil[sensor];
                if (!SENSOR_ID.test(sensor) || !Array.isArray(pair) || pair.length !== 2) throw invalid('The calibration of "' + oneLine(sensor, 20) + '" is not valid.');
                const dry = integer(pair[0], 0, 65535, 'The dry value of ' + sensor);
                const wet = integer(pair[1], 0, 65535, 'The wet value of ' + sensor);
                if (dry === wet) throw invalid('The dry and wet values of ' + sensor + ' cannot be equal.');
                config.soil[sensor] = [dry, wet];
            }
        }
        if (request.failsafe !== undefined) {
            const given = request.failsafe;
            if (!given || typeof given !== 'object' || typeof given.enabled !== 'boolean') throw invalid('The failsafe settings are not valid.');
            if (typeof given.sensor !== 'string' || !SENSOR_ID.test(given.sensor)) throw invalid('The sensor of the failsafe is not valid.');
            config.failsafe = {
                enabled: given.enabled,
                after_h: integer(given.after_h, 1, 168, 'The hours without contact'),
                sensor: given.sensor,
                below_pct: integer(given.below_pct, 1, 99, 'The moisture threshold of the failsafe'),
                dose_s: integer(given.dose_s, 1, limits.dose, 'The dose of the failsafe'),
                min_vbat_mv: integer(given.min_vbat_mv, 0, 5000, 'The battery threshold of the failsafe'),
            };
        }
        if (Object.keys(config).length === 0) throw invalid('Nothing to change.');
        const command = commandId();
        const lv = liveOf(id);
        const answer = new Promise((resolve) => {
            const timer = setTimeout(() => {
                lv.acks.delete(command);
                resolve(null);
            }, ACK_SECONDS * 1000);
            lv.acks.set(command, (ok) => {
                clearTimeout(timer);
                resolve(ok);
            });
        });
        if (!send(id, 'config', JSON.stringify(Object.assign({ id: command }, config)))) {
            lv.acks.delete(command);
            throw refuse('The device "' + id + '" is not connected.', true);
        }
        const ok = await answer;
        if (ok === null) throw refuse('The device did not confirm the settings within ' + ACK_SECONDS + ' seconds.');
        if (!ok) throw refuse('The device did not accept the settings.');
        device.config = Object.assign({}, device.config || {}, config);
        store.saveDevices();
        store.journal('device', id, 'Settings of the device changed.');
        return { ok: true, config: device.config };
    }

    function updateSensor(request) {
        const device = need(request.device);
        const sensor = device.sensors && Object.prototype.hasOwnProperty.call(device.sensors, request.sensor) ?
            device.sensors[request.sensor] : null;
        if (!sensor) throw new ServiceError(404, 'The device "' + request.device + '" has no sensor "' + oneLine(String(request.sensor), 20) + '".');
        const changes = {};
        if (request.enabled !== undefined) {
            if (typeof request.enabled !== 'boolean') throw invalid('"enabled" must be true or false.');
            changes.enabled = request.enabled;
        }
        if (request.label !== undefined) changes.label = checkLabel(request.label, request.sensor);
        if (request.notes !== undefined) changes.notes = oneLine(String(request.notes), 300);
        if (request.dryBelow !== undefined || request.wetAbove !== undefined) {
            if (sensor.kind !== 'moisture') throw invalid('Only a moisture sensor has dry and wet thresholds.');
            const dry = integer(request.dryBelow !== undefined ? request.dryBelow : sensor.dryBelow, 1, 98, 'The dry threshold');
            const wet = integer(request.wetAbove !== undefined ? request.wetAbove : sensor.wetAbove, 2, 99, 'The wet threshold');
            if (dry >= wet) throw invalid('The dry threshold must be lower than the wet threshold.');
            changes.dryBelow = dry;
            changes.wetAbove = wet;
        }
        if (Object.keys(changes).length === 0) throw invalid('Nothing to change.');
        Object.assign(sensor, changes);
        store.saveDevices();
        if (changes.enabled !== undefined) {
            store.journal('device', request.device, 'Sensor ' + request.sensor + (changes.enabled ? ' enabled.' : ' disabled.'));
        }
        return { ok: true };
    }

    function measure(id) {
        need(id);
        if (!send(id, 'measure_now', '1')) throw refuse('The device "' + id + '" is not connected.', true);
        return { ok: true };
    }

    function note(request) {
        const id = request.device === undefined || request.device === '' ? '' : request.device;
        if (id !== '') need(id);
        const text = oneLine(request.text, 500);
        if (text === '') throw invalid('The note is empty.');
        store.journal('note', id, text);
        return { ok: true };
    }

    // --- The state shown by the page and by "olaf gairdener status" ---------------

    function levelOf(sensor, value) {
        if (sensor.kind !== 'moisture' || typeof value !== 'number') return '';
        if (value < sensor.dryBelow / 2) return 'critical';
        if (value < sensor.dryBelow) return 'dry';
        if (value > sensor.wetAbove) return 'wet';
        return 'ok';
    }

    function deviceSnapshot(id) {
        const device = registry.devices[id];
        const st = stateOf(id);
        const lv = liveOf(id);
        const time = now();
        const sensors = Object.keys(device.sensors || {}).map((sensorId) => {
            const sensor = device.sensors[sensorId];
            const current = st.values[sensorId] || null;
            return {
                id: sensorId, label: sensor.label, kind: sensor.kind, unit: sensor.unit,
                value: current ? current.value : null, raw: current ? current.raw : null, time: current ? current.time : 0,
                enabled: sensor.enabled !== false, notes: sensor.notes || '',
                dryBelow: sensor.dryBelow === undefined ? null : sensor.dryBelow,
                wetAbove: sensor.wetAbove === undefined ? null : sensor.wetAbove,
                level: current && sensor.enabled !== false ? levelOf(sensor, current.value) : '',
            };
        });
        const value = (name) => (st.values[name] && time - st.values[name].time < 3600 ? st.values[name].value : null);
        const vbat = value('vbat');
        const vpanel = value('vpanel');
        const connected = broker !== null && broker.connected(id);
        const plan = store.readPlan(id);
        const pairing = pairingOf(id);
        return {
            id, label: device.label, created: device.created, connected,
            paired: typeof device.hash === 'string', pairing: pairing ? { until: pairing.until } : null,
            hardware: device.hardware || '', model: device.model || '',
            // The earlier protocol: a device that sends readings without introducing itself.
            legacy: Boolean(st.lastSeen) && !(Array.isArray(device.caps) && device.caps.length > 0),
            configurable: connected && capable(id, 'config'),
            firmware: device.firmware || '', lastSeen: st.lastSeen || 0, silent: Boolean(st.silentFrom),
            battery: vbat === null ? null : {
                mv: Math.round(vbat), percent: batteryPercent(vbat),
                charging: vpanel !== null && vpanel > vbat + CHARGING_MARGIN_MV,
            },
            signal: value('rssi'), uptime: value('uptime'),
            sensors,
            valve: {
                state: st.valve.state, since: st.valve.since, until: st.valve.state === 'open' ? st.valve.until : 0,
                by: st.valve.by, busy: lv.op !== null,
            },
            today: { seconds: st.today.seconds, count: st.today.count, left: Math.max(0, limits.daily - st.today.seconds) },
            lastWatering: st.lastEnd || 0,
            config: device.config || null,
            plan: plan ? {
                id: plan.id, created: plan.created, until: plan.until, why: plan.why, by: plan.by,
                actions: plan.actions.map((action) => ({
                    n: action.n, at: action.at, type: action.type, seconds: action.seconds || 0,
                    status: action.status, result: action.result || action.reason || '',
                })),
            } : null,
        };
    }

    function snapshot() {
        return {
            version: ctx.manifest.version,
            started: parts.started,
            time: now(),
            broker: { address: ctx.settings.ADDRESS, port: Number(ctx.settings.PORT), addresses: addresses() },
            settings: {
                AUTONOMY: ctx.settings.AUTONOMY, REPORT: ctx.settings.REPORT,
                MAX_DOSE_SECONDS: limits.dose, MAX_DAILY_SECONDS: limits.daily,
                MIN_INTERVAL_MINUTES: limits.interval, MIN_BATTERY_MV: limits.battery, SILENT_MINUTES: limits.silent,
            },
            weather: weather.known(),
            devices: Object.keys(registry.devices).sort().map(deviceSnapshot),
            journal: store.recentJournal(),
        };
    }

    function history(request) {
        const device = need(request.device);
        if (!device.sensors || !Object.prototype.hasOwnProperty.call(device.sensors, request.sensor)) {
            throw new ServiceError(404, 'The device "' + request.device + '" has no sensor "' + oneLine(String(request.sensor), 20) + '".');
        }
        const hours = Number.isInteger(request.hours) && request.hours >= 1 && request.hours <= 24 * 366 ? request.hours : 24;
        const sensor = device.sensors[request.sensor];
        return Object.assign({ device: request.device, sensor: request.sensor, label: sensor.label, unit: sensor.unit, hours },
            store.history(request.device, request.sensor, hours));
    }

    return {
        attach(value) { broker = value; },
        // for the broker
        // A device proves who it is with its password; one that is being paired, with
        // its code, and its connection is then called "$pair/<device>".
        authenticate(user, password) {
            if (user === PAIR_USER) {
                const id = pairingFor(password);
                return id === '' ? false : PAIR_PREFIX + id;
            }
            if (!Object.prototype.hasOwnProperty.call(registry.devices, user)) return false;
            return store.passwordMatches(registry.devices[user], password);
        },
        mayPublish(name, topic) {
            if (name.startsWith(PAIR_PREFIX)) return topic === PAIR_USER + '/hello';
            return topic.startsWith(name + '/');
        },
        maySubscribe(name, filter) {
            if (name.startsWith(PAIR_PREFIX)) return filter === PAIR_USER + '/reply';
            return filter.startsWith(name + '/control/');
        },
        describe(name) {
            return name.startsWith(PAIR_PREFIX) ? 'the pairing of "' + name.slice(PAIR_PREFIX.length) + '"' : 'device "' + name + '"';
        },
        onConnect, onDisconnect, onMessage,
        // timers
        valveTick, silenceTick, planTick,
        // operations
        water, close, measure, note, setPlan, cancelPlan,
        plan(id) { need(id); return deviceSnapshot(id).plan; },
        addDevice, removeDevice, changePassword, setLabel, pushConfig, updateSensor, pair,
        snapshot, history,
    };
}

module.exports = { createGarden, batteryPercent };
