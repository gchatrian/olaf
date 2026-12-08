// cli.js — the parts of "olaf service" that do not touch the operating system.
//
// The "olaf" command (olaf.sh, olaf.ps1) registers and starts the process of a
// service with systemd, launchd or the Windows scheduler; everything else is here:
//
//   cli.js list STATES            STATES = "id:on:running,id2:off:stopped"
//   cli.js status NAME on|off running|stopped
//   cli.js prepare NAME           before turning a service on
//   cli.js release NAME           after turning it off
//   cli.js settings NAME
//   cli.js set NAME KEY VALUE...
//   cli.js log NAME
//   cli.js run NAME ARGS...       the service's own command ("olaf NAME ARGS...")
//   cli.js names                  the installed services, one per line
//   cli.js stop NAME              asks the running process to end; exit 1 if it is still there
//   cli.js help
//
// Exit code 0 on success, 1 on error (already written to standard error).

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const lib = require('./services.js');

const ID = lib.installationId();

function out(text) { process.stdout.write(text + '\n'); }

// Output cut short by the reader (as in "olaf service log NAME | head") is not an error.
process.stdout.on('error', (e) => {
    if (e && e.code === 'EPIPE') process.exit(0);
});

function fail(message) {
    process.stderr.write('Error: ' + message + '\n');
    process.exit(1);
}

function row(label, value) {
    out('  ' + (label + ':').padEnd(23) + ' ' + value);
}

function stateText(on, running, id) {
    if (!on) return 'off';
    return running ? 'on, running' : 'on, but not running (see ' + path.join('log', 'service-' + id + '.log') + ')';
}

function help() {
    out('Usage: ' + ID + ' service COMMAND');
    out('');
    out('  (no command)        list the services and their state');
    out('  status NAME         show the state of one service, its files and its command');
    out('  on NAME             turn a service on: it starts now and is started again automatically');
    out('  off NAME            turn a service off');
    out('  restart NAME        restart a service (required after changing its settings)');
    out('  settings NAME       show the settings of a service');
    out('  set NAME KEY VALUE  change one setting');
    out('  log NAME            show the last lines of the log of a service');
    out('  help                show this list');
    out('');
    out('A service with a command of its own is used as: ' + ID + ' NAME ...');
    out('Services folder: ' + path.join(lib.workDir(), 'services'));
}

function parseStates(text) {
    const states = {};
    for (const item of String(text || '').split(',')) {
        const parts = item.split(':');
        if (parts.length === 3) states[parts[0]] = { on: parts[1] === 'on', running: parts[2] === 'running' };
    }
    return states;
}

function list(statesText) {
    const services = lib.installed();
    if (services.length === 0) {
        out('No service is installed.');
        return;
    }
    const states = parseStates(statesText);
    out('Services of "' + ID + '" - folder ' + path.join(lib.workDir(), 'services'));
    out('');
    const width = Math.max(...services.map((service) => service.id.length));
    for (const service of services) {
        const state = states[service.id] || { on: lib.isOn(service.id), running: lib.running(service.id) };
        const text = !state.on ? 'off' : (state.running ? 'on, running' : 'on, not running');
        out('  ' + service.id.padEnd(width) + '   ' + text.padEnd(16) + ' ' + service.name + ' - ' + service.summary);
    }
    out('');
    out('Turn a service on or off with: ' + ID + ' service on NAME, ' + ID + ' service off NAME');
}

function status(id, onText, runningText) {
    const service = lib.manifest(id);
    const places = lib.locations(id);
    const on = onText === undefined ? lib.isOn(id) : onText === 'on';
    const running = runningText === undefined ? lib.running(id) : runningText === 'running';
    out('Service "' + id + '" (' + service.name + ', version ' + service.version + ') - folder ' + places.data);
    row('State', stateText(on, running, id));
    row('What it does', service.summary);
    if (service.settings.length > 0) {
        const settings = lib.readSettings(id);
        const wrong = Object.keys(settings.errors);
        if (!fs.existsSync(places.settings)) row('Settings', 'default values (the file is created when the service is turned on)');
        else if (wrong.length > 0) row('Settings', 'not valid: ' + wrong.join(', ') + ' (see: ' + ID + ' service settings ' + id + ')');
        else row('Settings', places.settings);
    }
    row('Log', places.log);
    if (service.page) row('Page', 'in the web dashboard, under Services');
    if (service.command) row('Command', ID + ' ' + id + ' help');
}

