// watch.js — the cameras, what they see, and what Olaf is told.
//
// For each camera that is on, the detector examines the small stream and a
// recorder keeps the main one. This module turns what the detector finds into
// episodes: an episode starts when something that counts appears or moves, and
// ends after a quiet time. Each episode gets its pictures and its clip, and Olaf
// is told once, with one event. Olaf decides what to do with it: this module
// applies no rule of the owner, except the silences set with "mute".

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const discovery = require('./discovery.js');
const recorder = require('./recorder.js');
const { createTracker, place, atEdge } = require('./tracker.js');
const { parseObjects, plural } = require('./labels.js');
const { localStamp, episodeTime, sizeOf, removeTree, NAME_RULE, EPISODE_RULE } = require('./store.js');

const VIEWS_MOST = 6;              // pictures of the whole scene kept for one episode
const VIEW_EVERY_SECONDS = 10;
const VIEW_WAIT_SECONDS = 6;       // Olaf is told after the first picture, or after this long without one
const VIEW_LAG_SECONDS = 1;        // the main stream can be this much behind the one that is examined
const VIEW_FRESH_SECONDS = 3;      // after the first, a picture is taken only this soon after an object was seen
const CROPS_MOST = 3;              // objects shown on their own in each picture
const LONG_MINUTES = 30;           // an episode that lasts is reported again this often
const ACTIVITY_EVENTS_PER_HOUR = 9;    // of the 12 events a service can send in one hour: the rest is kept for faults
const PHONE_SECONDS = 60;          // the longest clip made for a phone
const SNAPSHOT_AGE_SECONDS = 15;
const LIVE_WIDTH = 1280;           // the picture of a camera shown in the page
const THUMB_WIDTH = 480;           // the small picture of an episode in a list
const TELEGRAM_BYTES = 50 * 1024 * 1024;   // the largest file a Telegram bot can send
const LABEL_MAX = 40;
const NOTE_MAX = 500;
const MUTE_MINUTES_MAX = 7 * 24 * 60;

// The addresses of the streams of the Reolink cameras, tried in this order.
const REOLINK = {
    record: ['/h264Preview_01_main', '/h265Preview_01_main', '/Preview_01_main'],
    detect: ['/h264Preview_01_sub', '/Preview_01_sub'],
};

function pad(n) { return String(n).padStart(2, '0'); }

