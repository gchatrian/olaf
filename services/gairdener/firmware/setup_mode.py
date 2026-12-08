"""
setup_mode.py - the setup network of a Gairdener device and its page.

serve(name, message, idle) opens the open Wi-Fi network called name, on which
the device has the address 192.168.4.1, and serves one page over HTTP on port
80: Wi-Fi network, Wi-Fi password, pairing code and, under "Advanced", the
address and the port of the computer. It also answers every DNS question with
its own address, which is what makes a phone show the page by itself after
joining the network. When a complete form arrives it answers with a page that
says what happens next, closes the network and returns what was typed.

The network has no password and the page is not encrypted: what is typed can
be read by anybody within radio range while the setup lasts.

main.py loads this file only when the device enters setup mode.
"""

import network
import socket
import time

ADDRESS = "192.168.4.1"
ADDRESS_BYTES = b"\xc0\xa8\x04\x01"
HTTP_PORT = 80
DNS_PORT = 53
MAX_NETWORKS = 15           # networks listed on the page
MAX_HEADER = 2048           # bytes of an HTTP request before its body
MAX_BODY = 1024

MISSING = "Type the Wi-Fi network and the pairing code."
BAD_PORT = "The port must be a number from 1 to 65535."

HEAD = (b'<!DOCTYPE html><html><head><meta charset="utf-8">'
        b'<meta name="viewport" content="width=device-width,initial-scale=1">'
        b'<title>Gairdener setup</title><style>'
        b'body{font-family:sans-serif;max-width:26em;margin:1em auto;padding:0 1em}'
        b'label{display:block;margin-top:1em}'
        b'input,select,button{width:100%;padding:.6em;margin-top:.3em;box-sizing:border-box;font-size:1em}'
        b'button{margin-top:1.5em}.e{color:#b00020;font-weight:bold}.s{color:#555;font-size:.9em}'
        b'</style></head><body><h1>Gairdener setup</h1>')
FORM_1 = (b'<form method="post" action="/"><label>Wi-Fi network<select name="net">'
          b'<option value="">(not in this list: type it below)</option>')
FORM_2 = (b'</select></label>'
          b'<label>Name of the network, if it is not in the list'
          b'<input name="ssid" maxlength="32" autocomplete="off"></label>'
          b'<label>Wi-Fi password<input name="pw" type="password" maxlength="64"></label>'
          b'<label>Pairing code<input name="code" maxlength="12" required autocomplete="off"></label>'
          b'<details><summary>Advanced</summary>'
          b'<label>Address of the computer (empty = find it)'
          b'<input name="host" maxlength="64" autocomplete="off"></label>'
          b'<label>Port<input name="port" value="1883" maxlength="5"></label></details>'
          b'<button>Connect</button></form>'
          b'<p class="s">This network has no password and this page is not encrypted: '
          b'what you type can be read by anybody within radio range during the setup.</p>'
          b'</body></html>')


