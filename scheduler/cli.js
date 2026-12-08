// cli.js — the "olaf schedule" command.
//
//   olaf schedule [list]               list the activities
//   olaf schedule show ID              one activity, with its text
//   olaf schedule add [--name NAME] ID WHEN TEXT...
//   olaf schedule on ID | off ID       enable or disable
//   olaf schedule run ID               deliver it now
//   olaf schedule remove ID            delete it
//
// Called by the olaf command, which passes its arguments on.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('./schedule.js');

const WORK_DIR = process.env.OLAF_TEST_DIR || path.resolve(__dirname, '..', '..');
const FILES = lib.locations(WORK_DIR);

// The name of the command is the ID of the installation (normally "olaf").
function commandName() {
    let name = 'olaf';
    try {
        for (const line of fs.readFileSync(path.join(WORK_DIR, 'olaf.conf'), 'utf8').split(/\r?\n/)) {
            const m = /^ID=([a-z0-9-]+)\s*$/.exec(line);
            if (m) name = m[1];
        }
    } catch (e) {
        // Default name.
    }
    return name;
}

const OLAF = commandName();

function fail(message, code) {
    console.error('Error: ' + message);
    process.exit(code || 1);
}

function usage() {
    console.log([
        'Usage: ' + OLAF + ' schedule COMMAND',
        '',
        '  list                     list the scheduled activities (also with no command)',
        '  show ID                  show one activity, with its text',
        '  add [--name NAME] ID WHEN TEXT',
        '                           create an activity. WHEN is one argument, in quotes:',
        '                             "0 8 * * *"              a cron expression, local time',
        '                                                      (minute hour day-of-month month day-of-week)',
        '                             "once 2027-03-15 08:00"  one time only',
        '  on ID                    enable an activity',
        '  off ID                   disable an activity',
        '  run ID                   deliver an activity to Olaf now',
        '  remove ID                delete an activity',
        '',
        'Examples of WHEN:',
        '  "0 8 * * *"      every day at 08:00',
        '  "30 7 * * 1-5"   Monday to Friday at 07:30',
        '  "0 9 1 * *"      on day 1 of every month at 09:00',
        '  "15 */2 * * *"   every 2 hours, at minute 15',
        '',
        'Activities are text files in ' + FILES.folder,
        'They run while Olaf is running. A run more than ' + lib.GRACE_MINUTES + ' minutes late is skipped and reported as missed.',
    ].join('\n'));
}

function need(id) {
    if (!id) fail('the ID of the activity is missing. List the activities with: ' + OLAF + ' schedule');
    if (!lib.validId(id)) fail(lib.ID_RULE);
    const activity = lib.readActivity(WORK_DIR, id);
    if (!activity) fail('there is no activity "' + id + '". List the activities with: ' + OLAF + ' schedule');
    return activity;
}

function nextText(activity) {
    if (activity.error) return '';
    if (!activity.enabled) return 'disabled';
    const next = lib.nextRun(activity, new Date());
    return next ? lib.minuteKey(next) : (activity.once ? 'done' : 'none');
}

function lastText(state, id) {
    const last = state.activities[id];
    return last ? last.time + ' ' + last.result : 'never';
}

function list() {
    const activities = lib.listActivities(WORK_DIR);
    const state = lib.readState(WORK_DIR);
    console.log('Scheduled activities of "' + OLAF + '" - folder ' + FILES.folder);
    console.log('  Scheduler:              ' + (lib.schedulerRunning(WORK_DIR)
        ? 'running' : 'not running (it runs while Olaf is running)'));
    if (activities.length === 0) {
        console.log('');
        console.log('No scheduled activities. Create one with:');
        console.log('  ' + OLAF + ' schedule add morning-summary "0 8 * * *" Send me a summary of what you did yesterday.');
        return;
    }
    const head = ['ID', 'State', 'When', 'Next run', 'Last run'];
    const rows = activities.filter((activity) => !activity.error).map((activity) => [
        activity.id,
        activity.enabled ? 'on' : 'off',
        lib.describe(activity),
        nextText(activity),
        lastText(state, activity.id),
    ]);
    const idWidth = Math.max(head[0].length, ...activities.map((activity) => activity.id.length));
    const width = head.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i].length)));
    width[0] = idWidth;
    const line = (cells) => ('  ' + cells.map((cell, i) => cell.padEnd(width[i] + 2)).join('')).trimEnd();
    console.log('');
    console.log(line(head));
    for (const row of rows) console.log(line(row));
    for (const activity of activities.filter((item) => item.error)) {
        console.log(('  ' + activity.id.padEnd(idWidth + 2) + 'error'.padEnd(width[1] + 2) + activity.error).trimEnd());
    }
}