function prepare(id) {
    const result = lib.prepare(id);
    for (const note of result.notes) out(note);
    if (result.errors.length > 0) {
        for (const error of result.errors) process.stderr.write('Error: ' + error + '\n');
        process.exit(1);
    }
}

function release(id) {
    for (const note of lib.release(id).notes) out(note);
}

function settings(id) {
    const service = lib.manifest(id);
    const places = lib.locations(id);
    if (service.settings.length === 0) {
        out('The service "' + id + '" has no settings.');
        return;
    }
    const current = lib.readSettings(id);
    out('Settings of the service "' + id + '" - file ' + places.settings);
    if (!fs.existsSync(places.settings)) out('(the file does not exist yet: these are the default values)');
    out('');
    for (const entry of service.settings) {
        let value = current.values[entry.key];
        if (entry.type === 'secret') value = value === '' ? '(not set)' : '(set)';
        out('  ' + entry.key + '=' + value);
        out('      ' + entry.label + (entry.unit ? ' (' + entry.unit + ')' : '') + '.' + (entry.help ? ' ' + entry.help : ''));
        if (current.errors[entry.key]) out('      NOT VALID: ' + current.errors[entry.key]);
    }
    out('');
    out('Change one with: ' + ID + ' service set ' + id + ' KEY VALUE');
}

function set(id, key, words) {
    const service = lib.manifest(id);
    if (typeof key !== 'string' || key === '') fail('use: ' + ID + ' service set ' + id + ' KEY VALUE');
    const entry = service.settings.find((item) => item.key === key);
    if (!entry) {
        fail('"' + key + '" is not a setting of the service "' + id + '". List them with: ' + ID + ' service settings ' + id);
    }
    const result = lib.writeSettings(id, { [key]: words.join(' ') });
    if (result.errors[key]) fail('the value is not valid. ' + result.errors[key]);
    out(key + ' saved.');
    if (lib.isOn(id)) out('The service uses it after a restart: ' + ID + ' service restart ' + id);
}

function showLog(id) {
    lib.manifest(id);
    const text = lib.readText(lib.locations(id).log);
    if (text === null || text === '') {
        out('The service "' + id + '" has not written a log yet.');
        return;
    }
    const lines = text.replace(/\n$/, '').split('\n');
    out(lines.slice(-40).join('\n'));
}

function run(id, args) {
    const service = lib.manifest(id);
    if (!service.command) fail('the service "' + id + '" has no command of its own.');
    const file = path.join(lib.locations(id).code, service.command);
    if (!fs.existsSync(file)) fail(file + ' not found: run the installer again.');
    process.argv = [process.argv[0], file].concat(args);
    require(file);
}

function main() {
    const [command, name, ...rest] = process.argv.slice(2);
    try {
        switch (command || 'list') {
            case 'list': list(name); break;
            case 'status':
                if (!name) fail('use: ' + ID + ' service status NAME');
                status(name, rest[0], rest[1]);
                break;
            case 'prepare': prepare(name); break;
            case 'release': release(name); break;
            case 'settings':
                if (!name) fail('use: ' + ID + ' service settings NAME');
                settings(name);
                break;
            case 'set':
                if (!name) fail('use: ' + ID + ' service set NAME KEY VALUE');
                set(name, rest[0], rest.slice(1));
                break;
            case 'log':
                if (!name) fail('use: ' + ID + ' service log NAME');
                showLog(name);
                break;
            case 'run': run(name, rest); break;
            case 'names':
                for (const service of lib.installed()) out(service.id);
                break;
            case 'stop':
                if (!lib.validId(name)) fail('use: stop NAME');
                lib.requestStop(name, 8000).then((gone) => { process.exit(gone ? 0 : 1); });
                break;
            case 'help': case '-h': case '--help': help(); break;
            default:
                fail('use: ' + ID + ' service [list|status|on|off|restart|settings|set|log|help]');
        }
    } catch (e) {
        if (e instanceof lib.ServiceError) fail(e.message);
        throw e;
    }
}

main();
