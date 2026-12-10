// recorder.js — the video of the cameras on disk, and what is made from it.
//
// One ffmpeg process for each camera reads its main stream and writes two things,
// without changing the video:
//   - the recording, in pieces of a few seconds: <recordings>/<camera>/<hour>/<start>.ts
//   - one picture for every key frame of the stream (every few seconds), in
//     memory: the stills, from which the pictures of an episode are made.
// The names of pieces and stills are their start in UTC, so that they do not
// repeat when the clocks go back. This module also holds the other uses of ffmpeg:
// checking a stream, joining pieces into a clip, making a smaller clip for a
// phone, and cutting the pictures of an episode out of a still.

'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROTOCOLS = 'file,crypto,data,rtsp,rtp,rtcp,udp,tcp,tls';
const SEGMENT_SECONDS = 10;
const STALL_SECONDS = 40;          // no new video for this long: the stream is read again
const RETRY_SECONDS = [2, 5, 10, 20, 30];
const STILL_KEEP_SECONDS = 120;
const VIEW_WIDTH = 1920;           // the widest picture given to Olaf
const CROP_SIDE = 1280;            // the longest side of the picture of one object
const PHONE_HEIGHT = 720;

function pad(n) { return String(n).padStart(2, '0'); }

// The names used for hours and pieces: UTC, as YYYYMMDD-HH and YYYYMMDD-HHMMSS.
function hourName(seconds) {
    const d = new Date(seconds * 1000);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + '-' + pad(d.getUTCHours());
}

function nameTime(name) {
    const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(?:(\d\d)(\d\d))?/.exec(name);
    if (!m) return 0;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5] || 0), Number(m[6] || 0)) / 1000;
}

// One line fit for a log: an address may carry a password and is left out.
function clean(text) {
    return String(text).replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+/g, '(address)').replace(/\s+/g, ' ').trim().slice(0, 200);
}

// run(program, args, seconds) : runs a program to its end. Resolves with
// { code, output, error }: error is its last line of complaint, cleaned.
function run(program, args, seconds) {
    return new Promise((resolve) => {
        let output = '';
        let complaint = '';
        let child;
        try {
            child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { TZ: 'UTC' }) });
        } catch (e) {
            resolve({ code: 127, output: '', error: e.message });
            return;
        }
        const timer = setTimeout(() => {
            complaint += '\nit did not finish within ' + seconds + ' seconds';
            try { child.kill('SIGKILL'); } catch (e) { /* already gone */ }
        }, seconds * 1000);
        child.stdout.on('data', (chunk) => { if (output.length < 1000000) output += chunk.toString('utf8'); });
        child.stderr.on('data', (chunk) => { complaint = (complaint + chunk.toString('utf8')).slice(-4000); });
        child.on('error', (e) => {
            clearTimeout(timer);
            resolve({ code: 127, output, error: e.message });
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            const lines = complaint.split('\n').map((line) => line.trim()).filter((line) => line);
            resolve({ code: code === null ? 1 : code, output, error: clean(lines.pop() || ''), complaint });
        });
    });
}

function inputArgs(file, recording) {
    const args = recording ? ['-re', '-stream_loop', '-1'] : [];
    return args.concat(['-f', 'concat', '-safe', '0', '-protocol_whitelist', PROTOCOLS, '-i', file]);
}

// probe(file) : reads the stream named by an input file. Resolves with
// { ok, codec, width, height } or { ok: false, error, complaint }.
async function probe(file) {
    const result = await run('ffprobe', ['-v', 'error', '-f', 'concat', '-safe', '0', '-protocol_whitelist', PROTOCOLS,
        '-i', file, '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json'], 20);
    if (result.code === 0) {
        try {
            const stream = JSON.parse(result.output).streams[0];
            if (stream && stream.width > 0 && stream.height > 0) {
                return { ok: true, codec: String(stream.codec_name || ''), width: stream.width, height: stream.height };
            }
        } catch (e) { /* treated as no video below */ }
        return { ok: false, error: 'the stream has no video', complaint: '' };
    }
    return { ok: false, error: result.error || 'the stream could not be read', complaint: result.complaint || '' };
}

// --- Pieces of recording -------------------------------------------------------

// The pieces of one camera that hold the video between two moments, the oldest first.
function pieces(folder, from, to) {
    const list = [];
    for (let hour = Math.floor(from / 3600) - 1; hour <= Math.floor(to / 3600); hour++) {
        const dir = path.join(folder, hourName(hour * 3600));
        let names;
        try {
            names = fs.readdirSync(dir);
        } catch (e) {
            continue;
        }
        for (const name of names.sort()) {
            if (name.endsWith('.ts')) list.push({ file: path.join(dir, name), start: nameTime(name) });
        }
    }
    for (let i = 0; i < list.length; i++) {
        if (i + 1 < list.length) {
            list[i].end = list[i + 1].start;
        } else {
            try { list[i].end = fs.statSync(list[i].file).mtimeMs / 1000; } catch (e) { list[i].end = list[i].start; }
        }
    }
    return list.filter((piece) => piece.end > from && piece.start < to && piece.end > piece.start);
}

