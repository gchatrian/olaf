# Gairdener firmware

This is the firmware guide of Gairdener: how to put the firmware on a
Raspberry Pi Pico 2 W, how to set the device up, what the device does on its
own, and the protocol it speaks with the Gairdener service.

Related guides:

- [gairdener-hardware.md](gairdener-hardware.md): the circuit the firmware
  drives.
- [gairdener.md](gairdener.md): the Gairdener service on the computer that runs
  Olaf, including the commands that add a device and give its pairing code.

The firmware is written in MicroPython. Its files are in
`services/gairdener/firmware/`:

| File | Purpose |
|------|---------|
| `main.py` | The program: valve, sensors, connection, commands, failsafe, bench menu. |
| `net.py` | Wi-Fi, MQTT, discovery of the computer, pairing. |
| `setup_mode.py` | The setup network and its page. |
| `ads1115.py` | Driver of the ADS1115 converter (battery and panel voltage). |
| `settings_template.py` | Template of the optional `settings.py`. |

The device keeps its own data in one more file, `config.json`, which it writes
itself.

## Contents

1. [Installing MicroPython](#1-installing-micropython)
2. [Copying the firmware](#2-copying-the-firmware)
3. [First start: the setup page](#3-first-start-the-setup-page)
4. [What the light tells](#4-what-the-light-tells)
5. [Setting a device up again](#5-setting-a-device-up-again)
6. [Setup without the page: settings.py](#6-setup-without-the-page-settingspy)
7. [The bench menu](#7-the-bench-menu)
8. [Calibrating the soil sensors](#8-calibrating-the-soil-sensors)
9. [What the device does on its own](#9-what-the-device-does-on-its-own)
10. [config.json](#10-configjson)
11. [Protocol reference](#11-protocol-reference)
12. [Problems and fixes](#12-problems-and-fixes)

Before any step that uses a USB cable, read [USB and the cell](#usb-and-the-cell).

## USB and the cell

**A USB cable must never be plugged into the Pico while it sits on the carrier
board with the cell connected.** The Pico passes the USB voltage on to its
VSYS pin, and from there it reaches the battery rail and the cell.

Every step of this guide that uses USB is done in one of two arrangements:

| Arrangement | Where the Pico is | What is disconnected | Used for |
|-------------|-------------------|----------------------|----------|
| Pico alone | out of its socket, on the table | everything: only the USB cable is plugged into the Pico | installing MicroPython, copying files ([sections 1](#1-installing-micropython) and [2](#2-copying-the-firmware)) |
| On the bench | in its socket on the carrier board | the cell and the panel | the bench menu, the calibration, reading the console ([sections 7](#7-the-bench-menu) and [8](#8-calibrating-the-soil-sensors)) |

On the bench the order matters: disconnect the cell and the panel, then plug
the USB cable in. Afterwards unplug the USB cable, then connect the cell and the
panel again. With the cell disconnected, the USB supply reaches the battery rail
through VSYS and powers the whole board, the valve driver included.

## 1. Installing MicroPython

MicroPython is the system that runs the firmware. It is installed once, with
the Pico alone: out of its socket, nothing connected to it but the USB cable.

1. Download the MicroPython file for the Pico 2 W from
   <https://micropython.org/download/RPI_PICO2_W/>. Its name ends in `.uf2`.
2. Hold the BOOTSEL button of the Pico (the only button on the board) and,
   while holding it, connect the Pico to the computer with a USB cable. Release
   the button. A drive named `RP2350` appears on the computer.
3. Copy the `.uf2` file to that drive. The drive disappears: MicroPython is
   installed and running.

The USB cable must be a data cable. With a cable that only charges, the drive
does not appear.

This is the only step of this guide in which BOOTSEL is held while the cable is
plugged in. Once the firmware is on the Pico, the button has another use
([section 5](#5-setting-a-device-up-again)), and holding it while plugging the
power in keeps the firmware from starting.

## 2. Copying the firmware

Four files go to the Pico: `main.py`, `net.py`, `setup_mode.py`, `ads1115.py`.
One library is added: `umqtt.simple`, the MQTT client of MicroPython. Use
either of the two tools below. The Pico is alone, as in section 1: out of its
socket, connected to the computer by USB and to nothing else. A Pico that
already sits on the carrier board is taken out first, or the cell is
disconnected ([USB and the cell](#usb-and-the-cell)).

### With mpremote (command line)

`mpremote` is the command-line tool of MicroPython. It needs Python on the
computer. Where `pip` refuses to install outside a virtual environment, use
`pipx install mpremote` in place of the first command.

```
pip install --user mpremote
cd services/gairdener/firmware
mpremote mip install umqtt.simple
mpremote cp net.py setup_mode.py ads1115.py main.py :
mpremote reset
```

The second-last command copies the four files to the Pico (the `:` at the end
stands for the Pico). The library is downloaded by the computer, which needs
an internet connection for that command.

### With Thonny (graphical)

Thonny is a free editor with support for the Pico (<https://thonny.org>).

1. Start Thonny. At the bottom right of its window choose
   "MicroPython (Raspberry Pi Pico)" and the port of the Pico.
2. In the menu "Tools", choose "Manage packages", search for `umqtt.simple`
   and install the package of that name from micropython-lib.
3. In the menu "View", turn on "Files". In the upper part of the file panel
   go to the folder `services/gairdener/firmware` on the computer.
4. Right-click `net.py` and choose "Upload to /". Do the same for
   `setup_mode.py`, `ads1115.py` and, last, `main.py`.
5. Disconnect the Pico.

From now on the firmware starts by itself whenever the Pico is powered. Unplug
the USB cable before the Pico goes into its socket on the carrier board.

## 3. First start: the setup page

A device that is not set up opens a Wi-Fi network of its own and serves one
page on it. On that page the device is told which Wi-Fi network to join and is
given a pairing code. It then finds the computer that runs Olaf and receives
its name and its password from the service. No file is edited.

1. **Get a pairing code.** On the computer that runs Olaf, add the device to
   the Gairdener service:

   ```
   olaf gairdener device add balcony
   ```

   `balcony` is the name of the device. The command prints a pairing code of
   the form `XXXX-XXXX`, valid for 15 minutes. The service guide,
   [gairdener.md](gairdener.md), describes this step.
2. **Power the device.** With the USB cable unplugged, put the Pico in its
   socket on the carrier board, then connect the cell. The light blinks fast for 5 seconds, is steady for a few seconds
   while the device finishes closing its valve, then blinks fast again: the
   device is in setup mode.
3. **Join the network of the device.** On a phone or a computer, open the list
   of Wi-Fi networks and join `Gairdener-XXXX` (the four characters differ from
   device to device). The network has no password. If the phone warns that the
   network has no internet access, stay connected.
4. **Open the page.** Many phones open it by themselves. Otherwise open
   `http://192.168.4.1` in a browser, typed with `http://` in front.
5. **Fill in the page.**
   - *Wi-Fi network*: choose the network the device will use. If it is not in
     the list, type its name in the field below. The Pico uses 2.4 GHz
     networks only.
   - *Wi-Fi password*: the password of that network.
   - *Pairing code*: the code of step 1. Upper or lower case, with or without
     the hyphen.
   - *Advanced*: leave both fields as they are. They are needed only when the
     device cannot find the computer by itself: then type the address of the
     computer and the port shown by `olaf gairdener device add`.
6. **Press Connect.** The page says what happens next and the network
   `Gairdener-XXXX` disappears. The light blinks slowly while the device joins
   the Wi-Fi network, looks for the computer and pairs. This takes up to two
   minutes.
7. **Read the light.** A short flash every three seconds: the device is set up
   and connected. `olaf gairdener status` on the computer shows it.

Before the device is left alone, calibrate its soil sensors
([section 8](#8-calibrating-the-soil-sensors)): from the first start the
device waters on its own when it cannot reach the service for a day
([Failsafe](#failsafe-watering-without-the-service)).

If the setup does not succeed, the network `Gairdener-XXXX` comes back and the
light blinks fast again. Join the network and open the page: the reason is at
its top.

| Sentence on the page | Meaning | What to do |
|----------------------|---------|------------|
| `Could not join the Wi-Fi network: check its name and password.` | The device tried for 30 seconds and was not admitted. | Check the name and the password. Check that the network is a 2.4 GHz network and in range. |
| `The computer was not found on this network.` | Nothing answered the question the device sends on the network, or nothing listens at the address typed under "Advanced". | Check that the Gairdener service is running and answers such questions (its settings `ADDRESS` and `DISCOVERY`, see [gairdener.md](gairdener.md)), and that the device and the computer are on the same network (a guest network keeps its members apart). Otherwise type the address and the port of the computer under "Advanced". |
| `The pairing code was not accepted: it may have expired. Ask for a new one.` | The service refused the code. | Check the code. For a new one: `olaf gairdener device pair NAME`. |
| `The pairing did not complete: try again.` | The service accepted the code, but its answer did not arrive or could not be saved. | Send the form again. If the code is refused now, ask for a new one. |

Two more sentences appear without the network being closed:
`Type the Wi-Fi network and the pairing code.` and
`The port must be a number from 1 to 65535.`

> **The setup network is open and the page is not encrypted.** What is typed
> on the page, the Wi-Fi password and the pairing code, travels by radio in
> clear and can be read by whoever is within range during those minutes. The
> pairing code is used once and expires. A Wi-Fi password that was read stays
> valid. Where this matters, set the device up with `settings.py` instead
> ([section 6](#6-setup-without-the-page-settingspy)): nothing is sent by radio
> before the device has joined the protected network.

## 4. What the light tells

The light is the green LED on the Pico.

| Light | Meaning |
|-------|---------|
| Fast blink (five times per second) | The first 5 seconds after power-on; after that, setup mode. |
| Slow blink (once per second) | Joining the Wi-Fi network, looking for the computer, pairing, or waiting to try again. |
| A short flash every 3 seconds | Working and connected to the service. |
| Steady | The valve is being switched (about 10 seconds). |
| Off | The bench menu is waiting on the USB console, or the firmware is not running. |

## 5. Setting a device up again

To give a device another Wi-Fi network, another computer or a new pairing:

1. Get a new pairing code: `olaf gairdener device pair NAME` (for a device the
   service does not know yet: `olaf gairdener device add NAME`).
2. Power the device first. Then, in the first 5 seconds, while its light
   blinks fast, hold BOOTSEL for 3 seconds. The light is then steady for a
   few seconds, while the device finishes closing its valve, and blinks fast
   again: the network `Gairdener-XXXX` is open.
3. Continue from step 3 of [section 3](#3-first-start-the-setup-page).

Do not hold BOOTSEL while plugging the power in: a Pico powered with BOOTSEL
held starts as a USB drive and does not run the firmware. If that happens,
unplug it and power it again without touching the button.

A device stays in setup mode until a setup completes or its power is cut.
Meanwhile its valve is kept closed and it does not water on its own.

The setup that is stored stays in use until a new pairing completes: a device
that is taken out of setup mode by cutting its power starts as before.

Setup mode is also the command `n` of the bench menu.

## 6. Setup without the page: settings.py

The device can be set up with a file instead of the page.

1. On the computer that runs Olaf:

   ```
   olaf gairdener device add --manual balcony
   ```

   The command prints the password of the device, once, and the address and
   port of the computer.
2. Copy `settings_template.py` to a file named `settings.py` and fill in the
   first six values:

   ```python
   DEVICE_NAME = "balcony"
   WIFI_SSID = "name of the Wi-Fi network"
   WIFI_PASSWORD = "its password"
   BROKER = "192.0.2.10"
   PORT = 1883
   PASSWORD = "password printed by the command"
   ```

   `192.0.2.10` stands for the address of the computer, as printed by the
   command. With `BROKER = ""` the device asks the network where the computer
   is.
3. Copy `settings.py` to the Pico, beside `main.py`, in the same way as the
   firmware files ([section 2](#2-copying-the-firmware): the Pico out of its
   socket, or the cell disconnected). Unplug the USB cable, put the Pico back
   and connect the cell: the device starts with the new setup.

`settings.py` holds two passwords in clear: keep it out of any repository.

Which setup is used:

| On the Pico | The device is |
|-------------|---------------|
| `config.json` with a complete setup (written by a pairing) | set up from `config.json`; the six values of `settings.py` are ignored |
| otherwise, `settings.py` with a `DEVICE_NAME` that is not empty | set up from `settings.py` |
| neither | not set up: setup mode |

To move a paired device to `settings.py`, delete `config.json` from the Pico
(`mpremote rm :config.json`, over USB as in section 2); the calibration stored
in it is deleted too.

### Other values of settings.py

`settings.py` also changes the behavior and the wiring. For this use alone,
leave `DEVICE_NAME` empty. A value that is left out keeps its default.

| Name | Default | Meaning |
|------|---------|---------|
| `AUTOSTART` | `True` | `True`: the device works on its own after power-on. `False`: it stays at the bench menu. |
| `CLOSE_AT_BOOT` | `True` | Close the valve once at every start. |
| `MAX_OPEN_S` | `600` | Longest time the valve stays open, in seconds, whatever was asked (1 to 3600). |
| `USE_WATCHDOG` | `False` | Hardware watchdog, see [below](#watchdog). |
| `PIN_BOOST_EN`, `PIN_OPEN`, `PIN_CLOSE` | `15`, `14`, `13` | Pins of the valve driver. |
| `PRECHARGE_MS`, `PULSE_MS`, `SETTLE_MS` | `10000`, `120`, `50` | Times of the firing sequence, in milliseconds. |
| `SOIL_PINS` | `(26, 27)` | One analog pin per soil sensor. |
| `SOIL_NAMES` | `("soil1", "soil2")` | One name per sensor, in the same order: 1 to 16 lowercase letters and digits, starting with a letter, each name once. Not `uptime`, `vbat`, `vpanel`, `rssi`, `valve`, `fw` or `ip`. |
| `SOIL_SAMPLES`, `SOIL_INTER_MS` | `8`, `2` | Readings averaged for one measurement, and the pause between them. |
| `ENERGY_MONITOR` | `True` | `False` when no ADS1115 is fitted. |
| `I2C_ID`, `I2C_SDA`, `I2C_SCL`, `ADS1115_ADDRESS` | `1`, `6`, `7`, `0x48` | Bus and address of the ADS1115. |
| `DIVIDER_RATIO` | `2.0` | Factor that undoes the voltage dividers. |

## 7. The bench menu

The bench menu is a list of commands on the USB console of the Pico. It is
meant for the workbench: checking the wiring, firing the valve by hand,
calibrating the sensors.

The menu is used on the bench: the Pico sits in its socket on the carrier
board, so that the valve driver and the sensors are connected to it, and **the
cell is disconnected** ([USB and the cell](#usb-and-the-cell)). The board is
then supplied by the USB cable.

1. Disconnect the cell.
2. Connect the Pico to the computer with the USB cable.
3. Open the console: the "Shell" panel of Thonny, or `mpremote repl`. The
   firmware prints what it does, each line with the milliseconds since the
   start.
4. When the work is done, leave the menu with `q`, unplug the USB cable, then
   connect the cell again.

To reach the menu:

- while the device works or is in setup mode, press Ctrl-C;
- with `AUTOSTART = False`, the menu appears after the start;
- when something prevents the device from working (it is named on the
  console), the menu appears by itself.

| Command | Action |
|---------|--------|
| `o` | Open the valve. In the menu it stays open until `c` or `q`: the automatic closing applies only while the device works (`r`). |
| `c` | Close the valve. |
| `t` | Open and close three times. |
| `s` | Raise each of the three outputs for 200 ms, one at a time, without firing the valve. For checks with a multimeter. |
| `m` | Measure every sensor. `m1`, `m2`: one soil sensor. |
| `k1`, `k2` | Calibrate soil sensor 1 or 2. |
| `p` | Connect if needed and publish one set of readings. |
| `w` | Wi-Fi and connection status. |
| `i` | Name, firmware version, hardware identifier and configuration. |
| `+`, `-` | Make the pulse 20 ms longer or shorter, until the next restart. |
| `r` | Start working, as after power-on. Ctrl-C comes back to the menu. |
| `n` | Setup mode. Ctrl-C comes back to the menu. |
| `q` | Quit: the valve is closed if it is open, the outputs are off. |
| `h` | Show this list. |

After `q` the MicroPython prompt `>>>` appears. Ctrl-D at that prompt restarts
the firmware.

## 8. Calibrating the soil sensors

A calibration records two values for one sensor: its reading in dry air and
its reading in water. Calibrate each sensor once it has its final cable and
its protective coating.

1. Open the bench menu as described in [section 7](#7-the-bench-menu): the
   Pico on the carrier board, the cell disconnected, the USB cable plugged
   in. Type `k1` (or `k2` for the second sensor).
2. Hold the sensor by its connector, the blade in the air, clean and dry, away
   from the hand and from the table. Press Enter. The dry value is shown.
3. Put the blade in a glass of water, up to the line printed on the sensor.
   The electronics above the line stay dry. Wait about ten seconds, then press
   Enter. The wet value is shown.
4. The two values are saved in `config.json` and used at once.

Nothing is saved when the wet value is above the dry value, or when the two
are closer than 3000: both point to a wiring fault, named on the console.

The service can also send a calibration to the device, without a USB cable;
see [gairdener.md](gairdener.md).

Calibrate both sensors before the device is left alone: the device waters on
its own when it cannot reach the service
([Failsafe](#failsafe-watering-without-the-service)), and it decides on the
moisture percentage, which is only as good as the calibration.

## 9. What the device does on its own

### At every start

1. For 5 seconds the light blinks fast and BOOTSEL is watched.
2. In the same seconds the closing of the valve begins (`CLOSE_AT_BOOT`); it
   takes about 10 seconds. A latching valve keeps the position it was left in,
   and the device cannot read it: closing is the only way to know. The service
   is told with a valve event marked `boot` at the first connection.
3. A device that is not set up enters setup mode. Otherwise it joins the Wi-Fi
   network, finds the computer if no address is stored, logs in and says
   `hello`.

### While it works

- It sends its readings at every interval (300 seconds unless changed), after
  every connection, and when asked.
- It obeys the commands of the service.
- Every 30 seconds it sends a ping and waits up to 5 seconds for the answer. A
  connection that went dead without notice is found this way and opened again.
- After a failed connection it tries again after 5, 15, 30, 60 and then every
  120 seconds. A connection that had worked for at least 30 seconds is retried
  at once.
- A device without a stored address asks the network where the computer is at
  every start, and again when it could not connect for 2 minutes. An address
  that was typed is never replaced.

### The valve

- **Every opening has an end.** A watering command carries its duration. An
  opening without a duration (the command `open`) ends after `MAX_OPEN_S`. No
  opening lasts longer than `MAX_OPEN_S`, 600 seconds unless changed.
- The duration runs from the opening pulse to the closing pulse. Because the
  closing sequence starts with the pre-charge, a watering cannot be shorter
  than the pre-charge time (10 seconds unless changed).
- While the valve is being switched, about 10 seconds, the device does nothing
  else: a command that arrives meanwhile is obeyed afterwards. A `close` during
  a watering ends it.
- A valve event that cannot be sent is kept, the last one only, and sent after
  the next `hello`.
- When the device is stopped from the console, it closes the valve if it is
  open.

### Failsafe: watering without the service

The device waters on its own when the service has been out of reach for a long
time, so that the plants survive an outage of the computer or of the network.
The guide of the service calls this the safety rule of the device.

**The rule is on from the first start**, with these values:

| Rule | Default |
|------|---------|
| The failsafe is on | yes |
| Nothing was heard from the service (a login accepted, a message, an answered ping) for this long | 24 hours |
| One sensor decides | the first soil sensor, `soil1` |
| Its moisture is below | 30 % |
| The dose is fixed | 45 seconds (`MAX_OPEN_S` when that is shorter) |
| The battery, when it is measured, is at least | 3300 mV |
| At most one dose per 24 hours | fixed |

**The rule relies on the moisture percentage, and therefore on the
calibration.** A sensor that was never calibrated uses typical values and can
read dry in wet soil, or wet in dry soil. Calibrate the sensors
([section 8](#8-calibrating-the-soil-sensors)) before the device is left alone.

The rule is changed or turned off from the service:

```
olaf gairdener device failsafe NAME off
olaf gairdener device failsafe NAME on SENSOR PERCENT SECONDS
```

or in the Settings window of the Gairdener page of the dashboard; see
[gairdener.md](gairdener.md). The service sets every value of the table except
the limit of one dose per day. The device keeps what was set in `config.json`
and reports it at every connection, so that the service shows the rule the
device really has. The command `i` of the bench menu shows it too.

Once the time without the service has passed, the rule is evaluated once per
hour. The valve is closed by the same deadline as every other opening. The
doses are counted and reported to the service in the next `hello`. A device
that never reached the service since it was powered follows the same rule.
The failsafe does not run in setup mode or in the bench menu, and a device
without a soil sensor has none.

### Watchdog

With `USE_WATCHDOG = True` the hardware watchdog of the Pico restarts the board
when the program stops responding for about 8 seconds. It is off by default.

- It is started when the device begins to work on its own, after the start
  window and the closing at boot. It does not run in setup mode or in the
  bench menu.
- Once started it cannot be stopped. Ctrl-C on the console then restarts the
  board; to reach the bench menu, press Ctrl-C in the first seconds after the
  start.
- A restart closes the valve, like every start: a watering in progress ends.

## 10. config.json

The device writes `config.json` itself, in three cases: when a pairing
completes, when the service sends new values, and after a calibration from the
bench menu. The file is written under another name and then renamed, so that a
power cut cannot leave half of it.

```json
{
  "wifi": {"ssid": "name of the network", "password": "..."},
  "server": {"host": "", "port": 1883},
  "device": "balcony",
  "password": "...",
  "publish_s": 300,
  "soil": {"soil1": [50000, 20000], "soil2": [50000, 20000]},
  "failsafe": {"enabled": true, "after_h": 24, "sensor": "soil1",
               "below_pct": 30, "dose_s": 45, "min_vbat_mv": 3300}
}
```

- `wifi`, `server`, `device`, `password`: the setup, present on a device that
  was paired. An empty `host` means that the computer is found by asking the
  network.
- `publish_s`: seconds between two sets of readings.
- `soil`: for each sensor, the dry value and the wet value.
- `failsafe`: the rule of the failsafe; `enabled` is `true` until the service
  turns the rule off.

A value that is missing or not valid is replaced by its default; the console
names a value that is not valid. The file holds the Wi-Fi password and the
password of the device in clear: whoever has the Pico in hand can read them.

## 11. Protocol reference

The device speaks MQTT 3.1.1 with the broker inside the Gairdener service. `D`
stands for the name of the device.

- Client identifier and user name: `D`. Password: the password of the device.
- Every message is sent with QoS 0. Keep-alive: 60 seconds.
- The device publishes only under `D/` and subscribes to `D/control/#`.
- A message is at most 4 KB long.
- One connection per device: a new connection with the same name replaces the
  earlier one.
- Five refused logins from one address in 10 minutes block that address for 10
  minutes.
- The firmware version is `2.0.0`.

| Direction | Topic | Payload |
|-----------|-------|---------|
| device to service | `D/status/hello` | After every connection, before anything else: `{"fw":"2.0.0","caps":["water","config"],"max_open_s":600,"failsafe_doses":0,"config":{...}}` |
| device to service | `D/sensors/all` | The readings, a JSON object. |
| device to service | `D/sensors/valve` | Every change of the valve: `{"valve_state":0}` or `{"valve_state":1}`, with `"by"`, and with `"id"` and `"seconds"` where they apply. |
| device to service | `D/status/ack` | Answer to `water` and `config`: `{"id":"<command id>","ok":true}` or `{"id":"...","ok":false,"error":"busy"}` |
| service to device | `D/control/valve` | The text `open` or `close`. |
| service to device | `D/control/water` | `{"id":"<8 hex>","seconds":45}`: open, wait, close without further commands. |
| service to device | `D/control/measure_now` | `1`: read and publish now. |
| service to device | `D/control/config` | `{"id":"...","publish_s":300,"soil":{"soil1":[dry,wet]},"failsafe":{"enabled":true,"after_h":24,"sensor":"soil2","below_pct":30,"dose_s":45,"min_vbat_mv":3300}}` |

### hello

| Field | Meaning |
|-------|---------|
| `fw` | Firmware version. |
| `caps` | What the device can do: `water` (timed watering), `config` (settings sent by the service). |
| `max_open_s` | Longest opening the device allows (`MAX_OPEN_S`). The service refuses a longer dose. |
| `failsafe_doses` | Doses given by the failsafe since the previous `hello`. |
| `config` | The settings the device keeps, as in `control/config`, without `id`: `publish_s`, `soil` and `failsafe`. |

The whole message:

```json
{"fw":"2.0.0","caps":["water","config"],"max_open_s":600,"failsafe_doses":0,
 "config":{"publish_s":300,
           "soil":{"soil1":[50000,20000],"soil2":[50000,20000]},
           "failsafe":{"enabled":true,"after_h":24,"sensor":"soil1",
                       "below_pct":30,"dose_s":45,"min_vbat_mv":3300}}}
```

What the device says replaces what the service knew: a replacement board, or a
calibration made from the bench menu, shows in the service after the next
connection. A device with no soil sensor sends `"soil":{}` and a failsafe with
`"enabled":false` and `"sensor":""`. The `config` field is left out when the
message would be longer than 3500 bytes.

### Readings

```json
{"fw":"2.0.0","uptime_s":86400,"soil1_raw":35000,"soil1_pct":50,
 "soil2_raw":41000,"soil2_pct":30,"vbat_mV":3900,"vpanel_mV":5200,
 "rssi_dBm":-61,"ip":"192.0.2.31"}
```

A reading is a numeric field named `<sensor>_<suffix>`. The name of the sensor
is 1 to 16 lowercase letters and digits, starting with a letter. The suffix
tells the service what the number is:

| Suffix | The number is |
|--------|---------------|
| `pct` | a moisture, in percent |
| `raw` | the raw value of the same sensor |
| `mV` | a voltage, in millivolts |
| `dBm` | a signal strength |
| `C` | a temperature, in degrees Celsius |
| `hPa` | a pressure, in hectopascal |
| `s` | a time, in seconds |

The text field `fw` is the firmware version. The service ignores every other
field.

This firmware sends:

| Field | Meaning |
|-------|---------|
| `<name>_raw` | Raw value of a soil sensor, 0 to 65535. |
| `<name>_pct` | Its moisture in percent, from the calibration. |
| `vbat_mV`, `vpanel_mV` | Battery and panel voltage in millivolts. Left out when the ADS1115 gives no reading. |
| `rssi_dBm` | Strength of the Wi-Fi signal. |
| `uptime_s` | Seconds since the start of the device. |
| `fw` | Firmware version (text). |
| `ip` | Address of the device on the network (text). |

### Valve events

| `by` | The valve was moved by |
|------|------------------------|
| `command` | a command of the service (`water`, `open`, `close`) |
| `timer` | the device, at the end of an opening |
| `failsafe` | the failsafe, opening or closing |
| `boot` | the closing at the start |
| `local` | the bench menu |

`id` is the identifier of the `water` command, on the opening and on the
closing that ends it. `seconds` is the planned duration on an opening and the
time the valve was actually open on a closing.

A `close` command is always answered with a `valve_state` 0 event, also when
the valve was closed already: the closing sequence is run in any case.

### water

```
service:  D/control/water    {"id":"ab12cd34","seconds":45}
device:   D/status/ack       {"id":"ab12cd34","ok":true}
device:   D/sensors/valve    {"valve_state":1,"by":"command","id":"ab12cd34","seconds":45}
          (45 seconds)
device:   D/sensors/valve    {"valve_state":0,"by":"timer","id":"ab12cd34","seconds":45}
```

The opening event follows the acknowledgment by the time of the firing
sequence, about 10 seconds.

| Acknowledgment | When |
|----------------|------|
| `"ok":true` | The command is accepted; the valve opens. |
| `"ok":false,"error":"busy"` | The valve is open. Nothing changes. |
| `"ok":false,"error":"bad request"` | The payload is not a JSON object with an `id` and a whole number of `seconds` of at least 1. |

A duration above `max_open_s` is shortened to `max_open_s`; the opening event
carries the duration in use.

### valve

`open` opens the valve; it is closed by the device after `max_open_s`, with an
event marked `timer`. `open` on an open valve changes nothing. `close` closes
it. Neither is acknowledged on `D/status/ack`: the valve event is the answer.

### config

Every part is optional: only what is sent is changed. Everything is checked
first, and nothing is applied when one value is not valid. Accepted values are
saved in `config.json` and used at once.

| Value | Accepted |
|-------|----------|
| `publish_s` | 10 to 86400 |
| `soil.<name>` | a sensor of the device; two different whole numbers from 0 to 65535: dry, wet |
| `failsafe.enabled` | `true` or `false` |
| `failsafe.after_h` | 1 to 720 |
| `failsafe.sensor` | a soil sensor of the device |
| `failsafe.below_pct` | 0 to 100 |
| `failsafe.dose_s` | 1 to `max_open_s` |
| `failsafe.min_vbat_mv` | 0 to 5000 |

| Acknowledgment | When |
|----------------|------|
| `"ok":true` | Saved and in use. |
| `"ok":false,"error":"bad request"` | No `id`, or a value that is not valid. |
| `"ok":false,"error":"not saved"` | The file could not be written. The earlier values stay in use. |

### Finding the computer

A device without a stored address sends the ASCII datagram `GAIRDENER?` by UDP
to the address 255.255.255.255, on the port with the number of the broker port
(1883 unless changed): three times, one second apart, then every 10 seconds.
The service answers the sender with

```
GAIRDENER {"port":1883,"v":1}
```

The device connects to the address the answer came from, on the port named in
it.

### Pairing

1. The device opens an MQTT connection with the user name `$pair` and the
   pairing code as password. A wrong or expired code is refused with return
   code 4.
2. It subscribes to `$pair/reply` and publishes on `$pair/hello`:

   ```json
   {"hw":"e66141040396a52b","fw":"2.0.0","model":"pico2w"}
   ```

   `hw` is the hardware identifier of the board, in hexadecimal.
3. The service answers on `$pair/reply`:

   ```json
   {"device":"balcony","password":"<24 letters and digits>","port":1883}
   ```

4. The device saves the answer in `config.json`, closes the connection,
   restarts and connects as `balcony`.

### A device of another design

A device that does not run this firmware works with the service when it speaks
these messages. Its name and password come from
`olaf gairdener device add --manual NAME`. The least it does:

- it connects with its name as user name and its password;
- it publishes its readings on `D/sensors/all`, with the field names described
  above;
- it obeys `open` and `close` on `D/control/valve`, and publishes a valve event
  on `D/sensors/valve` after each: after a `close` always, also when the valve
  was closed already;
- it publishes its readings when `1` arrives on `D/control/measure_now`.

A device that does not send `hello` with the capability `water` is given its
doses by the service: `open`, then `close` when the seconds have passed. A
device that sends `hello` sends it first after every connection, and
implements what it announces: `water` stands for `D/control/water` with its
acknowledgment and the closing by the device, `config` for `D/control/config`
with its acknowledgment. [gairdener.md](gairdener.md) describes how the
service treats the two kinds of device.

## 12. Problems and fixes

| What is seen | Cause and fix |
|--------------|---------------|
| No network `Gairdener-XXXX` after power-on | The device is set up already (slow blink or short flashes): see [section 5](#5-setting-a-device-up-again). Or the firmware is not running (light off): open the console on the bench ([section 7](#7-the-bench-menu): the cell disconnected first) and read what it prints. |
| The phone does not open the page | Open `http://192.168.4.1` by hand. Turn mobile data off for the time of the setup, so that the phone does not look for the page on the internet. |
| The light blinks slowly and never flashes | The device cannot join the Wi-Fi network or cannot reach the service. The console ([section 7](#7-the-bench-menu)) says which: `[wifi] no connection after 15 seconds`, `the computer did not answer`, or `[mqtt] connection failed`. |
| `[mqtt] connection failed`, followed by `MQTTException` and the number 4 or 5 | The service refuses the name or the password: the device was removed from the service, or was given a new pairing code or password since. Set it up again. After five refused logins the service ignores the address for 10 minutes. |
| `the umqtt.simple library is not installed` | Install it ([section 2](#2-copying-the-firmware)). |
| `settings.py cannot be loaded (...)` | The file has an error, named in the brackets. Correct it and copy it again. Until then the device does not work on its own. |
| `MemoryError` when the firmware starts | The Pico has no room to translate `main.py`. Translate it on the computer with `mpy-cross`, the compiler of MicroPython (it is part of the MicroPython source; a ready-made build is on PyPI under the name `mpy-cross`, published by a third party). Copy `main.py` to `gairdener.py`, run `mpy-cross gairdener.py`, copy the resulting `gairdener.mpy` to the Pico (as in [section 2](#2-copying-the-firmware)), and put in the place of `main.py` a file of that name with two lines: `import gairdener` and `gairdener.start()`. The version of `mpy-cross` must match the MicroPython on the Pico. |
| The valve does not move | In the bench menu, `s` and a multimeter show whether the three outputs change. Measure the output of the boost converter during the 10 seconds before a pulse (`o` or `c`): it must reach 9 V. Make the pulse longer with `+`; keep the value that works as `PULSE_MS` in `settings.py`. |
| The valve opens on `c` and closes on `o` | Exchange the two wires of the valve. |
| A soil sensor always shows 0 % or 100 % | Calibrate it. If the calibration is refused, check its three wires. |
| `energy monitor: no reading` | The ADS1115 does not answer: check its four wires and that ADDR is at ground. Without an ADS1115, set `ENERGY_MONITOR = False`. |
| The device restarts by itself | With `USE_WATCHDOG = True`, the watchdog restarted it; the console shows what came before. Otherwise check the supply: the battery voltage is in the readings. |
| After Ctrl-C the board restarts instead of showing the menu | The watchdog is on. Press Ctrl-C in the first seconds after the start. |
