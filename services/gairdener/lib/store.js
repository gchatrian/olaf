// store.js — the files of the Gairdener service.
//
// Everything is text, in <Olaf's folder>/services/gairdener/:
//   devices.json                     devices, password hashes, sensors and their labels
//   state.json                       runtime state (last values, valves, totals of the day)
//   data/<device>/YYYY-MM-DD.jsonl   one line per reading or valve event, by local day
//   journal.jsonl                    what happened: waterings, refusals, alerts, plans, notes
//   plans/<device>.json              the active plan of a device
//   plans/history.jsonl              the plans that ended
//   garden.md                        free notes for Olaf

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCRYPT = { N: 16384, r: 8, p: 1 };
const JOURNAL_KEEP = 5000;         // lines kept in journal.jsonl
const JOURNAL_RECENT = 30;         // entries shown with the state
const HISTORY_POINTS = 600;        // most points returned for one chart

const GARDEN_TEMPLATE = `# Garden notes

Olaf reads these notes before every decision about watering. Write here what the
sensors cannot tell.

## Devices

For each device: where it is, whether rain reaches its plants, and how much water
its valve gives (for example "about one litre every 30 seconds, over six drippers").

-

## Plants

For each sensor: the plant it sits next to, the size of the pot or of the bed,
when it was planted.

-

## Preferences

- Preferred time for watering:
- Times to avoid:
- Usual dose in seconds:

## Notes

`;

function pad(n) { return String(n).padStart(2, '0'); }

