"""
main.py - Gairdener device firmware for the Raspberry Pi Pico 2 W (MicroPython).

The device reads soil moisture sensors and its own battery and panel voltages,
switches a latching (bistable) 9 V solenoid valve, and talks to the Gairdener
service of Olaf over MQTT.

Files on the Pico: main.py, net.py, setup_mode.py, ads1115.py. The firmware
keeps what it needs in config.json: the Wi-Fi network, the name and the password
of the device (written by the setup page after the pairing) and the values the
service can change. settings.py, made from settings_template.py, is optional: it
sets the device up by hand and changes the pins and the timings.

Wiring (defaults; every pin can be changed in settings.py):
  GP15  high-side switch of the boost converter (HIGH = on)
  GP14  H-bridge input IA: opening pulse
  GP13  H-bridge input IB: closing pulse
  GP26  ADC0: output of soil sensor 1
  GP27  ADC1: output of soil sensor 2
  GP6   I2C1 SDA: ADS1115 (A0 = battery, A1 = panel, each through a 2:1 divider)
  GP7   I2C1 SCL

Firing sequence of the valve, the same for opening and closing:
  1. GP15 HIGH            the boost converter starts and charges the capacitor
  2. wait PRECHARGE_MS
  3. GP14 or GP13 HIGH    the H-bridge drives the coil
  4. wait PULSE_MS
  5. GP14 or GP13 LOW
  6. wait SETTLE_MS
  7. GP15 LOW             the boost converter is off again

MQTT topics (D = name of the device):
  D/sensors/all           readings, every publish interval        sent
  D/sensors/valve         every change of the valve               sent
  D/status/hello          after every connection, settings in use sent
  D/status/ack            answer to "water" and "config"          sent
  D/control/valve         "open" or "close"                       received
  D/control/water         {"id": "...", "seconds": N}             received
  D/control/measure_now   read and publish now                    received
  D/control/config        values kept in config.json              received

Light on the board: fast blink = the first 5 seconds after power-on, and setup
mode; slow blink = joining the network, looking for the computer, pairing; a
short flash every 3 seconds = working and connected; steady = the valve is
being switched.

Setup mode starts by itself on a device that is not set up. On any other
device: power the device first; then, in the first 5 seconds, while its light
blinks fast, hold BOOTSEL for 3 seconds. BOOTSEL must not be held while the
power is plugged in: a Pico powered with BOOTSEL held starts as a USB drive and
does not run the firmware.

docs/gairdener-firmware.md describes the installation, the setup, the bench
menu and the protocol; docs/gairdener-hardware.md describes the circuit.
"""

from machine import Pin, ADC
import machine
import time
import json
import os
import gc

try:
    import rp2
except ImportError:
    rp2 = None

FW_VERSION = "2.0.0"
MODEL = "pico2w"
CAPABILITIES = ["water", "config"]

# ----------------------------------------------------------------------
# Settings (settings.py, optional)
# ----------------------------------------------------------------------
_settings_error = ""
try:
    import settings as _settings
except ImportError:
    _settings = None
except Exception as _e:
    # A settings.py that cannot be loaded stops nothing here: every value keeps
    # its default and the start reports the error instead of working.
    _settings = None
    _settings_error = repr(_e)


def _setting(name, default):
    return getattr(_settings, name, default)


AUTOSTART = _setting("AUTOSTART", True)
CLOSE_AT_BOOT = _setting("CLOSE_AT_BOOT", True)
MAX_OPEN_S = _setting("MAX_OPEN_S", 600)
USE_WATCHDOG = _setting("USE_WATCHDOG", False)

PIN_BOOST_EN = _setting("PIN_BOOST_EN", 15)
PIN_OPEN = _setting("PIN_OPEN", 14)
PIN_CLOSE = _setting("PIN_CLOSE", 13)
PRECHARGE_MS = _setting("PRECHARGE_MS", 10000)
PULSE_MS = _setting("PULSE_MS", 120)
SETTLE_MS = _setting("SETTLE_MS", 50)

SOIL_PINS = tuple(_setting("SOIL_PINS", (26, 27)))
SOIL_NAMES = tuple(_setting("SOIL_NAMES", ("soil1", "soil2")))
SOIL_SAMPLES = _setting("SOIL_SAMPLES", 8)
SOIL_INTER_MS = _setting("SOIL_INTER_MS", 2)

ENERGY_MONITOR = _setting("ENERGY_MONITOR", True)
I2C_ID = _setting("I2C_ID", 1)
I2C_SDA = _setting("I2C_SDA", 6)
I2C_SCL = _setting("I2C_SCL", 7)
ADS1115_ADDRESS = _setting("ADS1115_ADDRESS", 0x48)
DIVIDER_RATIO = _setting("DIVIDER_RATIO", 2.0)

# ----------------------------------------------------------------------
# Values fixed in the firmware
# ----------------------------------------------------------------------
LOOP_MS = 200                       # pause of the main loop
WAIT_SLICE_MS = 100                 # longest single sleep of a wait
PING_EVERY_S = 30                   # a ping, with its answer awaited, this often
PING_TIMEOUT_S = 5
BACKOFF_S = (5, 15, 30, 60, 120)    # pauses between failed connection attempts
# Time limit of each network step of a connection. With the watchdog it must
# stay well below the watchdog time, because nothing feeds it meanwhile.
CONNECT_TIMEOUT_S = 3 if USE_WATCHDOG else 5
# No connection attempt starts when the valve has to be closed within this
# time: an attempt can keep the program busy for about this long.
CONNECT_GUARD_MS = 30000
# A session that lasted less than this counts as a failed attempt when it ends.
SESSION_STABLE_MS = 30000
WATCHDOG_MS = 8000                  # the first Pico allows at most 8388 ms, the Pico 2 more
INBOX_MAX = 8                       # commands waiting to be handled
COMMAND_MAX_BYTES = 1024            # longest JSON command accepted

BOOT_WINDOW_MS = 5000               # after power-on: the time in which BOOTSEL is watched
BOOTSEL_HOLD_MS = 3000              # BOOTSEL held this long starts setup mode
SETUP_WIFI_TIMEOUT_S = 30           # setup: time given to join the Wi-Fi network
DISCOVERY_EVERY_S = 10              # pause between two questions once the first three got no answer
REDISCOVER_AFTER_S = 120            # no connection for this long: the computer is looked for again
FLASH_EVERY_MS = 3000               # connected: one short flash of the light this often
FLASH_MS = 30

FAILSAFE_CHECK_EVERY_S = 3600       # without contact: one evaluation per hour
FAILSAFE_MIN_INTERVAL_S = 24 * 3600   # at most one watering per day

PUBLISH_MIN_S = 10
PUBLISH_MAX_S = 86400
SOIL_DRY_DEFAULT = 50000            # typical raw value in dry air
SOIL_WET_DEFAULT = 20000            # typical raw value in water
CALIBRATION_MIN_RANGE = 3000        # smallest dry-wet distance a calibration may save

HELLO_MAX = 3500                    # bytes; the broker takes packets of up to 4 KB
CONFIG_FILE = "config.json"
CONFIG_TMP = "config.tmp"

