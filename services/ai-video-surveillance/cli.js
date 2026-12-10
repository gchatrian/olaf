// cli.js — the "olaf ai-video-surveillance" command.
//
// Run by "olaf ai-video-surveillance ARGS..." through script/services/lib/cli.js.
// Every subcommand asks the running service through its local API: the checks are
// in the service, not here. "camera connect" is the one command that takes the
// password of a camera: it asks for it in a terminal, or reads it from a file that
// the owner names. The password is never an argument of the command.

'use strict';

const lib = require('../lib/services.js');

const ID = lib.installationId();
const SERVICE = 'ai-video-surveillance';
const COMMAND = ID + ' ' + SERVICE;
const VALUE_OPTIONS = ['--hours', '--camera', '--episode', '--why', '--video', '--password-file', '--address', '--user'];
const FLAG_OPTIONS = ['--json', '--full'];

class Failure extends Error {}

// Output cut short by the reader (as in "... episodes | head") is not an error.
function cutShort(e) {
    if (e && e.code === 'EPIPE') process.exit(0);
}

function out(text) {
    try {
        process.stdout.write(text + '\n');
    } catch (e) {
        cutShort(e);
        throw e;
    }
}

process.stdout.on('error', cutShort);

function fail(message) { throw new Failure(message); }

function usage(text) { fail('use: ' + COMMAND + ' ' + text); }

function help() {
    out('Usage: ' + COMMAND + ' COMMAND');
    out('');
    out('  (no command), status             the cameras, the detector, the disk space');
    out('  episodes [--hours N] [--camera NAME]   what the cameras saw (default: 24 hours)');
    out('  episode ID                       one episode: what was seen, its pictures, its clip');
    out('  clip ID [--full]                 the clip of an episode, at a size fit for a phone;');
    out('                                   --full: as it was recorded');
    out('  snapshot NAME                    a picture of what a camera sees now');
    out('  mute NAME|all MINUTES [--why TEXT]   do not tell Olaf about a camera for some time');
    out('  unmute NAME|all                  end the silence');
    out('  journal [--hours N]              what happened (default: 24 hours)');
    out('  note [--episode ID] [--camera NAME] TEXT...   add a line to the journal');
    out('  cameras                          list the cameras');
    out('  camera find                      look for cameras on the network of this computer');
    out('  camera add NAME [LABEL...]       add a camera; it is connected with the next command');
    out('  camera connect NAME              give a camera its address, user name and password:');
    out('                                   asks for them, in a terminal only');
    out('  camera connect NAME --password-file FILE [--address ADDRESS] [--user USER]');
    out('                                   connect a Reolink camera whose password is kept in a file');
    out('  camera connect NAME --video FILE use a video file in place of a camera');
    out('  camera label NAME LABEL...       change the label of a camera');
    out('  camera on|off NAME               watch and record a camera, or stop');
    out('  camera objects NAME OBJECT...    the objects watched by this camera, such as: person car');
    out('  camera objects NAME default      go back to the objects of the settings');
    out('  camera remove NAME               remove a camera (its episodes stay until they are old)');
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
            fail('unknown option ' + item + '. See: ' + COMMAND + ' help');
        } else {
            words.push(item);
        }
    }
    return { words, options };
}

function wholeNumber(text, what) {
    if (typeof text !== 'string' || !/^[0-9]{1,7}$/.test(text)) fail(what + ' must be a whole number, not "' + text + '".');
    return Number(text);
}

function hoursOption(options, fallback) {
    if (options.hours === undefined) return fallback;
    const hours = wholeNumber(options.hours, 'the number of hours');
    if (hours < 1 || hours > 24 * 366) fail('the number of hours must be between 1 and ' + 24 * 366 + '.');
    return hours;
}

// --- Text ----------------------------------------------------------------------

function pad(n) { return String(n).padStart(2, '0'); }