function listFile(target, files) {
    const text = 'ffconcat version 1.0\n' + files.map((file) => "file '" + file.replace(/'/g, "'\\''") + "'").join('\n') + '\n';
    fs.writeFileSync(target, text, { mode: 0o600 });
}

// join(files, target, codec, seconds) : the pieces as one MP4 file, the video
// unchanged, cut after "seconds". Resolves with { ok, error }.
async function join(files, target, codec, seconds) {
    const list = target + '.txt';
    const partial = target + '.part.mp4';
    listFile(list, files);
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
        '-map', '0:v:0', '-an', '-c', 'copy', '-t', String(seconds)];
    if (codec === 'hevc') args.push('-tag:v', 'hvc1');
    args.push('-movflags', '+faststart', partial);
    const result = await run('ffmpeg', args, 120);
    try { fs.unlinkSync(list); } catch (e) { /* not there */ }
    if (result.code !== 0 || !fs.existsSync(partial)) {
        try { fs.unlinkSync(partial); } catch (e) { /* not there */ }
        return { ok: false, error: result.error || 'ffmpeg failed' };
    }
    fs.renameSync(partial, target);
    return { ok: true };
}

// phone(source, target, seconds) : a smaller copy of a clip, in a form that every
// phone plays. "source" is an MP4 file or a list of pieces.
async function phone(source, target, seconds) {
    const partial = target + '.part.mp4';
    let list = null;
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    if (Array.isArray(source)) {
        list = target + '.txt';
        listFile(list, source);
        args.push('-f', 'concat', '-safe', '0', '-i', list);
    } else {
        args.push('-i', source);
    }
    args.push('-map', '0:v:0', '-an', '-t', String(seconds),
        '-vf', "scale=-2:'min(" + PHONE_HEIGHT + ",ih)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', partial);
    const result = await run('ffmpeg', args, 600);
    if (list) {
        try { fs.unlinkSync(list); } catch (e) { /* not there */ }
    }
    if (result.code !== 0 || !fs.existsSync(partial)) {
        try { fs.unlinkSync(partial); } catch (e) { /* not there */ }
        return { ok: false, error: result.error || 'ffmpeg failed' };
    }
    fs.renameSync(partial, target);
    return { ok: true };
}

// duration(file) : the length of a video file in seconds, or 0.
async function duration(file) {
    const result = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], 20);
    const seconds = Number(result.output.trim());
    return result.code === 0 && seconds > 0 ? seconds : 0;
}

// pictures(still, view, crops) : from one still, the whole picture at a size fit
// for reading, and one picture for each crop: { file, box } with the box as
// [left, top, right, bottom] in fractions of the picture.
async function pictures(still, view, crops) {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', still,
        '-vf', "scale='min(" + VIEW_WIDTH + ",iw)':-2", '-q:v', '4', '-frames:v', '1', '-update', '1', view];
    for (const crop of crops) {
        const [left, top, right, bottom] = crop.box;
        const filter = 'crop=w=iw*' + (right - left).toFixed(4) + ':h=ih*' + (bottom - top).toFixed(4) +
            ':x=iw*' + left.toFixed(4) + ':y=ih*' + top.toFixed(4) +
            ",scale='min(" + CROP_SIDE + ",iw)':'min(" + CROP_SIDE + ",ih)':force_original_aspect_ratio=decrease";
        args.push('-vf', filter, '-q:v', '3', '-frames:v', '1', '-update', '1', crop.file);
    }
    const result = await run('ffmpeg', args, 30);
    return result.code === 0 && fs.existsSync(view) ? { ok: true } : { ok: false, error: result.error || 'ffmpeg failed' };
}

// scaled(source, target, width) : a copy of a picture not wider than that, written
// in one step so that a reader never finds half a file.
async function scaled(source, target, width) {
    const temporary = target + '.' + process.pid + '.jpg';
    const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
        '-vf', "scale='min(" + width + ",iw)':-2", '-q:v', '6', '-frames:v', '1', '-update', '1', temporary], 30);
    if (result.code !== 0 || !fs.existsSync(temporary)) {
        try { fs.unlinkSync(temporary); } catch (e) { /* not made */ }
        return { ok: false, error: result.error || 'ffmpeg failed' };
    }
    fs.renameSync(temporary, target);
    return { ok: true };
}

// --- Stills ----------------------------------------------------------------------

// The stills of one camera, the oldest first, as { file, name, time }. The time is
// when the file was written.
function stills(folder) {
    let names;
    try {
        names = fs.readdirSync(folder);
    } catch (e) {
        return [];
    }
    const list = [];
    for (const name of names.sort()) {
        if (!name.endsWith('.jpg')) continue;
        try {
            const stat = fs.statSync(path.join(folder, name));
            if (stat.size > 0) list.push({ file: path.join(folder, name), name, time: stat.mtimeMs / 1000 });
        } catch (e) { /* removed meanwhile */ }
    }
    return list;
}