function clock(seconds) {
    const d = new Date(seconds * 1000);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function oneLine(value, max) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// A label is shown between quotes in the events: it cannot contain quotes or brackets.
function cleanLabel(value) { return oneLine(value, 200).replace(/["\[\]]/g, '').trim().slice(0, LABEL_MAX); }

// The part of the picture shown for one object: its box, with room around it.
function widen(box) {
    const width = box[2] - box[0];
    const height = box[3] - box[1];
    const dx = Math.max(width * 0.6, 0.06);
    const dy = Math.max(height * 0.35, 0.06);
    return [Math.max(0, box[0] - dx), Math.max(0, box[1] - dy), Math.min(1, box[2] + dx), Math.min(1, box[3] + dy)];
}

// How many objects of each kind an episode had: the most that were in view at the
// same time. One person who walks out of sight and back is found twice by the
// detector, and is still one person.
function countsOf(episode) {
    if (episode.together && Object.keys(episode.together).length > 0) return episode.together;
    const counts = {};
    for (const object of episode.objects) counts[object.label] = (counts[object.label] || 0) + 1;
    return counts;
}

function countsText(episode) {
    const counts = countsOf(episode);
    const parts = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((label) => plural(label, counts[label]));
    return parts.length > 0 ? parts.join(', ') : 'movement';
}

// Why a stream could not be read, from what ffprobe printed.
function failureKind(complaint) {
    if (/\b401\b|Unauthorized/i.test(complaint)) return 'login';
    if (/\b461\b|Unsupported transport/i.test(complaint)) return 'transport';
    if (/\b404\b|Not Found/i.test(complaint)) return 'address';
    if (/Connection refused|No route to host|timed out|Network is unreachable|Name or service not known|Failed to resolve|did not finish/i.test(complaint)) {
        return 'unreachable';
    }
    return 'other';
}

function createWatch({ lib, ctx, store, detector, defaults }) {
    const ServiceError = lib.ServiceError;
    const minScore = Number(ctx.settings.MIN_SCORE) / 100;
    const fps = Number(ctx.settings.DETECT_FPS);
    const quietSeconds = Number(ctx.settings.QUIET_SECONDS);
    const silentSeconds = Number(ctx.settings.SILENT_SECONDS);
    const clipSeconds = Number(ctx.settings.CLIP_SECONDS);
    const keepHours = Number(ctx.settings.KEEP_HOURS);
    const keepDays = Number(ctx.settings.KEEP_DAYS);
    const maxBytes = Number(ctx.settings.MAX_STORAGE_GB) * 1024 * 1024 * 1024;

    const live = new Map();        // camera -> what is running for it
    const pending = new Map();     // episode ID -> an episode that ended and whose clip is being made
    const storage = { recordings: 0, episodes: 0, max: maxBytes, fullAt: 0 };
    let heavy = Promise.resolve(); // one clip is made at a time
    let detectorTrouble = false;

    // The stills are written every few seconds and deleted two minutes later: they
    // are kept in memory, not on the disk.
    const stillsRoot = (() => {
        const shared = '/dev/shm';
        try {
            fs.accessSync(shared, fs.constants.W_OK);
            return path.join(shared, ctx.installation + '-' + ctx.id);
        } catch (e) {
            return path.join(ctx.dirs.data, 'stills');
        }
    })();
    removeTree(stillsRoot);
    fs.mkdirSync(stillsRoot, { recursive: true, mode: 0o700 });

    function now() { return Date.now() / 1000; }

    function cameraOf(name) {
        const camera = typeof name === 'string' && NAME_RULE.test(name) ? store.cameras[name] : null;
        if (!camera) throw new ServiceError(404, 'There is no camera "' + oneLine(String(name), 40) + '". List the cameras with: ' + ctx.installation + ' ' + ctx.id + ' cameras');
        return camera;
    }

    function objectsOf(name) {
        const camera = store.cameras[name];
        return camera && Array.isArray(camera.objects) && camera.objects.length > 0 ? camera.objects : defaults.objects;
    }

    function mutedUntil(name) {
        const moment = now();
        let until = 0;
        for (const key of [name, '*']) {
            const mute = store.state.mutes[key];
            if (mute && mute.until > moment) until = Math.max(until, mute.until);
        }
        return until;
    }

    // Events about activity leave room for the ones about faults: a busy camera
    // must not use up what is needed to say that a camera or the detector stopped.
    let activityEvents = [];

    function notify(text, options) {
        return ctx.notify(text, options);
    }

    function notifyActivity(text, options) {
        const moment = now();
        activityEvents = activityEvents.filter((time) => moment - time < 3600);
        if (activityEvents.length >= ACTIVITY_EVENTS_PER_HOUR) {
            ctx.log('too many events about activity, dropped: ' + text);
            return false;
        }
        const accepted = ctx.notify(text, options);
        if (accepted) activityEvents.push(moment);
        return accepted;
    }

    // --- Episodes ---

    function openEpisode(entry, time) {
        const camera = store.cameras[entry.name];
        const episode = {
            id: localStamp(time) + '-' + entry.name,
            camera: entry.name,
            label: camera.label,
            started: Math.floor(time),
            ended: null,
            objects: [],
            views: [],
            clip: null,
            told: null,
            decided: false,
            muted: false,
            notes: [],
        };
        entry.episode = episode;
        entry.openedAt = time;
        entry.tellBy = time + VIEW_WAIT_SECONDS;
        entry.viewAt = 0;
        entry.longAt = time + LONG_MINUTES * 60;
        store.writeEpisode(episode);
        ctx.log('episode ' + episode.id + ' started on "' + camera.label + '".');
    }

    function noteObjects(episode, tracks, time) {
        const now = {};
        for (const track of tracks) now[track.label] = (now[track.label] || 0) + 1;
        if (!episode.together) episode.together = {};
        for (const label of Object.keys(now)) episode.together[label] = Math.max(episode.together[label] || 0, now[label]);
        for (const track of tracks) {
            let object = episode.objects.find((item) => item.track === track.id);
            if (!object) {
                object = {
                    track: track.id,
                    label: track.label,
                    first: Math.floor(time),
                    from: place(track.firstBox),
                    entered: !track.background && atEdge(track.firstBox),
                    wasThere: track.background === true,
                };
                episode.objects.push(object);
            }
            object.label = track.label;
            object.last = Math.floor(time);
            object.to = place(track.box);
            object.score = Math.round(track.best.score * 100);
        }
    }

    function tell(entry, episode) {
        if (episode.decided) return;
        episode.decided = true;
        if (mutedUntil(entry.name) > 0) {
            episode.muted = true;
            ctx.log('episode ' + episode.id + ': Olaf was not told, the camera is silenced.');
        } else {
            const text = 'activity on "' + episode.label + '" at ' + clock(episode.started) + ': ' + countsText(episode) +
                '. Episode ' + episode.id + '.';
            if (notifyActivity(text)) episode.told = Math.floor(now());
        }
        store.writeEpisode(episode);
    }

    // A picture of the scene, and one of each object that counts in it.
    function takeView(entry) {
        const episode = entry.episode;
        if (entry.viewBusy || episode.views.length >= VIEWS_MOST) return;
        if (episode.views.length > 0 && now() < entry.viewAt) return;
        // A still taken before the episode started would not show what started it.
        const still = recorder.stills(entry.stills).pop();
        if (!still || still.name === entry.stillSeen || still.time < entry.openedAt + VIEW_LAG_SECONDS) return;
        entry.stillSeen = still.name;
        entry.viewBusy = true;
        const index = episode.views.length + 1;
        const folder = store.episodeDir(episode.id);
        const crops = [];
        for (const track of entry.active.slice().sort((a, b) => b.best.score - a.best.score).slice(0, CROPS_MOST)) {
            const box = entry.tracker.boxAt(track, still.time, 1.5);
            if (!box) continue;
            const file = 'view-' + index + '-' + track.label.replace(/[^a-z0-9]+/g, '-') + '-' + track.id + '.jpg';
            crops.push({ file: path.join(folder, file), name: file, box: widen(box), label: track.label });
        }
        const view = 'view-' + index + '.jpg';
        recorder.pictures(still.file, path.join(folder, view), crops).then((result) => {
            entry.viewBusy = false;
            if (!result.ok) {
                ctx.log('episode ' + episode.id + ': a picture could not be made (' + result.error + ').');
                return;
            }
            episode.views.push({ file: view, time: Math.floor(still.time), crops: crops.map((crop) => ({ file: crop.name, label: crop.label })) });
            entry.viewAt = now() + VIEW_EVERY_SECONDS;
            store.writeEpisode(episode);
            tell(entry, episode);
        });
    }

    function closeEpisode(entry) {
        const episode = entry.episode;
        if (!episode) return;
        entry.episode = null;
        episode.ended = Math.max(episode.started, Math.ceil(entry.lastActivity));
        tell(entry, episode);
        store.writeEpisode(episode);
        const seconds = episode.ended - episode.started;
        const outcome = episode.told ? 'Olaf was told.' :
            episode.muted ? 'Olaf was not told: the camera was silenced.' : 'Olaf was not told: too many events in the last hour.';
        store.journal('episode', entry.name, countsText(episode) + ', ' + seconds + (seconds === 1 ? ' second. ' : ' seconds. ') + outcome, episode.id);
        ctx.log('episode ' + episode.id + ' ended after ' + seconds + ' seconds.');
        queueClip(episode);
    }

    function queueClip(episode) {
        pending.set(episode.id, episode);
        const camera = store.cameras[episode.camera];
        const codec = camera && camera.video ? camera.video.codec : '';
        heavy = heavy.then(() => makeClip(episode.camera, episode, codec)).catch((e) => {
            ctx.log('episode ' + episode.id + ': the clip could not be made (' + (e && e.message ? e.message : e) + ').');
        }).then(() => { pending.delete(episode.id); });
    }

    // Episodes left unfinished when the service stopped: they are closed, and the
    // ones without a clip get it while the recording of their time is still there.
    function repair() {
        for (const episode of store.listEpisodes(keepHours, '', 0)) {
            if (episode.ended === null) {
                episode.ended = episode.objects.reduce((latest, object) => Math.max(latest, object.last || 0), episode.started);
                episode.decided = true;
                store.writeEpisode(episode);
            }
            if (!episode.clip && !episode.noClip) queueClip(episode);
        }
    }

    async function makeClip(name, episode, codec) {
        const from = episode.started - 3;
        const to = Math.min(episode.ended + 3, episode.started + clipSeconds);
        const list = recorder.pieces(path.join(store.files.recordings, name), from, to);
        if (list.length === 0) {
            ctx.log('episode ' + episode.id + ': no recording of that time, no clip.');
            episode.noClip = true;
            store.writeEpisode(episode);
            return;
        }
        const target = path.join(store.episodeDir(episode.id), 'clip.mp4');
        const result = await recorder.join(list.map((piece) => piece.file), target, codec, clipSeconds + recorder.SEGMENT_SECONDS);
        if (!result.ok) {
            ctx.log('episode ' + episode.id + ': the clip could not be made (' + result.error + ').');
            return;
        }
        episode.clip = {
            file: 'clip.mp4',
            seconds: Math.round(await recorder.duration(target)),
            bytes: fs.statSync(target).size,
            partial: episode.ended - episode.started > clipSeconds,
        };
        store.writeEpisode(episode);
    }

    function findEpisode(id) {
        if (typeof id !== 'string' || !EPISODE_RULE.test(id)) throw new ServiceError(400, 'The ID of an episode looks like 20270314-101502-gate.');
        for (const entry of live.values()) {
            if (entry.episode && entry.episode.id === id) return entry.episode;
        }
        const episode = pending.get(id) || store.readEpisode(id);
        if (!episode) throw new ServiceError(404, 'There is no episode ' + id + '. List them with: ' + ctx.installation + ' ' + ctx.id + ' episodes');
        return episode;
    }

    // What the command shows of an episode: the files with their full paths.
    function episodeView(episode) {
        const folder = store.episodeDir(episode.id);
        return Object.assign({}, episode, {
            open: episode.ended === null,
            counts: countsOf(episode),
            seen: countsText(episode),
            folder,
            views: episode.views.map((view) => ({
                time: view.time,
                file: path.join(folder, view.file),
                crops: view.crops.map((crop) => ({ label: crop.label, file: path.join(folder, crop.file) })),
            })),
        });
    }

    // --- What the detector reports ---

    function onFrame(name, time, objects) {
        const entry = live.get(name);
        if (!entry || !(time > 0)) return;
        entry.lastFrame = time;
        const usable = objects.filter((object) => object && typeof object.label === 'string' && typeof object.score === 'number' &&
            Array.isArray(object.box) && object.box.length === 4);
        entry.active = entry.tracker.update(time, usable);
        if (entry.active.length === 0) return;
        entry.lastActivity = time;
        if (!entry.episode) openEpisode(entry, time);
        noteObjects(entry.episode, entry.active, time);
    }

    function onCamera(name, state, report) {
        const entry = live.get(name);
        if (!entry) return;
        const label = store.cameras[name].label;
        if (state === 'connected') {
            entry.connected = true;
            entry.tracker.reset();
            entry.active = [];
            if (entry.silenceReported) {
                const minutes = Math.max(1, Math.round((now() - entry.lostSince) / 60));
                const text = 'camera "' + label + '" is sending video again after ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.');
                notify(text, { key: 'camera-' + name });
                store.journal('camera', name, 'Sending video again after ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.'));
            }
            entry.lostSince = 0;
            entry.silenceReported = false;
            ctx.log('camera "' + label + '": video arriving (' + Number(report.width) + 'x' + Number(report.height) + ' examined).');
        } else if (state === 'lost') {
            entry.connected = false;
            if (!entry.lostSince) entry.lostSince = now();
            ctx.log('camera "' + label + '": no video (' + oneLine(String(report.reason || ''), 200) + ').');
        }
    }

    function onRecording(name, state, reason) {
        const entry = live.get(name);
        if (!entry) return;
        const label = store.cameras[name].label;
        if (state === 'recording') {
            if (entry.recordingReported) {
                notify('camera "' + label + '" is being recorded again.', { key: 'recording-' + name });
                store.journal('camera', name, 'Recording again.');
            }
            entry.stoppedSince = 0;
            entry.recordingReported = false;
            ctx.log('camera "' + label + '": recording.');
        } else {
            if (!entry.stoppedSince) entry.stoppedSince = now();
            ctx.log('camera "' + label + '": not recording (' + reason + ').');
        }
    }

    function onDetectorTrouble() {
        detectorTrouble = true;
        notify('the detector stopped working: the cameras are not being watched.', { key: 'detector' });
        store.journal('service', '', 'The detector stopped working.');
    }

    // --- Cameras ---

    function startCamera(name) {
        const camera = store.cameras[name];
        if (!camera || !camera.enabled || !camera.streams || live.has(name)) return;
        store.writeStreams(name);
        const fromFile = camera.streams.recording === true;
        const entry = {
            name,
            stills: path.join(stillsRoot, name),
            tracker: createTracker({ minScore, watched: (label) => objectsOf(name).includes(label) }),
            active: [],
            episode: null,
            lastFrame: 0,
            lastActivity: 0,
            connected: false,
            lostSince: now(),
            silenceReported: false,
            stoppedSince: now(),
            recordingReported: false,
            stillSeen: '',
            viewBusy: false,
        };
        entry.recorder = recorder.createRecorder({
            input: store.streamFile(name, 'record'),
            recording: fromFile,
            folder: path.join(store.files.recordings, name),
            stills: entry.stills,
            log: ctx.log,
            onState: (state, reason) => onRecording(name, state, reason),
        });
        live.set(name, entry);
        entry.recorder.start();
        detector.add(name, store.streamFile(name, 'detect'), fps, fromFile);
    }

    async function stopCamera(name) {
        const entry = live.get(name);
        if (!entry) return;
        closeEpisode(entry);
        live.delete(name);
        detector.remove(name);
        await entry.recorder.stop();
        removeTree(entry.stills);
    }

    function cameraView(name) {
        const camera = store.cameras[name];
        const entry = live.get(name);
        const until = mutedUntil(name);
        return {
            name,
            label: camera.label,
            enabled: camera.enabled === true,
            connected: camera.streams !== null,
            source: camera.source || null,
            video: camera.video || null,
            objects: objectsOf(name),
            ownObjects: Array.isArray(camera.objects) && camera.objects.length > 0,
            watching: entry ? entry.connected : false,
            lostSince: entry && !entry.connected ? Math.floor(entry.lostSince) : 0,
            recording: entry ? entry.recorder.state() === 'recording' : false,
            parked: entry ? entry.tracker.parked() : 0,
            episode: entry && entry.episode ? entry.episode.id : '',
            mutedUntil: until > 0 ? Math.floor(until) : 0,
        };
    }

    // The cameras found on the local networks, each with the name it has here, if any.
    async function findCameras() {
        const result = await discovery.find();
        for (const found of result.cameras) {
            found.name = Object.keys(store.cameras).find((name) => {
                const source = store.cameras[name].source;
                return source && typeof source.where === 'string' && source.where.split(':')[0] === found.address;
            }) || '';
        }
        return result;
    }

    function addCamera(body) {
        const name = typeof body.camera === 'string' ? body.camera : '';
        if (!NAME_RULE.test(name) || name === 'all') {
            throw new ServiceError(400, 'The name of a camera is 2-24 characters: lowercase letters, digits and hyphens, starting with a letter, such as gate.');
        }
        if (store.cameras[name]) throw new ServiceError(409, 'There is already a camera "' + name + '".');
        const label = cleanLabel(body.label) || name;
        store.cameras[name] = { label, added: Math.floor(now()), enabled: true, objects: null, streams: null, source: null, video: null };
        store.saveCameras();
        store.journal('camera', name, 'Added, with the label "' + label + '". It is not connected yet.');
        ctx.log('camera "' + label + '" (' + name + ') added.');
        return { camera: cameraView(name) };
    }

    // One attempt to read a stream. Resolves with the answer of probe(), and the
    // transport that worked.
    async function tryStream(name, address, transports) {
        const file = store.streamFile(name, 'probe');
        let answer = null;
        for (const transport of transports) {
            lib.writeText(file, store.streamText(address, transport));
            answer = await recorder.probe(file);
            answer.transport = transport;
            if (answer.ok || failureKind(answer.complaint) !== 'transport') break;
        }
        try { fs.unlinkSync(file); } catch (e) { /* not there */ }
        return answer;
    }

    function withLogin(address, user, password) {
        let url;
        try {
            url = new URL(address);
        } catch (e) {
            throw new ServiceError(400, 'The address of a stream looks like rtsp://192.168.1.50:554/stream.');
        }
        if (!/^rtsps?:$/.test(url.protocol) || !url.hostname) {
            throw new ServiceError(400, 'The address of a stream must begin with rtsp://.');
        }
        if (user) {
            url.username = user;
            url.password = password || '';
        }
        return url.href;
    }

    function failure(kind, where, reason) {
        if (kind === 'login') return new ServiceError(409, 'The camera at ' + where + ' refused the user name or the password.');
        if (kind === 'unreachable') {
            return new ServiceError(409, 'No camera answers at ' + where + ': check the address, and that the camera is on the network of this computer.');
        }
        return new ServiceError(409, 'The stream of the camera at ' + where + ' could not be read' + (reason ? ' (' + reason + ')' : '') + '.');
    }

    // connectCamera(body) : gives a camera the addresses of its streams, after
    // checking that they can be read. The body holds the password: nothing of it is
    // logged or returned.
    async function connectCamera(body) {
        const name = body.camera;
        const camera = cameraOf(name);
        let streams;
        let source;
        let video;
        if (body.kind === 'video') {
            const file = typeof body.file === 'string' ? body.file : '';
            if (!path.isAbsolute(file) || /[\u0000-\u001f]/.test(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                throw new ServiceError(400, 'The video file was not found: give its full path.');
            }
            lib.writeText(store.streamFile(name, 'probe'), store.streamText(file));
            const answer = await recorder.probe(store.streamFile(name, 'probe'));
            try { fs.unlinkSync(store.streamFile(name, 'probe')); } catch (e) { /* not there */ }
            if (!answer.ok) throw new ServiceError(409, 'The video file could not be read (' + answer.error + ').');
            streams = { record: file, detect: file, transport: '', recording: true };
            source = { kind: 'video', where: path.basename(file) };
            video = { codec: answer.codec, width: answer.width, height: answer.height };
        } else if (body.kind === 'reolink') {
            const host = typeof body.host === 'string' ? body.host.trim() : '';
            if (!/^[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?$/.test(host)) {
                throw new ServiceError(400, 'The address of the camera looks like 192.168.1.50.');
            }
            const user = oneLine(body.user, 100) || 'admin';
            const password = typeof body.password === 'string' ? body.password : '';
            const base = 'rtsp://' + (host.includes(':') ? host : host + ':554');
            const found = {};
            for (const which of ['record', 'detect']) {
                for (const tail of REOLINK[which]) {
                    const address = withLogin(base + tail, user, password);
                    const answer = await tryStream(name, address, found.transport ? [found.transport] : ['tcp', 'udp']);
                    if (answer.ok) {
                        found[which] = { address, answer };
                        found.transport = answer.transport;
                        break;
                    }
                    const kind = failureKind(answer.complaint);
                    if (kind === 'login' || kind === 'unreachable') throw failure(kind, host, '');
                }
            }
            if (!found.record) {
                throw new ServiceError(409, 'The camera at ' + host + ' answers, but none of the usual addresses of a Reolink camera gave its video. ' +
                    'Check in the app of the camera that RTSP is on, or connect it with the addresses of its streams.');
            }
            const detect = found.detect || found.record;
            streams = { record: found.record.address, detect: detect.address, transport: found.transport, recording: false };
            source = { kind: 'reolink', where: host };
            video = { codec: found.record.answer.codec, width: found.record.answer.width, height: found.record.answer.height };
        } else if (body.kind === 'rtsp') {
            const user = oneLine(body.user, 100);
            const password = typeof body.password === 'string' ? body.password : '';
            const record = withLogin(String(body.record || ''), user, password);
            const detect = body.detect ? withLogin(String(body.detect), user, password) : record;
            const where = new URL(record).host;
            const first = await tryStream(name, record, ['tcp', 'udp']);
            if (!first.ok) throw failure(failureKind(first.complaint), where, first.error);
            if (detect !== record) {
                const second = await tryStream(name, detect, [first.transport]);
                if (!second.ok) throw failure(failureKind(second.complaint), where, second.error);
            }
            streams = { record, detect, transport: first.transport, recording: false };
            source = { kind: 'rtsp', where };
            video = { codec: first.codec, width: first.width, height: first.height };
        } else {
            throw new ServiceError(400, 'The kind of camera must be reolink, rtsp or video.');
        }
        await stopCamera(name);
        camera.streams = streams;
        camera.source = source;
        camera.video = video;
        store.saveCameras();
        store.journal('camera', name, 'Connected (' + source.kind + ', ' + video.codec + ' ' + video.width + 'x' + video.height + ').');
        ctx.log('camera "' + camera.label + '" connected: ' + video.codec + ' ' + video.width + 'x' + video.height + '.');
        startCamera(name);
        return { camera: cameraView(name) };
    }

    async function removeCamera(body) {
        const name = body.camera;
        const camera = cameraOf(name);
        await stopCamera(name);
        delete store.cameras[name];
        delete store.state.mutes[name];
        store.saveCameras();
        store.saveState();
        store.removeStreams(name);
        removeTree(path.join(store.files.recordings, name));
        try { fs.unlinkSync(path.join(store.files.snapshots, name + '.jpg')); } catch (e) { /* not there */ }
        store.journal('camera', name, 'Removed. Its episodes stay until they are old.');
        ctx.log('camera "' + camera.label + '" (' + name + ') removed.');
        return { removed: name };
    }

    function labelCamera(body) {
        const camera = cameraOf(body.camera);
        const label = cleanLabel(body.label);
        if (!label) throw new ServiceError(400, 'A label is needed, such as Gate.');
        camera.label = label;
        store.saveCameras();
        return { camera: cameraView(body.camera) };
    }

    async function switchCamera(body) {
        const name = body.camera;
        const camera = cameraOf(name);
        const on = body.on === true;
        camera.enabled = on;
        store.saveCameras();
        if (on) {
            startCamera(name);
        } else {
            await stopCamera(name);
        }
        store.journal('camera', name, on ? 'Turned on.' : 'Turned off: it is neither watched nor recorded.');
        return { camera: cameraView(name) };
    }

    function setObjects(body) {
        const name = body.camera;
        const camera = cameraOf(name);
        if (body.objects === null || body.objects === 'default') {
            camera.objects = null;
        } else {
            const parsed = parseObjects(Array.isArray(body.objects) ? body.objects.join(',') : String(body.objects || ''));
            if (parsed.error) throw new ServiceError(400, parsed.error);
            camera.objects = parsed.list;
        }
        store.saveCameras();
        store.journal('camera', name, 'Objects watched: ' + objectsOf(name).join(', ') + '.');
        return { camera: cameraView(name) };
    }

    // --- Pictures and clips ---

    async function snapshot(body) {
        const name = body.camera;
        cameraOf(name);
        const entry = live.get(name);
        const still = entry ? recorder.stills(entry.stills).pop() : null;
        if (!still || now() - still.time > SNAPSHOT_AGE_SECONDS) {
            throw new ServiceError(409, 'The camera "' + name + '" is not sending video now: there is no picture to take.');
        }
        const file = path.join(store.files.snapshots, name + '.jpg');
        const result = await recorder.pictures(still.file, file, []);
        if (!result.ok) throw new ServiceError(500, 'The picture could not be made (' + result.error + ').');
        return { camera: name, file, time: Math.floor(still.time) };
    }

    // --- For the page: pictures and files ---

    // The newest picture of a camera at a size fit for a page. It is kept in memory
    // and made again only when the camera has sent a newer still: many requests,
    // or many pages open, cost one conversion for each still.
    const livePictures = new Map();    // camera -> { still, making }

    async function picture(name) {
        cameraOf(name);
        const entry = live.get(name);
        const still = entry ? recorder.stills(entry.stills).pop() : null;
        if (!still || now() - still.time > SNAPSHOT_AGE_SECONDS) {
            throw new ServiceError(409, 'The camera "' + name + '" is not sending video now: there is no picture to show.');
        }
        const file = path.join(stillsRoot, name + '.live.jpg');
        let cached = livePictures.get(name);
        if (!cached || (cached.still !== still.name && cached.done)) {
            cached = { still: still.name, done: false, making: null };
            cached.making = recorder.scaled(still.file, file, LIVE_WIDTH).then((result) => {
                cached.done = true;
                return result;
            });
            livePictures.set(name, cached);
        }
        const result = await cached.making;
        if (!result.ok && !fs.existsSync(file)) throw new ServiceError(500, 'The picture could not be made (' + result.error + ').');
        return lib.fileAnswer(file, 'image/jpeg');
    }

    // A file of an episode: one of its pictures, its clip, or the small picture for
    // a list, made from the first picture when it is first asked for. Only the
    // files the episode itself lists are given.
    async function episodeFile(id, name, request) {
        const episode = findEpisode(id);
        const folder = store.episodeDir(episode.id);
        const known = new Set(['clip-phone.mp4', 'clip-so-far.mp4']);
        if (episode.clip) known.add(episode.clip.file);
        for (const view of episode.views) {
            known.add(view.file);
            for (const crop of view.crops) known.add(crop.file);
        }
        if (name === 'thumb.jpg') {
            const target = path.join(folder, 'thumb.jpg');
            if (!fs.existsSync(target)) {
                if (episode.views.length === 0) throw new ServiceError(404, 'This episode has no picture.');
                const result = await recorder.scaled(path.join(folder, episode.views[0].file), target, THUMB_WIDTH);
                if (!result.ok) throw new ServiceError(500, 'The picture could not be made (' + result.error + ').');
            }
            return lib.fileAnswer(target, 'image/jpeg');
        }
        if (typeof name !== 'string' || !known.has(name)) throw new ServiceError(404, 'Not found.');
        return lib.fileAnswer(path.join(folder, name), name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', request);
    }

    async function clip(body) {
        const episode = findEpisode(body.episode);
        const folder = store.episodeDir(episode.id);
        if (body.full === true) {
            if (!episode.clip) {
                throw new ServiceError(409, episode.ended === null ? 'The episode is still going on: its full clip is made when it ends.' :
                    'This episode has no clip: there was no recording of that time, or it is still being made.');
            }
            return { episode: episode.id, file: path.join(folder, episode.clip.file), seconds: episode.clip.seconds, bytes: episode.clip.bytes,
                partial: episode.clip.partial === true, tooLarge: episode.clip.bytes > TELEGRAM_BYTES };
        }
        let source;
        let target;
        let soFar = false;
        if (episode.clip) {
            source = path.join(folder, episode.clip.file);
            target = path.join(folder, 'clip-phone.mp4');
        } else {
            const end = episode.ended === null ? now() : episode.ended + 3;
            source = recorder.pieces(path.join(store.files.recordings, episode.camera), episode.started - 3, end).map((piece) => piece.file);
            if (source.length === 0) throw new ServiceError(409, 'There is no recording of this episode.');
            target = path.join(folder, 'clip-so-far.mp4');
            soFar = episode.ended === null;
        }
        if (soFar || !fs.existsSync(target)) {
            const result = await recorder.phone(source, target, PHONE_SECONDS);
            if (!result.ok) throw new ServiceError(500, 'The clip could not be made (' + result.error + ').');
        }
        const seconds = Math.round(await recorder.duration(target));
        const whole = episode.ended === null ? now() - episode.started : episode.ended - episode.started;
        return { episode: episode.id, file: target, seconds, bytes: fs.statSync(target).size, open: soFar,
            partial: whole > PHONE_SECONDS + recorder.SEGMENT_SECONDS, tooLarge: false };
    }

    // --- Silences, notes ---

    function mute(body) {
        const target = body.camera === 'all' ? '*' : body.camera;
        if (target !== '*') cameraOf(target);
        const minutes = Number(body.minutes);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > MUTE_MINUTES_MAX) {
            throw new ServiceError(400, 'The minutes of silence must be a whole number between 1 and ' + MUTE_MINUTES_MAX + '.');
        }
        const until = Math.floor(now()) + minutes * 60;
        const why = oneLine(body.why, NOTE_MAX);
        store.state.mutes[target] = { until, why };
        store.saveState();
        store.journal('mute', target === '*' ? '' : target, 'Silenced for ' + minutes + (minutes === 1 ? ' minute' : ' minutes') +
            (target === '*' ? ' (all the cameras)' : '') + (why ? ': ' + why : '.'));
        return { camera: body.camera, until };
    }

    function unmute(body) {
        const target = body.camera === 'all' ? '*' : body.camera;
        if (target !== '*') cameraOf(target);
        const targets = target === '*' ? Object.keys(store.state.mutes) : [target];
        let changed = 0;
        for (const key of targets) {
            if (store.state.mutes[key]) {
                delete store.state.mutes[key];
                changed += 1;
            }
        }
        store.saveState();
        if (changed > 0) store.journal('mute', target === '*' ? '' : target, 'Silence ended' + (target === '*' ? ' (all the cameras).' : '.'));
        return { camera: body.camera, changed };
    }

    function note(body) {
        const text = oneLine(body.text, NOTE_MAX);
        if (!text) throw new ServiceError(400, 'The note is empty.');
        let camera = '';
        let id = '';
        if (body.episode) {
            const episode = findEpisode(body.episode);
            episode.notes.push({ time: Math.floor(now()), text });
            store.writeEpisode(episode);
            camera = episode.camera;
            id = episode.id;
        } else if (body.camera) {
            cameraOf(body.camera);
            camera = body.camera;
        }
        return { entry: store.journal('note', camera, text, id) };
    }

    // --- Every second ---

    function tick() {
        const moment = now();
        for (const entry of live.values()) {
            const label = store.cameras[entry.name].label;
            if (entry.episode) {
                if (moment - entry.lastActivity > quietSeconds) {
                    closeEpisode(entry);
                } else {
                    // A picture taken after the last object left would show an empty scene.
                    if (entry.episode.views.length === 0 || moment - entry.lastActivity <= VIEW_FRESH_SECONDS) takeView(entry);
                    if (!entry.episode.decided && moment >= entry.tellBy) tell(entry, entry.episode);
                    if (moment >= entry.longAt) {
                        entry.longAt = moment + LONG_MINUTES * 60;
                        const minutes = Math.round((moment - entry.episode.started) / 60);
                        if (mutedUntil(entry.name) === 0) {
                            notifyActivity('activity on "' + label + '" has been going on for ' + minutes + ' minutes. Episode ' + entry.episode.id + '.',
                                { key: 'long-' + entry.name });
                        }
                    }
                }
            }
            if (!entry.connected && !entry.silenceReported && moment - entry.lostSince >= silentSeconds) {
                entry.silenceReported = true;
                const minutes = Math.max(1, Math.round((moment - entry.lostSince) / 60));
                notify('camera "' + label + '" has sent no video for ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.'), { key: 'camera-' + entry.name });
                store.journal('camera', entry.name, 'No video for ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.'));
            }
            if (entry.connected && entry.stoppedSince && !entry.recordingReported && moment - entry.stoppedSince >= silentSeconds) {
                entry.recordingReported = true;
                notify('camera "' + label + '" is not being recorded: its main stream cannot be read.', { key: 'recording-' + entry.name });
                store.journal('camera', entry.name, 'Not recorded: the main stream cannot be read.');
            }
            recorder.pruneStills(entry.stills, moment);
        }
        if (detectorTrouble && detector.info.running) {
            detectorTrouble = false;
            notify('the detector is working again.', { key: 'detector' });
            store.journal('service', '', 'The detector is working again.');
        }
        let expired = false;
        for (const key of Object.keys(store.state.mutes)) {
            if (store.state.mutes[key].until <= moment) {
                delete store.state.mutes[key];
                expired = true;
            }
        }
        if (expired) store.saveState();
    }

    // --- Every few minutes: what is old, and what is too much ---

    function hourFolders() {
        const list = [];
        let names;
        try {
            names = fs.readdirSync(store.files.recordings);
        } catch (e) {
            return list;
        }
        for (const name of names) {
            const folder = path.join(store.files.recordings, name);
            if (!store.cameras[name]) {
                removeTree(folder);
                continue;
            }
            let hours;
            try {
                hours = fs.readdirSync(folder);
            } catch (e) {
                continue;
            }
            for (const hour of hours) list.push({ folder: path.join(folder, hour), start: recorder.nameTime(hour) });
        }
        return list.sort((a, b) => a.start - b.start);
    }

    function housekeeping() {
        const moment = now();
        for (const hour of hourFolders()) {
            if (hour.start + 3600 < moment - keepHours * 3600) removeTree(hour.folder);
        }
        const busy = new Set(pending.keys());
        for (const entry of live.values()) {
            if (entry.episode) busy.add(entry.episode.id);
        }
        for (const id of store.episodeIds()) {
            if (!busy.has(id) && episodeTime(id) < moment - keepDays * 86400) store.removeEpisode(id);
        }

        storage.recordings = sizeOf(store.files.recordings);
        storage.episodes = sizeOf(store.files.episodes);
        if (storage.recordings + storage.episodes <= maxBytes) return;
        // Too much: the oldest hours of recording first, except the last two.
        for (const hour of hourFolders()) {
            if (storage.recordings + storage.episodes <= maxBytes || hour.start + 7200 > moment) break;
            storage.recordings -= sizeOf(hour.folder);
            removeTree(hour.folder);
        }
        let removed = 0;
        for (const id of store.episodeIds()) {
            if (storage.recordings + storage.episodes <= maxBytes) break;
            if (busy.has(id)) continue;
            storage.episodes -= sizeOf(store.episodeDir(id));
            store.removeEpisode(id);
            removed += 1;
        }
        if (removed > 0) {
            ctx.log('the space for recordings and episodes is used up: ' + removed + (removed === 1 ? ' old episode' : ' old episodes') + ' removed before the usual time.');
            if (moment - storage.fullAt > 86400) {
                storage.fullAt = moment;
                notify('the disk space set for the cameras is used up: the oldest episodes are being deleted before their time.', { key: 'storage' });
                store.journal('service', '', 'The disk space set for the cameras is used up: old episodes removed before their time.');
            }
        }
    }

    // --- The whole state, for the command ---

    function snapshotState() {
        const moment = now();
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        const today = store.episodeIds().filter((id) => episodeTime(id) >= day.getTime() / 1000).length;
        return {
            time: Math.floor(moment),
            cameras: Object.keys(store.cameras).sort().map(cameraView),
            detector: Object.assign({}, detector.info),
            defaults: { objects: defaults.objects, minScore: Number(ctx.settings.MIN_SCORE), quietSeconds, fps },
            storage: { recordings: storage.recordings, episodes: storage.episodes, max: maxBytes, keepHours, keepDays },
            mutedAll: mutedUntil('') > 0 ? Math.floor(mutedUntil('')) : 0,
            episodesToday: today,
            rules: store.files.rules,
        };
    }

    function start() {
        repair();
        for (const name of Object.keys(store.cameras)) startCamera(name);
        housekeeping();
    }

    // The service has 5 seconds to stop: the clips of the episodes that were going
    // on are given 3 of them, and repair() makes the ones that did not fit.
    async function stop() {
        await Promise.all(Array.from(live.keys()).map((name) => stopCamera(name)));
        store.saveState();
        await Promise.race([heavy, new Promise((resolve) => setTimeout(resolve, 3000))]);
        removeTree(stillsRoot);
    }

    return {
        start, stop, tick, housekeeping,
        onFrame, onCamera, onDetectorTrouble,
        snapshotState,
        findCameras, addCamera, connectCamera, removeCamera, labelCamera, switchCamera, setObjects,
        snapshot, clip, mute, unmute, note, picture, episodeFile,
        episode: (id) => episodeView(findEpisode(id)),
        episodes: (hours, camera, most) => {
            if (camera) cameraOf(camera);
            const list = store.listEpisodes(hours, camera, most).map((episode) => {
                const entry = live.get(episode.camera);
                return entry && entry.episode && entry.episode.id === episode.id ? entry.episode : pending.get(episode.id) || episode;
            });
            return list.map(episodeView);
        },
    };
}

module.exports = { createWatch };
