// run.js — starts the process of one service.
//
//   bun <folder>/script/services/lib/run.js NAME
//
// Called by run-service.sh (Linux, macOS) and run-service.ps1 (Windows), which
// systemd, launchd or the Windows scheduler keep alive. The file named by "start"
// in the manifest of the service does the work; it calls start() of services.js.
//
// When the service cannot be started because of how it is installed (no such
// service, a manifest that is not valid, a missing file), the reason is written to
// log/service-NAME.log and this process exits with 0, so that it is not relaunched
// in a loop.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const lib = require('./services.js');

const name = process.argv[2] || '';

function giveUp(message) {
    const text = lib.timestamp() + '  ' + (lib.validId(name) ? name : 'service') + ': ' + message + ', not starting.';
    try {
        const file = lib.validId(name) ? lib.locations(name).log : path.join(lib.workDir(), 'log', 'service.log');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, text + '\n', { mode: 0o600 });
    } catch (e) { /* the message still goes to standard error */ }
    process.stderr.write(text + '\n');
    process.exit(0);
}

let service = null;
try {
    service = lib.manifest(name);
} catch (e) {
    giveUp(e.message.replace(/[.\s]+$/, ''));
}
const file = path.join(lib.locations(name).code, service.start);
if (!fs.existsSync(file)) giveUp(file + ' is missing (run the installer again)');
process.argv = [process.argv[0], file].concat(process.argv.slice(3));
try {
    require(file);
} catch (e) {
    // An error while the code of the service loads: it goes to its log, and the
    // process ends with a failure.
    const text = lib.timestamp() + '  ' + name + ': stopped by an error: ' + (e && e.stack ? e.stack : e);
    try {
        fs.appendFileSync(lib.locations(name).log, text + '\n', { mode: 0o600 });
    } catch (e2) { /* the message still goes to standard error */ }
    process.stderr.write(text + '\n');
    process.exit(1);
}
