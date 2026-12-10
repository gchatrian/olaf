// store.js — the files of the AI Video Surveillance service.
//
// Everything is in <Olaf's folder>/services/ai-video-surveillance/:
//   cameras.json                     the cameras: label, what they watch, and the addresses
//                                    of their streams, which contain the password
//   state.json                       what is silenced, and until when
//   streams/<camera>.*.ffconcat      the input files given to ffmpeg, one for each stream
//   recordings/<camera>/<hour>/      the video of the last hours, in pieces of a few seconds
//   episodes/<id>/episode.json       one episode, with its pictures and its clip beside it
//   snapshots/<camera>.jpg           the last picture asked with the "snapshot" command
//   journal.jsonl                    what happened: episodes, cameras, silences, notes
//   rules.md                         what the owner wants to be told, for Olaf
// The pictures taken from the video every few seconds are not kept here: they are
// in memory (/dev/shm), and only the ones of an episode are copied to its folder.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const JOURNAL_KEEP = 5000;         // lines kept in journal.jsonl
const NAME_RULE = /^[a-z][a-z0-9-]{1,23}$/;
const EPISODE_RULE = /^[0-9]{8}-[0-9]{6}-[a-z][a-z0-9-]{1,23}$/;

const RULES_TEMPLATE = `# Rules for the cameras

Olaf reads these notes every time a camera sees something, before deciding whether
to write to you. Write them in your own words and in your own language, or tell
Olaf on Telegram: it writes them here.

## When to tell me

What you want to know at once, what can wait for the daily report, and what you do
not want to hear about. For example: "At night, tell me only if someone comes in
through the gate."

-

## Who and what is expected

The people and the vehicles that belong here, and the visits you expect, with
their days and times.

-

## Now

What holds for a limited time, with the day it ends. For example: "Away until
Sunday 14: tell me everything."

-

## Cameras

For each camera: what it looks at, and which parts of the picture matter.

-
`;

function pad(n) { return String(n).padStart(2, '0'); }

// A local time as YYYYMMDD-HHMMSS, the first part of the ID of an episode.
function localStamp(seconds) {
    const d = new Date(seconds * 1000);
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
        pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

// The local time written at the start of the ID of an episode, in Unix seconds.
function episodeTime(id) {
    const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-/.exec(id);
    if (!m) return 0;
    return Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime() / 1000);
}

// A value between single quotes, in the way ffmpeg reads the files it is given.
function quote(text) { return "'" + text.replace(/'/g, "'\\''") + "'"; }

function removeTree(target) {
    try {
        fs.rmSync(target, { recursive: true, force: true });
    } catch (e) { /* what cannot be removed now is tried again at the next round */ }
}

// The size of everything in a folder, in bytes.
function sizeOf(folder) {
    let total = 0;
    let entries;
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (e) {
        return 0;
    }
    for (const entry of entries) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
            total += sizeOf(full);
        } else {
            try { total += fs.statSync(full).size; } catch (e) { /* removed meanwhile */ }
        }
    }
    return total;
}