# What the setup page shows when a setup did not succeed.
MSG_WIFI = "Could not join the Wi-Fi network: check its name and password."
MSG_NOT_FOUND = "The computer was not found on this network."
MSG_CODE = "The pairing code was not accepted: it may have expired. Ask for a new one."
MSG_PAIRING = "The pairing did not complete: try again."

LOWER = "abcdefghijklmnopqrstuvwxyz"
DIGITS = "0123456789"
RESERVED_NAMES = ("uptime", "vbat", "vpanel", "rssi", "valve", "fw", "ip")

# ----------------------------------------------------------------------
# Time
# ----------------------------------------------------------------------
_tick_last = time.ticks_ms()
_clock_ms = 0


def now_ms():
    """
    Milliseconds since the start. time.ticks_ms() starts again from zero every
    12 days and its differences are valid for 6 days only; this value adds up
    the short differences and never wraps, so it can measure an uptime or a day
    without contact.
    """
    global _tick_last, _clock_ms
    t = time.ticks_ms()
    _clock_ms += time.ticks_diff(t, _tick_last)
    _tick_last = t
    return _clock_ms


def log(msg):
    print("[{:>9d} ms] {}".format(now_ms(), msg))


_wdt = None


def start_watchdog():
    """Starts the hardware watchdog. Once started it cannot be stopped."""
    global _wdt
    if _wdt is None:
        _wdt = machine.WDT(timeout=WATCHDOG_MS)


def feed():
    if _wdt is not None:
        _wdt.feed()


def idle():
    """What every wait does between two short sleeps."""
    feed()
    led_update()
    boot_poll()


def wait_ms(ms):
    """Every wait of the firmware goes through here: the watchdog is fed, the light kept."""
    idle()
    while ms > 0:
        step = ms if ms < WAIT_SLICE_MS else WAIT_SLICE_MS
        time.sleep_ms(step)
        ms -= step
        idle()


# ----------------------------------------------------------------------
# Pins
# ----------------------------------------------------------------------
boost_en = Pin(PIN_BOOST_EN, Pin.OUT, value=0)
p_open = Pin(PIN_OPEN, Pin.OUT, value=0)
p_close = Pin(PIN_CLOSE, Pin.OUT, value=0)

# The soil sensors are powered all the time from 3V3; only their outputs are read.
soil_adc = tuple(ADC(p) for p in SOIL_PINS)

try:
    led = Pin("LED", Pin.OUT, value=0)
except Exception:
    led = None

LED_OFF = 0
LED_ON = 1
LED_FAST = 2            # 5 changes per second
LED_SLOW = 3            # 1 change per second

_led_mode = LED_OFF     # what the current activity shows
_led_level = 0
_firing = False         # a valve sequence is running
_boot_window = False    # the first seconds after power-on


def led_write(level):
    global _led_level
    if led is not None and level != _led_level:
        _led_level = level
        led.value(level)


