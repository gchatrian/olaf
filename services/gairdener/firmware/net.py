"""
net.py - Wi-Fi, MQTT, discovery and pairing for the Gairdener device firmware.

  wifi_connect(ssid, password, timeout_s=15, wait=None) -> bool
  wifi_status() -> dict
  wifi_disconnect()
  discover(port, tries=1) -> (address, port), or None
  pair(host, port, code, hello, timeout_s=5, wait_s=15) -> (status, answer)
  mqtt_connect(host, port, name, password, timeout_s=5) -> client, or None
  mqtt_publish(client, topic, payload) -> bool
  mqtt_subscribe(client, topic, callback) -> bool
  mqtt_ping(client, timeout_s=5) -> bool
  mqtt_disconnect(client)

The MQTT client is umqtt.simple of micropython-lib. A device logs in with its
name as client identifier and user name, and its own password.
"""

import json
import network
import socket
import time

try:
    from umqtt.simple import MQTTClient
except ImportError:
    MQTTClient = None

# Seconds without any packet after which the broker ends the session. The main
# loop sends a ping every 30 seconds, well inside this limit.
KEEPALIVE_S = 60

DISCOVERY_QUESTION = b"GAIRDENER?"
DISCOVERY_ANSWER = b"GAIRDENER "
PAIR_USER = b"$pair"
PAIR_HELLO = b"$pair/hello"
PAIR_REPLY = b"$pair/reply"


# ---------------------------------------------------------------------------
# Wi-Fi
# ---------------------------------------------------------------------------
_wlan = None
_ssid = ""


def wifi_connect(ssid, password, timeout_s=15, wait=None):
    """
    Joins a network and waits up to timeout_s for an address. An empty password
    joins an open network. wait(ms) replaces time.sleep_ms between two checks,
    so that the caller can keep a watchdog fed. Returns True when connected.
    """
    global _wlan, _ssid
    if wait is None:
        wait = time.sleep_ms
    _wlan = network.WLAN(network.STA_IF)
    _wlan.active(True)

    _ssid = ssid
    if _wlan.isconnected():
        return True

    print("[wifi] connecting to", ssid)
    if password:
        _wlan.connect(ssid, password)
    else:
        _wlan.connect(ssid)

    t0 = time.ticks_ms()
    while not _wlan.isconnected():
        if time.ticks_diff(time.ticks_ms(), t0) > timeout_s * 1000:
            print("[wifi] no connection after", timeout_s, "seconds")
            return False
        wait(200)

    info = _wlan.ifconfig()
    print("[wifi] connected, address {}, signal {} dBm".format(info[0], _wlan.status("rssi")))
    return True


def wifi_status():
    """Returns {"connected": False}, or the address, the signal and the network name."""
    if _wlan is None or not _wlan.isconnected():
        return {"connected": False}
    info = _wlan.ifconfig()
    return {
        "connected": True,
        "ip": info[0],
        "subnet": info[1],
        "gateway": info[2],
        "dns": info[3],
        "rssi": _wlan.status("rssi"),
        "ssid": _ssid,
    }


def wifi_disconnect():
    """Leaves the network and turns the radio off."""
    global _wlan
    if _wlan is not None:
        try:
            _wlan.disconnect()
        except Exception:
            pass
        _wlan.active(False)
        _wlan = None


# ---------------------------------------------------------------------------
# Discovery: finding the computer that runs the service
# ---------------------------------------------------------------------------
def _discovery_port(data):
    """The port named in a discovery answer, or None when the datagram is not one."""
    if not data.startswith(DISCOVERY_ANSWER):
        return None
    try:
        answer = json.loads(data[len(DISCOVERY_ANSWER):].decode())
        port = answer["port"]
    except Exception:
        return None
    if isinstance(port, int) and not isinstance(port, bool) and 0 < port < 65536:
        return port
    return None


def discover(port, tries=1):
    """
    Asks the local network where the service is: sends the question to the
    broadcast address, on the UDP port with the number of the broker port, and
    listens for one second; tries times. Returns (address, port) from the first
    valid answer, or None. Wi-Fi must be connected.
    """
    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        except Exception:
            pass                        # not every build has or needs the option
        for _ in range(tries):
            sock.sendto(DISCOVERY_QUESTION, ("255.255.255.255", port))
            t0 = time.ticks_ms()
            while True:
                left = 1000 - time.ticks_diff(time.ticks_ms(), t0)
                if left <= 0:
                    break
                sock.settimeout(left / 1000)
                try:
                    data, sender = sock.recvfrom(128)
                except OSError:
                    break               # nothing within this second
                found = _discovery_port(data)
                if found is not None:
                    return sender[0], found
    except Exception as e:
        print("[discovery] failed:", repr(e))
    finally:
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass
    return None


# ---------------------------------------------------------------------------
# MQTT
# ---------------------------------------------------------------------------
def _bytes(value):
    return value.encode() if isinstance(value, str) else value