function createStore(lib, dataDir) {
    const files = {
        cameras: path.join(dataDir, 'cameras.json'),
        state: path.join(dataDir, 'state.json'),
        streams: path.join(dataDir, 'streams'),
        recordings: path.join(dataDir, 'recordings'),
        episodes: path.join(dataDir, 'episodes'),
        snapshots: path.join(dataDir, 'snapshots'),
        journal: path.join(dataDir, 'journal.jsonl'),
        rules: path.join(dataDir, 'rules.md'),
    };
    for (const folder of [files.streams, files.recordings, files.episodes, files.snapshots]) {
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    }

    const registry = lib.readJson(files.cameras, {});
    const cameras = registry && typeof registry.cameras === 'object' && registry.cameras ? registry.cameras : {};
    const saved = lib.readJson(files.state, {});
    const state = { mutes: saved && typeof saved.mutes === 'object' && saved.mutes ? saved.mutes : {} };

    function saveCameras() { lib.writeJson(files.cameras, { cameras }); }

    function saveState() { lib.writeJson(files.state, state); }

    // --- Streams ---

    function streamFile(name, which) { return path.join(files.streams, name + '.' + which + '.ffconcat'); }

    // The text of an input file: the address, and how to reach it.
    function streamText(address, transport) {
        const lines = ['ffconcat version 1.0', 'file ' + quote(address)];
        if (/^rtsps?:/i.test(address)) {
            lines.push('option rtsp_transport ' + (transport === 'udp' ? 'udp' : 'tcp'));
            lines.push('option timeout 10000000');
        }
        return lines.join('\n') + '\n';
    }

    function writeStreams(name) {
        const streams = cameras[name] && cameras[name].streams;
        if (!streams) return false;
        lib.writeText(streamFile(name, 'record'), streamText(streams.record, streams.transport));
        lib.writeText(streamFile(name, 'detect'), streamText(streams.detect, streams.transport));
        return true;
    }

    function removeStreams(name) {
        for (const which of ['record', 'detect', 'probe']) {
            try { fs.unlinkSync(streamFile(name, which)); } catch (e) { /* not there */ }
        }
    }

    // --- Journal ---

    function journal(kind, camera, text, episode) {
        const entry = { time: Math.floor(Date.now() / 1000), kind, camera: camera || '', text };
        if (episode) entry.episode = episode;
        lib.appendLine(files.journal, JSON.stringify(entry));
        return entry;
    }

    function readJournal(hours, most) {
        const since = hours > 0 ? Date.now() / 1000 - hours * 3600 : 0;
        const entries = [];
        for (const line of (lib.readText(files.journal) || '').split('\n')) {
            if (!line) continue;
            try {
                const entry = JSON.parse(line);
                if (entry && entry.time >= since) entries.push(entry);
            } catch (e) { /* a damaged line is skipped */ }
        }
        return most > 0 ? entries.slice(-most) : entries;
    }

    function trimJournal() {
        const lines = (lib.readText(files.journal) || '').split('\n').filter((line) => line);
        if (lines.length > JOURNAL_KEEP) lib.writeText(files.journal, lines.slice(-JOURNAL_KEEP).join('\n') + '\n');
    }

    // --- Rules ---

    function readRules() {
        if (!fs.existsSync(files.rules)) lib.writeText(files.rules, RULES_TEMPLATE);
        return lib.readText(files.rules) || '';
    }

    // --- Episodes ---

    function episodeDir(id) { return path.join(files.episodes, id); }

    function writeEpisode(episode) {
        const folder = episodeDir(episode.id);
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        lib.writeJson(path.join(folder, 'episode.json'), episode);
    }

    function readEpisode(id) {
        if (!EPISODE_RULE.test(id)) return null;
        const episode = lib.readJson(path.join(episodeDir(id), 'episode.json'), null);
        return episode && episode.id === id ? episode : null;
    }

    // The IDs of the episodes on disk, the oldest first.
    function episodeIds() {
        try {
            return fs.readdirSync(files.episodes).filter((name) => EPISODE_RULE.test(name)).sort();
        } catch (e) {
            return [];
        }
    }

    function listEpisodes(hours, camera, most) {
        const since = Date.now() / 1000 - hours * 3600;
        const list = [];
        for (const id of episodeIds()) {
            if (episodeTime(id) < since - 1) continue;
            if (camera && !id.endsWith('-' + camera)) continue;
            const episode = readEpisode(id);
            if (episode && (!camera || episode.camera === camera)) list.push(episode);
        }
        return most > 0 ? list.slice(-most) : list;
    }

    function removeEpisode(id) { removeTree(episodeDir(id)); }

    return {
        files, cameras, state,
        saveCameras, saveState,
        streamFile, streamText, writeStreams, removeStreams,
        journal, readJournal, trimJournal,
        readRules,
        episodeDir, writeEpisode, readEpisode, episodeIds, listEpisodes, removeEpisode,
    };
}

module.exports = { createStore, localStamp, episodeTime, sizeOf, removeTree, NAME_RULE, EPISODE_RULE };