def led_update():
    """Sets the light for this moment: start window, valve sequence, or the current activity."""
    if _boot_window:
        mode = LED_FAST
    elif _firing:
        mode = LED_ON
    else:
        mode = _led_mode
    if mode == LED_FAST:
        led_write((time.ticks_ms() // 100) & 1)
    elif mode == LED_SLOW:
        led_write((time.ticks_ms() // 500) & 1)
    else:
        led_write(mode)


def led_mode(mode):
    global _led_mode
    _led_mode = mode
    led_update()


def safe_shutdown():
    """Everything off: the two inputs of the H-bridge first, then the boost converter."""
    p_open.value(0)
    p_close.value(0)
    time.sleep_ms(20)
    boost_en.value(0)
    led_write(0)


# ----------------------------------------------------------------------
# Start window: the BOOTSEL button
# ----------------------------------------------------------------------
_bootsel_since = None   # now_ms() from which the button has been held
_setup_wanted = False


def bootsel_pressed():
    try:
        return rp2 is not None and rp2.bootsel_button() == 1
    except Exception:
        return False


def boot_poll():
    """
    During the first 5 seconds after power-on: BOOTSEL held for 3 seconds asks
    for setup mode. The window stays open while the button is down. The button
    is read only once the firmware runs: held while the power is plugged in, it
    makes the Pico start as a USB drive instead.
    """
    global _boot_window, _bootsel_since, _setup_wanted
    if not _boot_window:
        return
    now = now_ms()
    if bootsel_pressed():
        if _bootsel_since is None:
            _bootsel_since = now
        elif now - _bootsel_since >= BOOTSEL_HOLD_MS:
            _setup_wanted = True
    else:
        _bootsel_since = None
    if _setup_wanted or (now >= BOOT_WINDOW_MS and _bootsel_since is None):
        _boot_window = False
        led_update()


# ----------------------------------------------------------------------
# Configuration (config.json)
# ----------------------------------------------------------------------
def default_config():
    soil = {}
    for name in SOIL_NAMES:
        soil[name] = [SOIL_DRY_DEFAULT, SOIL_WET_DEFAULT]
    return {
        "publish_s": 300,
        "soil": soil,
        "failsafe": {
            # On from the first start, when there is a soil sensor to decide.
            # The service changes the rule or turns it off (command "config").
            "enabled": len(SOIL_NAMES) > 0,
            "after_h": 24,
            "sensor": SOIL_NAMES[0] if SOIL_NAMES else "",
            "below_pct": 30,
            "dose_s": 45 if MAX_OPEN_S >= 45 else MAX_OPEN_S,
            "min_vbat_mv": 3300,
        },
    }


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _int_in(value, low, high):
    return _is_int(value) and low <= value <= high


def _text(value, shortest, longest):
    return isinstance(value, str) and shortest <= len(value) <= longest


def _valid_name(name, others, longest, shortest):
    if not isinstance(name, str) or not shortest <= len(name) <= longest:
        return False
    if name[0] not in LOWER:
        return False
    for ch in name[1:]:
        if ch not in LOWER and ch not in DIGITS and ch not in others:
            return False
    return True


def _valid_pair(value):
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and _int_in(value[0], 0, 65535) and _int_in(value[1], 0, 65535)
            and value[0] != value[1])


def merged_config(base, data):
    """
    Returns (config, None): a copy of base with the values of data applied, or
    (None, name of the wrong value). Nothing is applied when one value is wrong.
    Keys that this version does not know are ignored.
    """
    new = {"publish_s": base["publish_s"], "soil": {}, "failsafe": dict(base["failsafe"])}
    for name in base["soil"]:
        new["soil"][name] = list(base["soil"][name])

    if "publish_s" in data:
        if not _int_in(data["publish_s"], PUBLISH_MIN_S, PUBLISH_MAX_S):
            return None, "publish_s"
        new["publish_s"] = data["publish_s"]

    if "soil" in data:
        soil = data["soil"]
        if not isinstance(soil, dict):
            return None, "soil"
        for name in soil:
            if name not in new["soil"] or not _valid_pair(soil[name]):
                return None, "soil " + str(name)
            new["soil"][name] = [soil[name][0], soil[name][1]]

    if "failsafe" in data:
        given = data["failsafe"]
        if not isinstance(given, dict):
            return None, "failsafe"
        for key in given:
            value = given[key]
            if key == "enabled":
                ok = isinstance(value, bool)
            elif key == "after_h":
                ok = _int_in(value, 1, 720)
            elif key == "sensor":
                ok = isinstance(value, str) and value in new["soil"]
            elif key == "below_pct":
                ok = _int_in(value, 0, 100)
            elif key == "dose_s":
                ok = _int_in(value, 1, MAX_OPEN_S)
            elif key == "min_vbat_mv":
                ok = _int_in(value, 0, 5000)
            else:
                continue
            if not ok:
                return None, "failsafe " + key
            new["failsafe"][key] = value
        if new["failsafe"]["enabled"] and new["failsafe"]["sensor"] not in new["soil"]:
            return None, "failsafe sensor"

    return new, None


def read_config_file():
    """The content of config.json as a dict; an empty dict when there is none that can be read."""
    try:
        with open(CONFIG_FILE) as f:
            data = json.load(f)
    except OSError:
        return {}                       # no file yet
    except ValueError:
        data = None
    if not isinstance(data, dict):
        log("config.json cannot be read: the default values are used")
        return {}
    return data


def runtime_config(data):
    """Defaults, with the valid values of config.json applied over them."""
    config = default_config()
    # One part at a time: a wrong value does not discard the others.
    parts = []
    if "publish_s" in data:
        parts.append({"publish_s": data["publish_s"]})
    if isinstance(data.get("soil"), dict):
        for name in data["soil"]:
            parts.append({"soil": {name: data["soil"][name]}})
    if "failsafe" in data:
        parts.append({"failsafe": data["failsafe"]})
    for part in parts:
        merged, wrong = merged_config(config, part)
        if merged is None:
            log("config.json: the value of \"{}\" is not valid and is ignored".format(wrong))
        else:
            config = merged
    return config


def setup_part(data):
    """
    The part of config.json that sets the device up: Wi-Fi network, computer,
    name and password of the device. None when it is missing or not complete.
    """
    wifi = data.get("wifi")
    server = data.get("server")
    if not isinstance(wifi, dict) or not isinstance(server, dict):
        return None
    part = {
        "wifi": {"ssid": wifi.get("ssid"), "password": wifi.get("password", "")},
        "server": {"host": server.get("host", ""), "port": server.get("port", 1883)},
        "device": data.get("device"),
        "password": data.get("password"),
    }
    if (_text(part["wifi"]["ssid"], 1, 32) and _text(part["wifi"]["password"], 0, 64)
            and _text(part["server"]["host"], 0, 64) and _int_in(part["server"]["port"], 1, 65535)
            and _valid_name(part["device"], "-", 24, 2) and _text(part["password"], 1, 64)):
        return part
    return None


def save_config(config):
    """
    Writes config.json: the values the service can change and, when the device
    was set up through the setup page, its setup. The file is written under
    another name and renamed, so that a power cut cannot leave half of it.
    Returns True when it is on the flash.
    """
    stored = dict(config)
    if _file_setup is not None:
        stored.update(_file_setup)
    try:
        with open(CONFIG_TMP, "w") as f:
            f.write(json.dumps(stored))
        try:
            os.rename(CONFIG_TMP, CONFIG_FILE)
        except OSError:
            os.remove(CONFIG_FILE)
            os.rename(CONFIG_TMP, CONFIG_FILE)
        return True
    except OSError as e:
        log("config.json could not be written: {}".format(repr(e)))
        return False


_stored = read_config_file()
_config = runtime_config(_stored)
_file_setup = setup_part(_stored)
_stored = None


# ----------------------------------------------------------------------
# Identity: who the device is and where it connects
# ----------------------------------------------------------------------
# config.json decides when it holds a complete setup; otherwise settings.py
# does, when its DEVICE_NAME is not empty; otherwise the device is not set up.
DEVICE_NAME = ""
TOPIC_SENSORS = TOPIC_VALVE = TOPIC_HELLO = TOPIC_ACK = CONTROL_PREFIX = TOPIC_CONTROL = ""
_identity = None


def current_identity():
    if _file_setup is not None:
        return {
            "source": "config.json",
            "device": _file_setup["device"],
            "password": _file_setup["password"],
            "ssid": _file_setup["wifi"]["ssid"],
            "wifi_password": _file_setup["wifi"]["password"],
            "host": _file_setup["server"]["host"],
            "port": _file_setup["server"]["port"],
        }
    if _settings is not None and _setting("DEVICE_NAME", ""):
        return {
            "source": "settings.py",
            "device": _setting("DEVICE_NAME", None),
            "password": _setting("PASSWORD", None),
            "ssid": _setting("WIFI_SSID", None),
            "wifi_password": _setting("WIFI_PASSWORD", ""),
            "host": _setting("BROKER", ""),
            "port": _setting("PORT", 1883),
        }
    return None


def use_identity():
    global _identity, DEVICE_NAME, TOPIC_SENSORS, TOPIC_VALVE, TOPIC_HELLO, TOPIC_ACK
    global CONTROL_PREFIX, TOPIC_CONTROL
    _identity = current_identity()
    DEVICE_NAME = str(_identity["device"]) if _identity is not None else ""
    TOPIC_SENSORS = DEVICE_NAME + "/sensors/all"
    TOPIC_VALVE = DEVICE_NAME + "/sensors/valve"
    TOPIC_HELLO = DEVICE_NAME + "/status/hello"
    TOPIC_ACK = DEVICE_NAME + "/status/ack"
    CONTROL_PREFIX = DEVICE_NAME + "/control/"
    TOPIC_CONTROL = CONTROL_PREFIX + "#"


use_identity()


def hardware_id():
    """The identifier of the board, in hexadecimal."""
    try:
        raw = machine.unique_id()
    except Exception:
        raw = b""
    text = "".join(["{:02x}".format(b) for b in raw])
    return text if len(text) >= 4 else "0000"


# ----------------------------------------------------------------------
# Valve
# ----------------------------------------------------------------------
_pulse_ms = PULSE_MS    # the bench menu can change it until the next restart

_valve = None           # None: position not known; 0: closed; 1: open
_open_at = 0            # now_ms() of the opening pulse
_close_at = None        # now_ms() at which the closing pulse is due
_open_by = None
_open_id = None


def fire(direction):
    """
    Runs the firing sequence; direction is "open" or "close". Returns the
    now_ms() of the pulse, or None when the sequence did not complete. Whatever
    happens, the pins are left low.
    """
    global _firing
    pin = p_open if direction == "open" else p_close
    other = p_close if direction == "open" else p_open
    other.value(0)                      # the two inputs are never high together

    log("valve: {} sequence, pre-charge {} ms, pulse {} ms".format(
        direction, PRECHARGE_MS, _pulse_ms))
    _firing = True
    led_update()

    fired = None
    done = False
    try:
        boost_en.value(1)               # 1. boost converter on
        wait_ms(PRECHARGE_MS)           # 2. the capacitor charges
        feed()
        fired = now_ms()
        pin.value(1)                    # 3. pulse on the coil
        time.sleep_ms(_pulse_ms)        # 4. nothing else runs during the pulse
        pin.value(0)                    # 5.
        time.sleep_ms(SETTLE_MS)        # 6.
        boost_en.value(0)               # 7. boost converter off
        done = True
    except Exception as e:
        log("valve: error during the {} sequence: {}".format(direction, repr(e)))
    finally:
        _firing = False
        if not done:
            safe_shutdown()
        led_update()
    return fired if done else None


def valve_open(by, seconds=None, command_id=None):
    """
    Opens the valve and plans its closing: after seconds, or after MAX_OPEN_S
    when no duration is given. Returns True when the valve was opened.
    """
    global _valve, _open_at, _close_at, _open_by, _open_id
    planned = MAX_OPEN_S if seconds is None or seconds > MAX_OPEN_S else seconds
    fired = fire("open")
    if fired is None:
        return False
    _valve = 1
    _open_at = fired
    _close_at = fired + planned * 1000
    _open_by = by
    _open_id = command_id
    valve_event(1, by, command_id, planned)
    return True


def valve_close(by):
    """Closes the valve, whatever its recorded position. Returns True when the pulse was given."""
    global _valve, _close_at, _open_by, _open_id
    was_open = _valve == 1
    fired = fire("close")
    if fired is None:
        return False
    seconds = (fired - _open_at + 500) // 1000 if was_open else None
    command_id = _open_id if was_open else None
    _valve = 0
    _close_at = None
    _open_by = None
    _open_id = None
    valve_event(0, by, command_id, seconds)
    return True


def close_due_in():
    """Milliseconds before the closing sequence has to start; None when no closing is planned."""
    if _valve != 1 or _close_at is None:
        return None
    # The sequence starts one pre-charge ahead, so that the pulse falls on the deadline.
    return _close_at - PRECHARGE_MS - now_ms()


def valve_tick():
    """Closes the valve when its time is up. Called on every pass of the main loop."""
    due = close_due_in()
    if due is not None and due <= LOOP_MS:
        if due > 0:
            wait_ms(due)
        valve_close("failsafe" if _open_by == "failsafe" else "timer")


def close_if_open():
    if _valve == 1:
        valve_close("local")


def self_test():
    """Raises each output for 200 ms, one at a time. The valve is not fired."""
    log("self-test of the outputs (the valve is not fired)")
    for pin, name in ((boost_en, PIN_BOOST_EN), (p_open, PIN_OPEN), (p_close, PIN_CLOSE)):
        log("  GP{} high".format(name))
        pin.value(1)
        time.sleep_ms(200)
        log("  GP{} low".format(name))
        pin.value(0)
        time.sleep_ms(200)
    log("self-test done")


# ----------------------------------------------------------------------
# Sensors
# ----------------------------------------------------------------------
def read_soil_raw(idx, samples=None):
    """Average of several readings of one sensor, 0-65535. A higher value means drier soil."""
    if samples is None:
        samples = SOIL_SAMPLES
    acc = 0
    for _ in range(samples):
        acc += soil_adc[idx].read_u16()
        time.sleep_ms(SOIL_INTER_MS)
    return acc // samples


def soil_pct(idx, raw):
    """Moisture 0-100 from a raw value, with the calibration of the sensor; -1 without one."""
    dry, wet = _config["soil"][SOIL_NAMES[idx]]
    if dry == wet:
        return -1
    pct = (dry - raw) * 100 // (dry - wet)
    if pct < 0:
        pct = 0
    elif pct > 100:
        pct = 100
    return pct


def read_energy():
    """
    Battery and panel voltages in millivolts, from the ADS1115. Returns
    (None, None) when the chip is not fitted or does not answer: the rest of
    the firmware works without it.
    """
    if not ENERGY_MONITOR:
        return None, None
    try:
        import ads1115
        i2c = machine.I2C(I2C_ID, sda=Pin(I2C_SDA), scl=Pin(I2C_SCL), freq=100_000)
        adc = ads1115.ADS1115(i2c, addr=ADS1115_ADDRESS)
        vbat = adc.read_channel(0) * DIVIDER_RATIO
        vpanel = adc.read_channel(1) * DIVIDER_RATIO
        return int(round(vbat)), int(round(vpanel))
    except Exception as e:
        log("energy monitor: no reading ({})".format(repr(e)))
        return None, None


def read_wifi():
    """Signal strength and address, or (None, None) when Wi-Fi is not connected."""
    if _net is None:
        return None, None
    try:
        status = _net.wifi_status()
        if not status.get("connected"):
            return None, None
        return status.get("rssi"), status.get("ip")
    except Exception:
        return None, None


def build_telemetry():
    """Reads every sensor and returns the JSON text for D/sensors/all."""
    data = {"fw": FW_VERSION, "uptime_s": now_ms() // 1000}
    for idx in range(len(SOIL_NAMES)):
        name = SOIL_NAMES[idx]
        raw = read_soil_raw(idx)
        data[name + "_raw"] = raw
        pct = soil_pct(idx, raw)
        if pct >= 0:
            data[name + "_pct"] = pct
    vbat, vpanel = read_energy()
    if vbat is not None and vpanel is not None:
        data["vbat_mV"] = vbat
        data["vpanel_mV"] = vpanel
    rssi, ip = read_wifi()
    if rssi is not None:
        data["rssi_dBm"] = rssi
    if ip is not None:
        data["ip"] = ip
    return json.dumps(data)


def show_soil(idx):
    raw = read_soil_raw(idx)
    name = SOIL_NAMES[idx]
    dry, wet = _config["soil"][name]
    log("{}: raw {:>5d}, moisture {:>3d} %   (dry {}, wet {})".format(
        name, raw, soil_pct(idx, raw), dry, wet))


def show_energy():
    if not ENERGY_MONITOR:
        return
    vbat, vpanel = read_energy()
    if vbat is not None:
        log("battery {} mV, panel {} mV".format(vbat, vpanel))


def calibrate_soil(idx):
    """Guided calibration of one sensor, in air and in water. The result goes to config.json."""
    global _config
    name = SOIL_NAMES[idx]
    log("calibration of {}".format(name))
    log("step 1 of 2: hold the sensor in the air, clean and dry.")
    try:
        input("Press Enter when ready (Ctrl-C to give up) ")
    except (KeyboardInterrupt, EOFError):
        log("calibration given up")
        return
    raw_dry = read_soil_raw(idx, 16)
    log("  dry value: {}".format(raw_dry))

    log("step 2 of 2: put the blade in water up to the line. Keep the electronics dry.")
    try:
        input("Press Enter when ready (Ctrl-C to give up) ")
    except (KeyboardInterrupt, EOFError):
        log("calibration given up")
        return
    raw_wet = read_soil_raw(idx, 16)
    log("  wet value: {}".format(raw_wet))

    span = raw_dry - raw_wet
    log("  distance between dry and wet: {}".format(span))
    if raw_wet > raw_dry:
        log("The wet value is above the dry value: check the sensor and its wiring. Nothing saved.")
        return
    if span < CALIBRATION_MIN_RANGE:
        log("The two values are too close (less than {}): check the output and ground wires. "
            "Nothing saved.".format(CALIBRATION_MIN_RANGE))
        return
    merged, wrong = merged_config(_config, {"soil": {name: [raw_dry, raw_wet]}})
    if merged is None:
        log("The values are not valid. Nothing saved.")
        return
    if save_config(merged):
        _config = merged
        log("{}: dry {}, wet {} saved to config.json and in use.".format(name, raw_dry, raw_wet))


# ----------------------------------------------------------------------
# Connection
# ----------------------------------------------------------------------
try:
    import net as _net
except ImportError as _e:
    _net = None
    print("[net] network functions are off:", _e)

_client = None
_inbox = []             # (topic, payload) received and not handled yet
_pending_event = None   # the last valve event that could not be sent
_last_contact = now_ms()    # the last time the server showed it was there
_last_ping = 0
_last_publish = None
_last_flash = 0
_session_at = 0         # now_ms() at which the current session started
_retry_at = 0           # now_ms() from which a new connection attempt may start
_retry_count = 0        # attempts that failed in a row

# Without an address of the computer in the setup, the device asks the network
# where the service is: at every start, and again after two minutes of failed
# connections. An address that was typed is never replaced.
_found = None           # (address, port) given by the discovery
_search_first = True    # the next search sends three questions instead of one
_asked_at = 0           # now_ms() of the last question
_not_found = False      # the last connection attempt ended because nobody answered
_failing_since = None   # now_ms() of the first failed connection to a found address


def note_contact():
    global _last_contact
    _last_contact = now_ms()


def offline_s():
    return (now_ms() - _last_contact) // 1000


def on_message(topic, payload):
    """Called by the MQTT client for every message: the message is only queued here."""
    note_contact()
    if len(_inbox) < INBOX_MAX:
        _inbox.append((topic, payload))


def schedule_retry():
    """Plans the next connection attempt: the pauses grow up to two minutes."""
    global _retry_at, _retry_count
    now = now_ms()
    if _not_found:
        # Nobody answered: the question is repeated every 10 seconds.
        _retry_at = _asked_at + DISCOVERY_EVERY_S * 1000
        log("the computer did not answer: the question is repeated every {} s".format(
            DISCOVERY_EVERY_S))
        return
    _retry_at = now + BACKOFF_S[min(_retry_count, len(BACKOFF_S) - 1)] * 1000
    _retry_count += 1
    if _found is not None and _failing_since is not None:
        # The attempt that looks for the computer again is not put off further.
        search_at = _failing_since + REDISCOVER_AFTER_S * 1000
        if now < search_at < _retry_at:
            _retry_at = search_at
    log("next connection attempt in {} s (no contact for {} s)".format(
        (_retry_at - now + 500) // 1000, offline_s()))


def hello_text(doses):
    """
    The "hello" of this connection. It carries the settings in use, in the
    shape of the "config" command, so that the service shows the rule the
    device really has. They are left out if the message would be too long.
    """
    hello = {"fw": FW_VERSION, "caps": CAPABILITIES, "max_open_s": MAX_OPEN_S,
             "failsafe_doses": doses,
             "config": {"publish_s": _config["publish_s"], "soil": _config["soil"],
                        "failsafe": _config["failsafe"]}}
    text = json.dumps(hello)
    if len(text) > HELLO_MAX:
        del hello["config"]
        text = json.dumps(hello)
    return text


def drop_link(reason):
    """Ends the current session. The main loop opens a new one."""
    global _client, _retry_at, _retry_count, _not_found
    if _client is None:
        return
    log("connection ended: {}".format(reason))
    _net.mqtt_disconnect(_client)
    _client = None
    _not_found = False
    if now_ms() - _session_at >= SESSION_STABLE_MS:
        _retry_at = 0                   # a session that worked: try again at once
        _retry_count = 0
    else:
        schedule_retry()                # a session that ended at once counts as a failed attempt


def send(topic, text):
    """Publishes on the current session. A failure ends the session."""
    if _client is None:
        return False
    if _net.mqtt_publish(_client, topic, text):
        return True
    drop_link("a message could not be sent")
    return False


def valve_event(state, by, command_id=None, seconds=None):
    """Reports a change of the valve. Without a connection the last event waits for the next one."""
    global _pending_event
    event = {"valve_state": state, "by": by}
    if command_id:
        event["id"] = command_id
    if seconds is not None:
        event["seconds"] = seconds
    text = json.dumps(event)
    if send(TOPIC_VALVE, text):
        _pending_event = None
        log("valve event sent: {}".format(text))
    else:
        _pending_event = text
        log("valve event kept for the next connection: {}".format(text))


def send_ack(command_id, ok, error=None):
    answer = {"id": command_id, "ok": ok}
    if error:
        answer["error"] = error
    send(TOPIC_ACK, json.dumps(answer))


def server_address():
    """(address, port) of the broker, or None when it has to be looked for first."""
    if _identity["host"]:
        return _identity["host"], _identity["port"]
    return _found


def connect():
    """
    Wi-Fi, the address of the computer when none is stored, session with the
    broker, subscription to the commands, then "hello" and the valve event that
    is still waiting. Returns True when all of it succeeded; otherwise nothing
    is left open.
    """
    global _client, _failsafe_doses, _pending_event, _last_ping, _last_publish, _session_at
    global _found, _search_first, _asked_at, _not_found, _failing_since
    _not_found = False
    if _net is None or _identity is None:
        return False
    if not _net.wifi_status().get("connected"):
        if not _net.wifi_connect(_identity["ssid"], _identity["wifi_password"], 15, wait_ms):
            return False
    feed()

    searched = not _identity["host"]
    if (searched and _found is not None and _failing_since is not None
            and now_ms() - _failing_since >= REDISCOVER_AFTER_S * 1000):
        # The computer may have a new address.
        log("no connection for {} s: the computer is looked for again".format(REDISCOVER_AFTER_S))
        _found = None
        _search_first = True
        _failing_since = None
    address = server_address()
    if address is None:
        tries = 3 if _search_first else 1
        _asked_at = now_ms() + (tries - 1) * 1000
        address = _net.discover(_identity["port"], tries)
        feed()
        _search_first = False
        if address is None:
            _not_found = True
            return False
        _found = address
        log("the computer answered from {}, port {}".format(address[0], address[1]))

    client = _net.mqtt_connect(address[0], address[1], DEVICE_NAME, _identity["password"],
                               CONNECT_TIMEOUT_S)
    feed()
    ok = client is not None
    if ok:
        doses = _failsafe_doses
        ok = _net.mqtt_subscribe(client, TOPIC_CONTROL, on_message)
        feed()
        ok = ok and _net.mqtt_publish(client, TOPIC_HELLO, hello_text(doses))
        if ok and _pending_event is not None:
            ok = _net.mqtt_publish(client, TOPIC_VALVE, _pending_event)
        if not ok:
            _net.mqtt_disconnect(client)
    if not ok:
        if searched and _failing_since is None:
            _failing_since = now_ms()
        return False

    _failing_since = None
    _failsafe_doses -= doses
    if _pending_event is not None:
        log("valve event sent: {}".format(_pending_event))
        _pending_event = None
    _client = client
    _session_at = now_ms()
    _last_ping = _session_at
    _last_publish = None                # the readings follow at once
    note_contact()
    log("connected: commands on {}".format(TOPIC_CONTROL))
    return True


def publish_telemetry():
    text = build_telemetry()
    if send(TOPIC_SENSORS, text):
        log("readings sent: {}".format(text))
        return True
    return False


def publish_now():
    """Bench menu: connects when needed and sends one set of readings."""
    if _client is not None and not _net.mqtt_ping(_client, PING_TIMEOUT_S):
        drop_link("the server does not answer")
    if _client is None and not connect():
        log("no connection: nothing sent")
        return False
    return publish_telemetry()


def show_wifi():
    if _net is None:
        log("network functions are off")
        return
    status = _net.wifi_status()
    if not status.get("connected"):
        log("Wi-Fi: not connected")
    else:
        log("Wi-Fi: network {}, address {}, signal {} dBm".format(
            status["ssid"], status["ip"], status["rssi"]))
    log("server: {}".format("session open" if _client is not None else "no session"))


# ----------------------------------------------------------------------
# Commands of the service
# ----------------------------------------------------------------------
def _json_object(payload):
    """The payload as a dict, or None."""
    if len(payload) > COMMAND_MAX_BYTES:
        return None
    try:
        data = json.loads(payload.decode())
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def _command_id(data):
    """The "id" of a command, or "" when it has none that can be sent back."""
    value = data.get("id") if data is not None else None
    if isinstance(value, str) and 0 < len(value) <= 32:
        return value
    return ""


def command_valve(payload):
    try:
        action = payload.decode().strip().lower()
    except Exception:
        action = ""
    if action == "open":
        if _valve == 1:
            log("command open: the valve is already open, nothing to do")
        else:
            valve_open("command")
    elif action == "close":
        # Always obeyed and always reported, also when the valve is closed already.
        valve_close("command")
    else:
        log("command valve: \"{}\" is not open or close".format(action))


def command_water(payload):
    data = _json_object(payload)
    command_id = _command_id(data)
    seconds = data.get("seconds") if data is not None else None
    if isinstance(seconds, float):
        # 45.0 is taken as 45; anything else that is not a whole number is refused.
        seconds = int(seconds) if 0 < seconds < 1000000 and seconds == int(seconds) else None
    if command_id == "" or not _is_int(seconds) or seconds < 1:
        log("command water: not valid, refused")
        send_ack(command_id, False, "bad request")
        return
    if _valve == 1:
        log("command water {}: the valve is open, refused".format(command_id))
        send_ack(command_id, False, "busy")
        return
    if seconds > MAX_OPEN_S:
        log("command water {}: {} s shortened to the limit of {} s".format(
            command_id, seconds, MAX_OPEN_S))
        seconds = MAX_OPEN_S
    log("command water {}: {} s".format(command_id, seconds))
    send_ack(command_id, True)
    valve_open("command", seconds, command_id)


def command_config(payload):
    global _config
    data = _json_object(payload)
    command_id = _command_id(data)
    if command_id == "":
        log("command config: not valid, refused")
        send_ack(command_id, False, "bad request")
        return
    merged, wrong = merged_config(_config, data)
    if merged is None:
        log("command config {}: the value of \"{}\" is not valid, refused".format(command_id, wrong))
        send_ack(command_id, False, "bad request")
        return
    if not save_config(merged):
        send_ack(command_id, False, "not saved")
        return
    _config = merged
    log("command config {}: saved and in use".format(command_id))
    send_ack(command_id, True)


def handle(topic, payload):
    try:
        name = topic.decode()
    except Exception:
        return
    if not name.startswith(CONTROL_PREFIX):
        return
    what = name[len(CONTROL_PREFIX):]
    if what == "valve":
        command_valve(payload)
    elif what == "water":
        command_water(payload)
    elif what == "measure_now":
        log("command measure_now")
        publish_telemetry()
    elif what == "config":
        command_config(payload)
    else:
        log("command \"{}\" is not known, ignored".format(what))


# ----------------------------------------------------------------------
# Failsafe: watering without the server
# ----------------------------------------------------------------------
# When the server has been out of reach for a long time, the device waters on
# its own so that the plants survive the outage. The rule is on from the first
# start; the service changes it or turns it off (command "config"). It is
# deliberately cautious: one sensor decides, the dose is short and fixed, there
# is at most one dose per day, never on a low battery, and the valve is closed
# by the same deadline that ends every other opening. It relies on the moisture
# percentage, and therefore on the calibration of that sensor.
_failsafe_doses = 0         # doses given since the last "hello"
_failsafe_last = None       # now_ms() of the last dose
_failsafe_checked = None    # now_ms() of the last evaluation


def failsafe_decision(rules, offline_seconds, since_dose_s, vbat_mv, pct):
    """
    Decides whether the failsafe waters now. rules is the "failsafe" part of
    the configuration; since_dose_s is None when no dose was given since the
    start; vbat_mv is None without an energy monitor; pct is -1 without a
    valid reading. Returns (True or False, reason).
    """
    if not rules["enabled"]:
        return False, "the failsafe is off"
    if offline_seconds < rules["after_h"] * 3600:
        return False, "the server was heard recently"
    if since_dose_s is not None and since_dose_s < FAILSAFE_MIN_INTERVAL_S:
        return False, "a dose was given less than a day ago"
    if vbat_mv is not None and vbat_mv < rules["min_vbat_mv"]:
        return False, "the battery is low ({} mV)".format(vbat_mv)
    if pct is None or pct < 0:
        return False, "the sensor has no valid reading"
    if pct >= rules["below_pct"]:
        return False, "the soil is not dry ({} %)".format(pct)
    return True, "the soil is dry ({} %)".format(pct)


def _sensor_index(name):
    for idx in range(len(SOIL_NAMES)):
        if SOIL_NAMES[idx] == name:
            return idx
    return -1


def failsafe_tick():
    """Called while there is no connection. Evaluates at most once per hour."""
    global _failsafe_checked, _failsafe_last, _failsafe_doses
    rules = _config["failsafe"]
    if not rules["enabled"] or _valve == 1:
        return
    if offline_s() < rules["after_h"] * 3600:
        return
    now = now_ms()
    if _failsafe_checked is not None and now - _failsafe_checked < FAILSAFE_CHECK_EVERY_S * 1000:
        return
    _failsafe_checked = now

    since = None if _failsafe_last is None else (now - _failsafe_last) // 1000
    vbat, _ = read_energy()
    idx = _sensor_index(rules["sensor"])
    pct = -1
    if idx >= 0:
        pct = soil_pct(idx, read_soil_raw(idx))
    water, reason = failsafe_decision(rules, offline_s(), since, vbat, pct)
    log("failsafe: no contact for {} s; {}: {}".format(
        offline_s(), reason, "watering {} s".format(rules["dose_s"]) if water else "no watering"))
    if water and valve_open("failsafe", rules["dose_s"]):
        _failsafe_last = now_ms()
        _failsafe_doses += 1


# ----------------------------------------------------------------------
# Autonomous work
# ----------------------------------------------------------------------
def _step():
    """One pass of the main loop."""
    global _last_ping, _last_publish, _last_flash
    feed()
    valve_tick()

    if _client is None:
        led_mode(LED_SLOW)
        failsafe_tick()
        due = close_due_in()
        if now_ms() >= _retry_at and (due is None or due > CONNECT_GUARD_MS):
            if not connect():
                schedule_retry()
        if _client is None:
            wait_ms(LOOP_MS)
            return
        led_mode(LED_OFF)

    # 1. Commands. Reading fails when the connection was closed by the other side.
    try:
        _client.check_msg()
    except Exception as e:
        drop_link("reading failed ({})".format(repr(e)))
        return
    while _inbox:
        topic, payload = _inbox.pop(0)
        handle(topic, payload)
    if _client is None:
        return

    # 2. Readings, when the interval has passed.
    now = now_ms()
    if _last_publish is None or now - _last_publish >= _config["publish_s"] * 1000:
        if not publish_telemetry():
            return
        _last_publish = now
        gc.collect()

    # 3. Ping with its answer awaited. It is put off while a closing is near,
    #    because waiting for an answer that does not come takes several seconds.
    if now - _last_ping >= PING_EVERY_S * 1000:
        due = close_due_in()
        if due is None or due > (PING_TIMEOUT_S + 1) * 1000:
            if _net.mqtt_ping(_client, PING_TIMEOUT_S):
                _last_ping = now_ms()
                note_contact()
            else:
                drop_link("the server does not answer")
                return

    # 4. The light: one short flash says "working and connected".
    if now - _last_flash >= FLASH_EVERY_MS:
        _last_flash = now
        led_write(1)
        time.sleep_ms(FLASH_MS)
        led_write(0)

    wait_ms(LOOP_MS)


def run():
    """
    Works without end: keeps the connection, sends the readings, obeys the
    commands, closes the valve at its deadline and, unless the failsafe was
    turned off, waters on its own after a long time without the server. Ctrl-C
    on the USB console stops it.
    """
    global _retry_at, _retry_count
    log("Gairdener device \"{}\", firmware {}, set up from {}".format(
        DEVICE_NAME, FW_VERSION, _identity["source"]))
    log("readings every {} s; Ctrl-C stops and shows the bench menu".format(_config["publish_s"]))
    _retry_at = 0
    _retry_count = 0
    while True:
        try:
            _step()
        except Exception as e:
            # Nothing may stop the loop: the valve deadline depends on it.
            log("error in the main loop: {}".format(repr(e)))
            try:
                drop_link("error")
            except Exception:
                pass
            wait_ms(1000)


# ----------------------------------------------------------------------
# Setup mode: the setup network, its page, the pairing
# ----------------------------------------------------------------------
def try_setup(form, hw):
    """
    What follows the setup page: join the Wi-Fi network, find the computer
    unless its address was typed, exchange the pairing code for the name and
    the password of the device, save. Returns "" when the device is set up,
    otherwise the sentence the setup page shows.
    """
    global _file_setup
    _net.wifi_disconnect()
    if not _net.wifi_connect(form["ssid"], form["password"], SETUP_WIFI_TIMEOUT_S, wait_ms):
        return MSG_WIFI

    host = form["host"]
    port = form["port"]
    if not host:
        found = _net.discover(port, 3)
        more = 2
        while found is None and more > 0:
            wait_ms((DISCOVERY_EVERY_S - 1) * 1000)
            found = _net.discover(port, 1)
            more -= 1
        if found is None:
            return MSG_NOT_FOUND
        host, port = found
        log("the computer answered from {}, port {}".format(host, port))

    code = form["code"].replace("-", "").replace(" ", "").upper()
    status, answer = _net.pair(host, port, code, {"hw": hw, "fw": FW_VERSION, "model": MODEL},
                               CONNECT_TIMEOUT_S)
    if status == "unreachable":
        return MSG_NOT_FOUND
    if status == "refused":
        return MSG_CODE
    if status != "ok":
        return MSG_PAIRING

    setup = setup_part({
        "wifi": {"ssid": form["ssid"], "password": form["password"]},
        # An address that was typed is kept; an empty one means "ask the network".
        "server": {"host": form["host"], "port": answer.get("port", port)},
        "device": answer.get("device"),
        "password": answer.get("password"),
    })
    if setup is None:
        return MSG_PAIRING
    previous = _file_setup
    _file_setup = setup
    if not save_config(_config):
        _file_setup = previous
        return MSG_PAIRING
    log("paired as \"{}\"".format(setup["device"]))
    return ""


def run_setup():
    """
    Setup mode. The valve is closed and stays closed, the failsafe does not
    run. The device opens its own Wi-Fi network and serves the setup page;
    after a form it tries the setup and, when that fails, opens the network
    again with the reason on the page. A setup that succeeds ends with a
    restart, so this function returns only when the network functions are off.
    """
    if _net is None:
        log("setup mode needs net.py")
        return
    if _valve != 0:
        valve_close("local")
    import setup_mode
    hw = hardware_id()
    name = "Gairdener-" + hw[-4:].upper()
    message = ""
    while True:
        led_mode(LED_FAST)
        _net.wifi_disconnect()
        log("setup mode: join the Wi-Fi network \"{}\" and open http://{}".format(
            name, setup_mode.ADDRESS))
        form = setup_mode.serve(name, message, idle)
        led_mode(LED_SLOW)
        log("setup: joining \"{}\"".format(form["ssid"]))
        message = try_setup(form, hw)
        if message == "":
            log("setup complete: restarting")
            wait_ms(1000)
            machine.reset()
        log("setup not completed: {}".format(message))
        _net.wifi_disconnect()


# ----------------------------------------------------------------------
# Bench menu on the USB console
# ----------------------------------------------------------------------
MENU = (
    ("o", "open the valve"),
    ("c", "close the valve"),
    ("t", "open and close three times"),
    ("s", "self-test of the outputs (the valve is not fired)"),
    ("m", "measure every sensor (m1, m2: one soil sensor)"),
    ("k1", "calibrate soil sensor 1 in air and in water (k2: sensor 2)"),
    ("p", "connect if needed and publish the readings"),
    ("w", "Wi-Fi and server status"),
    ("i", "name, firmware version and configuration"),
    ("+", "pulse 20 ms longer (until the next restart)"),
    ("-", "pulse 20 ms shorter (until the next restart)"),
    ("r", "start working (Ctrl-C comes back here)"),
    ("n", "setup mode: open the setup network and its page"),
    ("q", "quit: valve closed, outputs off"),
)


def show_menu():
    log("bench menu")
    for key, text in MENU:
        log("  {:<3s} {}".format(key, text))


def show_info():
    if _identity is None:
        log("device not set up, firmware {}, hardware {}".format(FW_VERSION, hardware_id()))
    else:
        log("device \"{}\", firmware {}, hardware {}, set up from {}".format(
            DEVICE_NAME, FW_VERSION, hardware_id(), _identity["source"]))
        log("Wi-Fi network \"{}\"; computer: {}, port {}".format(
            _identity["ssid"], _identity["host"] or "found on the network", _identity["port"]))
    log("valve: boost GP{}, open GP{}, close GP{}; pre-charge {} ms, pulse {} ms; "
        "longest opening {} s".format(
            PIN_BOOST_EN, PIN_OPEN, PIN_CLOSE, PRECHARGE_MS, _pulse_ms, MAX_OPEN_S))
    log("readings every {} s".format(_config["publish_s"]))
    for idx in range(len(SOIL_NAMES)):
        name = SOIL_NAMES[idx]
        log("{} on GP{}: dry {}, wet {}".format(
            name, SOIL_PINS[idx], _config["soil"][name][0], _config["soil"][name][1]))
    f = _config["failsafe"]
    if f["enabled"]:
        log("failsafe: on; after {} h without the server, {} below {} %, dose {} s, "
            "battery at least {} mV".format(
                f["after_h"], f["sensor"], f["below_pct"], f["dose_s"], f["min_vbat_mv"]))
    else:
        log("failsafe: off")


def _sensor_number(text):
    """The index of the soil sensor named by "1", "2", ...; -1 when there is none."""
    if text.isdigit() and 1 <= int(text) <= len(SOIL_NAMES):
        return int(text) - 1
    return -1


def menu():
    global _pulse_ms
    led_mode(LED_OFF)
    show_menu()
    while True:
        try:
            cmd = input("> ").strip().lower()
        except (KeyboardInterrupt, EOFError):
            break

        if cmd == "":
            continue
        elif cmd in ("o", "open"):
            valve_open("local")
        elif cmd in ("c", "close"):
            valve_close("local")
        elif cmd in ("t", "toggle"):
            for n in range(3):
                log("cycle {} of 3".format(n + 1))
                valve_open("local")
                time.sleep_ms(2000)
                valve_close("local")
                time.sleep_ms(2000)
        elif cmd in ("s", "selftest"):
            self_test()
        elif cmd in ("m", "measure"):
            for idx in range(len(SOIL_NAMES)):
                show_soil(idx)
            show_energy()
        elif cmd[0] == "m" and _sensor_number(cmd[1:]) >= 0:
            show_soil(_sensor_number(cmd[1:]))
        elif cmd[0] == "k" and _sensor_number(cmd[1:]) >= 0:
            calibrate_soil(_sensor_number(cmd[1:]))
        elif cmd in ("p", "publish"):
            publish_now()
        elif cmd in ("w", "wifi"):
            show_wifi()
        elif cmd in ("i", "info"):
            show_info()
        elif cmd == "+":
            _pulse_ms += 20
            log("pulse: {} ms".format(_pulse_ms))
        elif cmd == "-":
            _pulse_ms = max(20, _pulse_ms - 20)
            log("pulse: {} ms".format(_pulse_ms))
        elif cmd in ("r", "run"):
            problems = settings_problems()
            if problems:
                for problem in problems:
                    log(problem)
            else:
                try:
                    run()
                except KeyboardInterrupt:
                    log("stopped")
                close_if_open()
                led_mode(LED_OFF)
                show_menu()
        elif cmd in ("n", "setup"):
            try:
                run_setup()
            except KeyboardInterrupt:
                log("setup mode left")
            led_mode(LED_OFF)
            show_menu()
        elif cmd in ("q", "quit", "exit"):
            break
        elif cmd in ("h", "help", "?"):
            show_menu()
        else:
            log("\"{}\" is not a command; h shows the menu".format(cmd))
    log("menu closed")


# ----------------------------------------------------------------------
# Start
# ----------------------------------------------------------------------
def settings_problems():
    """What prevents the device from working on its own; an empty list when nothing does."""
    problems = []
    if _settings_error:
        problems.append("settings.py cannot be loaded ({}): correct it and copy it again".format(
            _settings_error))
    if _net is None:
        problems.append("net.py is missing or could not be loaded")
    elif _net.MQTTClient is None:
        problems.append("the umqtt.simple library is not installed")
    if _identity is None:
        problems.append("the device is not set up: use setup mode (n in the bench menu), "
                        "or fill in a settings.py")
    elif _identity["source"] == "settings.py":
        if not _valid_name(_identity["device"], "-", 24, 2):
            problems.append("settings.py: DEVICE_NAME must be 2-24 characters: lowercase letters, "
                            "digits and hyphens, starting with a letter")
        if not _text(_identity["ssid"], 1, 32):
            problems.append("settings.py: WIFI_SSID is missing")
        if not _text(_identity["wifi_password"], 0, 64):
            problems.append("settings.py: WIFI_PASSWORD is not valid")
        if not _text(_identity["host"], 0, 64):
            problems.append("settings.py: BROKER is not valid")
        if not _int_in(_identity["port"], 1, 65535):
            problems.append("settings.py: PORT must be a number from 1 to 65535")
        if not _text(_identity["password"], 1, 64):
            problems.append("settings.py: PASSWORD is missing")
    if len(SOIL_PINS) != len(SOIL_NAMES):
        problems.append("settings.py: SOIL_PINS and SOIL_NAMES must have the same number of entries")
    for idx in range(len(SOIL_NAMES)):
        name = SOIL_NAMES[idx]
        if not _valid_name(name, "", 16, 1) or name in RESERVED_NAMES or name in SOIL_NAMES[:idx]:
            problems.append("settings.py: SOIL_NAMES: \"{}\" cannot be used: 1-16 lowercase letters "
                            "and digits, starting with a letter, each name once".format(name))
    if not _int_in(MAX_OPEN_S, 1, 3600):
        problems.append("settings.py: MAX_OPEN_S must be a whole number from 1 to 3600")
    return problems


def boot():
    """
    The first seconds after power-on. The light blinks fast and BOOTSEL is
    watched; meanwhile the valve is closed once, because the device cannot know
    in which position a latching valve was left. Returns True when setup mode
    was asked for with the button.
    """
    global _boot_window
    _boot_window = True
    led_update()
    log("start: to open setup mode, hold BOOTSEL for 3 s now, while the light blinks fast")
    if CLOSE_AT_BOOT:
        valve_close("boot")
    while _boot_window:
        wait_ms(WAIT_SLICE_MS)
    return _setup_wanted


def start():
    global _boot_window
    try:
        try:
            asked = boot()
            if asked or (AUTOSTART and _identity is None and not _settings_error):
                run_setup()
            problems = settings_problems()
            if AUTOSTART and not problems:
                if USE_WATCHDOG:
                    start_watchdog()
                run()
            for problem in problems:
                log(problem)
        except KeyboardInterrupt:
            _boot_window = False
            if _wdt is not None:
                # The watchdog cannot be stopped and the menu cannot feed it.
                log("stopped: the watchdog is on, the board restarts now. "
                    "Press Ctrl-C in the first seconds after the start to reach the bench menu.")
                close_if_open()
                machine.reset()
            log("stopped")
            close_if_open()
        menu()
    finally:
        _boot_window = False
        try:
            close_if_open()
        finally:
            safe_shutdown()
            if _net is not None and _client is not None:
                _net.mqtt_disconnect(_client)
        log("stopped: outputs off")


if __name__ == "__main__":
    start()