function show(id) {
    const activity = need(id);
    const state = lib.readState(WORK_DIR);
    const row = (label, value) => console.log((label + ':').padEnd(11) + value);
    row('ID', activity.id);
    row('Name', activity.name);
    if (activity.error) {
        row('Error', activity.error);
    } else {
        row('When', (activity.once ? 'once ' + activity.once : activity.when) + ' (' + lib.describe(activity) + ')');
        row('State', activity.enabled ? 'on' : 'off');
        row('Next run', nextText(activity));
    }
    row('Last run', lastText(state, activity.id));
    row('File', path.join(FILES.folder, activity.id + '.md'));
    console.log('');
    console.log(activity.text);
}

function add(args) {
    let name = '';
    if (args[0] === '--name') {
        name = args[1] || '';
        args = args.slice(2);
    }
    const [id, when] = args;
    const text = args.slice(2).join(' ');
    if (!id || !when || text.trim() === '') {
        fail('use: ' + OLAF + ' schedule add [--name NAME] ID WHEN TEXT   (see: ' + OLAF + ' schedule help)');
    }
    if (!lib.validId(id)) fail(lib.ID_RULE);
    if (lib.readActivity(WORK_DIR, id)) {
        fail('an activity "' + id + '" already exists. Remove it first, or edit its file in ' + FILES.folder);
    }
    const once = /^once\s+(.*)$/i.exec(when.trim());
    if (once && lib.alreadyPast(once[1])) {
        fail('"' + once[1].trim() + '" is already past: choose a later date and time.');
    }
    let activity;
    try {
        activity = lib.writeActivity(WORK_DIR, {
            id,
            name,
            when: once ? '' : when,
            once: once ? once[1] : '',
            enabled: true,
            text,
        });
    } catch (e) {
        fail(e.message);
    }
    const next = lib.nextRun(activity, new Date());
    console.log('Activity "' + id + '" created: ' + lib.describe(activity) + '.');
    if (next) console.log('Next run: ' + lib.minuteKey(next));
}

function setEnabled(id, enabled) {
    const activity = need(id);
    if (activity.error) fail('the activity "' + id + '" is not valid: ' + activity.error);
    activity.enabled = enabled;
    try {
        lib.writeActivity(WORK_DIR, activity);
    } catch (e) {
        fail(e.message);
    }
    if (!enabled) {
        console.log('Activity "' + id + '" disabled.');
        return;
    }
    const next = lib.nextRun(activity, new Date());
    console.log('Activity "' + id + '" enabled.' + (next ? ' Next run: ' + lib.minuteKey(next) : ''));
}

function run(id) {
    const activity = need(id);
    if (activity.error) fail('the activity "' + id + '" is not valid: ' + activity.error);
    // The text goes to "olaf send -" on its standard input, never through a command line.
    const command = lib.olafCommand(WORK_DIR, ['send', '-']);
    const result = spawnSync(command.file, command.args, {
        cwd: WORK_DIR,
        env: lib.olafEnvironment(),
        input: lib.deliveryLine(activity) + '\n',
        encoding: 'utf8',
        windowsHide: true,
    });
    if (result.error) fail('cannot run the ' + OLAF + ' command: ' + result.error.message);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) process.exit(result.status === null ? 1 : result.status);
    lib.recordRun(WORK_DIR, id, lib.minuteKey(new Date()), 'delivered', 'run by hand');
    console.log('Activity "' + id + '" delivered to Olaf\'s session.');
}

function remove(id) {
    need(id);
    if (!lib.removeActivity(WORK_DIR, id)) fail('cannot delete ' + path.join(FILES.folder, id + '.md'));
    console.log('Activity "' + id + '" removed.');
}

const args = process.argv.slice(2);
switch (args[0] || 'list') {
    case 'list': list(); break;
    case 'show': show(args[1]); break;
    case 'add': add(args.slice(1)); break;
    case 'on': setEnabled(args[1], true); break;
    case 'off': setEnabled(args[1], false); break;
    case 'run': run(args[1]); break;
    case 'remove': remove(args[1]); break;
    case 'help': case '-h': case '--help': usage(); break;
    default:
        console.error('Error: unknown command: ' + args[0]);
        console.error('');
        usage();
        process.exit(1);
}