def esc(text):
    """Text made safe for an HTML page."""
    return (text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


def unquote(text):
    """Decodes the value of a form field (application/x-www-form-urlencoded)."""
    text = text.replace("+", " ")
    if "%" not in text:
        return text
    out = bytearray()
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "%" and i + 2 < n + 1:
            try:
                out.append(int(text[i + 1:i + 3], 16))
                i += 3
                continue
            except ValueError:
                pass
        out.extend(ch.encode())
        i += 1
    try:
        return bytes(out).decode()
    except Exception:
        return ""


def parse_form(body):
    fields = {}
    for pair in body.split("&"):
        if "=" in pair:
            key, value = pair.split("=", 1)
            fields[unquote(key)] = unquote(value)
    return fields


def scan():
    """
    Names of the Wi-Fi networks in range, strongest first, each once. Only the
    station interface can scan: it is turned on for the scan and off again, so
    that the setup network is the only thing the radio does afterwards.
    """
    found = {}
    sta = None
    try:
        sta = network.WLAN(network.STA_IF)
        sta.active(True)
        for item in sta.scan():
            try:
                name = item[0].decode()
            except Exception:
                continue
            if name and (name not in found or item[3] > found[name]):
                found[name] = item[3]
    except Exception as e:
        print("[setup] the scan failed:", repr(e))
    try:
        if sta is not None:
            sta.active(False)
    except Exception:
        pass
    names = sorted(found, key=lambda name: -found[name])
    return names[:MAX_NETWORKS]


def page(networks, message):
    """The setup page, as a list of byte strings."""
    parts = [HEAD]
    if message:
        parts.append(b'<p class="e">' + esc(message).encode() + b'</p>')
    parts.append(FORM_1)
    for name in networks:
        safe = esc(name).encode()
        parts.append(b'<option value="' + safe + b'">' + safe + b'</option>')
    parts.append(FORM_2)
    return parts


def next_page(name, ssid):
    """The page shown after the form: what the device does now."""
    return [HEAD,
            b'<p>The device now leaves this network, joins <b>' + esc(ssid).encode() +
            b'</b> and looks for the computer. This takes up to two minutes.</p>'
            b'<p>When the light of the device gives a short flash every few seconds, '
            b'the device is set up.</p>'
            b'<p>If the network <b>' + esc(name).encode() + b'</b> comes back, the setup did '
            b'not succeed: join it again and open http://' + ADDRESS.encode() +
            b' to read why.</p></body></html>']


def dns_answer(query):
    """
    The answer to a DNS question: every name is at ADDRESS. Questions for
    anything but an IPv4 address get an empty answer.
    """
    if len(query) < 17 or query[2] & 0x80:      # too short, or itself an answer
        return None
    end = 12
    while end < len(query) and query[end] != 0:
        end += query[end] + 1
    end += 5                                    # closing zero, type, class
    if end > len(query):
        return None
    question = query[12:end]
    wants_address = question[-4:-2] == b"\x00\x01"
    head = (query[:2] + b"\x81\x80\x00\x01" + (b"\x00\x01" if wants_address else b"\x00\x00")
            + b"\x00\x00\x00\x00")
    if not wants_address:
        return head + question
    return (head + question + b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04"
            + ADDRESS_BYTES)


def _dns_step(sock):
    try:
        query, sender = sock.recvfrom(256)
    except OSError:
        return                                  # no question waiting
    answer = dns_answer(query)
    if answer is not None:
        try:
            sock.sendto(answer, sender)
        except OSError:
            pass


def _read_request(conn):
    """Returns (method, path, body) of an HTTP request, or None."""
    conn.settimeout(3)
    data = b""
    while b"\r\n\r\n" not in data:
        if len(data) > MAX_HEADER:
            return None
        chunk = conn.recv(512)
        if not chunk:
            return None
        data += chunk
    head, body = data.split(b"\r\n\r\n", 1)
    try:
        lines = head.decode().split("\r\n")
    except Exception:
        return None
    first = lines[0].split(" ")
    if len(first) < 2:
        return None
    length = 0
    for line in lines[1:]:
        if line.lower().startswith("content-length:"):
            try:
                length = int(line.split(":", 1)[1].strip())
            except ValueError:
                return None
    if length > MAX_BODY:
        return None
    while len(body) < length:
        chunk = conn.recv(512)
        if not chunk:
            break
        body += chunk
    try:
        return first[0], first[1], body.decode()
    except Exception:
        return None


def _send(conn, status, parts, extra=""):
    size = 0
    for part in parts:
        size += len(part)
    conn.sendall(("HTTP/1.0 " + status + "\r\nContent-Type: text/html; charset=utf-8\r\n"
                  "Content-Length: " + str(size) + "\r\nCache-Control: no-store\r\n"
                  "Connection: close\r\n" + extra + "\r\n").encode())
    for part in parts:
        conn.sendall(part)


def _handle(conn, name, networks, message):
    """Answers one request. Returns the typed values when a complete form arrived."""
    request = _read_request(conn)
    if request is None:
        return None
    method, path, body = request
    if method == "POST":
        fields = parse_form(body)
        ssid = fields.get("ssid", "").strip() or fields.get("net", "")
        password = fields.get("pw", "")
        code = fields.get("code", "").strip()
        host = fields.get("host", "").strip()
        port = fields.get("port", "").strip() or "1883"
        problem = ""
        if (not ssid or not code or len(ssid.encode()) > 32 or len(password) > 64
                or len(code) > 20 or len(host) > 64):
            problem = MISSING
        elif not port.isdigit() or not 0 < int(port) < 65536:
            problem = BAD_PORT
        if problem:
            _send(conn, "200 OK", page(networks, problem))
            return None
        _send(conn, "200 OK", next_page(name, ssid))
        return {"ssid": ssid, "password": password, "code": code, "host": host, "port": int(port)}
    if method == "GET" and (path == "/" or path.startswith("/?")):
        _send(conn, "200 OK", page(networks, message))
    else:
        # Phones and computers ask for their own test pages after joining: the
        # redirection is what makes them open the setup page.
        _send(conn, "302 Found", [], "Location: http://" + ADDRESS + "/\r\n")
    return None


def serve(name, message, idle):
    """
    Opens the setup network and serves the page until a complete form arrives.
    message is shown at the top of the page (the reason of an earlier failure).
    idle() is called several times per second. Returns a dict: ssid, password,
    code, host, port. The network is closed before returning.
    """
    networks = scan()
    ap = network.WLAN(network.AP_IF)
    ap.config(ssid=name, security=0)            # 0: open, no password
    ap.active(True)
    http = None
    dns = None
    try:
        http = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        http.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        http.bind(("0.0.0.0", HTTP_PORT))
        http.listen(2)
        http.settimeout(0.1)
        try:
            dns = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            dns.bind(("0.0.0.0", DNS_PORT))
            dns.setblocking(False)
        except Exception as e:
            # Without it the page is still there for whoever types the address.
            print("[setup] no DNS answers:", repr(e))
            dns = None
        print("[setup] network \"{}\" open, page at http://{}".format(name, ADDRESS))
        while True:
            idle()
            if dns is not None:
                _dns_step(dns)
            try:
                conn, _ = http.accept()
            except OSError:
                continue                        # nobody within this tenth of a second
            form = None
            try:
                form = _handle(conn, name, networks, message)
            except Exception as e:
                print("[setup] request not answered:", repr(e))
            finally:
                try:
                    conn.close()
                except Exception:
                    pass
            if form is not None:
                for _ in range(15):             # time for the answer to reach the browser
                    idle()
                    time.sleep_ms(100)
                return form
    finally:
        for sock in (http, dns):
            if sock is not None:
                try:
                    sock.close()
                except Exception:
                    pass
        ap.active(False)
        print("[setup] network closed")