// Local day of a Unix time, as YYYY-MM-DD.
function dayOf(seconds) {
    const d = new Date(seconds * 1000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function createStore(lib, dataDir) {
    const files = {
        devices: path.join(dataDir, 'devices.json'),
        state: path.join(dataDir, 'state.json'),
        journal: path.join(dataDir, 'journal.jsonl'),
        garden: path.join(dataDir, 'garden.md'),
        data: path.join(dataDir, 'data'),
        plans: path.join(dataDir, 'plans'),
        planHistory: path.join(dataDir, 'plans', 'history.jsonl'),
    };

    const registry = lib.readJson(files.devices, {});
    if (!registry.devices || typeof registry.devices !== 'object') registry.devices = {};
    const state = lib.readJson(files.state, {});
    if (!state.devices || typeof state.devices !== 'object') state.devices = {};
    if (!Number.isInteger(state.planCounter)) state.planCounter = 0;
    let stateDirty = false;

    function saveDevices() { lib.writeJson(files.devices, registry); }

    function saveState() {
        stateDirty = false;
        lib.writeJson(files.state, state);
    }

    // --- Passwords ---

    function hashPassword(password, salt) {
        return new Promise((resolve, reject) => {
            crypto.scrypt(password, Buffer.from(salt, 'hex'), 32, SCRYPT, (error, key) => {
                if (error) reject(error);
                else resolve(key.toString('hex'));
            });
        });
    }

    function newPassword() {
        // 24 characters, letters and digits only: easy to copy into a file of the device.
        let text = '';
        while (text.length < 24) text += crypto.randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, '');
        return text.slice(0, 24);
    }

    async function setPassword(device) {
        const password = newPassword();
        device.salt = crypto.randomBytes(16).toString('hex');
        device.hash = await hashPassword(password, device.salt);
        return password;
    }

    async function passwordMatches(device, password) {
        if (!device || typeof device.salt !== 'string' || typeof device.hash !== 'string') return false;
        const given = Buffer.from(await hashPassword(password, device.salt), 'hex');
        const stored = Buffer.from(device.hash, 'hex');
        return given.length === stored.length && crypto.timingSafeEqual(given, stored);
    }

    // --- Readings ---

    function dataFile(deviceId, day) {
        return path.join(files.data, deviceId, day + '.jsonl');
    }

    function appendData(deviceId, record) {
        lib.appendLine(dataFile(deviceId, dayOf(record.t)), JSON.stringify(record));
    }

    // Lines of a device between two Unix times, oldest first.
    function readData(deviceId, from, until) {
        const records = [];
        const last = dayOf(until);
        // One file per local day. The cursor stays at noon, so that a day of 23 or 25
        // hours (daylight saving time) is neither skipped nor read twice.
        const cursor = new Date(from * 1000);
        cursor.setHours(12, 0, 0, 0);
        for (;;) {
            const day = dayOf(Math.floor(cursor.getTime() / 1000));
            const text = lib.readText(dataFile(deviceId, day));
            if (text !== null) {
                for (const line of text.split('\n')) {
                    if (line === '') continue;
                    try {
                        const record = JSON.parse(line);
                        if (record && record.t >= from && record.t <= until) records.push(record);
                    } catch (e) { /* a line cut by a power loss: skip it */ }
                }
            }
            if (day >= last) break;
            cursor.setDate(cursor.getDate() + 1);
        }
        return records;
    }

    // history(deviceId, sensorId, hours) : points of one sensor (averaged in equal
    // intervals when there are more than HISTORY_POINTS), waterings, and statistics.
    function history(deviceId, sensorId, hours) {
        const until = Math.floor(Date.now() / 1000);
        const from = until - hours * 3600;
        const records = readData(deviceId, from, until);
        const values = [];
        const waterings = [];
        let opened = null;
        for (const record of records) {
            if (record.v && typeof record.v[sensorId] === 'number') values.push([record.t, record.v[sensorId]]);
            if (record.valve === 1) opened = record;
            if (record.valve === 0 && opened) {
                waterings.push({ t: opened.t, seconds: record.t - opened.t, by: opened.by || 'device' });
                opened = null;
            }
        }
        let points = values;
        if (values.length > HISTORY_POINTS) {
            const span = (until - from) / HISTORY_POINTS;
            const buckets = new Map();
            for (const [time, value] of values) {
                const index = Math.min(HISTORY_POINTS - 1, Math.floor((time - from) / span));
                const bucket = buckets.get(index) || { sum: 0, count: 0 };
                bucket.sum += value;
                bucket.count++;
                buckets.set(index, bucket);
            }
            points = Array.from(buckets.keys()).sort((a, b) => a - b).map((index) => {
                const bucket = buckets.get(index);
                return [Math.round(from + (index + 0.5) * span), Math.round(bucket.sum / bucket.count * 100) / 100];
            });
        }
        const stats = { count: values.length, min: null, max: null, mean: null, first: null, last: null };
        if (values.length > 0) {
            let sum = 0;
            stats.min = values[0][1];
            stats.max = values[0][1];
            for (const [, value] of values) {
                sum += value;
                if (value < stats.min) stats.min = value;
                if (value > stats.max) stats.max = value;
            }
            stats.mean = Math.round(sum / values.length * 100) / 100;
            stats.first = values[0][1];
            stats.last = values[values.length - 1][1];
        }
        return { from, until, points, waterings, stats };
    }

    // Removes the data files older than keepDays (0 = keep everything).
    function prune(keepDays) {
        if (!(keepDays > 0)) return 0;
        const limit = dayOf(Math.floor(Date.now() / 1000) - keepDays * 86400);
        let removed = 0;
        let folders;
        try {
            folders = fs.readdirSync(files.data, { withFileTypes: true });
        } catch (e) {
            return 0;
        }
        for (const folder of folders) {
            if (!folder.isDirectory()) continue;
            for (const name of fs.readdirSync(path.join(files.data, folder.name))) {
                const match = /^(\d{4}-\d\d-\d\d)\.jsonl$/.exec(name);
                if (match && match[1] < limit) {
                    fs.rmSync(path.join(files.data, folder.name, name), { force: true });
                    removed++;
                }
            }
        }
        return removed;
    }

    // --- Journal ---

    // The last entries are kept in memory: the page asks for them every few seconds.
    let recent = null;

    function journal(kind, deviceId, text) {
        const entry = { t: Math.floor(Date.now() / 1000), kind, device: deviceId || '', text };
        lib.appendLine(files.journal, JSON.stringify(entry));
        if (recent !== null) {
            recent.push(entry);
            if (recent.length > JOURNAL_RECENT) recent.shift();
        }
        return entry;
    }

    function recentJournal() {
        if (recent === null) recent = readJournal(0, JOURNAL_RECENT);
        return recent.slice();
    }

    function readJournal(hours, most) {
        const text = lib.readText(files.journal);
        if (text === null) return [];
        const from = hours > 0 ? Math.floor(Date.now() / 1000) - hours * 3600 : 0;
        const entries = [];
        for (const line of text.split('\n')) {
            if (line === '') continue;
            try {
                const entry = JSON.parse(line);
                if (entry && entry.t >= from) entries.push(entry);
            } catch (e) { /* skip */ }
        }
        return most > 0 ? entries.slice(-most) : entries;
    }

    function trimJournal() {
        const text = lib.readText(files.journal);
        if (text === null) return;
        const lines = text.split('\n').filter((line) => line !== '');
        if (lines.length > JOURNAL_KEEP) lib.writeText(files.journal, lines.slice(-JOURNAL_KEEP).join('\n') + '\n');
    }

    // --- Plans ---

    function planFile(deviceId) { return path.join(files.plans, deviceId + '.json'); }

    function readPlan(deviceId) {
        const plan = lib.readJson(planFile(deviceId), null);
        return plan && Array.isArray(plan.actions) ? plan : null;
    }

    function writePlan(plan) { lib.writeJson(planFile(plan.device), plan); }

    function archivePlan(plan) {
        lib.appendLine(files.planHistory, JSON.stringify(plan));
        fs.rmSync(planFile(plan.device), { force: true });
    }

    // --- Garden notes ---

    function readGarden() {
        let text = lib.readText(files.garden);
        if (text === null) {
            text = GARDEN_TEMPLATE;
            lib.writeText(files.garden, text);
        }
        return text;
    }

    return {
        files, registry, state, dayOf,
        saveDevices, saveState,
        touchState() { stateDirty = true; },
        flushState() { if (stateDirty) saveState(); },
        setPassword, passwordMatches,
        appendData, readData, history, prune,
        journal, readJournal, recentJournal, trimJournal,
        readPlan, writePlan, archivePlan,
        readGarden,
        writeGarden(text) { lib.writeText(files.garden, text); },
    };
}

module.exports = { createStore, dayOf };
