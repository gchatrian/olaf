// discovery.js — how a device finds this computer on the local network.
//
// A device that does not know the address of the computer sends the datagram
// "GAIRDENER?" to the broadcast address, on the UDP port with the same number as
// the port of the broker. The service answers the sender with
//
//     GAIRDENER {"port":1883,"v":1}
//
// and the device connects to the address the answer came from. Nothing else is
// said: the answer tells no more than the open port of the broker already does.
// Broadcasts reach the service only when it listens on every network (the
// setting ADDRESS at 0.0.0.0).

'use strict';

const dgram = require('node:dgram');

const QUESTION = 'GAIRDENER?';
const ANSWERS_PER_SECOND = 10;

function createDiscovery(options) {
    const log = options.log || (() => {});
    let socket = null;
    let second = 0;
    let answered = 0;

    function onMessage(message, from) {
        if (message.length > 64 || message.toString('latin1').trim() !== QUESTION) return;
        const now = Math.floor(Date.now() / 1000);
        if (now !== second) {
            second = now;
            answered = 0;
        }
        if (answered >= ANSWERS_PER_SECOND) return;
        answered++;
        const answer = Buffer.from('GAIRDENER ' + JSON.stringify({ port: options.port, v: 1 }), 'latin1');
        try {
            socket.send(answer, from.port, from.address, () => { /* an answer that is lost is asked again */ });
        } catch (e) { /* the socket was closed meanwhile */ }
    }

    return {
        // start() : Promise<boolean>, true when the service answers the devices.
        // A port that cannot be used is not an error of the service: devices can
        // still be given the address by hand.
        start() {
            return new Promise((resolve) => {
                let settled = false;
                const done = (value) => {
                    if (!settled) {
                        settled = true;
                        resolve(value);
                    }
                };
                socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
                socket.on('error', (e) => {
                    log('devices cannot find this computer by themselves (UDP port ' + options.port + ': ' + e.message + ').');
                    try { socket.close(); } catch (e2) { /* already closed */ }
                    socket = null;
                    done(false);
                });
                socket.on('message', onMessage);
                socket.bind(options.port, options.address, () => done(true));
            });
        },
        close() {
            if (socket) {
                try { socket.close(); } catch (e) { /* already closed */ }
                socket = null;
            }
        },
    };
}

module.exports = { createDiscovery, QUESTION };
