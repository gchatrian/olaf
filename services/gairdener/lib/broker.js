// broker.js — the small MQTT broker inside the Gairdener service.
//
// It speaks the part of MQTT 3.1.1 that the devices use: CONNECT with user name
// and password, PUBLISH at QoS 0 and 1 from the devices, SUBSCRIBE (granted at
// QoS 0), UNSUBSCRIBE, PINGREQ, DISCONNECT. There are no retained messages, no
// stored sessions and no wills: the service is the only other party, and it
// publishes to a device only while that device is connected.
//
// The user name of a connection is the ID of its device, or the name its
// authentication gives it (a device being paired has no ID yet). What a
// connection may publish and subscribe to is decided by the functions given to
// createBroker.

'use strict';

const net = require('node:net');

const PACKET_LIMIT = 4096;             // largest packet accepted, in bytes
const CONNECT_SECONDS = 10;            // a connection must send CONNECT within this time
const CONNECTIONS_MAX = 64;
const FAILURES_WINDOW_MS = 10 * 60 * 1000;
const FAILURES_MAX = 5;

const TYPE = { CONNECT: 1, CONNACK: 2, PUBLISH: 3, PUBACK: 4, SUBSCRIBE: 8, SUBACK: 9,
    UNSUBSCRIBE: 10, UNSUBACK: 11, PINGREQ: 12, PINGRESP: 13, DISCONNECT: 14 };

// --- Encoding ----------------------------------------------------------------

function encodeLength(length) {
    const bytes = [];
    let rest = length;
    do {
        let byte = rest % 128;
        rest = Math.floor(rest / 128);
        if (rest > 0) byte |= 0x80;
        bytes.push(byte);
    } while (rest > 0);
    return Buffer.from(bytes);
}

function packet(firstByte, body) {
    return Buffer.concat([Buffer.from([firstByte]), encodeLength(body.length), body]);
}

function encodeString(text) {
    const data = Buffer.from(text, 'utf8');
    const head = Buffer.alloc(2);
    head.writeUInt16BE(data.length, 0);
    return Buffer.concat([head, data]);
}

function publishPacket(topic, payload) {
    return packet(TYPE.PUBLISH << 4, Buffer.concat([encodeString(topic), payload]));
}

// --- Topics ------------------------------------------------------------------

