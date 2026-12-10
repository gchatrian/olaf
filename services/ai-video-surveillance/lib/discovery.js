// discovery.js — looks for cameras on the networks this computer is connected to.
//
// Three searches, run together:
//   - every address of the local networks is tried on the ports that cameras use;
//   - cameras that follow the ONVIF standard are asked to announce themselves;
//   - Reolink cameras are asked with the broadcast their own app uses.
// Nothing is sent outside the local networks, and no password is tried. What a
// device says about itself (the name of its software, its model) is text from
// outside: it is shown to the person who runs the command and never sent to Olaf
// in an event.

'use strict';

const dgram = require('node:dgram');
const net = require('node:net');
const os = require('node:os');

const RTSP_PORTS = [554, 8554, 10554];
const REOLINK_PORT = 9000;         // the port of the Reolink apps: open also while RTSP is off
const ONVIF_PORTS = [8000, 2020, 8899];
const OTHER_PORTS = [37777, 34567];    // the ports of the apps of other makers
const PORTS = RTSP_PORTS.concat([REOLINK_PORT], ONVIF_PORTS, OTHER_PORTS);
const CONNECT_MS = 700;
const TOGETHER = 256;              // connections open at the same time
const HOSTS_MOST = 1024;           // a larger network is not searched address by address
const LISTEN_MS = 3000;

function printable(text, max) {
    return String(text).replace(/[^\x20-\x7e]+/g, ' ').replace(/["\[\]<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function toNumber(address) {
    return address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

function toAddress(number) {
    return [24, 16, 8, 0].map((shift) => Math.floor(number / 2 ** shift) % 256).join('.');
}

// The addresses of the local networks, without the ones of this computer.
function localHosts() {
    const hosts = new Set();
    const mine = new Set();
    const networks = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const item of interfaces[name]) {
            if (item.family !== 'IPv4' || item.internal) continue;
            mine.add(item.address);
            if (!/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(item.address)) continue;
            const bits = Number(String(item.cidr || '').split('/')[1]);
            if (!(bits >= 16 && bits <= 30)) continue;
            const size = 2 ** (32 - bits);
            if (size - 2 > HOSTS_MOST) continue;
            const base = Math.floor(toNumber(item.address) / size) * size;
            networks.push({ address: item.address, broadcast: toAddress(base + size - 1) });
            for (let i = 1; i < size - 1; i++) hosts.add(toAddress(base + i));
        }
    }
    for (const address of mine) hosts.delete(address);
    return { hosts: Array.from(hosts), networks };
}

function isOpen(host, port) {
    return new Promise((resolve) => {
        const socket = net.connect({ host, port });
        let done = false;
        const finish = (open) => {
            if (done) return;
            done = true;
            socket.destroy();
            resolve(open);
        };
        socket.setTimeout(CONNECT_MS, () => finish(false));
        socket.on('connect', () => finish(true));
        socket.on('error', () => finish(false));
    });
}

// What an RTSP server says it is, or ''.
function rtspServer(host, port) {
    return new Promise((resolve) => {
        const socket = net.connect({ host, port });
        let text = '';
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            socket.destroy();
            const match = /^Server:\s*(.+)$/im.exec(text);
            resolve(match ? printable(match[1], 60) : '');
        };
        socket.setTimeout(1500, finish);
        socket.on('connect', () => socket.write('OPTIONS rtsp://' + host + ':' + port + '/ RTSP/1.0\r\nCSeq: 1\r\n\r\n'));
        socket.on('data', (chunk) => {
            text += chunk.toString('latin1');
            if (text.includes('\r\n\r\n') || text.length > 4000) finish();
        });
        socket.on('error', finish);
        socket.on('close', finish);
    });
}

// Runs the tasks a few at a time.
async function pooled(tasks, together) {
    let next = 0;
    const worker = async () => {
        while (next < tasks.length) await tasks[next++]();
    };
    await Promise.all(Array.from({ length: Math.min(together, tasks.length) }, worker));
}

async function sweep(hosts) {
    const open = new Map();        // address -> its open ports
    const tasks = [];
    for (const host of hosts) {
        for (const port of PORTS) {
            tasks.push(async () => {
                if (await isOpen(host, port)) open.set(host, (open.get(host) || []).concat([port]));
            });
        }
    }
    await pooled(tasks, TOGETHER);
    return open;
}

