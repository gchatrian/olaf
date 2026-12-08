// server.js — the process of the Gairdener service.
//
// Started by "olaf service on gairdener" through script/services/lib/run.js. It
// holds the MQTT broker the devices connect to, answers the devices that look for
// this computer on the local network, pairs new devices, stores their readings,
// enforces the watering limits, runs the plans, and answers the local API used by
// the dashboard page and by the "olaf gairdener" command.

'use strict';

const lib = require('../lib/services.js');
const { createBroker } = require('./lib/broker.js');
const { createDiscovery } = require('./lib/discovery.js');
const { createGarden } = require('./lib/garden.js');
const { createStore } = require('./lib/store.js');
const { createWeather } = require('./lib/weather.js');

const GARDEN_LIMIT = 64 * 1024;        // largest garden.md accepted from the page

const ctx = lib.start('gairdener');
const ServiceError = lib.ServiceError;
const store = createStore(lib, ctx.dirs.data);
const weather = createWeather(ctx.settings, ctx.log);
const garden = createGarden({ lib, ctx, store, weather, started: Math.floor(Date.now() / 1000) });
const broker = createBroker({
    authenticate: garden.authenticate,
    mayPublish: garden.mayPublish,
    maySubscribe: garden.maySubscribe,
    onConnect: garden.onConnect,
    onDisconnect: garden.onDisconnect,
    onMessage: garden.onMessage,
    describe: garden.describe,
    log: ctx.log,
});
const discovery = ctx.settings.DISCOVERY === 'yes' ?
    createDiscovery({ port: Number(ctx.settings.PORT), address: ctx.settings.ADDRESS, log: ctx.log }) : null;
garden.attach(broker);

function oneLine(value, max) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function whole(text, fallback) {
    return typeof text === 'string' && /^[0-9]{1,6}$/.test(text) ? Number(text) : fallback;
}

// The local API. A request that comes through the dashboard carries the address of
// the browser; one from the "olaf gairdener" command does not.
async function handle(request) {
    const { method, path, query, body } = request;
    const by = request.client === 'this computer' ? 'command' : 'dashboard';
    switch (method + ' ' + path) {
        case 'GET /state':
            return { body: garden.snapshot() };
        case 'GET /history':
            return { body: garden.history({ device: query.get('device'), sensor: query.get('sensor'), hours: whole(query.get('hours'), 24) }) };
        case 'GET /weather':
            return { body: await weather.forecast(whole(query.get('hours'), 24)) };
        case 'GET /journal':
            return { body: { entries: store.readJournal(whole(query.get('hours'), 24), 500) } };
        case 'POST /water':
            return { body: garden.water(body.device, body.seconds, by, oneLine(body.why, 300)) };
        case 'POST /close':
            return { body: garden.close(body.device, by) };
        case 'POST /measure':
            return { body: garden.measure(body.device) };
        case 'POST /note':
            return { body: garden.note(body) };
        case 'GET /plan':
            return { body: { plan: garden.plan(query.get('device')) } };
        case 'POST /plan':
            return { body: garden.setPlan(body.device, Object.assign({}, body, { by })) };
        case 'POST /plan/cancel':
            return { body: garden.cancelPlan(body.device, { why: body.why, by }) };
        case 'POST /device/add':
            return { body: await garden.addDevice(body) };
        case 'POST /device/remove':
            return { body: garden.removeDevice(body) };
        case 'POST /device/pair':
            return { body: garden.pair(body) };
        case 'POST /device/password':
            return { body: await garden.changePassword(body) };
        case 'POST /device/label':
            return { body: garden.setLabel(body) };
        case 'POST /device/config':
            return { body: await garden.pushConfig(body) };
        case 'POST /sensor':
            return { body: garden.updateSensor(body) };
        case 'GET /garden': {
            const text = store.readGarden();
            return { body: { text, hash: lib.textHash(text) } };
        }
        case 'POST /garden': {
            if (typeof body.text !== 'string' || Buffer.byteLength(body.text, 'utf8') > GARDEN_LIMIT) {
                throw new ServiceError(400, 'The notes are missing or longer than 64 KB.');
            }
            if (typeof body.hash === 'string' && body.hash !== lib.textHash(store.readGarden())) {
                throw new ServiceError(409, 'The notes were changed meanwhile: reload them before saving.');
            }
            const text = body.text.replace(/\r\n/g, '\n');
            store.writeGarden(text);
            return { body: { saved: true, hash: lib.textHash(text) } };
        }
        default:
            throw new ServiceError(404, 'Not found.');
    }
}

// The port may still be held by the previous process for a moment, and an address
// may belong to a network that is not up yet: both are tried again before giving up.
function listen() {
    const port = Number(ctx.settings.PORT);
    const address = ctx.settings.ADDRESS;
    let busy = 0;
    let missing = 0;
    return new Promise((resolve) => {
        const attempt = () => {
            broker.listen(port, address).then(resolve, (e) => {
                if (e.code === 'EADDRINUSE' && busy < 10) {
                    busy++;
                    setTimeout(attempt, 1000);
                } else if (e.code === 'EADDRNOTAVAIL' && missing < 24) {
                    if (missing === 0) {
                        ctx.log('the address ' + address + ' is not available on this computer yet: trying again for two minutes.');
                    }
                    missing++;
                    setTimeout(attempt, 5000);
                } else if (e.code === 'EADDRINUSE') {
                    ctx.fail('port ' + port + ' is already used by another program (change PORT in the settings of the service)');
                } else if (e.code === 'EADDRNOTAVAIL') {
                    ctx.fail('the address ' + address + ' does not belong to this computer');
                } else {
                    ctx.fail('cannot listen on ' + address + ':' + port + ' (' + e.message + ')');
                }
            });
        };
        attempt();
    });
}

async function main() {
    store.trimJournal();
    store.readGarden();
    // A watering that was in progress when the service stopped: its action cannot end any more.
    for (const id of Object.keys(store.registry.devices)) {
        const plan = store.readPlan(id);
        if (!plan) continue;
        let changed = false;
        for (const action of plan.actions) {
            if (action.status === 'running') {
                action.status = 'failed';
                action.result = 'The service was restarted during this watering.';
                changed = true;
            }
        }
        if (changed) store.writePlan(plan);
    }

    await listen();
    if (discovery) await discovery.start();
    await ctx.api(handle);

    const timers = [
        setInterval(garden.valveTick, 1000),
        setInterval(garden.planTick, 5000),
        setInterval(garden.silenceTick, 30000),
        setInterval(store.flushState, 5000),
        setInterval(() => { weather.refresh(); }, 30 * 60 * 1000),
        setInterval(() => {
            const removed = store.prune(Number(ctx.settings.KEEP_DAYS));
            if (removed > 0) ctx.log(removed + (removed === 1 ? ' old data file removed.' : ' old data files removed.'));
        }, 24 * 3600 * 1000),
    ];
    ctx.onStop(() => {
        for (const timer of timers) clearInterval(timer);
        broker.close();
        if (discovery) discovery.close();
        store.saveState();
    });
    store.prune(Number(ctx.settings.KEEP_DAYS));
    weather.refresh();

    const known = Object.keys(store.registry.devices).length;
    ctx.log('devices connect to ' + ctx.settings.ADDRESS + ', port ' + ctx.settings.PORT + '; ' +
        known + (known === 1 ? ' device known.' : ' devices known.'));
    ctx.ready();
}

main().catch((e) => {
    ctx.fail('unexpected error while starting (' + (e && e.message ? e.message : e) + ')');
});
