// page.js — the page of the Gairdener service, shown inside the dashboard of Olaf.
//
// The page asks the service for its state every few seconds and updates what is shown
// in place. Every change goes through the service, which decides: when it refuses, its
// own sentence is shown as it is. Requests, notices and questions come from
// /service-kit.js of the dashboard (window.kit).

'use strict';

(() => {
    const kit = window.kit;
    const el = kit.el;
    const $ = (id) => document.getElementById(id);

    const POLL_MS = 5000;
    const CHART_HEIGHT = 170;
    const RANGES = [[24, '24 hours'], [168, '7 days'], [720, '30 days']];
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const TABS = ['garden', 'journal', 'devices', 'notes'];
    // Words are shown with every colour: a level or a status is never told by colour alone.
    const LEVELS = { critical: ['bad', 'Critical'], dry: ['warn', 'Dry'], ok: ['good', 'OK'], wet: ['', 'Wet'] };
    const KINDS = {
        watering: ['good', 'Watering'], refused: ['warn', 'Refused'], valve: ['', 'Valve'], alert: ['bad', 'Alert'],
        plan: ['', 'Plan'], device: ['', 'Device'], note: ['', 'Note'],
    };
    const STATUSES = {
        pending: ['', 'Pending'], running: ['warn', 'Running'], done: ['good', 'Done'], failed: ['bad', 'Failed'],
        missed: ['bad', 'Missed'], skipped: ['', 'Skipped'],
    };
    // What the sensors every device has are called, until they are given a label.
    const KNOWN = { vbat: 'Battery', vpanel: 'Solar panel', rssi: 'Signal', uptime: 'Time since start' };
    // What the firmware does until it is told otherwise: shown while the device has not reported its own.
    const FAILSAFE = { enabled: true, after_h: 24, sensor: 'soil1', below_pct: 30, dose_s: 45, min_vbat_mv: 3300 };

    let state = null;          // the last answer of api/state
    let offset = 0;            // clock of Olaf's computer minus the clock of this device, in seconds
    let tab = 'garden';
    let asking = false;        // a request for the state is on its way
    let askAgain = false;
    let counter = 0;
    let setup = null;          // the open procedure that adds a device
    let journalWide = null;    // the entries of the last 7 days, once they were asked for
    let journalDrawn = '';
    let manageDrawn = '';
    let selectDrawn = '';
    let garden = null;         // { text, hash } of the garden notes as last loaded or saved
    const cards = new Map();   // device ID -> its card in the Garden section
    const codes = new Map();   // device ID -> { code, until, started, seen }: pairing codes created from this page
    const watchers = new Set();   // called after every answer of api/state, and every second

    // --- Small things ------------------------------------------------------------

    function now() { return Date.now() / 1000 + offset; }
    function nextId(prefix) { return prefix + '-' + (++counter); }
    function two(n) { return String(n).padStart(2, '0'); }
    function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
    function minus(value) { return String(value).replace('-', '\u2212'); }
    function round(value, digits) {
        const factor = Math.pow(10, digits);
        return Math.round(value * factor) / factor;
    }

    function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
    function setHidden(node, hidden) { if (node.hidden !== hidden) node.hidden = hidden; }
    function setPill(node, kind, text) {
        const name = kind ? 'pill ' + kind : 'pill';
        if (node.className !== name) node.className = name;
        setText(node, text);
    }
    function pill(kind, text) { return el('span', { class: kind ? 'pill ' + kind : 'pill', text }); }

    function clock(seconds, precise) {
        const date = new Date(seconds * 1000);
        return two(date.getHours()) + ':' + two(date.getMinutes()) + (precise ? ':' + two(date.getSeconds()) : '');
    }

    // A length of time: "42 s", "3 min 20 s", "2 h 14 min", "3 d 4 h".
    function span(seconds) {
        const s = Math.max(0, Math.round(seconds));
        if (s < 60) return s + ' s';
        if (s < 3600) return Math.floor(s / 60) + ' min' + (s % 60 ? ' ' + (s % 60) + ' s' : '');
        if (s < 86400) return Math.floor(s / 3600) + ' h' + (Math.floor(s % 3600 / 60) ? ' ' + Math.floor(s % 3600 / 60) + ' min' : '');
        return Math.floor(s / 86400) + ' d' + (Math.floor(s % 86400 / 3600) ? ' ' + Math.floor(s % 86400 / 3600) + ' h' : '');
    }

    function nameOf(device) { return device.label || device.id; }
    function quoted(device) { return '"' + nameOf(device) + '"'; }
    function deviceById(id) { return state ? state.devices.find((device) => device.id === id) || null : null; }
    function sensorName(sensor) { return sensor.label !== sensor.id ? sensor.label : (KNOWN[sensor.id] || sensor.id); }

    // A device that was added and still waits for its hardware to be paired.
    function isWaiting(device) { return device.paired === false && !device.lastSeen && !device.connected; }

    function valueText(sensor, value) {
        if (value === null || value === undefined) return 'no reading';
        if (sensor.kind === 'seconds') return span(value);
        if (sensor.kind === 'moisture') return minus(round(value, 1)) + ' %';
        if (sensor.kind === 'temperature') return minus(round(value, 1)) + ' ' + sensor.unit;
        return minus(Math.round(value)) + ' ' + sensor.unit;
    }

    // What a number field holds, as the service expects it: a number, or null when it
    // is not one. The service says what is wrong with it.
    function numberOf(input) {
        const text = input.value.trim();
        return text === '' || !isFinite(Number(text)) ? null : Number(text);
    }

    // The value of a "date and time" field as a Unix time, or null.
    function momentOf(input) {
        const time = input.value ? new Date(input.value).getTime() : NaN;
        return isNaN(time) ? null : Math.round(time / 1000);
    }

    function localStamp(seconds) {
        const date = new Date(seconds * 1000);
        return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + 'T' +
            two(date.getHours()) + ':' + two(date.getMinutes());
    }

    // Gives the focus to the control with this key, if it is on the page and can take it.
    function focusKey(key) {
        const node = key ? document.querySelector('[data-key="' + key + '"]') : null;
        if (!node || node.hidden || node.disabled) return false;
        node.focus();
        return true;
    }

    function textInput(attrs) {
        return el('input', Object.assign({ type: 'text', class: 'plain', autocomplete: 'off' }, attrs));
    }

    function numberInput(attrs) {
        return el('input', Object.assign({ type: 'number', step: 1, inputmode: 'numeric' }, attrs));
    }

    function field(label, control, hint) {
        if (!control.id) control.id = nextId('field');
        const parts = [el('label', { for: control.id, text: label }), control];
        if (hint) {
            const note = el('p', { class: 'hint', id: control.id + '-hint', text: hint });
            control.setAttribute('aria-describedby', note.id);
            parts.push(note);
        }
        return el('div', { class: 'field' }, parts);
    }

    // --- Dialogs -------------------------------------------------------------------

    // modal(title, content, { wide, closed, then }) : a dialog that keeps the keyboard
    // inside itself until it is closed, by one of its buttons or by the Escape key. The
    // control that opened it has the focus again afterwards.
    function modal(title, content, options) {
        const opener = document.activeElement;
        const key = opener && opener.dataset ? opener.dataset.key || '' : '';
        const titleId = nextId('dialog');
        const heading = el('h2', { id: titleId, class: 'dialog-title', text: title });
        const dialog = el('dialog', { class: 'dialog' + (options && options.wide ? ' wide' : ''), 'aria-labelledby': titleId },
            [heading, content]);
        dialog.addEventListener('close', () => {
            dialog.remove();
            if (options && options.closed) options.closed();
            // The control may have been drawn again, or hidden, while the dialog was open.
            if (opener && opener.isConnected && !opener.hidden && !opener.disabled) opener.focus();
            else if (!focusKey(key) && options && options.then) focusKey(options.then);
        });
        document.body.appendChild(dialog);
        dialog.showModal();
        return { dialog, heading };
    }

    // formDialog({ title, body, yes, no, danger, waiting, wide, then, submit }) : a dialog
    // with a form. submit() sends it: when the service refuses, its sentence is shown in
    // the dialog, which stays open. "then" is the key of the control that takes the focus
    // when the one that opened the dialog is no longer there.
    function formDialog(options) {
        const message = el('p', { class: 'message bad', role: 'alert', hidden: true });
        const ok = el('button', { type: 'submit', class: options.danger ? 'danger' : 'primary', text: options.yes });
        const cancel = el('button', { type: 'button', text: options.no || 'Cancel' });
        const form = el('form', { class: 'form', novalidate: true },
            [options.body, message, el('div', { class: 'actions' }, [ok, cancel])]);
        const { dialog } = modal(options.title, form, { wide: options.wide, then: options.then });
        cancel.addEventListener('click', () => dialog.close());
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (ok.disabled) return;
            ok.disabled = true;
            message.hidden = true;
            if (options.waiting) ok.textContent = options.waiting;
            try {
                await options.submit();
                dialog.close();
            } catch (e) {
                message.textContent = kit.error(e);
                message.hidden = false;
                ok.textContent = options.yes;
                ok.disabled = false;
            }
        });
        return dialog;
    }

    // --- Charts ----------------------------------------------------------------------

    // Round values for the vertical axis, a little wider than the readings.
    function niceTicks(low, high) {
        if (!(high > low)) {
            const room = Math.abs(low) * 0.02 || 1;
            low -= room;
            high += room;
        }
        const raw = (high - low) / 4;
        const power = Math.pow(10, Math.floor(Math.log10(raw)));
        const unit = [1, 2, 2.5, 5, 10].find((size) => size * power >= raw) * power;
        const ticks = [];
        for (let i = Math.floor(low / unit); i <= Math.ceil(high / unit); i++) ticks.push(Number((i * unit).toPrecision(10)));
        return ticks;
    }

    // Moments for the horizontal axis: whole hours or whole days of the local clock.
    function timeTicks(from, until, width) {
        const most = Math.max(2, Math.floor(width / 64));
        const steps = [3600, 2 * 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 2 * 86400, 3 * 86400, 4 * 86400, 5 * 86400,
            7 * 86400, 10 * 86400, 14 * 86400];
        const step = steps.find((size) => (until - from) / size <= most) || steps[steps.length - 1];
        const start = new Date(from * 1000);
        start.setHours(0, 0, 0, 0);
        const ticks = [];
        if (step >= 86400) {
            for (let guard = 0; guard < 400; guard++) {
                const time = start.getTime() / 1000;
                if (time > until) break;
                if (time >= from) ticks.push(time);
                start.setDate(start.getDate() + step / 86400);
            }
        } else {
            for (let time = start.getTime() / 1000; time <= until; time += step) if (time >= from) ticks.push(time);
        }
        return { step, ticks };
    }

    function tickLabel(time, step) {
        const date = new Date(time * 1000);
        if (step >= 86400 || (date.getHours() === 0 && date.getMinutes() === 0)) return date.getDate() + ' ' + MONTHS[date.getMonth()];
        return two(date.getHours()) + ':' + two(date.getMinutes());
    }

    // createChart(deviceId, sensorId) : { node, sync(sensor, hours, deviceName) }
    // The readings of one sensor as a line over time, with the dry and wet thresholds of a
    // moisture sensor and a mark for each watering. Below it, the same in words and, on
    // request, as a table.
    function createChart(deviceId, sensorId) {
        const holder = el('div', { class: 'chart-plot' });
        const tip = el('div', { class: 'chart-tip', hidden: true });
        const note = el('p', { class: 'chart-note', text: 'Loading the readings\u2026' });
        const box = el('div', { class: 'chart-box' }, [holder, tip, note]);
        const summary = el('p', { class: 'hint chart-summary', id: nextId('chart') });
        const table = el('div', { class: 'chart-table' });
        const details = el('details', { class: 'chart-details' }, [el('summary', { text: 'Readings as a table' }), table]);
        const node = el('figure', { class: 'chart' }, [box, summary, details]);

        let sensor = null;
        let deviceName = '';
        let hours = 0;
        let data = null;
        let serial = 0;
        let loadedAt = 0;
        let triedAt = 0;
        let seenTime = 0;
        let drawnKey = '';
        let drawnWidth = 0;
        let hover = -1;
        let plot = null;         // the drawing now shown
        let tabled = null;

        function rangeLabel() {
            const range = RANGES.find((item) => item[0] === hours);
            return range ? range[1] : plural(hours, 'hour');
        }

        function drawKey() {
            return JSON.stringify([Math.floor(holder.clientWidth), sensor.dryBelow, sensor.wetAbove, sensor.label, deviceName, loadedAt]);
        }

        function describe() {
            const stats = data.stats;
            if (stats.count === 0) return 'No reading in the last ' + rangeLabel() + '.';
            return 'Last ' + rangeLabel() + ': now ' + valueText(sensor, stats.last) + ', at the start ' + valueText(sensor, stats.first) +
                '; lowest ' + valueText(sensor, stats.min) + ', highest ' + valueText(sensor, stats.max) +
                ', average ' + valueText(sensor, stats.mean) + '.';
        }

        function wateringText(watering) {
            return kit.time(watering.t) + ', ' + watering.seconds + ' s (' + watering.by + ')';
        }

        function fillTable() {
            if (data === null || tabled === data) return;
            tabled = data;
            const parts = [];
            parts.push(el('p', { text: data.stats.count > data.points.length ?
                plural(data.stats.count, 'reading') + ', shown as averages over equal intervals.' : plural(data.stats.count, 'reading') + '.' }));
            if (data.waterings.length > 0) {
                parts.push(el('p', { text: 'Waterings: ' + data.waterings.map(wateringText).join('; ') + '.' }));
            }
            if (data.points.length > 0) {
                parts.push(el('table', {}, [
                    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Time' }), el('th', { scope: 'col', text: sensorName(sensor) })])),
                    el('tbody', {}, data.points.slice().reverse().map((point) => el('tr', {}, [
                        el('td', { text: kit.time(point[0]) }), el('td', { text: valueText(sensor, point[1]) }),
                    ]))),
                ]));
            }
            table.replaceChildren(...parts);
        }

        function hideTip() {
            hover = -1;
            tip.hidden = true;
            if (plot) {
                plot.crosshair.setAttribute('visibility', 'hidden');
                plot.dot.setAttribute('visibility', 'hidden');
            }
        }

        function draw() {
            const width = Math.floor(holder.clientWidth);
            // A chart in a section that is not shown has no width: it is drawn when it gets one.
            if (data === null || sensor === null || width < 120) return;
            drawnKey = drawKey();
            drawnWidth = width;
            const focused = plot !== null && document.activeElement === plot.svg;
            hideTip();

            const waterings = data.waterings.filter((watering) => watering.t >= data.from && watering.t <= data.until);
            const text = describe();
            const count = waterings.length === 0 ? 'No watering in the period.' : plural(waterings.length, 'watering') + ' in the period.';
            summary.textContent = text + ' ';
            if (waterings.length > 0) summary.appendChild(el('span', { 'aria-hidden': 'true', text: '\u25bc ' }));
            summary.appendChild(document.createTextNode(count));
            if (details.open) fillTable();

            const points = data.points;
            if (points.length === 0) {
                holder.textContent = '';
                plot = null;
                setText(note, 'No reading in the last ' + rangeLabel() + '.');
                note.hidden = false;
                return;
            }
            note.hidden = true;

            // A time since start is counted on the axis in days, hours or minutes.
            let scale = 1;
            let suffix = '';
            if (sensor.kind === 'seconds') {
                const most = Math.abs(data.stats.max);
                [scale, suffix] = most >= 2 * 86400 ? [86400, ' d'] : (most >= 2 * 3600 ? [3600, ' h'] : (most >= 120 ? [60, ' min'] : [1, ' s']));
            }
            const marks = sensor.kind === 'moisture' ? [0, 25, 50, 75, 100] : niceTicks(data.stats.min / scale, data.stats.max / scale);
            const ticks = marks.map((mark) => mark * scale);
            const names = marks.map((mark) => minus(mark) + suffix);
            const low = ticks[0];
            const high = ticks[ticks.length - 1];
            const longest = Math.max(...names.map((name) => name.length));
            const left = Math.max(30, 10 + Math.round(longest * 6.4));
            // The thresholds of a moisture sensor are named at the right of the plot, clear of the line.
            const limits = sensor.kind === 'moisture' && sensor.dryBelow !== null && sensor.wetAbove !== null ?
                [[sensor.dryBelow, 'dry '], [sensor.wetAbove, 'wet ']] : [];
            const right = limits.length > 0 ? 46 : 12;
            const top = 16;
            const bottom = 22;
            const plotWidth = width - left - right;
            const plotHeight = CHART_HEIGHT - top - bottom;
            const from = data.from;
            const until = data.until;
            const sx = (time) => left + (time - from) / (until - from) * plotWidth;
            const sy = (value) => top + (1 - (Math.max(low, Math.min(high, value)) - low) / (high - low)) * plotHeight;
            const parts = [];
            const labels = [];

            ticks.forEach((tick, index) => {
                const y = Math.round(sy(tick)) + 0.5;
                parts.push(el('svg:line', { class: tick === low ? 'axis' : 'grid', x1: left, x2: width - right, y1: y, y2: y }));
                parts.push(el('svg:text', { x: left - 6, y: y + 3.5, 'text-anchor': 'end', text: names[index] }));
            });
            const time = timeTicks(from, until, plotWidth);
            for (const tick of time.ticks) {
                const x = Math.round(sx(tick)) + 0.5;
                const anchor = x < left + 24 ? 'start' : (x > width - right - 24 ? 'end' : 'middle');
                parts.push(el('svg:line', { class: 'axis', x1: x, x2: x, y1: top + plotHeight, y2: top + plotHeight + 4 }));
                parts.push(el('svg:text', { x, y: CHART_HEIGHT - 5, 'text-anchor': anchor, text: tickLabel(tick, time.step) }));
            }

            for (const watering of waterings) {
                const x = round(sx(watering.t), 1);
                if (waterings.length <= 14) {
                    parts.push(el('svg:line', { class: 'watering-line', x1: x, x2: x, y1: 12, y2: top + plotHeight }));
                }
                labels.push(el('svg:path', { class: 'watering', d: 'M' + round(x - 5, 1) + ' 3h10l-5 8z' },
                    el('svg:title', { text: 'Watering ' + wateringText(watering) })));
            }

            limits.forEach(([value, word], index) => {
                const y = Math.round(sy(value)) + 0.5;
                // Two thresholds close to each other keep their names apart.
                const apart = limits.length === 2 && Math.abs(sy(limits[0][0]) - sy(limits[1][0])) < 12 ? (index === 0 ? 6 : -6) : 0;
                parts.push(el('svg:line', { class: 'threshold', x1: left, x2: width - right, y1: y, y2: y }));
                labels.push(el('svg:text', { x: width - right + 5, y: y + 3.5 + apart, text: word + value }));
            });

            // The line stops where the device was silent, instead of joining distant readings.
            const gaps = [];
            for (let i = 1; i < points.length; i++) gaps.push(points[i][0] - points[i - 1][0]);
            gaps.sort((a, b) => a - b);
            const usual = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 0;
            const limit = Math.max(usual * 4, 900);
            let path = '';
            points.forEach((point, index) => {
                const start = index === 0 || point[0] - points[index - 1][0] > limit;
                path += (start ? 'M' : 'L') + round(sx(point[0]), 1) + ' ' + round(sy(point[1]), 1) + (start ? 'l0 0' : '');
            });
            parts.push(el('svg:path', { class: 'series', d: path }));
            const last = points[points.length - 1];
            parts.push(el('svg:circle', { class: 'dot', cx: round(sx(last[0]), 1), cy: round(sy(last[1]), 1), r: 4 }));

            const crosshair = el('svg:line', { class: 'crosshair', y1: top, y2: top + plotHeight, visibility: 'hidden' });
            const dot = el('svg:circle', { class: 'dot', r: 5, visibility: 'hidden' });
            const hit = el('svg:rect', { class: 'hit', x: left, y: top - 2, width: plotWidth, height: plotHeight + 4 });
            const svg = el('svg:svg', {
                class: 'plot', width, height: CHART_HEIGHT, viewBox: '0 0 ' + width + ' ' + CHART_HEIGHT, role: 'img', tabindex: 0,
                'aria-label': sensorName(sensor) + ' of ' + deviceName + '. ' + text + ' ' + count +
                    ' The arrow keys show single readings.',
            }, [parts, labels, crosshair, dot, hit]);

            function show(index) {
                hover = index;
                const point = points[index];
                const x = round(sx(point[0]), 1);
                const y = round(sy(point[1]), 1);
                crosshair.setAttribute('x1', x);
                crosshair.setAttribute('x2', x);
                crosshair.setAttribute('visibility', 'visible');
                dot.setAttribute('cx', x);
                dot.setAttribute('cy', y);
                dot.setAttribute('visibility', 'visible');
                // The waterings between the readings before and after this one belong to it.
                const before = index > 0 ? (points[index - 1][0] + point[0]) / 2 : from;
                const after = index < points.length - 1 ? (points[index + 1][0] + point[0]) / 2 : until + 1;
                const lines = [el('strong', { text: valueText(sensor, point[1]) }), el('span', { text: kit.time(point[0]) })];
                for (const watering of waterings) {
                    if (watering.t >= before && watering.t < after) {
                        lines.push(el('span', { text: 'Watering ' + clock(watering.t) + ', ' + watering.seconds + ' s (' + watering.by + ')' }));
                    }
                }
                tip.replaceChildren(...lines);
                tip.hidden = false;
                let tipLeft = x + 12;
                if (tipLeft + tip.offsetWidth > width) tipLeft = x - 12 - tip.offsetWidth;
                let tipTop = y - tip.offsetHeight - 10;
                if (tipTop < 0) tipTop = Math.min(CHART_HEIGHT - tip.offsetHeight, y + 12);
                tip.style.left = Math.max(0, tipLeft) + 'px';
                tip.style.top = Math.max(0, tipTop) + 'px';
            }

            function nearest(moment) {
                let lowIndex = 0;
                let highIndex = points.length - 1;
                while (highIndex - lowIndex > 1) {
                    const middle = (lowIndex + highIndex) >> 1;
                    if (points[middle][0] < moment) lowIndex = middle;
                    else highIndex = middle;
                }
                return Math.abs(points[lowIndex][0] - moment) <= Math.abs(points[highIndex][0] - moment) ? lowIndex : highIndex;
            }

            const point = (event) => {
                const area = svg.getBoundingClientRect();
                show(nearest(from + (event.clientX - area.left - left) / plotWidth * (until - from)));
            };
            hit.addEventListener('pointermove', point);
            hit.addEventListener('pointerdown', point);
            hit.addEventListener('pointerleave', () => { if (document.activeElement !== svg) hideTip(); });
            svg.addEventListener('keydown', (event) => {
                const end = points.length - 1;
                const jump = Math.max(1, Math.ceil(points.length / 10));
                let next;
                if (event.key === 'ArrowLeft') next = hover < 0 ? end : Math.max(0, hover - 1);
                else if (event.key === 'ArrowRight') next = hover < 0 ? end : Math.min(end, hover + 1);
                else if (event.key === 'PageUp') next = hover < 0 ? end : Math.max(0, hover - jump);
                else if (event.key === 'PageDown') next = hover < 0 ? end : Math.min(end, hover + jump);
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = end;
                else return;
                event.preventDefault();
                show(next);
            });
            svg.addEventListener('focus', () => { if (hover < 0) show(points.length - 1); });
            svg.addEventListener('blur', hideTip);

            holder.replaceChildren(svg);
            plot = { svg, crosshair, dot };
            if (focused) svg.focus();
        }

        async function load(wanted) {
            hours = wanted;
            const mine = ++serial;
            triedAt = Date.now();
            box.classList.add('loading');
            try {
                const answer = await kit.get('history?device=' + encodeURIComponent(deviceId) + '&sensor=' +
                    encodeURIComponent(sensorId) + '&hours=' + wanted);
                if (mine !== serial) return;
                data = answer;
                loadedAt = Date.now();
                seenTime = sensor ? sensor.time : 0;
            } catch (e) {
                if (mine !== serial) return;
                if (data === null || data.hours !== wanted) {
                    // Readings of another period are not shown under the name of this one.
                    data = null;
                    plot = null;
                    holder.textContent = '';
                    summary.textContent = '';
                    setText(note, kit.error(e));
                    note.hidden = false;
                }
            }
            box.classList.remove('loading');
            draw();
        }

        // Called with every state of the service: loads the readings when the period
        // changed or new ones arrived, and never while the person is reading a value.
        function sync(current, wanted, name) {
            sensor = current;
            deviceName = name;
            if (wanted !== hours || (data === null && Date.now() - triedAt > 15000)) {
                load(wanted);
                return;
            }
            if (data === null) return;
            if (current.time > seenTime && Date.now() - loadedAt > 60000 && hover < 0) {
                load(hours);
                return;
            }
            if (drawKey() !== drawnKey) draw();
        }

        details.addEventListener('toggle', () => { if (details.open) fillTable(); });
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(() => {
                if (data !== null && sensor !== null && Math.floor(holder.clientWidth) !== drawnWidth) draw();
            }).observe(holder);
        }

        return { node, sync };
    }

    // --- The card of a device ------------------------------------------------------

    function fact(title, main, more) {
        return el('div', { class: 'fact' }, [el('h3', { text: title }), main, more]);
    }

    function moistureTile(context, first) {
        let current = first;
        const label = el('span');
        const tag = el('span', { class: 'tag', text: first.id });
        const number = el('span', { class: 'tile-number' });
        const level = el('span', { class: 'pill' });
        const limits = el('p', { class: 'hint' });
        const remark = el('p', { class: 'hint', hidden: true });
        const chart = createChart(context.id, first.id);
        const edit = el('button', {
            type: 'button', class: 'small quiet', text: 'Edit', 'data-key': context.id + ':' + first.id + ':edit',
            onclick: () => sensorDialog(context.device(), current),
        });
        const node = el('section', { class: 'tile' }, [
            el('div', { class: 'tile-head' }, [el('div', { class: 'tile-name' }, [label, tag]), edit]),
            el('div', { class: 'tile-reading' }, [number, level]),
            limits, remark, chart.node,
        ]);

        function update(sensor) {
            current = sensor;
            const name = sensorName(sensor);
            setText(label, name);
            setHidden(tag, name === sensor.id);         // a sensor without a label shows its name once
            edit.setAttribute('aria-label', 'Edit the sensor ' + name);
            node.setAttribute('aria-label', 'Sensor ' + name);
            node.classList.toggle('off', !sensor.enabled);
            setText(number, sensor.enabled ? valueText(sensor, sensor.value) : 'Off');
            const words = LEVELS[sensor.level];
            setHidden(level, !words);
            if (words) setPill(level, words[0], words[1]);
            setText(limits, 'Dry below ' + sensor.dryBelow + ' %, wet above ' + sensor.wetAbove + ' %' +
                (sensor.time ? ' \u00b7 read ' + kit.ago(sensor.time) : ''));
            setHidden(remark, sensor.notes === '');
            setText(remark, sensor.notes === '' ? '' : 'Note: ' + sensor.notes);
            chart.sync(sensor, context.hours(), context.name());
        }

        return { node, update };
    }

    function sensorRow(context, first) {
        let current = first;
        let chart = null;
        let open = false;
        const label = el('span');
        const tag = el('span', { class: 'tag', text: first.id });
        const value = el('span', { class: 'row-value' });
        const holder = el('div', { class: 'row-chart', hidden: true });
        const toggle = el('button', { type: 'button', class: 'small', text: 'Chart', 'aria-expanded': 'false',
            'data-key': context.id + ':' + first.id + ':chart' });
        const edit = el('button', {
            type: 'button', class: 'small quiet', text: 'Edit', 'data-key': context.id + ':' + first.id + ':edit',
            onclick: () => sensorDialog(context.device(), current),
        });
        const node = el('div', { class: 'sensor-row' }, [
            el('div', { class: 'row-name' }, [label, tag]),
            value, toggle, edit, holder,
        ]);

        toggle.addEventListener('click', () => {
            open = !open;
            toggle.setAttribute('aria-expanded', String(open));
            if (open && chart === null) {
                chart = createChart(context.id, first.id);
                holder.appendChild(chart.node);
            }
            holder.hidden = !open;
            if (open) chart.sync(current, context.hours(), context.name());
        });

        function update(sensor) {
            current = sensor;
            const name = sensorName(sensor);
            setText(label, name);
            setHidden(tag, name === sensor.id);
            toggle.setAttribute('aria-label', 'Chart of ' + name);
            edit.setAttribute('aria-label', 'Edit the sensor ' + name);
            node.classList.toggle('off', !sensor.enabled);
            setText(value, sensor.enabled ? valueText(sensor, sensor.value) : 'Off');
            if (open) chart.sync(sensor, context.hours(), context.name());
        }

        return { node, update };
    }

    function deviceCard(first) {
        const id = first.id;
        let device = first;
        let hours = 168;
        let shape = '';
        let planDrawn = '';
        const parts = new Map();   // sensor ID -> its tile or its row
        const context = { id, device: () => device, hours: () => hours, name: () => nameOf(device) };

        const title = el('h2');
        const link = el('span', { class: 'pill' });
        const silent = el('span', { class: 'pill warn', text: 'Silent', hidden: true });
        const meta = el('p', { class: 'hint meta' });

        const waitingText = el('p');
        const waiting = el('div', { class: 'waiting', hidden: true }, [
            waitingText,
            el('div', { class: 'actions' }, [
                el('button', { type: 'button', class: 'primary', text: 'Show the steps', 'data-key': id + ':steps',
                    onclick: () => setupDialog({ id }) }),
                el('button', { type: 'button', text: 'New code', 'data-key': id + ':code', onclick: () => newCode(id, false) }),
            ]),
        ]);

        const batteryMain = el('p', { class: 'fact-main' });
        const batteryMore = el('p', { class: 'hint' });
        const valveName = el('span', { class: 'visually-hidden' });
        const valvePill = el('span', { class: 'pill' });
        const valveWhen = el('span');
        // The state of the valve is announced when it changes; the seconds that count down are not.
        const valveLine = el('p', { class: 'fact-main', 'aria-live': 'polite', 'aria-atomic': 'true' }, [valveName, valvePill, ' ', valveWhen]);
        const valveMore = el('p', { class: 'hint' });
        const todayMain = el('p', { class: 'fact-main' });
        const todayMore = el('p', { class: 'hint' });
        const never = el('p', { class: 'banner warn', hidden: true,
            text: 'This device has never connected. Check that it is powered and within reach of the Wi-Fi network. ' +
                'A device set up with a file needs its name, its password, and the address and the port of this computer ' +
                '(section Devices; the firmware guide of Gairdener).' });

        const rangeButtons = RANGES.map(([value, label]) => el('button', {
            type: 'button', text: label, 'aria-pressed': String(value === hours), 'data-key': id + ':range-' + value,
            onclick: () => setRange(value),
        }));
        const tiles = el('div', { class: 'tiles' });
        const rows = el('div', { class: 'rows' });
        const noSensor = el('p', { class: 'hint', text: 'No sensor yet: they appear with the first reading of the device.' });

        const planText = el('p', { class: 'plan-text' });
        const planTable = el('div', { class: 'table-wrap' });
        const planCancel = el('button', { type: 'button', text: 'Cancel plan', 'data-key': id + ':plan-cancel',
            onclick: () => cancelPlanDialog(device) });

        const body = el('div', {}, [
            el('div', { class: 'facts' }, [
                fact('Battery', batteryMain, batteryMore),
                fact('Valve', valveLine, valveMore),
                fact('Watering today', todayMain, todayMore),
            ]),
            el('div', { class: 'actions' }, [
                el('button', { type: 'button', class: 'primary', text: 'Water', 'data-key': id + ':water', onclick: () => waterDialog(device) }),
                el('button', { type: 'button', text: 'Close valve', 'data-key': id + ':close', onclick: () => closeValve(device) }),
                el('button', { type: 'button', text: 'Read now', 'data-key': id + ':read', onclick: () => readNow(device) }),
            ]),
            never,
            el('div', { class: 'part-head' }, [
                el('h3', { text: 'Sensors' }),
                el('div', { class: 'segmented', role: 'group', 'aria-label': 'Period of the charts' }, rangeButtons),
            ]),
            noSensor, tiles, rows,
            el('div', { class: 'part-head' }, [el('h3', { text: 'Plan' })]),
            planText, planTable,
            el('div', { class: 'actions' }, [
                el('button', { type: 'button', text: 'New plan', 'data-key': id + ':plan-new', onclick: () => planDialog(device) }),
                planCancel,
            ]),
        ]);

        const node = el('article', { class: 'card device' }, [
            el('div', { class: 'card-head' }, [
                el('div', { class: 'device-title' }, [title, el('span', { class: 'tag', text: id })]),
                el('div', { class: 'pills' }, [silent, link]),
            ]),
            meta, waiting, body,
        ]);

        function setRange(value) {
            hours = value;
            RANGES.forEach((range, index) => rangeButtons[index].setAttribute('aria-pressed', String(range[0] === value)));
            for (const sensor of device.sensors) parts.get(sensor.id).update(sensor);
        }

        function valve() {
            const valveNow = device.valve;
            if (valveNow.state === 'open') {
                setPill(valvePill, 'warn', 'Open');
                setText(valveWhen, valveNow.until ? 'until ' + clock(valveNow.until, true) : '');
                const left = Math.ceil(valveNow.until - now());
                let more = valveNow.since ? 'Open since ' + kit.time(valveNow.since) : '';
                if (valveNow.until) more = left > 0 ? 'Closes in ' + span(left) : 'Closing\u2026';
                setText(valveMore, more + (valveNow.by ? ' (' + valveNow.by + ')' : ''));
            } else if (valveNow.busy) {
                setPill(valvePill, '', 'Opening');
                setText(valveWhen, '');
                setText(valveMore, 'Waiting for the device to confirm');
            } else if (valveNow.state === 'closed') {
                setPill(valvePill, '', 'Closed');
                setText(valveWhen, '');
                setText(valveMore, valveNow.since ? 'Since ' + kit.time(valveNow.since) : '');
            } else {
                setPill(valvePill, '', 'Unknown');
                setText(valveWhen, '');
                setText(valveMore, 'The device has not reported its valve yet');
            }
        }

        function drawSensors() {
            const next = JSON.stringify(device.sensors.map((sensor) => [sensor.id, sensor.kind]));
            if (next !== shape) {
                // The device reported other sensors than before: their tiles are made anew.
                shape = next;
                parts.clear();
                tiles.textContent = '';
                rows.textContent = '';
                for (const sensor of device.sensors) {
                    const part = sensor.kind === 'moisture' ? moistureTile(context, sensor) : sensorRow(context, sensor);
                    parts.set(sensor.id, part);
                    (sensor.kind === 'moisture' ? tiles : rows).appendChild(part.node);
                }
            }
            setHidden(noSensor, device.sensors.length > 0);
            for (const sensor of device.sensors) parts.get(sensor.id).update(sensor);
        }

        function drawPlan() {
            const plan = device.plan;
            const key = JSON.stringify(plan);
            if (key === planDrawn) return;
            planDrawn = key;
            setHidden(planCancel, !plan);
            if (!plan) {
                setText(planText, 'No active plan.');
                planTable.textContent = '';
                return;
            }
            setText(planText, 'Plan ' + plan.id + ' (' + plan.by + '), saved ' + kit.time(plan.created) + ', until ' +
                kit.time(plan.until) + '.' + (plan.why ? ' Reason: ' + plan.why : ''));
            // The roles are written out: on a narrow screen the rows are laid out as blocks, and stay a table for a screen reader.
            const cell = (content) => el('td', typeof content === 'object' ? { role: 'cell' } : { role: 'cell', text: content },
                typeof content === 'object' ? content : null);
            planTable.replaceChildren(el('table', { class: 'plan-table', role: 'table' }, [
                el('thead', { role: 'rowgroup' }, el('tr', { role: 'row' }, ['No.', 'When', 'Action', 'Status', 'Result'].map((word) =>
                    el('th', { scope: 'col', role: 'columnheader', text: word })))),
                el('tbody', { role: 'rowgroup' }, plan.actions.map((action) => {
                    const words = STATUSES[action.status] || ['', action.status];
                    return el('tr', { role: 'row' }, [
                        cell(action.n),
                        cell(kit.time(action.at)),
                        cell(action.type === 'water' ? 'Water ' + action.seconds + ' s' : 'Measure'),
                        cell(pill(words[0], words[1])),
                        cell(action.result),
                    ]);
                })),
            ]));
        }

        function update(next) {
            device = next;
            const name = nameOf(device);
            setText(title, name);
            node.setAttribute('aria-label', 'Device ' + name);
            setText(valveName, 'Valve of ' + name + ': ');
            const wait = isWaiting(device);
            if (wait) setPill(link, 'warn', 'Waiting for its device');
            else setPill(link, device.connected ? 'good' : 'bad', device.connected ? 'Connected' : 'Not connected');
            setHidden(silent, !device.silent);
            setHidden(waiting, !wait);
            setHidden(body, wait);
            if (wait) {
                setText(meta, 'Added ' + kit.time(device.created));
                setText(waitingText, 'This device waits for its hardware: power the device, join its Wi-Fi network ' +
                    'and give it a pairing code. ' + (device.pairing ? 'A code is valid until ' + clock(device.pairing.until) + '.' :
                        'No code is valid now: ask for a new one.'));
                return;
            }

            const bits = [device.lastSeen ? 'Last reading ' + kit.ago(device.lastSeen) : 'No reading yet'];
            if (device.firmware) bits.push('firmware ' + device.firmware + (device.legacy ? ' (earlier protocol)' : ''));
            else if (device.legacy && device.lastSeen) bits.push('earlier protocol');
            if (device.signal !== null) bits.push('signal ' + minus(Math.round(device.signal)) + ' dBm');
            if (device.uptime !== null) bits.push('running for ' + span(device.uptime));
            setText(meta, bits.join(' \u00b7 '));

            if (device.battery) {
                setText(batteryMain, device.battery.mv + ' mV' + (device.battery.percent === null ? '' : ' \u00b7 ' + device.battery.percent + ' %'));
                const minimum = state.settings.MIN_BATTERY_MV;
                setText(batteryMore, (device.battery.charging ? 'Charging' : 'Not charging') +
                    (minimum > 0 && device.battery.mv < minimum ? ' \u00b7 too low for a watering (minimum ' + minimum + ' mV)' : ''));
            } else {
                setText(batteryMain, 'No reading');
                setText(batteryMore, device.lastSeen ? 'No battery voltage in the last hour' : '');
            }
            valve();
            setText(todayMain, device.today.seconds + ' s in ' + plural(device.today.count, 'watering'));
            setText(todayMore, device.today.left + ' s left today' +
                (device.lastWatering ? ' \u00b7 last watering ' + kit.ago(device.lastWatering) : ''));
            setHidden(never, Boolean(device.lastSeen) || device.connected);
            drawSensors();
            drawPlan();
        }

        return { node, update, tick: () => { if (!isWaiting(device)) valve(); } };
    }

    // --- What the buttons of a device do -----------------------------------------------

    // The state is read again at once, and once more when the device has had time to answer.
    function soon() {
        refresh();
        setTimeout(refresh, 1500);
    }

    function waterDialog(device) {
        const settings = state.settings;
        const most = Math.max(1, Math.min(settings.MAX_DOSE_SECONDS, device.today.left));
        const seconds = numberInput({ min: 1, max: most, value: Math.min(30, most) });
        const why = textInput({ maxlength: 300 });
        formDialog({
            title: 'Water ' + quoted(device),
            body: [
                field('Seconds', seconds, 'At most ' + settings.MAX_DOSE_SECONDS + ' seconds for one watering. ' +
                    device.today.left + ' of the ' + settings.MAX_DAILY_SECONDS + ' seconds of today are left.'),
                field('Reason (optional)', why, 'It is written in the journal.'),
            ],
            yes: 'Water',
            submit: async () => {
                const answer = await kit.post('water', { device: device.id, seconds: numberOf(seconds), why: why.value.trim() });
                kit.toast('Watering of ' + quoted(device) + ' requested: ' + answer.seconds + ' seconds.');
                soon();
            },
        });
    }

    async function closeValve(device) {
        try {
            await kit.post('close', { device: device.id });
            kit.toast('Closing of the valve of ' + quoted(device) + ' requested.');
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        soon();
    }

    async function readNow(device) {
        try {
            await kit.post('measure', { device: device.id });
            kit.toast('Reading requested from ' + quoted(device) + ': it arrives within a few seconds.');
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        soon();
    }

    function sensorDialog(device, sensor) {
        const moisture = sensor.kind === 'moisture';
        const label = textInput({ maxlength: 40, value: sensor.label });
        const notes = textInput({ maxlength: 300, value: sensor.notes });
        const dry = numberInput({ min: 1, max: 98, value: sensor.dryBelow });
        const wet = numberInput({ min: 2, max: 99, value: sensor.wetAbove });
        const enabled = el('input', { type: 'checkbox', checked: sensor.enabled });
        const body = [
            field('Label', label, 'What the sensor measures, such as "Tomatoes". Empty: its name, ' + sensor.id + '.'),
            field('Note', notes, 'Anything worth remembering about it. Olaf reads it.'),
        ];
        if (moisture) {
            body.push(field('Dry below', dry, 'Percent of moisture, 1 to 98. Below this value the sensor is shown as dry; below half of it, as critical.'));
            body.push(field('Wet above', wet, 'Percent of moisture, 2 to 99, higher than the dry threshold.'));
        }
        body.push(el('div', { class: 'field' }, [
            el('label', { class: 'switch' }, [enabled, el('span', { class: 'slider', 'aria-hidden': 'true' }), el('span', { text: 'On' })]),
            el('p', { class: 'hint', text: 'A sensor that is off is ignored: its readings are still recorded.' }),
        ]));
        formDialog({
            title: 'Sensor ' + sensorName(sensor) + ' of ' + quoted(device),
            body,
            yes: 'Save',
            submit: async () => {
                const changes = {};
                if (label.value.trim() !== sensor.label) changes.label = label.value.trim();
                if (notes.value.trim() !== sensor.notes) changes.notes = notes.value.trim();
                if (moisture && (numberOf(dry) !== sensor.dryBelow || numberOf(wet) !== sensor.wetAbove)) {
                    changes.dryBelow = numberOf(dry);
                    changes.wetAbove = numberOf(wet);
                }
                if (enabled.checked !== sensor.enabled) changes.enabled = enabled.checked;
                if (Object.keys(changes).length === 0) return;
                await kit.post('sensor', Object.assign({ device: device.id, sensor: sensor.id }, changes));
                kit.toast('Sensor ' + (changes.label || sensorName(sensor)) + ' saved.');
                refresh();
            },
        });
    }

    function planDialog(device) {
        const settings = state.settings;
        const entries = [];
        const list = el('div', { class: 'plan-rows' });
        const why = textInput({ maxlength: 300 });
        const end = el('input', { type: 'datetime-local' });
        const add = el('button', { type: 'button', text: 'Add an action' });

        function addRow(at, type, seconds) {
            const when = el('input', { type: 'datetime-local', 'aria-label': 'Date and time', value: localStamp(at) });
            const what = el('select', { 'aria-label': 'What to do' },
                [el('option', { value: 'water', text: 'Water' }), el('option', { value: 'measure', text: 'Measure' })]);
            what.value = type;
            const dose = numberInput({ min: 1, max: settings.MAX_DOSE_SECONDS, value: seconds, 'aria-label': 'Seconds of watering' });
            const unit = el('span', { class: 'unit', text: 's' });
            const remove = el('button', { type: 'button', class: 'small quiet', text: 'Remove' });
            const row = el('div', { class: 'plan-row', role: 'group' }, [when, what, dose, unit, remove]);
            const entry = { when, what, dose, row, remove };
            const show = () => {
                dose.hidden = what.value !== 'water';
                unit.hidden = what.value !== 'water';
            };
            what.addEventListener('change', show);
            remove.addEventListener('click', () => {
                entries.splice(entries.indexOf(entry), 1);
                row.remove();
                number();
                add.focus();
            });
            show();
            entries.push(entry);
            list.appendChild(row);
            number();
            return entry;
        }

        function number() {
            entries.forEach((entry, index) => {
                entry.row.setAttribute('aria-label', 'Action ' + (index + 1));
                entry.remove.setAttribute('aria-label', 'Remove action ' + (index + 1));
            });
        }

        add.addEventListener('click', () => {
            const last = entries[entries.length - 1];
            const before = last ? momentOf(last.when) : null;
            const entry = addRow(before === null ? Math.ceil((now() + 3600) / 600) * 600 : before + 86400,
                last ? last.what.value : 'water', last && last.dose.value !== '' ? last.dose.value : Math.min(30, settings.MAX_DOSE_SECONDS));
            entry.when.focus();
        });
        addRow(Math.ceil((now() + 3600) / 600) * 600, 'water', Math.min(30, settings.MAX_DOSE_SECONDS));

        formDialog({
            title: 'New plan for ' + quoted(device),
            wide: true,
            body: [
                el('p', { class: 'hint', text: 'A plan is a list of waterings and readings at set times. The service runs it ' +
                    'within the limits: at most ' + settings.MAX_DOSE_SECONDS + ' seconds for one watering and ' +
                    settings.MAX_DAILY_SECONDS + ' seconds a day.' + (device.plan ? ' It replaces plan ' + device.plan.id + '.' : '') }),
                list,
                el('div', { class: 'field' }, add),
                field('Reason (optional)', why, 'It is written in the journal.'),
                field('End of the plan (optional)', end, 'Empty: one hour after the last action. An action that has not run by then is skipped.'),
            ],
            yes: 'Save the plan',
            submit: async () => {
                const body = {
                    device: device.id,
                    why: why.value.trim(),
                    actions: entries.map((entry) => (entry.what.value === 'water' ?
                        { at: momentOf(entry.when), type: 'water', seconds: numberOf(entry.dose) } :
                        { at: momentOf(entry.when), type: 'measure' })),
                };
                if (end.value !== '') body.until = momentOf(end);
                const answer = await kit.post('plan', body);
                kit.toast('Plan ' + answer.id + ' saved.');
                refresh();
            },
        });
    }

    function cancelPlanDialog(device) {
        if (!device.plan) return;
        const plan = device.plan;
        const why = textInput({ maxlength: 300 });
        const left = plan.actions.filter((action) => action.status === 'pending' || action.status === 'running').length;
        formDialog({
            title: 'Cancel plan ' + plan.id + ' of ' + quoted(device),
            body: [
                el('p', { text: plural(left, 'action') + ' of ' + plan.actions.length + ' ' + (left === 1 ? 'has' : 'have') +
                    ' not run yet: they are skipped.' }),
                field('Reason (optional)', why, 'It is written in the journal.'),
            ],
            yes: 'Cancel the plan',
            no: 'Keep the plan',
            danger: true,
            then: device.id + ':plan-new',
            submit: async () => {
                const answer = await kit.post('plan/cancel', { device: device.id, why: why.value.trim() });
                kit.toast('Plan ' + answer.id + ' of ' + quoted(device) + ' cancelled.');
                await refresh();
            },
        });
    }

    // --- Overview --------------------------------------------------------------------

    function renderOverview() {
        const devices = state.devices;
        const settings = state.settings;
        const waiting = devices.filter(isWaiting).length;
        const real = devices.length - waiting;
        const connected = devices.filter((device) => device.connected).length;
        const silent = devices.filter((device) => device.silent).length;
        setText($('ov-devices'), devices.length === 0 ? 'None yet' : (real === 0 ? plural(waiting, 'device') + ' to set up' :
            connected + ' of ' + real + ' connected'));
        const more = [];
        if (silent > 0) more.push(silent + ' silent');
        if (waiting > 0 && real > 0) more.push(waiting + ' waiting for ' + (waiting === 1 ? 'its device' : 'their devices'));
        const open = devices.filter((device) => device.valve.state === 'open').length;
        if (open > 0) more.push(plural(open, 'valve') + ' open');
        setText($('ov-devices-more'), more.join(' \u00b7 '));

        const weather = state.weather;
        if (weather.available) {
            setText($('ov-weather'), weather.rain24 + ' mm of rain in 24 hours');
            setText($('ov-weather-more'), weather.rain12 + ' mm in the next 12 hours' +
                (weather.maxTemperature === null ? '' : ' \u00b7 up to ' + minus(weather.maxTemperature) + ' \u00b0C') +
                ' \u00b7 evapotranspiration ' + weather.et024 + ' mm');
        } else if (weather.configured) {
            setText($('ov-weather'), 'No forecast');
            setText($('ov-weather-more'), 'The forecast could not be read.');
        } else {
            setText($('ov-weather'), 'No forecast');
            setText($('ov-weather-more'), 'The position is not set: Latitude and Longitude in the settings of the service.');
        }

        setText($('ov-limits'), settings.MAX_DOSE_SECONDS + ' s a watering \u00b7 ' + settings.MAX_DAILY_SECONDS + ' s a day');
        const limits = ['For each device'];
        if (settings.MIN_INTERVAL_MINUTES > 0) limits.push(settings.MIN_INTERVAL_MINUTES + ' min between two waterings');
        if (settings.MIN_BATTERY_MV > 0) limits.push('battery at least ' + settings.MIN_BATTERY_MV + ' mV');
        setText($('ov-limits-more'), limits.join(' \u00b7 '));

        const auto = settings.AUTONOMY === 'auto';
        setText($('ov-autonomy'), auto ? 'Olaf, on its own' : 'You');
        setText($('ov-autonomy-more'), auto ? 'Olaf waters within the limits, then reports.' : 'Olaf proposes a watering and waits for your OK.');
    }

    function renderDevices() {
        const list = $('device-cards');
        const ids = state.devices.map((device) => device.id);
        for (const [id, card] of cards) {
            if (!ids.includes(id)) {
                card.node.remove();
                cards.delete(id);
            }
        }
        let previous = null;
        for (const device of state.devices) {
            let card = cards.get(device.id);
            if (!card) {
                card = deviceCard(device);
                cards.set(device.id, card);
            }
            const wanted = previous ? previous.nextSibling : list.firstChild;
            if (card.node !== wanted) list.insertBefore(card.node, wanted);
            card.update(device);
            previous = card.node;
        }
        setHidden($('no-device'), state.devices.length > 0);
    }

    // --- Journal -----------------------------------------------------------------------

    function entriesText(count) { return count + (count === 1 ? ' entry' : ' entries'); }
    function entryKey(entry) { return entry.t + '|' + entry.kind + '|' + entry.device + '|' + entry.text; }

    function renderJournal() {
        if (journalWide !== null) {
            // What happened since the last 7 days were loaded.
            const known = new Set(journalWide.slice(-80).map(entryKey));
            const latest = journalWide.length > 0 ? journalWide[journalWide.length - 1].t : 0;
            for (const entry of state.journal) {
                if (entry.t >= latest && !known.has(entryKey(entry))) journalWide.push(entry);
            }
        }
        const entries = journalWide || state.journal;
        const labels = state.devices.map((device) => device.id + '=' + device.label).join('|');
        const key = entries.length + '|' + (entries.length > 0 ? entryKey(entries[entries.length - 1]) : '') + '|' + labels + '|' +
            new Date(now() * 1000).getDate();
        if (key === journalDrawn) return;
        journalDrawn = key;
        const list = $('journal-list');
        if (entries.length === 0) {
            list.replaceChildren(el('p', { class: 'empty', text: 'Nothing in the journal yet.' }));
        } else {
            list.replaceChildren(...entries.slice().reverse().map((entry) => {
                const words = KINDS[entry.kind] || ['', entry.kind];
                const device = entry.device ? deviceById(entry.device) : null;
                const about = entry.device ? (device ? nameOf(device) : entry.device) + ': ' : '';
                return el('div', { class: 'entry' }, [
                    el('span', { class: 'entry-time', text: kit.time(entry.t) }),
                    pill(words[0], words[1]),
                    el('span', { class: 'entry-text', text: about + entry.text }),
                ]);
            }));
        }
        setText($('journal-count'), journalWide === null ? 'The last ' + entriesText(entries.length) + '.' :
            'The last 7 days: ' + entriesText(entries.length) + '.');
    }

    function renderDeviceSelect() {
        const key = state.devices.map((device) => device.id + '=' + device.label).join('|');
        if (key === selectDrawn) return;
        selectDrawn = key;
        const select = $('note-device');
        const chosen = select.value;
        select.replaceChildren(el('option', { value: '', text: 'The whole garden' }),
            ...state.devices.map((device) => el('option', { value: device.id, text: nameOf(device) })));
        select.value = state.devices.some((device) => device.id === chosen) ? chosen : '';
    }

    $('note-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const message = $('note-message');
        message.hidden = true;
        $('note-add').disabled = true;
        try {
            await kit.post('note', { device: $('note-device').value, text: $('note-text').value });
            $('note-text').value = '';
            kit.toast('Note added to the journal.');
            await refresh();
        } catch (e) {
            message.textContent = kit.error(e);
            message.hidden = false;
        }
        $('note-add').disabled = false;
    });

    $('journal-more').addEventListener('click', async () => {
        $('journal-more').disabled = true;
        try {
            journalWide = (await kit.get('journal?hours=168')).entries;
            $('journal-more').hidden = true;
            journalDrawn = '';
            if (state) renderJournal();
            $('journal-list').setAttribute('tabindex', '-1');
            $('journal-list').focus();
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        $('journal-more').disabled = false;
    });

    // --- Devices -----------------------------------------------------------------------

    function addressText(addresses) {
        return addresses && addresses.length > 0 ? addresses.join(' or ') : 'the address of this computer';
    }

    function manageRow(device) {
        const wait = isWaiting(device);
        const name = nameOf(device);
        const buttons = [];
        // The row is drawn again only when what it shows changes: an action takes the device as it is now.
        const current = () => deviceById(device.id) || device;
        const button = (text, key, action, kind) => {
            buttons.push(el('button', { type: 'button', class: kind || null, text, 'data-key': 'manage:' + device.id + ':' + key,
                'aria-label': text + ': ' + name, onclick: action }));
        };
        if (wait) {
            button('Show the steps', 'steps', () => setupDialog({ id: device.id }));
            button('New code', 'code', () => newCode(device.id, false));
        } else {
            if (device.configurable) button('Settings', 'settings', () => configDialog(current()));
            button('Pair again', 'pair', () => pairAgain(current()));
            button('New password', 'password', () => newPassword(current()));
        }
        button('Change label', 'label', () => labelDialog(current()));
        button('Remove', 'remove', () => removeDevice(current()), 'danger');

        const facts = [];
        if (device.firmware) facts.push('firmware ' + device.firmware);
        if (device.model) facts.push('model ' + device.model);
        if (device.hardware) facts.push('hardware ' + device.hardware);
        facts.push('added ' + kit.time(device.created));
        let remark = '';
        if (wait) {
            remark = 'It waits for its hardware. ' + (device.pairing ? 'A pairing code is valid until ' + clock(device.pairing.until) + '.' :
                'No pairing code is valid now.');
        } else if (device.legacy && device.lastSeen) {
            remark = 'Its firmware takes settings on the device only.';
        } else if (!device.configurable) {
            remark = 'Its settings can be changed while it is connected.';
        }
        // What the device does on its own, as the device itself reported it.
        const rule = !wait && device.config && device.config.failsafe ? device.config.failsafe : null;
        const own = !rule ? '' : rule.enabled ?
            'Failsafe on: after ' + plural(rule.after_h, 'hour') + ' without this computer, it waters for ' + rule.dose_s +
                ' seconds, at most once a day, when ' + rule.sensor + ' is below ' + rule.below_pct + ' %.' :
            'Failsafe off: the device never waters on its own.';
        const link = wait ? pill('warn', 'Waiting for its device') :
            pill(device.connected ? 'good' : 'bad', device.connected ? 'Connected' : 'Not connected');
        return el('div', { class: 'activity' }, [
            el('div', { class: 'activity-main' }, [
                el('span', { class: 'activity-name', text: name }), el('span', { class: 'tag', text: device.id }), ' ', link,
                el('div', { class: 'activity-runs', text: facts.join(' \u00b7 ') }),
                remark ? el('p', { class: 'hint', text: remark }) : null,
                own ? el('p', { class: 'hint', text: own }) : null,
            ]),
            el('div', { class: 'activity-side' }, buttons),
        ]);
    }

    function renderManage() {
        const key = JSON.stringify([state.broker, state.devices.map((device) => [device.id, device.label, device.connected,
            device.legacy, device.configurable, device.firmware, device.paired, device.pairing, device.hardware, device.model,
            device.created, Boolean(device.lastSeen), device.config && device.config.failsafe])]);
        if (key === manageDrawn) return;
        manageDrawn = key;
        setText($('broker-line'), 'The devices connect to port ' + state.broker.port + ' of ' + addressText(state.broker.addresses) + '.');
        const list = $('manage-list');
        const active = document.activeElement;
        const focused = active && list.contains(active) ? active.dataset.key : '';
        if (state.devices.length === 0) list.replaceChildren(el('p', { class: 'empty', text: 'No device yet.' }));
        else list.replaceChildren(...state.devices.map(manageRow));
        focusKey(focused);
    }

    function labelDialog(device) {
        const label = textInput({ maxlength: 40, value: device.label });
        formDialog({
            title: 'Label of "' + device.id + '"',
            body: field('Label', label, 'What you call the device, such as "Balcony herbs". Empty: its name, ' + device.id + '.'),
            yes: 'Save',
            submit: async () => {
                await kit.post('device/label', { id: device.id, label: label.value.trim() });
                kit.toast('Label of "' + device.id + '" saved.');
                await refresh();
            },
        });
    }

    async function removeDevice(device) {
        const sure = await kit.confirm('Remove the device ' + quoted(device) + ' (' + device.id + ')?\n\nIt can no longer connect, ' +
            'and its plan is cancelled. Its readings stay on disk.', 'Remove');
        if (!sure) return;
        try {
            await kit.post('device/remove', { id: device.id });
            codes.delete(device.id);
            kit.toast('Device ' + quoted(device) + ' removed. Its readings stay in the data folder of the service.');
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        await refresh();
        focusKey('add-device');
    }

    async function newPassword(device) {
        const sure = await kit.confirm('Give ' + quoted(device) + ' a new password?\n\nThe password in use stops working at once: ' +
            'the device is disconnected until the new one is copied into its configuration.', 'New password');
        if (!sure) return;
        try {
            const answer = await kit.post('device/password', { id: device.id });
            credentialsDialog(answer, 'New password for "' + device.id + '"');
        } catch (e) {
            kit.toast(kit.error(e), 'error');
        }
        refresh();
    }

    // The values to copy to a device that is set up with a file. The password is in the
    // answer of the service once: the page does not keep it.
    function credentialsDialog(answer, title) {
        const password = el('code', { text: answer.password });
        const copied = el('span', { class: 'hint', role: 'status' });
        const close = el('button', { type: 'button', class: 'primary', text: 'Close' });
        const copy = el('button', { type: 'button', text: 'Copy the password', onclick: async () => {
            let done = false;
            try {
                await navigator.clipboard.writeText(answer.password);
                done = true;
            } catch (e) {
                // Without a clipboard of its own, the page selects the password for the person to copy.
                const selection = window.getSelection();
                selection.selectAllChildren(password);
                try { done = document.execCommand('copy'); } catch (e2) { done = false; }
            }
            copied.textContent = done ? 'Copied.' : 'The password is selected: copy it.';
        } });
        const { dialog } = modal(title, [
            el('p', { text: 'Copy these values into the configuration file of the device, as the firmware guide of Gairdener describes:' }),
            el('dl', { class: 'credentials' }, [
                el('dt', { text: 'Device name' }), el('dd', {}, el('code', { text: answer.id })),
                el('dt', { text: 'Password' }), el('dd', {}, password),
                el('dt', { text: 'Server address' }), el('dd', { text: addressText(answer.addresses) }),
                el('dt', { text: 'Port' }), el('dd', { text: answer.port }),
            ]),
            el('p', { class: 'banner warn', text: 'The password is shown only now: it will not be shown again. ' +
                'A lost password is replaced with "New password" in the Devices section.' }),
            el('div', { class: 'actions' }, [close, copy, copied]),
        ], { wide: true });
        close.addEventListener('click', () => dialog.close());
    }

    // The settings a device keeps on itself: the service sends them, and the device confirms.
    function configDialog(first) {
        const id = first.id;
        const config = first.config || {};
        const moisture = first.sensors.filter((sensor) => sensor.kind === 'moisture');
        const options = () => moisture.map((sensor) => el('option', { value: sensor.id, text: sensorName(sensor) + ' (' + sensor.id + ')' }));

        async function push(change, button, message, done) {
            const label = button.textContent;
            button.disabled = true;
            button.textContent = 'Waiting for the device\u2026';
            message.className = 'message';
            message.textContent = '';
            try {
                const answer = await kit.post('device/config', Object.assign({ id }, change));
                Object.assign(config, answer.config);
                message.className = 'message good';
                message.textContent = done;
            } catch (e) {
                message.className = 'message bad';
                message.textContent = kit.error(e);
            }
            button.textContent = label;
            button.disabled = false;
            refresh();
        }

        function part(title, hint, content, save, action) {
            const message = el('span', { class: 'message', role: 'status' });
            const button = el('button', { type: 'submit', text: save });
            return el('form', { class: 'form config-part', novalidate: true, onsubmit: (event) => {
                event.preventDefault();
                if (!button.disabled) action(button, message);
            } }, [el('h3', { text: title }), el('p', { class: 'hint', text: hint }), content, el('div', { class: 'actions' }, [button, message])]);
        }

        // Readings.
        const interval = numberInput({ min: 60, max: 3600, value: config.publish_s === undefined ? '' : config.publish_s });
        const readings = part('Readings', 'How often the device measures and reports.',
            field('Seconds between two readings', interval, '60 to 3600.' +
                (config.publish_s === undefined ? ' The value in use is on the device: it is shown here once it is set from this page.' : '')),
            'Save the interval',
            (button, message) => push({ publish_s: numberOf(interval) }, button, message,
                'The device confirmed: one reading every ' + interval.value + ' seconds.'));

        // Calibration.
        const which = el('select', {}, options());
        const dry = numberInput({ min: 0, max: 65535 });
        const wet = numberInput({ min: 0, max: 65535 });
        const raw = el('p', { class: 'hint', role: 'status' });
        const useDry = el('button', { type: 'button', class: 'small', text: 'Use the value now' });
        const useWet = el('button', { type: 'button', class: 'small', text: 'Use the value now' });
        const read = el('button', { type: 'button', class: 'small', text: 'Read now' });
        const sensorNow = () => {
            const device = deviceById(id);
            return device ? device.sensors.find((sensor) => sensor.id === which.value) || null : null;
        };
        const fillPair = () => {
            const pair = config.soil && config.soil[which.value];
            dry.value = pair ? pair[0] : '';
            wet.value = pair ? pair[1] : '';
        };
        const showRaw = () => {
            const sensor = sensorNow();
            setText(raw, !sensor || sensor.raw === null ? 'No raw value yet.' :
                'Raw value now: ' + sensor.raw + ' (read ' + kit.ago(sensor.time) + ', ' + valueText(sensor, sensor.value) + ').');
        };
        which.addEventListener('change', () => { fillPair(); showRaw(); });
        useDry.addEventListener('click', () => { const sensor = sensorNow(); if (sensor && sensor.raw !== null) dry.value = sensor.raw; });
        useWet.addEventListener('click', () => { const sensor = sensorNow(); if (sensor && sensor.raw !== null) wet.value = sensor.raw; });
        read.addEventListener('click', () => readNow(deviceById(id) || first));
        dry.id = nextId('field');
        wet.id = nextId('field');
        const calibration = moisture.length === 0 ?
            el('div', { class: 'config-part' }, [el('h3', { text: 'Calibration of a moisture sensor' }),
                el('p', { class: 'hint', text: 'The device has no moisture sensor yet.' })]) :
            part('Calibration of a moisture sensor',
                'The raw values of the sensor in dry air and in a glass of water: the device turns what it measures into a ' +
                'percentage between the two. Hold the sensor in the air, read, and use the value; then do the same in water.',
                [
                    field('Sensor', which),
                    el('div', { class: 'field' }, [raw, read]),
                    el('div', { class: 'field' }, [el('label', { for: dry.id, text: 'Raw value in dry air' }), el('div', { class: 'pair' }, [dry, useDry])]),
                    el('div', { class: 'field' }, [el('label', { for: wet.id, text: 'Raw value in water' }), el('div', { class: 'pair' }, [wet, useWet])]),
                ],
                'Save the calibration',
                (button, message) => push({ soil: { [which.value]: [numberOf(dry), numberOf(wet)] } }, button, message,
                    'The device confirmed the calibration of ' + which.value + '.'));
        if (moisture.length > 0) {
            fillPair();
            showRaw();
        }

        // Failsafe.
        const safe = Object.assign({}, FAILSAFE, moisture.length > 0 ? { sensor: moisture[0].id } : {}, config.failsafe || {});
        const on = el('input', { type: 'checkbox', checked: safe.enabled });
        const safeSensor = el('select', {}, options());
        if (moisture.some((sensor) => sensor.id === safe.sensor)) safeSensor.value = safe.sensor;
        else safeSensor.appendChild(el('option', { value: safe.sensor, text: safe.sensor, selected: true }));
        const below = numberInput({ min: 1, max: 99, value: safe.below_pct });
        const dose = numberInput({ min: 1, max: state.settings.MAX_DOSE_SECONDS, value: safe.dose_s });
        const after = numberInput({ min: 1, max: 168, value: safe.after_h });
        const battery = numberInput({ min: 0, max: 5000, value: safe.min_vbat_mv });
        const failsafe = part('Failsafe',
            'What the device does on its own when it cannot reach this computer: at most one watering a day.',
            [
                el('div', { class: 'field' }, el('label', { class: 'switch' },
                    [on, el('span', { class: 'slider', 'aria-hidden': 'true' }), el('span', { text: 'The device waters on its own' })])),
                field('Sensor it looks at', safeSensor),
                field('Water when the moisture is below', below, 'Percent, 1 to 99.'),
                field('Seconds of watering', dose, '1 to ' + state.settings.MAX_DOSE_SECONDS + '.'),
                field('Hours without this computer before it starts', after, '1 to 168.'),
                field('Lowest battery voltage', battery, 'Millivolts, 0 to 5000. Below it the device does not water. 0: no check.'),
            ],
            'Save the failsafe',
            (button, message) => push({ failsafe: {
                enabled: on.checked, sensor: safeSensor.value, below_pct: numberOf(below), dose_s: numberOf(dose),
                after_h: numberOf(after), min_vbat_mv: numberOf(battery),
            } }, button, message, on.checked ?
                'The device confirmed: after ' + plural(numberOf(after), 'hour') + ' without this computer, it waters for ' + dose.value +
                    ' seconds when ' + safeSensor.value + ' is below ' + below.value + ' %.' :
                'The device confirmed: it never waters on its own.'));

        const close = el('button', { type: 'button', text: 'Close' });
        const watcher = () => { if (moisture.length > 0) showRaw(); };
        watchers.add(watcher);
        const { dialog } = modal('Settings of ' + quoted(first), [
            el('p', { class: 'hint', text: 'These settings are kept on the device. Each part is sent on its own, and saved ' +
                'when the device confirms it, within 10 seconds.' }),
            readings, calibration, failsafe,
            el('div', { class: 'actions config-part' }, close),
        ], { wide: true, closed: () => watchers.delete(watcher) });
        close.addEventListener('click', () => dialog.close());
    }

    // --- Adding a device: name, pairing code, connection, sensors --------------------------

    function remember(answer) {
        codes.set(answer.id, { code: String(answer.code), until: answer.until, started: state ? state.started : 0, seen: false });
    }

    // A new pairing code for a device: an earlier one stops working.
    async function newCode(id, again) {
        try {
            remember(await kit.post('device/pair', { id }));
        } catch (e) {
            kit.toast(kit.error(e), 'error');
            return false;
        }
        await refresh();
        if (setup === null) setupDialog({ id, again });
        return true;
    }

    async function pairAgain(device) {
        const sure = await kit.confirm('Pair ' + quoted(device) + ' with a device again?\n\nYou get a code for a device that is ' +
            'new or was set up again. The device in use keeps working until another one completes the pairing.', 'Pair again');
        if (sure) newCode(device.id, true);
    }

    function setupDialog(start) {
        if (setup !== null) return;
        let id = start.id || '';
        const again = start.again === true;
        let step = id ? 2 : 1;
        let built = 0;
        let refs = {};
        let gone = false;
        const stepLine = el('p', { class: 'hint setup-step' });
        const body = el('div', { class: 'setup', tabindex: -1 });
        const { dialog, heading } = modal('Add a device', [stepLine, body], { wide: true, closed: () => {
            clearInterval(timer);
            watchers.delete(update);
            setup = null;
        } });
        // While the person waits for the device, the state is read more often.
        const timer = setInterval(() => { if (step === 2 || step === 3) refresh(); }, 2000);
        const closeButton = (text, kind) => el('button', { type: 'button', class: kind || null, text, onclick: () => dialog.close() });

        function buildName() {
            const name = textInput({ maxlength: 24, autocapitalize: 'off', spellcheck: 'false' });
            const label = textInput({ maxlength: 40 });
            const message = el('p', { class: 'message bad', role: 'alert', hidden: true });
            const go = el('button', { type: 'submit', class: 'primary', text: 'Continue' });
            const manual = el('button', { type: 'button', class: 'link', text: 'I set devices up with a file' });
            const add = async (byFile) => {
                if (go.disabled) return;
                go.disabled = true;
                manual.disabled = true;
                message.hidden = true;
                try {
                    const request = { id: name.value.trim(), label: label.value.trim() };
                    if (byFile) request.manual = true;
                    const answer = await kit.post('device/add', request);
                    if (answer.code === undefined) {
                        dialog.close();
                        credentialsDialog(answer, 'Device "' + answer.id + '" added');
                        refresh();
                        return;
                    }
                    id = answer.id;
                    remember(answer);
                    step = 2;
                    await refresh();
                    update();
                } catch (e) {
                    message.textContent = kit.error(e);
                    message.hidden = false;
                    go.disabled = false;
                    manual.disabled = false;
                }
            };
            manual.addEventListener('click', () => add(true));
            body.replaceChildren(el('form', { class: 'form', novalidate: true, onsubmit: (event) => {
                event.preventDefault();
                add(false);
            } }, [
                field('Name', name, '2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter, such as ' +
                    '"balcony". The name identifies the device and cannot be changed.'),
                field('Label', label, 'What you call it, such as "Balcony herbs". It can be changed at any time. Empty: the name.'),
                message,
                el('div', { class: 'actions' }, [go, closeButton('Cancel')]),
                el('p', { class: 'hint', text: 'Next you get a code to type on the setup page of the device, with the name and ' +
                    'the password of your Wi-Fi network.' }),
                el('p', {}, manual),
                el('p', { class: 'hint', text: 'For a device configured with a file instead of its setup page: its password is shown once, to be copied there.' }),
            ]));
            name.focus();
        }

        function buildPairing() {
            refs.code = el('p', { class: 'pair-code' });
            refs.time = el('p', { class: 'pair-time' });
            refs.status = el('p', { class: 'setup-status', role: 'status' });
            refs.find = el('p', { class: 'hint' });
            refs.renew = el('button', { type: 'button', text: 'New code', onclick: async () => {
                refs.renew.disabled = true;
                await newCode(id, again);
                refs.renew.disabled = false;
                update();
            } });
            body.replaceChildren(
                el('p', { id: nextId('code'), text: 'The pairing code:' }),
                refs.code, refs.time,
                el('ol', {}, [
                    el('li', { text: 'Power the device. A device that was never set up opens the Wi-Fi network "Gairdener-XXXX", where ' +
                        'XXXX are four letters or digits of its own. To set up again a device that already was: power it first, ' +
                        'then, while its light blinks fast (the first 5 seconds), hold its BOOTSEL button for 3 seconds.' }),
                    el('li', { text: 'Join that network with a phone or a computer, and open http://192.168.4.1 in a browser.' }),
                    el('li', { text: 'Enter the name and the password of your Wi-Fi network, and the pairing code.' }),
                ]),
                refs.find,
                refs.status,
                el('div', { class: 'actions' }, [refs.renew, closeButton('Close')]),
                el('p', { class: 'hint', text: again ? 'The device in use keeps working until another one completes the pairing.' :
                    'You can close this window and come back: the device stays in the list as "Waiting for its device", with these steps.' }),
            );
            refs.code.setAttribute('aria-labelledby', body.firstChild.id);
            body.focus();
        }

        function buildConnection() {
            refs.paired = el('span');
            refs.pairedPill = el('span', { class: 'pill' });
            refs.connected = el('span');
            refs.connectedPill = el('span', { class: 'pill' });
            refs.reading = el('span');
            refs.readingPill = el('span', { class: 'pill' });
            const items = [el('li', {}, [refs.pairedPill, refs.paired]), el('li', {}, [refs.connectedPill, refs.connected])];
            if (!again) items.push(el('li', {}, [refs.readingPill, refs.reading]));
            body.replaceChildren(
                el('ul', { class: 'checks', role: 'status' }, items),
                el('div', { class: 'actions' }, closeButton(again ? 'Done' : 'Close', again ? 'primary' : '')),
                el('p', { class: 'hint', text: again ? 'A device that was using the previous password can no longer connect.' :
                    'You can close this window: the device goes on by itself, and its sensors appear in the Garden section ' +
                    'with its first reading.' }),
            );
            body.focus();
        }

        function buildSensors(device) {
            const inputs = [];
            const groups = device.sensors.filter((sensor) => sensor.kind === 'moisture').map((sensor) => {
                const label = textInput({ maxlength: 40, value: sensor.label !== sensor.id ? sensor.label : '' });
                const notes = textInput({ maxlength: 300, value: sensor.notes });
                inputs.push({ sensor, label, notes });
                return el('fieldset', {}, [
                    el('legend', { text: sensor.id + ' \u00b7 ' + valueText(sensor, sensor.value) }),
                    field('What it measures', label, 'The plant or the pot next to this sensor, such as "Tomatoes".'),
                    field('Note (optional)', notes, 'Anything worth remembering, such as "large pot by the wall".'),
                ]);
            });
            const message = el('p', { class: 'message bad', role: 'alert', hidden: true });
            const done = el('button', { type: 'submit', class: 'primary', text: 'Done' });
            body.replaceChildren(el('form', { class: 'form', novalidate: true, onsubmit: async (event) => {
                event.preventDefault();
                if (done.disabled) return;
                done.disabled = true;
                message.hidden = true;
                try {
                    for (const input of inputs) {
                        const changes = {};
                        if (input.label.value.trim() !== '' && input.label.value.trim() !== input.sensor.label) changes.label = input.label.value.trim();
                        if (input.notes.value.trim() !== input.sensor.notes) changes.notes = input.notes.value.trim();
                        if (Object.keys(changes).length > 0) {
                            await kit.post('sensor', Object.assign({ device: id, sensor: input.sensor.id }, changes));
                            Object.assign(input.sensor, changes);
                        }
                    }
                    dialog.close();
                    kit.toast('The device ' + quoted(deviceById(id) || device) + ' is set up.');
                    refresh();
                } catch (e) {
                    message.textContent = kit.error(e);
                    message.hidden = false;
                    done.disabled = false;
                }
            } }, [
                el('p', { class: 'message good', role: 'status', text: 'The device is paired and connected, and its first reading has arrived.' }),
                el('p', { text: 'It has these sensors:' }),
                el('ul', {}, device.sensors.map((sensor) => el('li', { text: sensorName(sensor) +
                    (sensorName(sensor) !== sensor.id ? ' (' + sensor.id + ')' : '') + ': ' + valueText(sensor, sensor.value) }))),
                groups.length > 0 ? el('p', { text: 'Say what each moisture sensor measures:' }) :
                    el('p', { class: 'banner warn', text: 'No moisture sensor was recognised: check how the sensors are wired (the firmware guide of Gairdener).' }),
                groups,
                el('p', { class: 'hint', text: 'Next: describe in the Garden notes where the device is and how much water its valve ' +
                    'gives. To calibrate a moisture sensor, open the section Devices, Settings of the device.' }),
                message,
                el('div', { class: 'actions' }, done),
            ]));
            (inputs.length > 0 ? inputs[0].label : done).focus();
        }

        function fillPairing(device) {
            const known = codes.get(id);
            const fresh = known !== undefined && state !== null && known.started === state.started;
            const left = known ? Math.floor(known.until - now()) : 0;
            // A code the state showed and shows no more was used, or replaced by a newer one.
            const replaced = known !== undefined && known.seen && (device.pairing === null || device.pairing.until !== known.until);
            const valid = fresh && left > 0 && !replaced;
            let line;
            if (valid) line = 'Valid for ' + span(left) + '.';
            else if (known === undefined) line = 'A code is shown only when it is created. Ask for a new one: an earlier code stops working.';
            else if (!fresh) line = 'The service was started again: this code is no longer valid. Ask for a new one.';
            else if (left <= 0) line = 'This code has expired. Ask for a new one.';
            else line = 'This code is no longer valid. Ask for a new one.';
            setText(refs.code, valid ? known.code : '\u2022\u2022\u2022\u2022-\u2022\u2022\u2022\u2022');
            refs.code.classList.toggle('off', !valid);
            setText(refs.time, line);
            refs.renew.className = valid ? '' : 'primary';
            setText(refs.status, valid ? 'Waiting for the device: after its setup page is sent, it needs up to two minutes.' : '');
            const addresses = state.broker.addresses;
            setText(refs.find, 'The device finds this computer by itself.' + (addresses.length > 0 ?
                ' If it does not, enter under "Advanced" on that page the address ' + addresses.join(' or ') +
                ' and the port ' + state.broker.port + '.' : ''));
        }

        function check(pillNode, textNode, done, text) {
            setPill(pillNode, done ? 'good' : '', done ? 'Done' : 'Waiting');
            setText(textNode, text);
        }

        function fillConnection(device) {
            const facts = [];
            if (device.model) facts.push('model ' + device.model);
            if (device.firmware) facts.push('firmware ' + device.firmware);
            if (device.hardware) facts.push('hardware ' + device.hardware);
            check(refs.pairedPill, refs.paired, true, 'The device has paired' + (facts.length > 0 ? ' (' + facts.join(', ') + ').' : '.'));
            check(refs.connectedPill, refs.connected, device.connected, device.connected ? 'It is connected to this computer.' :
                'It joins your Wi-Fi network and connects: this takes up to two minutes.');
            if (!again) check(refs.readingPill, refs.reading, false, 'Its first reading tells which sensors it has.');
        }

        function update() {
            const device = id && state ? deviceById(id) : null;
            if (step >= 2 && state !== null && device === null) {
                if (!gone) {
                    gone = true;
                    body.replaceChildren(el('p', { role: 'status', text: 'The device "' + id + '" is no longer in the list.' }),
                        el('div', { class: 'actions' }, closeButton('Close', 'primary')));
                }
                return;
            }
            if (step === 2 && device !== null) {
                const known = codes.get(id);
                if (known && device.pairing !== null && device.pairing.until === known.until) known.seen = true;
                // The code was used: the state no longer shows it before its time has passed.
                const used = known !== undefined && known.seen && device.pairing === null &&
                    state.started === known.started && now() < known.until;
                if (again ? used : device.paired === true) step = 3;
            }
            if (step === 3 && !again && device !== null && device.sensors.length > 0) step = 4;
            if (built !== step) {
                built = step;
                refs = {};
                setText(heading, again && device ? 'Pair ' + quoted(device) + ' again' : 'Add a device');
                setText(stepLine, again ? '' : 'Step ' + step + ' of 4: ' + ['name', 'pairing code', 'connection', 'sensors'][step - 1] +
                    (device ? ' \u00b7 ' + nameOf(device) + ' (' + id + ')' : ''));
                setHidden(stepLine, again);
                if (step === 1) buildName();
                else if (step === 2) buildPairing();
                else if (step === 3) buildConnection();
                else buildSensors(device);
            }
            if (step === 2 && device !== null) fillPairing(device);
            if (step === 3 && device !== null) fillConnection(device);
        }

        setup = { update };
        watchers.add(update);
        update();
    }

    // --- Garden notes -------------------------------------------------------------------

    function gardenMessage(kind, text) {
        $('garden-message').className = 'message ' + kind;
        $('garden-message').textContent = text;
    }

    function gardenDirty() { return garden !== null && $('garden-text').value !== garden.text; }

    async function loadGarden() {
        try {
            const answer = await kit.get('garden');
            $('garden-text').value = answer.text;
            // As the field holds it: a text area keeps its own line ends.
            garden = { text: $('garden-text').value, hash: answer.hash };
            gardenMessage('', '');
        } catch (e) {
            gardenMessage('bad', kit.error(e));
        }
    }

    $('garden-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        if (garden === null) return;
        const text = $('garden-text').value;
        $('garden-save').disabled = true;
        try {
            const answer = await kit.post('garden', { text, hash: garden.hash });
            garden = { text, hash: answer.hash };
            gardenMessage('good', 'Saved.');
        } catch (e) {
            gardenMessage('bad', kit.error(e) + (e.status === 409 ?
                ' Your text is still here: copy what you want to keep, then press Reload.' : ''));
        }
        $('garden-save').disabled = false;
    });

    $('garden-reload').addEventListener('click', async () => {
        if (gardenDirty() && !await kit.confirm('Reload the notes?\n\nThe changes you have not saved are lost.', 'Reload')) return;
        await loadGarden();
        $('garden-text').focus();
    });

    $('garden-text').addEventListener('input', () => { if ($('garden-message').className === 'message good') gardenMessage('', ''); });

    window.addEventListener('beforeunload', (event) => {
        if (gardenDirty()) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    // --- Sections ----------------------------------------------------------------------

    function showTab(name) {
        tab = TABS.includes(name) ? name : 'garden';
        for (const button of $('tabs').querySelectorAll('button')) {
            const active = button.dataset.tab === tab;
            button.classList.toggle('active', active);
            if (active) button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
        }
        for (const id of TABS) $('tab-' + id).hidden = id !== tab;
        if (tab === 'notes' && garden === null) loadGarden();
        if (location.hash !== '#' + tab) history.replaceState(null, '', tab === 'garden' ? location.pathname : '#' + tab);
    }

    $('tabs').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-tab]');
        if (button) showTab(button.dataset.tab);
    });
    window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
    $('add-first').addEventListener('click', () => setupDialog({}));
    $('add-device').addEventListener('click', () => setupDialog({}));

    // --- The state of the service ------------------------------------------------------------

    function render() {
        setText($('version'), state.version);
        $('version').hidden = false;
        renderOverview();
        renderDevices();
        renderJournal();
        renderDeviceSelect();
        renderManage();
        const date = new Date(state.time * 1000);
        setText($('updated'), 'Updated at ' + date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + ' ' +
            clock(state.time, true) + ' (clock of Olaf\'s computer)');
        for (const watcher of Array.from(watchers)) watcher();
    }

    // What is shown when the state cannot be read: the service is off, or the dashboard
    // does not answer. The page keeps asking.
    function problem(e) {
        const off = e !== null && e.status === 503;
        document.body.classList.toggle('stopped', off);
        $('stopped').hidden = !off;
        $('problem').hidden = e === null || off;
        if (e === null) {
            setPill($('link'), 'good', 'Running');
        } else if (off) {
            const idle = kit.error(e) === 'The service is not running.';
            setText($('stopped-title'), idle ? 'Gairdener is not running' : 'Gairdener does not answer');
            setText($('stopped-text'), idle ? 'The service is off, or its process has stopped.' : kit.error(e));
            setPill($('link'), 'bad', idle ? 'Not running' : 'No answer');
        } else {
            setText($('problem'), kit.error(e) + ' What is shown may be out of date: the page keeps trying.');
            setPill($('link'), 'warn', 'No answer');
        }
    }

    async function refresh() {
        if (asking) {
            askAgain = true;
            return;
        }
        asking = true;
        try {
            const answer = await kit.get('state');
            offset = answer.time - Date.now() / 1000;
            state = answer;
            document.body.classList.remove('loading');
            problem(null);
            render();
        } catch (e) {
            document.body.classList.remove('loading');
            problem(e);
        }
        asking = false;
        if (askAgain) {
            askAgain = false;
            await refresh();
        }
    }

    setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
    setInterval(() => {
        if (document.hidden || state === null) return;
        for (const card of cards.values()) card.tick();
        if (setup !== null) setup.update();
    }, 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

    showTab(location.hash.slice(1));
    refresh();
})();