// Sends a question from every local network and collects who answers for a while.
function ask(networks, send, read) {
    return new Promise((resolve) => {
        const answers = new Map();
        const sockets = [];
        let left = networks.length;
        if (left === 0) {
            resolve(answers);
            return;
        }
        for (const network of networks) {
            const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
            sockets.push(socket);
            socket.on('error', () => { /* this network is not searched in this way */ });
            socket.on('message', (message, from) => {
                const value = read(message, from);
                if (value !== null) answers.set(from.address, value);
            });
            send(socket, network);
        }
        setTimeout(() => {
            for (const socket of sockets) {
                try { socket.close(); } catch (e) { /* already closed */ }
            }
            resolve(answers);
        }, LISTEN_MS);
    });
}

function onvif(networks) {
    const probe = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' +
        '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" ' +
        'xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">' +
        '<e:Header><w:MessageID>uuid:' + require('node:crypto').randomUUID() + '</w:MessageID>' +
        '<w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>' +
        '<w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>' +
        '<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>');
    return ask(networks, (socket, network) => {
        socket.bind(0, network.address, () => {
            try {
                socket.setMulticastInterface(network.address);
                socket.send(probe, 3702, '239.255.255.250');
                socket.send(probe, 3702, '239.255.255.250');
            } catch (e) { /* this network is not searched in this way */ }
        });
    }, (message) => {
        const text = message.toString('utf8');
        const hardware = /onvif:\/\/www\.onvif\.org\/hardware\/([^\s<]+)/.exec(text);
        const name = /onvif:\/\/www\.onvif\.org\/name\/([^\s<]+)/.exec(text);
        let model = '';
        try {
            model = decodeURIComponent((name ? name[1] : '') + (hardware ? ' ' + hardware[1] : ''));
        } catch (e) {
            model = (name ? name[1] : '') + (hardware ? ' ' + hardware[1] : '');
        }
        return printable(model, 60);
    });
}

function reolink(networks) {
    // The answers arrive on port 3000, as a broadcast: one socket listens for all.
    return new Promise((resolve) => {
        const answers = new Map();
        const listener = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        const senders = [];
        const finish = () => {
            for (const socket of senders.concat([listener])) {
                try { socket.close(); } catch (e) { /* already closed */ }
            }
            resolve(answers);
        };
        listener.on('error', finish);
        listener.on('message', (message, from) => answers.set(from.address, ''));
        listener.bind(3000, () => {
            for (const network of networks) {
                const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
                senders.push(socket);
                socket.on('error', () => { /* this network is not searched in this way */ });
                socket.bind(0, network.address, () => {
                    try {
                        socket.setBroadcast(true);
                        socket.send(Buffer.from('aaaa0000', 'hex'), 2000, network.broadcast);
                        socket.send(Buffer.from('aaaa0000', 'hex'), 2000, '255.255.255.255');
                    } catch (e) { /* this network is not searched in this way */ }
                });
            }
            setTimeout(finish, LISTEN_MS);
        });
    });
}

// find() : resolves with { searched, cameras }: the number of addresses tried, and
// for each camera found { address, maker, model, rtsp, port, ports }.
//   maker   "reolink", or '' when it is not known
//   rtsp    true when the camera offers its video now; port: the RTSP port
async function find() {
    const { hosts, networks } = localHosts();
    const [open, announced, reolinks] = await Promise.all([sweep(hosts), onvif(networks), reolink(networks)]);
    const addresses = new Set(Array.from(open.keys()).concat(Array.from(announced.keys()), Array.from(reolinks.keys())));
    const mine = new Set(networks.map((network) => network.address));
    const cameras = [];
    for (const address of addresses) {
        if (mine.has(address)) continue;
        const ports = (open.get(address) || []).sort((a, b) => a - b);
        const port = RTSP_PORTS.find((candidate) => ports.includes(candidate)) || 0;
        const isReolink = reolinks.has(address) || ports.includes(REOLINK_PORT);
        // A port of ONVIF or of an app alone is not enough: other devices use those numbers too.
        if (!port && !isReolink && !announced.has(address)) continue;
        cameras.push({
            address,
            maker: isReolink ? 'reolink' : '',
            model: announced.get(address) || (port ? await rtspServer(address, port) : ''),
            rtsp: port > 0,
            port,
            ports,
        });
    }
    cameras.sort((a, b) => toNumber(a.address) - toNumber(b.address));
    return { searched: hosts.length, cameras };
}

module.exports = { find };