function pruneStills(folder, now) {
    for (const still of stills(folder)) {
        if (now - still.time > STILL_KEEP_SECONDS) {
            try { fs.unlinkSync(still.file); } catch (e) { /* removed meanwhile */ }
        }
    }
}

// --- The recorder of one camera ------------------------------------------------

// createRecorder({ input, recording, folder, stills, log, onState })
//   input      the input file of the main stream
//   recording  true when the input is a video file, read at its own speed in a loop
//   folder     where the pieces go; stills: where the stills go
//   onState(state, reason)  "recording", or "stopped" with the reason
function createRecorder(options) {
    let child = null;
    let stopping = false;
    let timer = null;
    let attempt = 0;
    let startedAt = 0;
    let state = 'stopped';
    let complaint = '';
    let watchdog = null;

    function prepareFolders() {
        const now = Date.now() / 1000;
        fs.mkdirSync(options.stills, { recursive: true, mode: 0o700 });
        // ffmpeg does not create the folder of the hour: this one and the next are made ahead.
        for (const moment of [now, now + 3600]) {
            fs.mkdirSync(path.join(options.folder, hourName(moment)), { recursive: true, mode: 0o700 });
        }
    }

    function newest() {
        const now = Date.now() / 1000;
        let latest = 0;
        for (const moment of [now - 3600, now]) {
            const dir = path.join(options.folder, hourName(moment));
            let names;
            try {
                names = fs.readdirSync(dir);
            } catch (e) {
                continue;
            }
            const last = names.filter((name) => name.endsWith('.ts')).sort().pop();
            if (!last) continue;
            try { latest = Math.max(latest, fs.statSync(path.join(dir, last)).mtimeMs / 1000); } catch (e) { /* removed */ }
        }
        return latest;
    }

    function setState(next, reason) {
        if (state === next) return;
        state = next;
        options.onState(next, reason || '');
    }

    function launch() {
        prepareFolders();
        complaint = '';
        startedAt = Date.now() / 1000;
        const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-skip_frame', 'nokey']
            .concat(inputArgs(options.input, options.recording))
            .concat([
                '-map', '0:v:0', '-an', '-c', 'copy', '-f', 'segment', '-segment_time', String(SEGMENT_SECONDS),
                '-segment_format', 'mpegts', '-strftime', '1', '-reset_timestamps', '1',
                path.join(options.folder, '%Y%m%d-%H', '%Y%m%d-%H%M%S.ts'),
                '-map', '0:v:0', '-an', '-fps_mode', 'passthrough', '-threads', '1', '-q:v', '4', '-f', 'image2', '-strftime', '1',
                '-atomic_writing', '1', path.join(options.stills, '%Y%m%d-%H%M%S.jpg'),
            ]);
        // One thread for the stills: with more, each one would wait for the next few key frames.
        const mine = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], env: Object.assign({}, process.env, { TZ: 'UTC' }) });
        child = mine;
        mine.stderr.on('data', (chunk) => { complaint = (complaint + chunk.toString('utf8')).slice(-2000); });
        mine.on('error', (e) => { complaint = 'cannot start ffmpeg (' + e.message + ')'; });
        mine.on('close', () => {
            if (child === mine) child = null;
            if (stopping) return;
            const lines = complaint.split('\n').map((line) => line.trim()).filter((line) => line);
            setState('stopped', clean(lines.pop() || 'the stream ended'));
            const pause = RETRY_SECONDS[Math.min(attempt, RETRY_SECONDS.length - 1)];
            attempt += 1;
            timer = setTimeout(() => {
                timer = null;
                if (!stopping) launch();
            }, pause * 1000);
        });
    }

    function watch() {
        if (stopping || !child) return;
        prepareFolders();
        const now = Date.now() / 1000;
        const latest = newest();
        if (latest > startedAt && now - latest < SEGMENT_SECONDS) {
            attempt = 0;
            setState('recording');
        } else if (now - Math.max(latest, startedAt) > STALL_SECONDS) {
            complaint = 'no video for ' + STALL_SECONDS + ' seconds';
            try { child.kill('SIGKILL'); } catch (e) { /* already gone */ }
        }
    }

    function start() {
        stopping = false;
        launch();
        watchdog = setInterval(watch, 2000);
    }

    // stop() : ends ffmpeg, which closes the piece it is writing.
    function stop() {
        stopping = true;
        if (timer) clearTimeout(timer);
        if (watchdog) clearInterval(watchdog);
        state = 'stopped';
        const mine = child;
        if (!mine) return Promise.resolve();
        return new Promise((resolve) => {
            const force = setTimeout(() => {
                try { mine.kill('SIGKILL'); } catch (e) { /* already gone */ }
            }, 3000);
            mine.on('close', () => {
                clearTimeout(force);
                resolve();
            });
            try { mine.kill('SIGTERM'); } catch (e) { /* already gone */ }
        });
    }

    return { start, stop, state: () => state };
}

module.exports = {
    createRecorder, probe, pieces, join, phone, duration, pictures, scaled, stills, pruneStills, hourName, nameTime, clean,
    SEGMENT_SECONDS,
};
