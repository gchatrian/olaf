// server.js — the process of the AI Video Surveillance service.
//
// Started by "olaf service on ai-video-surveillance" through
// script/services/lib/run.js. It starts the detector, which examines the cameras on
// the Hailo device, records each camera, turns what the detector finds into
// episodes with their pictures and clips, tells Olaf about each episode with one
// event, and answers the local API used by the "olaf ai-video-surveillance" command.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const lib = require('../lib/services.js');
const { createDetector } = require('./lib/detector.js');
const { parseObjects } = require('./lib/labels.js');
const { createStore } = require('./lib/store.js');
const { createWatch } = require('./lib/watch.js');

const ID = 'ai-video-surveillance';

const ctx = lib.start(ID);
const ServiceError = lib.ServiceError;

if (process.platform !== 'linux') ctx.fail('this service works only on a Raspberry Pi with a Hailo-10H accelerator');
if (!fs.existsSync(ctx.settings.MODEL)) {
    ctx.fail('the model file ' + ctx.settings.MODEL + ' was not found (install the package hailo-models, or change MODEL in the settings of the service)');
}
const objects = parseObjects(ctx.settings.OBJECTS);
if (objects.error) ctx.fail('the setting OBJECTS is not valid: ' + objects.error.charAt(0).toLowerCase() + objects.error.slice(1));

const store = createStore(lib, ctx.dirs.data);
let watch = null;
const detector = createDetector({
    script: path.join(ctx.dirs.code, 'detector.py'),
    model: ctx.settings.MODEL,
    log: ctx.log,
    onFrame: (camera, time, found) => { if (watch) watch.onFrame(camera, time, found); },
    onCamera: (camera, state, report) => { if (watch) watch.onCamera(camera, state, report); },
    onTrouble: () => { if (watch) watch.onDetectorTrouble(); },
});
watch = createWatch({ lib, ctx, store, detector, defaults: { objects: objects.list } });

function whole(text, fallback) {
    return typeof text === 'string' && /^[0-9]{1,6}$/.test(text) ? Number(text) : fallback;
}

// The local API. Connecting a camera carries its password: it is accepted only
// from the command, which asks for it in a terminal.
async function handle(request) {
    const { method, path: route, query, body } = request;
    switch (method + ' ' + route) {
        case 'GET /state':
            return { body: watch.snapshotState() };
        case 'GET /episodes':
            return { body: { episodes: watch.episodes(whole(query.get('hours'), 24), query.get('camera') || '', 200) } };
        case 'GET /episode':
            return { body: { episode: watch.episode(query.get('id') || '') } };
        case 'GET /journal':
            return { body: { entries: store.readJournal(whole(query.get('hours'), 24), 500) } };
        case 'GET /picture':
            return watch.picture(request.query.get('camera') || '');
        case 'GET /file':
            return watch.episodeFile(request.query.get('episode') || '', request.query.get('name') || '', request);
        case 'GET /camera/find':
            return { body: await watch.findCameras() };
        case 'POST /camera/add':
            return { body: watch.addCamera(body) };
        case 'POST /camera/connect':
            if (request.client !== 'this computer') {
                throw new ServiceError(403, 'A camera is connected with the command, in a terminal on the computer of Olaf.');
            }
            return { body: await watch.connectCamera(body) };
        case 'POST /camera/remove':
            return { body: await watch.removeCamera(body) };
        case 'POST /camera/label':
            return { body: watch.labelCamera(body) };
        case 'POST /camera/switch':
            return { body: await watch.switchCamera(body) };
        case 'POST /camera/objects':
            return { body: watch.setObjects(body) };
        case 'POST /snapshot':
            return { body: await watch.snapshot(body) };
        case 'POST /clip':
            return { body: await watch.clip(body) };
        case 'POST /mute':
            return { body: watch.mute(body) };
        case 'POST /unmute':
            return { body: watch.unmute(body) };
        case 'POST /note':
            return { body: watch.note(body) };
        default:
            throw new ServiceError(404, 'Not found.');
    }
}

async function main() {
    store.trimJournal();
    store.readRules();

    try {
        await detector.start();
    } catch (problem) {
        await detector.stop();
        if (problem && problem.fatal) ctx.fail('the detector cannot work (' + problem.message + ')');
        throw new Error('the detector did not start (' + (problem && problem.message ? problem.message : problem) + ')');
    }
    watch.start();
    await ctx.api(handle);

    const timers = [
        setInterval(watch.tick, 1000),
        setInterval(watch.housekeeping, 5 * 60 * 1000),
    ];
    ctx.onStop(async () => {
        for (const timer of timers) clearInterval(timer);
        // The detector is told first: when the whole service is ended it ends at the
        // same moment, and must not be taken for one that stopped by itself.
        const detectorStopped = detector.stop();
        await watch.stop();
        await detectorStopped;
    });

    const count = Object.keys(store.cameras).length;
    ctx.log('detector ready (' + detector.info.model + '); ' + count + (count === 1 ? ' camera known.' : ' cameras known.'));
    ctx.ready();
}

main().catch((e) => {
    ctx.log('stopped by an error: ' + (e && e.message ? e.message : e));
    process.exit(1);
});