function stamp(seconds) {
    const d = new Date(seconds * 1000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function clock(seconds) {
    const d = new Date(seconds * 1000);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function plural(count, word) { return count + ' ' + word + (count === 1 ? '' : 's'); }

function span(seconds) {
    if (seconds < 90) return plural(Math.round(seconds), 'second');
    if (seconds < 5400) return plural(Math.round(seconds / 60), 'minute');
    return plural(Math.round(seconds / 3600), 'hour');
}

function size(bytes) {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function row(label, text) { out('  ' + (label + ':').padEnd(13) + text); }

function countObjects(objects) {
    const counts = {};
    for (const object of objects) counts[object.label] = (counts[object.label] || 0) + 1;
    const labels = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    if (labels.length === 0) return 'movement';
    return labels.map((label) => {
        const count = counts[label];
        if (count === 1) return '1 ' + label;
        return count + ' ' + (label === 'person' ? 'people' : label + (/(s|x|ch|sh)$/.test(label) ? 'es' : 's'));
    }).join(', ');
}

// --- Requests ------------------------------------------------------------------

async function api(method, path, body, timeout) {
    const answer = await lib.call(SERVICE, method, path, body, timeout ? { timeout } : undefined);
    if (answer.status === 503) fail('AI Video Surveillance is not running. Turn it on with: ' + ID + ' service on ' + SERVICE);
    if (answer.status !== 200) fail(answer.body && answer.body.error ? answer.body.error : 'the service answered with an error (' + answer.status + ').');
    return answer.body;
}

function query(values) {
    return Object.keys(values).filter((key) => values[key] !== undefined && values[key] !== '')
        .map((key) => key + '=' + encodeURIComponent(values[key])).join('&');
}

// --- Output --------------------------------------------------------------------

function cameraLines(camera, now) {
    out('');
    out('"' + camera.label + '" (' + camera.name + ')');
    if (!camera.connected) {
        row('State', 'not connected yet. Connect it in a terminal with: ' + COMMAND + ' camera connect ' + camera.name);
        return;
    }
    const source = camera.source ? camera.source.kind + ' at ' + camera.source.where : '';
    const video = camera.video ? ', ' + camera.video.codec + ' ' + camera.video.width + 'x' + camera.video.height : '';
    if (!camera.enabled) {
        row('State', 'off: neither watched nor recorded');
    } else if (camera.watching) {
        row('State', 'watched' + (camera.recording ? ' and recorded' : ', NOT recorded: the main stream cannot be read'));
    } else {
        row('State', 'NO VIDEO for ' + span(now - camera.lostSince) + (camera.recording ? ' on the small stream (the main one is recorded)' : ''));
    }
    row('Source', source + video);
    row('Objects', camera.objects.join(', ') + (camera.ownObjects ? ' (its own list)' : ''));
    if (camera.parked > 0) row('Standing', plural(camera.parked, 'object') + ' in view that do not move, not counted');
    if (camera.episode) row('Now', 'activity, episode ' + camera.episode);
    if (camera.mutedUntil > 0) row('Silenced', 'until ' + stamp(camera.mutedUntil) + ': Olaf is not told');
}

function showStatus(state) {
    const detector = state.detector;
    out('AI Video Surveillance - ' + plural(state.cameras.length, 'camera') + ', ' + plural(state.episodesToday, 'episode') + ' today');
    out('  Detector:    ' + (detector.running ? 'running, model ' + detector.model +
        (detector.inferenceMs ? ', ' + detector.inferenceMs + ' ms per frame' : '') : 'NOT RUNNING: the cameras are not watched'));
    out('  Watching:    ' + state.defaults.objects.join(', ') + '; score from ' + state.defaults.minScore + '%; ' +
        state.defaults.fps + ' frames per second; an episode ends after ' + plural(state.defaults.quietSeconds, 'quiet second'));
    out('  Disk:        ' + size(state.storage.recordings) + ' of recording (kept ' + plural(state.storage.keepHours, 'hour') + '), ' +
        size(state.storage.episodes) + ' of episodes (kept ' + plural(state.storage.keepDays, 'day') + '); limit ' + size(state.storage.max));
    if (state.mutedAll > 0) out('  Silenced:    all the cameras until ' + stamp(state.mutedAll) + ': Olaf is not told');
    out('  Rules:       ' + state.rules);
    if (state.cameras.length === 0) {
        out('');
        out('No camera yet. Add one with: ' + COMMAND + ' camera add NAME LABEL');
    }
    for (const camera of state.cameras) cameraLines(camera, state.time);
}

function episodeLine(episode) {
    const length = episode.open ? 'going on' : span(episode.ended - episode.started);
    const told = episode.told ? 'told' : episode.muted ? 'silenced' : episode.decided ? 'not told' : 'new';
    out(episode.id + '  ' + stamp(episode.started) + '  ' + length.padEnd(11) + ' ' + told.padEnd(8) + ' "' + episode.label + '": ' + (episode.seen || countObjects(episode.objects)) +
        (episode.notes.length > 0 ? '  [' + plural(episode.notes.length, 'note') + ']' : ''));
}

function showEpisodes(episodes, hours) {
    if (episodes.length === 0) return out('No episode in the last ' + plural(hours, 'hour') + '.');
    for (const episode of episodes) episodeLine(episode);
    out('');
    out('See one with: ' + COMMAND + ' episode ID');
}

function showEpisode(episode) {
    out('Episode ' + episode.id + ' on "' + episode.label + '" (' + episode.camera + ')');
    row('Started', stamp(episode.started));
    row('Ended', episode.open ? 'not yet: it is going on' : clock(episode.ended) + ', after ' + span(episode.ended - episode.started));
    row('Seen', episode.seen || countObjects(episode.objects));
    for (const object of episode.objects) {
        const origin = object.wasThere ? 'was already in view and moved' : object.entered ? 'came in from the ' + object.from + ' edge' : 'appeared at the ' + object.from;
        row('  ' + object.label, origin + ' at ' + clock(object.first) + ', last seen at the ' + object.to + ' at ' + clock(object.last) + ', score ' + object.score + '%');
    }
    if (episode.views.length === 0) row('Pictures', 'none yet');
    for (const view of episode.views) {
        row('Picture', view.file + '  (' + clock(view.time) + ')');
        for (const crop of view.crops) row('  ' + crop.label, crop.file);
    }
    if (episode.open) {
        row('Clip', 'made when the episode ends. What there is so far: ' + COMMAND + ' clip ' + episode.id);
    } else if (episode.clip) {
        row('Clip', plural(episode.clip.seconds, 'second') + (episode.clip.partial ? ' (the first part of the episode)' : '') + '. Get it with: ' + COMMAND + ' clip ' + episode.id);
    } else {
        row('Clip', 'not there (yet)');
    }
    row('Olaf', episode.told ? 'told at ' + clock(episode.told) : episode.muted ? 'not told: the camera was silenced' : episode.decided ? 'not told: too many events in the last hour' : 'not told yet');
    for (const note of episode.notes) row('Note', clock(note.time) + '  ' + note.text);
}

function showJournal(entries) {
    if (entries.length === 0) return out('Nothing in the journal for this period.');
    for (const entry of entries) {
        out(stamp(entry.time) + '  ' + entry.kind.padEnd(8) + (entry.camera ? entry.camera + ': ' : '') + entry.text + (entry.episode ? '  [' + entry.episode + ']' : ''));
    }
}

// --- Questions asked in a terminal --------------------------------------------

function ask(question, hidden) {
    return new Promise((resolve) => {
        const input = process.stdin;
        let text = '';
        process.stdout.write(question);
        if (hidden) input.setRawMode(true);
        input.resume();
        input.setEncoding('utf8');
        const finish = () => {
            input.removeListener('data', onData);
            if (hidden) {
                input.setRawMode(false);
                process.stdout.write('\n');
            }
            input.pause();
            resolve(text.trim());
        };
        const onData = (chunk) => {
            for (const ch of chunk) {
                if (ch === '\n' || ch === '\r') return finish();
                if (ch === '\u0003') {
                    if (hidden) input.setRawMode(false);
                    process.stdout.write('\n');
                    process.exit(130);
                }
                if (ch === '\u007f' || ch === '\b') {
                    text = text.slice(0, -1);
                } else if (ch >= ' ') {
                    text += ch;
                }
            }
            return undefined;
        };
        input.on('data', onData);
    });
}

const REOLINK_RTSP = 'in the Reolink app, open the settings of the camera and turn RTSP on under Server Settings, in the advanced network settings';

function foundLine(found) {
    const what = (found.maker === 'reolink' ? 'Reolink camera' : 'camera') + (found.model ? ' (' + found.model + ')' : '');
    let state;
    if (found.name) {
        state = 'already connected as "' + found.name + '"';
    } else if (found.rtsp) {
        state = 'its video can be read';
    } else if (found.maker === 'reolink') {
        state = 'its video cannot be read yet: ' + REOLINK_RTSP;
    } else {
        state = 'its video cannot be read yet: turn RTSP on in the settings of the camera';
    }
    return '  ' + found.address.padEnd(16) + what + ': ' + state + '.';
}

async function findCommand(options) {
    if (!options.json) out('Looking for cameras on the network of this computer: about 10 seconds...');
    const result = await api('GET', '/camera/find', undefined, 60000);
    if (options.json) return out(JSON.stringify(result));
    if (result.cameras.length === 0) {
        out('No camera was found among the ' + result.searched + ' addresses tried.');
        out('A camera is found when it is powered, connected to the same network as this computer,');
        out('and has received an address from the router. Then run this command again.');
        return undefined;
    }
    out('Found ' + plural(result.cameras.length, 'camera') + ':');
    for (const found of result.cameras) out(foundLine(found));
    if (result.cameras.some((found) => !found.name)) {
        out('');
        out('Add one with:  ' + COMMAND + ' camera add NAME LABEL');
        out('then, in a terminal on this computer:  ' + COMMAND + ' camera connect NAME');
    }
    return undefined;
}

// The password of a camera kept in a file: the file holds the password alone, or
// one line NAME=value whose name ends with PASSWORD, as in a file of settings.
function passwordFromFile(file) {
    const fs = require('node:fs');
    const full = require('node:path').resolve(file);
    let mode;
    let text;
    try {
        mode = fs.statSync(full).mode;
        text = fs.readFileSync(full, 'utf8');
    } catch (e) {
        fail('the password file ' + full + ' cannot be read.');
    }
    if (process.platform !== 'win32' && (mode & 0o077) !== 0) {
        fail('the password file ' + full + ' can be read by other users of this computer: run "chmod 600 ' + full + '" and try again.');
    }
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
    const named = lines.map((line) => /^(?:export\s+)?(?:[A-Za-z_][A-Za-z0-9_]*)?PASSWORD\s*=\s*(.*)$/i.exec(line)).filter((match) => match);
    let value = '';
    if (named.length === 1) {
        value = named[0][1].trim();
        const quoted = /^(["'])(.*)\1$/.exec(value);
        if (quoted) value = quoted[2];
    } else if (named.length === 0 && lines.length === 1) {
        value = lines[0];
    } else {
        fail('the password file ' + full + ' must hold the password alone, or one line such as PASSWORD=...');
    }
    if (value === '') fail('the password in ' + full + ' is empty.');
    return value;
}

// The connection of a Reolink camera without questions: the password comes from a file.
async function connectionFromFile(name, options) {
    const password = passwordFromFile(options['password-file']);
    let host = options.address || '';
    if (!host) {
        if (!options.json) out('Looking for cameras on the network: about 10 seconds...');
        const reolinks = (await api('GET', '/camera/find', undefined, 60000)).cameras.filter((item) => !item.name && item.maker === 'reolink');
        if (reolinks.length === 0) fail('no Reolink camera was found on the network: give its address with --address.');
        if (reolinks.length > 1) {
            fail('more than one Reolink camera was found (' + reolinks.map((item) => item.address).join(', ') + '): say which one with --address.');
        }
        if (!reolinks[0].rtsp) {
            fail('the camera at ' + reolinks[0].address + ' does not give its video yet: ' + REOLINK_RTSP + '. Then run this command again.');
        }
        host = reolinks[0].address;
    }
    return { camera: name, kind: 'reolink', host, user: options.user || 'admin', password };
}

async function connectCommand(name, options) {
    if (options.video !== undefined) {
        const file = require('node:path').resolve(options.video);
        out('Reading the video file...');
        const answer = await api('POST', '/camera/connect', { camera: name, kind: 'video', file }, 120000);
        return out(options.json ? JSON.stringify(answer) : 'The camera "' + name + '" now reads the video file, in a loop.');
    }
    const fromFile = options['password-file'] !== undefined;
    if (!fromFile && (options.address !== undefined || options.user !== undefined)) {
        fail('the options --address and --user go with --password-file.');
    }
    if (!fromFile && (!process.stdin.isTTY || !process.stdout.isTTY)) {
        fail('this command asks for the password of the camera: run it yourself, in a terminal on the computer of Olaf, ' +
            'or name the file that holds the password with --password-file.');
    }
    const state = await api('GET', '/state');
    if (!state.cameras.some((camera) => camera.name === name)) {
        fail('there is no camera "' + name + '". Add it first with: ' + COMMAND + ' camera add ' + name + ' LABEL');
    }
    let body;
    if (fromFile) {
        body = await connectionFromFile(name, options);
    } else {
        body = await connectionFromQuestions(name);
    }
    if (!options.json) out('Checking the streams of the camera: this can take a minute...');
    const answer = await api('POST', '/camera/connect', body, 180000);
    if (options.json) return out(JSON.stringify(answer));
    const camera = answer.camera;
    out('The camera "' + name + '" is connected: ' + camera.video.codec + ' ' + camera.video.width + 'x' + camera.video.height + '.');
    return out('It is watched and recorded from now. See it with: ' + COMMAND + ' snapshot ' + name);
}

async function connectionFromQuestions(name) {
    out('Connecting the camera "' + name + '". The password is not shown while you type it, and is kept only on this computer.');
    const kind = (await ask('Kind of camera: reolink, or other [reolink]: ')).toLowerCase() || 'reolink';
    let body;
    if (kind === 'reolink') {
        out('Looking for cameras on the network: about 10 seconds...');
        const found = (await api('GET', '/camera/find', undefined, 60000)).cameras.filter((item) => !item.name);
        for (const item of found) out(foundLine(item));
        const reolinks = found.filter((item) => item.maker === 'reolink');
        const usual = reolinks.length === 1 ? reolinks[0].address : '';
        if (found.length === 0) out('  none found: type its address if you know it.');
        const host = await ask('Address of the camera' + (usual ? ' [' + usual + ']: ' : ', such as 192.168.1.50: ')) || usual;
        // Asking for the password of a camera that cannot give its video yet would be of no use.
        const chosen = reolinks.find((item) => item.address === host.split(':')[0]);
        if (chosen && !chosen.rtsp && !host.includes(':')) {
            fail('the camera at ' + chosen.address + ' does not give its video yet: ' + REOLINK_RTSP + '. Then run this command again.');
        }
        const user = await ask('User name [admin]: ') || 'admin';
        const password = await ask('Password: ', true);
        body = { camera: name, kind: 'reolink', host, user, password };
    } else if (kind === 'other') {
        const record = await ask('Address of the main stream, such as rtsp://192.168.1.50:554/stream1: ');
        const detect = await ask('Address of the smaller stream, examined by the detector [the same]: ');
        const user = await ask('User name [none]: ');
        const password = user ? await ask('Password: ', true) : '';
        body = { camera: name, kind: 'rtsp', record, detect, user, password };
    } else {
        fail('the kind must be reolink or other.');
    }
    return body;
}

async function cameraCommand(words, options) {
    const action = words.shift() || 'list';
    const name = words.shift();
    switch (action) {
        case 'list': {
            const state = await api('GET', '/state');
            if (options.json) return out(JSON.stringify(state.cameras));
            if (state.cameras.length === 0) return out('No camera yet. Add one with: ' + COMMAND + ' camera add NAME LABEL');
            for (const camera of state.cameras) cameraLines(camera, state.time);
            return undefined;
        }
        case 'find':
            return findCommand(options);
        case 'add': {
            if (!name) usage('camera add NAME [LABEL...]');
            const answer = await api('POST', '/camera/add', { camera: name, label: words.join(' ') });
            if (options.json) return out(JSON.stringify(answer));
            out('Camera "' + answer.camera.label + '" (' + name + ') added. It is not connected yet.');
            return out('Connect it in a terminal on this computer with: ' + COMMAND + ' camera connect ' + name);
        }
        case 'connect':
            if (!name) usage('camera connect NAME [--password-file FILE [--address ADDRESS] [--user USER]] [--video FILE]');
            return connectCommand(name, options);
        case 'label': {
            if (!name || words.length === 0) usage('camera label NAME LABEL...');
            const answer = await api('POST', '/camera/label', { camera: name, label: words.join(' ') });
            return out(options.json ? JSON.stringify(answer) : 'The camera ' + name + ' is now called "' + answer.camera.label + '".');
        }
        case 'on': case 'off': {
            if (!name) usage('camera ' + action + ' NAME');
            const answer = await api('POST', '/camera/switch', { camera: name, on: action === 'on' });
            return out(options.json ? JSON.stringify(answer) : action === 'on' ? 'The camera "' + name + '" is watched and recorded again.' :
                'The camera "' + name + '" is off: it is neither watched nor recorded.');
        }
        case 'objects': {
            if (!name || words.length === 0) usage('camera objects NAME OBJECT... | default');
            // "person, potted plant" or "person car": with commas a name may have spaces.
            const text = words.join(' ');
            const list = text === 'default' || text.includes(',') ? text : words.join(',');
            const answer = await api('POST', '/camera/objects', { camera: name, objects: list });
            return out(options.json ? JSON.stringify(answer) : 'The camera "' + name + '" watches: ' + answer.camera.objects.join(', ') + '.');
        }
        case 'remove': {
            if (!name) usage('camera remove NAME');
            const answer = await api('POST', '/camera/remove', { camera: name });
            return out(options.json ? JSON.stringify(answer) : 'The camera "' + name + '" was removed. Its episodes stay until they are old.');
        }
        default:
            return fail('unknown command "camera ' + action + '". See: ' + COMMAND + ' help');
    }
}

async function main() {
    const { words, options } = parseArguments(process.argv.slice(2));
    const command = words.shift() || 'status';
    switch (command) {
        case 'status': {
            const state = await api('GET', '/state');
            return options.json ? out(JSON.stringify(state)) : showStatus(state);
        }
        case 'cameras':
            return cameraCommand(['list'], options);
        case 'camera':
            return cameraCommand(words, options);
        case 'episodes': {
            const hours = hoursOption(options, 24);
            const data = await api('GET', '/episodes?' + query({ hours, camera: options.camera }));
            return options.json ? out(JSON.stringify(data)) : showEpisodes(data.episodes, hours);
        }
        case 'episode': {
            if (words.length !== 1) usage('episode ID');
            const data = await api('GET', '/episode?' + query({ id: words[0] }));
            return options.json ? out(JSON.stringify(data)) : showEpisode(data.episode);
        }
        case 'clip': {
            if (words.length !== 1) usage('clip ID [--full]');
            if (!options.json && !options.full) out('Making the clip: this can take up to a minute...');
            const answer = await api('POST', '/clip', { episode: words[0], full: options.full === true }, 660000);
            if (options.json) return out(JSON.stringify(answer));
            out('Clip:     ' + answer.file);
            out('Length:   ' + plural(answer.seconds, 'second') + ', ' + size(answer.bytes) +
                (answer.open ? ' (the episode is still going on: this is what there is so far)' : '') +
                (answer.partial ? ' (the first part of the episode)' : ''));
            if (answer.tooLarge) out('Note:     the file is larger than 50 MB, the most a Telegram bot can send. Without --full the clip is smaller.');
            return undefined;
        }
        case 'snapshot': {
            if (words.length !== 1) usage('snapshot NAME');
            const answer = await api('POST', '/snapshot', { camera: words[0] }, 60000);
            if (options.json) return out(JSON.stringify(answer));
            out('Picture:  ' + answer.file);
            return out('Taken:    ' + stamp(answer.time));
        }
        case 'mute': {
            if (words.length !== 2) usage('mute NAME|all MINUTES [--why TEXT]');
            const answer = await api('POST', '/mute', { camera: words[0], minutes: wholeNumber(words[1], 'the number of minutes'), why: options.why || '' });
            return out(options.json ? JSON.stringify(answer) : (words[0] === 'all' ? 'All the cameras are' : 'The camera "' + words[0] + '" is') +
                ' silenced until ' + stamp(answer.until) + ': episodes are still recorded, Olaf is not told.');
        }
        case 'unmute': {
            if (words.length !== 1) usage('unmute NAME|all');
            const answer = await api('POST', '/unmute', { camera: words[0] });
            return out(options.json ? JSON.stringify(answer) : answer.changed > 0 ? 'The silence ended.' : 'Nothing was silenced.');
        }
        case 'journal': {
            const data = await api('GET', '/journal?' + query({ hours: hoursOption(options, 24) }));
            return options.json ? out(JSON.stringify(data)) : showJournal(data.entries);
        }
        case 'note': {
            if (words.length === 0) usage('note [--episode ID] [--camera NAME] TEXT...');
            const answer = await api('POST', '/note', { episode: options.episode || '', camera: options.camera || '', text: words.join(' ') });
            return out(options.json ? JSON.stringify(answer) : 'Note added to the journal.');
        }
        case 'help': case '-h':
            return help();
        default:
            return fail('unknown command "' + command + '". See: ' + COMMAND + ' help');
    }
}

main().catch((e) => {
    cutShort(e);
    if (e instanceof Failure || e instanceof lib.ServiceError) {
        process.stderr.write('Error: ' + e.message + '\n');
        process.exitCode = 1;
        return;
    }
    process.stderr.write('Error: ' + (e && e.stack ? e.stack : e) + '\n');
    process.exitCode = 1;
});