function validTopicName(topic) {
    return typeof topic === 'string' && topic.length > 0 && topic.length <= 200 &&
        !/[#+\u0000]/.test(topic);
}

function validTopicFilter(filter) {
    if (typeof filter !== 'string' || filter.length === 0 || filter.length > 200 || filter.includes('\u0000')) return false;
    const levels = filter.split('/');
    return levels.every((level, index) => {
        if (level === '#') return index === levels.length - 1;
        if (level === '+') return true;
        return !/[#+]/.test(level);
    });
}

// topicMatches(filter, topic) : the MQTT rule for "+" (one level) and "#" (the rest).
function topicMatches(filter, topic) {
    const wanted = filter.split('/');
    const given = topic.split('/');
    for (let i = 0; i < wanted.length; i++) {
        if (wanted[i] === '#') return true;
        if (i >= given.length) return false;
        if (wanted[i] !== '+' && wanted[i] !== given[i]) return false;
    }
    return wanted.length === given.length;
}

// --- Decoding ----------------------------------------------------------------

class Reader {
    constructor(buffer) {
        this.buffer = buffer;
        this.offset = 0;
    }

    left() { return this.buffer.length - this.offset; }

    byte() {
        if (this.left() < 1) throw new Error('short packet');
        return this.buffer[this.offset++];
    }

    word() {
        if (this.left() < 2) throw new Error('short packet');
        const value = this.buffer.readUInt16BE(this.offset);
        this.offset += 2;
        return value;
    }

    bytes(length) {
        if (this.left() < length) throw new Error('short packet');
        const value = this.buffer.subarray(this.offset, this.offset + length);
        this.offset += length;
        return value;
    }

    string() { return this.bytes(this.word()).toString('utf8'); }

    rest() { return this.bytes(this.left()); }
}

// --- The broker --------------------------------------------------------------
//
// options:
//   authenticate(user, password, address)  -> false, true, or the name to give the
//                                             connection instead of its user name
//                                             (also as a Promise)
//   mayPublish(name, topic)                -> boolean
//   maySubscribe(name, filter)             -> boolean
//   onConnect(name, address)               after a successful CONNECT
//   onDisconnect(name)                     when the connection of a name ends
//   onMessage(name, topic, payload)        payload is a Buffer
//   describe(name)                         how the log calls it (default: device "name")
//   log(message)

function createBroker(options) {
    const connections = new Set();
    const byUser = new Map();
    const failures = [];           // { time, address }
    let server = null;

    const log = options.log || (() => {});
    const describe = options.describe || ((name) => 'device "' + name + '"');

    function blocked(address) {
        const now = Date.now();
        while (failures.length > 0 && now - failures[0].time > FAILURES_WINDOW_MS) failures.shift();
        return failures.filter((failure) => failure.address === address).length >= FAILURES_MAX;
    }

    function drop(connection, reason) {
        if (connection.closed) return;
        connection.closed = true;
        clearTimeout(connection.timer);
        connections.delete(connection);
        connection.socket.destroy();
        if (connection.user && byUser.get(connection.user) === connection) {
            byUser.delete(connection.user);
            if (reason) log(describe(connection.user) + ' disconnected (' + reason + ').');
            try {
                options.onDisconnect(connection.user);
            } catch (e) {
                log('error after a disconnection: ' + e.message);
            }
        }
    }

    function write(connection, data) {
        if (connection.closed) return false;
        try {
            connection.socket.write(data);
            return true;
        } catch (e) {
            drop(connection, 'write error');
            return false;
        }
    }

    // The keep-alive of MQTT: no packet for one and a half times the interval ends the connection.
    function arm(connection) {
        clearTimeout(connection.timer);
        const seconds = connection.user ? connection.keepAlive * 1.5 : CONNECT_SECONDS;
        if (seconds > 0) {
            connection.timer = setTimeout(() => drop(connection, connection.user ? 'silent beyond its keep-alive' : ''),
                seconds * 1000);
        }
    }

    async function onConnectPacket(connection, reader) {
        const protocol = reader.string();
        const level = reader.byte();
        const flags = reader.byte();
        const keepAlive = reader.word();
        reader.string();                                   // client identifier: any
        if (!((protocol === 'MQTT' && level === 4) || (protocol === 'MQIsdp' && level === 3))) {
            write(connection, packet(TYPE.CONNACK << 4, Buffer.from([0, 1])));
            drop(connection, '');
            return;
        }
        if (flags & 0x04) {                                // a will: read and ignore it
            reader.string();
            reader.bytes(reader.word());
        }
        const user = flags & 0x80 ? reader.string() : '';
        const password = flags & 0x40 ? reader.bytes(reader.word()).toString('utf8') : '';
        const address = connection.address;
        let accepted = false;
        if (user !== '' && password !== '' && !blocked(address)) {
            connection.authenticating = true;
            try {
                accepted = await options.authenticate(user, password, address);
            } catch (e) {
                accepted = false;
            }
            connection.authenticating = false;
        }
        if (connection.closed) return;
        if (!accepted) {
            failures.push({ time: Date.now(), address });
            log('connection refused from ' + address + ' (wrong device name or password' +
                (blocked(address) ? '; the address is blocked for ten minutes' : '') + ').');
            write(connection, packet(TYPE.CONNACK << 4, Buffer.from([0, 4])));
            drop(connection, '');
            return;
        }
        const name = typeof accepted === 'string' ? accepted : user;
        const previous = byUser.get(name);
        if (previous) drop(previous, 'replaced by a new connection');
        connection.user = name;
        connection.keepAlive = keepAlive;
        byUser.set(name, connection);
        write(connection, packet(TYPE.CONNACK << 4, Buffer.from([0, 0])));
        arm(connection);
        log(describe(name) + ' connected from ' + address + '.');
        try {
            options.onConnect(name, address);
        } catch (e) {
            log('error after a connection: ' + e.message);
        }
        // Packets that arrived while the password was being checked.
        setImmediate(() => onData(connection, Buffer.alloc(0)));
    }

    function onPacket(connection, type, flags, body) {
        const reader = new Reader(body);
        if (!connection.user) {
            if (type !== TYPE.CONNECT) throw new Error('CONNECT expected');
            return onConnectPacket(connection, reader);
        }
        arm(connection);
        switch (type) {
            case TYPE.PUBLISH: {
                const qos = (flags >> 1) & 3;
                if (qos > 1) throw new Error('QoS 2 is not supported');
                const topic = reader.string();
                const id = qos === 1 ? reader.word() : 0;
                const payload = Buffer.from(reader.rest());
                if (qos === 1) {
                    const answer = Buffer.alloc(2);
                    answer.writeUInt16BE(id, 0);
                    write(connection, packet(TYPE.PUBACK << 4, answer));
                }
                if (!validTopicName(topic) || !options.mayPublish(connection.user, topic)) {
                    log('message of ' + describe(connection.user) + ' ignored: it may not publish there.');
                    return undefined;
                }
                try {
                    options.onMessage(connection.user, topic, payload);
                } catch (e) {
                    log('error while handling a message of ' + describe(connection.user) + ': ' + e.message);
                }
                return undefined;
            }
            case TYPE.SUBSCRIBE: {
                const id = reader.word();
                const codes = [];
                while (reader.left() > 0) {
                    const filter = reader.string();
                    reader.byte();                         // requested QoS: QoS 0 is granted
                    if (validTopicFilter(filter) && options.maySubscribe(connection.user, filter)) {
                        if (!connection.filters.includes(filter) && connection.filters.length < 16) {
                            connection.filters.push(filter);
                        }
                        codes.push(0x00);
                    } else {
                        codes.push(0x80);
                    }
                }
                const head = Buffer.alloc(2);
                head.writeUInt16BE(id, 0);
                write(connection, packet(TYPE.SUBACK << 4, Buffer.concat([head, Buffer.from(codes)])));
                return undefined;
            }
            case TYPE.UNSUBSCRIBE: {
                const id = reader.word();
                while (reader.left() > 0) {
                    const filter = reader.string();
                    connection.filters = connection.filters.filter((item) => item !== filter);
                }
                const head = Buffer.alloc(2);
                head.writeUInt16BE(id, 0);
                write(connection, packet(TYPE.UNSUBACK << 4, head));
                return undefined;
            }
            case TYPE.PINGREQ:
                write(connection, packet(TYPE.PINGRESP << 4, Buffer.alloc(0)));
                return undefined;
            case TYPE.PUBACK:
                return undefined;
            case TYPE.DISCONNECT:
                drop(connection, 'it closed the connection');
                return undefined;
            default:
                throw new Error('unexpected packet type ' + type);
        }
    }

    // Cuts the stream of a connection into packets.
    function onData(connection, chunk) {
        connection.pending = connection.pending.length === 0 ? chunk : Buffer.concat([connection.pending, chunk]);
        // While the password of a CONNECT is being checked, what follows waits.
        while (!connection.closed && !connection.authenticating) {
            const data = connection.pending;
            if (data.length < 1) return;
            // Before anything else a client sends CONNECT: whatever starts differently
            // (a browser, a scanner) is closed at its first byte.
            if (!connection.user && data[0] !== (TYPE.CONNECT << 4)) {
                drop(connection, '');
                return;
            }
            if (data.length < 2) return;
            let length = 0;
            let multiplier = 1;
            let offset = 1;
            let complete = false;
            while (offset < data.length && offset <= 4) {
                const byte = data[offset++];
                length += (byte & 0x7f) * multiplier;
                multiplier *= 128;
                if ((byte & 0x80) === 0) {
                    complete = true;
                    break;
                }
            }
            if (!complete) {
                if (offset > 4) drop(connection, 'malformed packet');
                return;
            }
            if (length > PACKET_LIMIT) {
                drop(connection, 'packet larger than ' + PACKET_LIMIT + ' bytes');
                return;
            }
            if (data.length < offset + length) return;
            const body = data.subarray(offset, offset + length);
            connection.pending = data.subarray(offset + length);
            try {
                const result = onPacket(connection, data[0] >> 4, data[0] & 0x0f, body);
                if (result && typeof result.catch === 'function') {
                    result.catch(() => drop(connection, 'malformed packet'));
                }
            } catch (e) {
                drop(connection, connection.user ? 'malformed packet' : '');
                return;
            }
        }
    }

    function onSocket(socket) {
        const address = (socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
        if (connections.size >= CONNECTIONS_MAX || blocked(address)) {
            socket.destroy();
            return;
        }
        const connection = {
            socket, address, user: '', keepAlive: 0, filters: [], pending: Buffer.alloc(0),
            timer: null, closed: false, authenticating: false,
        };
        connections.add(connection);
        socket.setNoDelay(true);
        arm(connection);
        socket.on('data', (chunk) => onData(connection, chunk));
        socket.on('error', () => drop(connection, 'connection lost'));
        socket.on('close', () => drop(connection, 'connection closed'));
    }

    return {
        // listen(port, address) : Promise that resolves when the broker accepts connections.
        listen(port, address) {
            return new Promise((resolve, reject) => {
                server = net.createServer(onSocket);
                server.once('error', reject);
                server.listen(port, address, () => {
                    server.removeListener('error', reject);
                    server.on('error', (e) => log('broker error: ' + e.message));
                    resolve(server.address());
                });
            });
        },
        close() {
            for (const connection of Array.from(connections)) drop(connection, '');
            if (server) server.close();
        },
        connected(user) { return byUser.has(user); },
        addressOf(user) {
            const connection = byUser.get(user);
            return connection ? connection.address : '';
        },
        disconnect(user, reason) {
            const connection = byUser.get(user);
            if (connection) drop(connection, reason || 'closed by the service');
        },
        // publish(user, topic, payload) : sends a message to the device, if it is
        // connected and subscribed to the topic. Returns true when it was written.
        publish(user, topic, payload) {
            const connection = byUser.get(user);
            if (!connection || !connection.filters.some((filter) => topicMatches(filter, topic))) return false;
            const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
            return write(connection, publishPacket(topic, data));
        },
    };
}

module.exports = { createBroker, topicMatches, validTopicFilter, validTopicName, PACKET_LIMIT };
