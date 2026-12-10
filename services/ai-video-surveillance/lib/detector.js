// detector.js — keeps the detector running.
//
// The detector is a Python program (detector.py, beside the service) that owns the
// Hailo device. This module starts it, gives it the cameras to read, passes on what
// it reports, and starts it again when it ends by itself. What it is told and what
// it answers is described at the top of detector.py.

'use strict';

const { spawn } = require('node:child_process');
const readline = require('node:readline');

const READY_SECONDS = 30;          // the device and the model are ready well within this
const RETRY_SECONDS = [5, 15, 60];
const FLOOR_SCORE = 0.3;           // the detector reports from this score; the service decides what counts

// createDetector({ script, model, log, onFrame, onCamera, onStats, onTrouble })
function createDetector(options) {
    const wanted = new Map();      // camera -> the "add" command that reads it
    let child = null;
    let ready = false;
    let stopping = false;
    let failures = 0;
    let timer = null;
    let lastError = '';
    const info = { running: false, model: '', size: 0, inferenceMs: null, since: 0 };

    function send(command) {
        if (child && ready && child.stdin.writable) child.stdin.write(JSON.stringify(command) + '\n');
    }

    // launch() : starts the process. The promise resolves when the detector is
    // ready; it rejects with { fatal, message } when it ends before that.
    function launch() {
        return new Promise((resolve, reject) => {
            let settled = false;
            const settle = (fn, value) => {
                if (settled) return;
                settled = true;
                clearTimeout(wait);
                fn(value);
            };
            lastError = '';
            ready = false;
            const mine = spawn('python3', [options.script, '--model', options.model, '--min-score', String(FLOOR_SCORE)], {
                stdio: ['pipe', 'pipe', 'pipe'],
                env: Object.assign({}, process.env, { PYTHONUNBUFFERED: '1', HAILORT_LOGGER_PATH: 'NONE' }),
            });
            child = mine;
            const wait = setTimeout(() => {
                lastError = lastError || 'it was not ready within ' + READY_SECONDS + ' seconds';
                try { mine.kill('SIGKILL'); } catch (e) { /* already gone */ }
            }, READY_SECONDS * 1000);

            mine.stdin.on('error', () => { /* the process ended: its exit says why */ });
            let trace = '';
            mine.stderr.on('data', (chunk) => { trace = (trace + chunk.toString('utf8')).slice(-2000); });
            readline.createInterface({ input: mine.stdout }).on('line', (line) => {
                let report;
                try {
                    report = JSON.parse(line);
                } catch (e) {
                    return;
                }
                if (!report || typeof report !== 'object') return;
                switch (report.type) {
                    case 'ready':
                        ready = true;
                        failures = 0;
                        Object.assign(info, { running: true, model: String(report.model || ''), size: Number(report.size) || 0,
                            inferenceMs: null, since: Math.floor(Date.now() / 1000) });
                        for (const command of wanted.values()) send(command);
                        settle(resolve);
                        break;
                    case 'frame':
                        if (Array.isArray(report.objects)) options.onFrame(report.camera, Number(report.time), report.objects);
                        break;
                    case 'camera':
                        options.onCamera(report.camera, report.state, report);
                        break;
                    case 'stats':
                        if (typeof report.inference_ms === 'number') info.inferenceMs = report.inference_ms;
                        if (options.onStats) options.onStats(report);
                        break;
                    case 'error':
                        lastError = String(report.message || '').slice(0, 300);
                        options.log('detector: ' + lastError + '.');
                        break;
                    default:
                }
            });
            mine.on('error', (e) => {
                lastError = 'cannot start python3 (' + e.message + ')';
            });
            mine.on('close', (code) => {
                if (child === mine) child = null;
                ready = false;
                info.running = false;
                const message = lastError || (trace.trim().split('\n').pop() || 'it ended with code ' + code).slice(0, 300);
                if (stopping) {
                    settle(resolve);
                    return;
                }
                if (!settled) {
                    settle(reject, { fatal: code === 2, message });
                    return;
                }
                options.log('the detector stopped (' + message + '): starting it again.');
                again(message);
            });
        });
    }

    // After the detector ended by itself: tries again, with a growing pause.
    function again(message) {
        failures += 1;
        if (failures === RETRY_SECONDS.length && options.onTrouble) options.onTrouble(message);
        const pause = RETRY_SECONDS[Math.min(failures, RETRY_SECONDS.length) - 1];
        timer = setTimeout(() => {
            timer = null;
            if (stopping) return;
            launch().then(() => {
                options.log('the detector is running again.');
            }, (problem) => {
                options.log('the detector did not start (' + problem.message + ').');
                again(problem.message);
            });
        }, pause * 1000);
    }

    function add(camera, input, fps, recording) {
        const command = { op: 'add', camera, input, fps, recording: recording === true };
        wanted.set(camera, command);
        send(command);
    }

    function remove(camera) {
        if (!wanted.delete(camera)) return;
        send({ op: 'remove', camera });
    }

    // stop() : asks the detector to end, and ends it after 3 seconds if it has not.
    function stop() {
        stopping = true;
        if (timer) clearTimeout(timer);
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
            try {
                mine.stdin.end(JSON.stringify({ op: 'stop' }) + '\n');
            } catch (e) {
                try { mine.kill('SIGTERM'); } catch (e2) { /* already gone */ }
            }
        });
    }

    return { start: launch, add, remove, stop, info };
}

module.exports = { createDetector };