def _close_socket(client):
    try:
        if client.sock is not None:
            client.sock.close()
    except Exception:
        pass


def _open(client, timeout_s):
    try:
        client.connect(True, timeout_s)
    except TypeError:
        # An earlier umqtt.simple: its connect() takes no time limit.
        client.connect()


def mqtt_connect(host, port, name, password, timeout_s=5):
    """
    Opens a session with the broker as the device called name. Wi-Fi must be
    connected. timeout_s limits the time spent on the TCP connection and on the
    answer of the broker. Returns the client, or None.
    """
    if MQTTClient is None:
        print("[mqtt] the umqtt.simple library is not installed")
        return None

    client = None
    try:
        client = MQTTClient(
            client_id=_bytes(name),
            server=host,
            port=port,
            user=_bytes(name),
            password=_bytes(password),
            keepalive=KEEPALIVE_S,
        )
        _open(client, timeout_s)
        print("[mqtt] connected to {}:{} as {}".format(host, port, name))
        return client
    except Exception as e:
        # The number 4 or 5 is the answer of a broker that refuses the login.
        print("[mqtt] connection failed:", repr(e))
        if client is not None:
            _close_socket(client)
        return None


def mqtt_publish(client, topic, payload, retain=False, qos=0):
    """Publishes one message. Returns True when it was handed to the connection."""
    if client is None:
        return False
    try:
        client.publish(_bytes(topic), _bytes(payload), retain=retain, qos=qos)
        return True
    except Exception as e:
        print("[mqtt] publish failed:", repr(e))
        return False


def mqtt_subscribe(client, topic, callback):
    """Subscribes to a topic. callback(topic, payload) receives the messages as bytes."""
    if client is None:
        return False
    try:
        client.set_callback(callback)
        client.subscribe(_bytes(topic))
        return True
    except Exception as e:
        print("[mqtt] subscription failed:", repr(e))
        return False


def mqtt_ping(client, timeout_s=5):
    """
    Checks that the broker still answers: sends a ping and waits up to
    timeout_s for any packet. Returns False when nothing comes back.

    A connection can die without either side being told, for example when the
    router restarts: reading from such a connection never fails, it only stays
    silent. Waiting for the answer to a ping is what reveals it.
    """
    if client is None:
        return False
    try:
        client.sock.settimeout(timeout_s)
        client.ping()
        client.wait_msg()
        return True
    except Exception as e:
        print("[mqtt] no answer to the ping:", repr(e))
        return False
    finally:
        try:
            client.sock.setblocking(True)
        except Exception:
            pass


def mqtt_disconnect(client):
    """Ends the session. The socket is closed even when the goodbye cannot be sent."""
    if client is None:
        return
    try:
        client.disconnect()
    except Exception:
        _close_socket(client)


# ---------------------------------------------------------------------------
# Pairing: exchanging a pairing code for a device name and its password
# ---------------------------------------------------------------------------
def pair(host, port, code, hello, timeout_s=5, wait_s=15):
    """
    Logs in to the broker with the user name "$pair" and the pairing code,
    sends hello (a dict: hardware id, firmware version, model) and waits up to
    wait_s seconds for the answer. Returns (status, answer):

      ("ok", dict)          the answer of the service
      ("unreachable", None) no broker at that address
      ("refused", None)     the broker did not accept the code
      ("failed", None)      anything else
    """
    if MQTTClient is None:
        print("[pair] the umqtt.simple library is not installed")
        return "failed", None

    box = []

    def on_reply(topic, payload):
        if topic == PAIR_REPLY:
            box.append(payload)

    client = None
    status = "unreachable"
    try:
        client = MQTTClient(
            client_id=b"gairdener-setup",
            server=host,
            port=port,
            user=PAIR_USER,
            password=_bytes(code),
            keepalive=KEEPALIVE_S,
        )
        _open(client, timeout_s)
        status = "failed"               # from here on the broker is there
        client.set_callback(on_reply)
        client.subscribe(PAIR_REPLY)
        client.publish(PAIR_HELLO, _bytes(json.dumps(hello)))
        t0 = time.ticks_ms()
        while not box and time.ticks_diff(time.ticks_ms(), t0) < wait_s * 1000:
            client.sock.settimeout(1)
            try:
                client.wait_msg()
            except OSError as e:
                if e.args and e.args[0] == -1:
                    raise               # the broker closed the session
        if box:
            answer = json.loads(box[0].decode())
            if isinstance(answer, dict):
                return "ok", answer
        return "failed", None
    except OSError as e:
        print("[pair] failed:", repr(e))
        return status, None
    except Exception as e:
        # umqtt raises MQTTException with the answer of the broker: 4 and 5 are
        # "wrong user name or password" and "not authorized".
        print("[pair] failed:", repr(e))
        if status == "unreachable" and e.args and e.args[0] in (4, 5):
            return "refused", None
        return "failed", None
    finally:
        if client is not None:
            mqtt_disconnect(client)
