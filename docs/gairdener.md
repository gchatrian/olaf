# Gairdener

Gairdener is a service of Olaf for the care of plants. Small devices in the garden or on the balcony measure the moisture of the soil and open a valve on the irrigation line; the service on Olaf's computer collects their readings, enforces the watering limits you set and runs the watering plans; Olaf decides when to water and how much, from the readings, the weather forecast and your notes, and keeps you informed on Telegram.

This guide covers the service: turning it on, setting up a device, sensors, watering, the daily reviews, the page in the web dashboard, the settings and the command. Building a device is described in [Gairdener hardware](gairdener-hardware.md), its firmware in [Gairdener firmware](gairdener-firmware.md). What all services have in common is in [Services](services.md).

> **Warning:** Gairdener opens a water valve with nobody watching. Before leaving it unattended, read [section 8](#8-watering) on the limits and on what happens when a device does not answer, and [section 16](#16-security). Make sure that a valve left open cannot cause damage: a tank of limited size, or a tap you can close by hand, is a sound precaution.

## Contents

- [1. What Gairdener does](#1-what-gairdener-does)
- [2. How it works](#2-how-it-works)
- [3. Requirements and conventions](#3-requirements-and-conventions)
- [4. Turning the service on](#4-turning-the-service-on)
- [5. Setting up a device](#5-setting-up-a-device)
- [6. Sensors](#6-sensors)
- [7. The garden notes](#7-the-garden-notes)
- [8. Watering](#8-watering)
- [9. The two daily reviews](#9-the-two-daily-reviews)
- [10. Events](#10-events)
- [11. The page in the dashboard](#11-the-page-in-the-dashboard)
- [12. The weather forecast](#12-the-weather-forecast)
- [13. Settings reference](#13-settings-reference)
- [14. Command reference](#14-command-reference)
- [15. Files](#15-files)
- [16. Security](#16-security)
- [17. Devices that speak the earlier protocol](#17-devices-that-speak-the-earlier-protocol)
- [18. If something does not work](#18-if-something-does-not-work)

## 1. What Gairdener does

- **It collects readings.** Each device sends, every few minutes, the moisture next to each of its sensors, the voltage of its battery and of its solar panel, and the strength of its Wi-Fi signal. The service stores them and shows their history.
- **It waters.** A device opens its valve for a number of seconds and closes it by itself. A watering can be asked by you (from a terminal or from the dashboard), by Olaf, or by a plan saved in advance.
- **It enforces limits.** The longest single watering, the most seconds per day, the shortest time between two waterings and the lowest battery voltage are settings of the service. Every opening passes them, whoever asks.
- **It lets Olaf decide.** Twice a day Olaf reviews the plants: it reads the sensors, the forecast and your notes, and decides whether to water. Depending on a setting, it asks you first or acts within the limits and reports.
- **It reports problems.** A device that stops sending, a low battery, a watering that failed, a valve that may still be open: the service tells Olaf, and Olaf tells you on Telegram.

What is needed:

- An installed Olaf, on a computer that the devices can reach over the local network.
- At least one device. The reference device is a Raspberry Pi Pico 2 W running MicroPython, with capacitive soil moisture sensors, a latching solenoid valve, a lithium cell and a solar panel. [Gairdener hardware](gairdener-hardware.md) lists the parts and the wiring; [Gairdener firmware](gairdener-firmware.md) describes the program that runs on it. The service starts with no device: you add each one with the procedure of [section 5](#5-setting-up-a-device).
- A Wi-Fi network that covers the place where the device stands. The Pico 2 W uses the 2.4 GHz band.

The web dashboard is optional: everything can be done from a terminal and through Olaf. The dashboard adds a page with charts and buttons ([section 11](#11-the-page-in-the-dashboard)).

## 2. How it works

```
 device (sensors, valve)                         you
        |  Wi-Fi, MQTT                            |  Telegram        browser
        v                                         v                     v
 Gairdener service  <---- olaf gairdener ----  Olaf            web dashboard
   broker, readings,                         (rules, reviews)   (Gairdener page)
   limits, plans      ---- events -------->
```

| Part | What it does |
|---|---|
| **Device** | Reads its sensors and sends the readings. Opens the valve when told, for the seconds it is told, and closes it by itself. Has a safety rule of its own: when it has not reached the computer for a day, it waters a small dose by itself if the soil is very dry. |
| **Service** | A process on Olaf's computer, kept running by the system. It contains the MQTT broker the devices connect to, so no other program has to be installed. It stores the readings as text files, follows every watering until the device confirms that the valve is closed, enforces the limits and runs the plans. |
| **Olaf** | Receives the rules of the service while the service is on, reads its state with the `olaf gairdener` command, and decides. Two scheduled activities ask it for a review every morning and every evening. The service reports problems to it with events. |
| **You** | Talk to Olaf on Telegram, and use the command or the page in the dashboard when you want to look or act yourself. |

Who decides what:

- **The service never decides to water.** It waters when someone asks: you, Olaf, or a plan that one of the two saved.
- **Olaf decides within the autonomy you give it.** With `AUTONOMY=ask`, the default, Olaf proposes each watering and waits for your OK on Telegram. With `AUTONOMY=auto` it waters on its own and tells you afterwards.
- **Every opening passes the limits,** whoever asks for it. They are settings of the service, not rules that Olaf could misread.
- **The device closes its own valve.** The length of a watering travels with the command: the device does not depend on a second command, or on the network, to close.
- **The device has its own safety rule.** A device that has not reached the computer for 24 hours waters a fixed dose when its soil is very dry, at most once a day, so that a failure of the computer or of the network does not leave the plants dry. The rule is on from the start; it can be changed or turned off ([section 8.6](#86-the-safety-rule-of-the-device)).

The service runs independently of Olaf: it keeps collecting readings and running plans while Olaf is busy, stopped or restarting.

## 3. Requirements and conventions

Requirements:

- An installed Olaf that includes the services. If the command `olaf service` answers `Unknown command: service`, update Olaf first (section 11 of [Using Olaf](usage.md)).
- **Rules that mention the services.** New installations have them. An update never modifies your `CLAUDE.md`: if the installer printed the line below, add the rules by hand as described under [Rules for services](usage.md#rules-for-services) in section 11 of [Using Olaf](usage.md), then restart Olaf. Without them Olaf has no instruction on how to treat the events of a service.

  ```text
    [note]    CLAUDE.md has no rules for services: see the usage guide to add them.
  ```

Conventions, the same as in [Using Olaf](usage.md):

- **A terminal on Olaf's computer** is a command line on the computer that hosts Olaf, logged in as the user who installed it. Linux without a screen (for example a Raspberry Pi): connect from your own computer with `ssh <user>@<host>`. Linux with a desktop: open the **Terminal** application. macOS: open **Terminal**. Windows: right-click the **Start** button and select **Terminal** or **Windows PowerShell**.
- To run a command, type or paste it on one line and press Enter. On Linux and macOS, never put `sudo` in front of `olaf`.
- **Olaf's folder** is `~/olaf` on Linux and macOS and `C:\Users\<user>\olaf` on Windows. The messages are quoted as they appear on Linux; on macOS and Windows the paths in them are those of your system.
- If Olaf was installed with a technical name other than the default, the command has that name instead of `olaf`, and so have the names in the messages.
- Text in angle brackets, such as `<name>`, is a placeholder: replace it, brackets included, with the actual value.
- The addresses, dates, values and codes in the examples are examples: your output shows your own. `192.0.2.10` stands for the address of Olaf's computer on your network.
- **A device** has a name, chosen when it is added: 2 to 24 characters, lowercase letters, digits and hyphens, beginning with a letter, such as `balcony`. The name is what the commands refer to and cannot be changed later. A device also has a label, free text of 1 to 40 characters without double quotes or square brackets, such as `Balcony herbs`: it is what Olaf and the messages show, and it can be changed at any time.

## 4. Turning the service on

### 4.1 The settings to look at first

The service works with its default settings. Three are worth a look before the first start; all are described in [section 13](#13-settings-reference).

| Setting | Default | When to change it |
|---|---|---|
| `LATITUDE`, `LONGITUDE` | empty | Set them to have the weather forecast: without a position Olaf decides on the sensors alone. Two decimals are enough ([section 12](#12-the-weather-forecast)). |
| `PORT` | `1883` | Only if another program on Olaf's computer already uses that port, for example another MQTT broker. |
| `AUTONOMY` | `ask` | Leave `ask` until you have seen how Olaf decides ([section 8.3](#83-through-olaf)). |

**In a terminal on Olaf's computer,** with your own position:

```bash
olaf service set gairdener LATITUDE 48.86
olaf service set gairdener LONGITUDE 2.35
```

**Expected result,** for each command:

```text
LATITUDE saved.
```

**If it fails:**

- *`Error: the value is not valid. It must be a number between -90 and 90, with a point for the decimals.`* Write the latitude as degrees with a decimal point, such as `48.86`; south of the equator the number is negative. The longitude is between -180 and 180, negative west of Greenwich.

### 4.2 Turn it on

```bash
olaf service on gairdener
```

**Expected result:**

```text
Olaf now has the rules of this service (skill "gairdener").
Scheduled activity "gairdener-morning" created: every day at 06:00.
Scheduled activity "gairdener-evening" created: every day at 19:00.
The service "gairdener" is on.
```

When no setting was changed before, a first line reads `Settings created with the default values: /home/<user>/olaf/services/gairdener/settings.conf`.

What the command did:

- It registered the process of the service with the system, so that it starts now and at every start of the computer.
- It gave Olaf the rules of the service: how to read the sensors, when to water, what needs your confirmation.
- It created the two daily reviews as scheduled activities ([section 9](#9-the-two-daily-reviews)).
- It created the folder `services/gairdener` in Olaf's folder, with the settings and an empty file of garden notes ([section 15](#15-files)).

If a firewall runs on Olaf's computer, allow incoming connections from the local network on TCP port 1883, and on UDP port 1883 for the automatic discovery described in [section 5.4](#54-what-the-device-does-next).

**If it fails:**

- *`Error: the service "gairdener" did not start. Last lines of log/service-gairdener.log:`* followed by lines of the log. The last line says why: see [section 18](#18-if-something-does-not-work).
- For the other errors of `olaf service`, see [Services](services.md).

### 4.3 Verify

```bash
olaf gairdener status
```

**Expected result:**

```text
Gairdener 1.0.0 - 0 devices; the devices connect to port 1883 of 192.0.2.10
  Limits:    120 s per watering, 600 s per device per day, 30 min between two waterings, battery at least 3300 mV
  Autonomy:  ask (Olaf proposes a watering and waits for the OK)
  Weather:   0 mm of rain in the next 12 hours, 4.4 mm in the next 24 hours, up to 27 °C

No device yet. Add one with: olaf gairdener device add NAME
```

The first line ends with the address, or the addresses, of Olaf's computer on its networks. Without a position the row reads `Weather:   no forecast: the position is not set (LATITUDE and LONGITUDE in the settings)`.

### 4.4 Change a setting, turn the service off

A setting is changed with `olaf service set gairdener <KEY> <value>`, from the **Services** section of the dashboard, or in the file `services/gairdener/settings.conf`. The service reads its settings when it starts: after a change, run `olaf service restart gairdener`. A restart does not lose readings, plans or devices; it cancels the pairing codes that are waiting ([section 5](#5-setting-up-a-device)), and the devices reconnect by themselves within a couple of minutes.

```bash
olaf service off gairdener
```

```text
Olaf no longer has the rules of this service.
Scheduled activity "gairdener-morning" disabled.
Scheduled activity "gairdener-evening" disabled.
The service "gairdener" is off.
```

While the service is off, the devices cannot connect, no reading is stored and no plan is run. A device keeps measuring and, after a day without the service, waters by its safety rule unless the rule was turned off ([section 8.6](#86-the-safety-rule-of-the-device)). The settings, the devices and all the data stay in place and are used again at the next `olaf service on gairdener`.

## 5. Setting up a device

Gairdener starts with no device. This section follows one device from the workbench to its first reading. Nothing is typed into a file and no password is copied by hand: the service gives you a short pairing code, and the device asks for it on a page of its own.

### 5.1 Before you start

- The hardware is assembled as described in [Gairdener hardware](gairdener-hardware.md).
- The firmware is on the device as described in [Gairdener firmware](gairdener-firmware.md).
- The service is on ([section 4](#4-turning-the-service-on)).
- You have a phone or a computer with Wi-Fi at hand, and you know the name and the password of your Wi-Fi network.
- Do the first setup near Olaf's computer, with the device powered from USB or from its battery. Move it to its place afterwards.

### 5.2 Add the device and get the pairing code

Choose a name for the device ([section 3](#3-requirements-and-conventions)) and, if you like, a label.

**In a terminal on Olaf's computer:**

```bash
olaf gairdener device add balcony Balcony herbs
```

**Expected result:**

```text
Device "balcony" added. It waits for its hardware.

  Pairing code:  K7QM-2XRD   (valid until 19:01)

On the device:
  1. Power it. A device that was never set up opens the Wi-Fi network "Gairdener-XXXX".
     To set up again a device that already was: power it first, then, while its light
     blinks fast (the first 5 seconds), hold its BOOTSEL button for 3 seconds.
  2. Join that network with a phone or a computer and open http://192.168.4.1
  3. Enter the name and the password of your Wi-Fi network, and the pairing code.

The device finds this computer by itself and shows as connected in:
  olaf gairdener status
If it does not find it, enter under "Advanced" on that page the address 192.0.2.10 and the port 1883.
A new code, when this one has expired:
  olaf gairdener device pair balcony
```

The command creates the device in the service and prints a pairing code: eight letters and digits, written as two groups of four. The code is valid for 15 minutes, for this device and for one pairing. The steps it lists are those of the next sections. The same can be done from the Gairdener page of the dashboard ([section 11](#11-the-page-in-the-dashboard)).

Until its hardware has paired, the device is listed as waiting:

```text
  balcony - "Balcony herbs": waiting for its device (pairing code valid until 19:01)
```

**If it fails:**

- *`Error: the name of a device is 2-24 characters: lowercase letters, digits and hyphens, starting with a letter.`* Choose a name without capitals, spaces or underscores.
- *`Error: a device "balcony" already exists.`* Choose another name, or ask for a new code for that device ([section 5.9](#59-set-a-device-up-again)).
- *`Error: there are already 16 devices.`* Sixteen is the limit: remove a device you no longer use ([section 5.11](#511-remove-a-device)).

### 5.3 Join the setup network and fill in the page

1. **Power the device.** A device that has never been set up starts in setup mode: its light blinks fast.
2. **Join its Wi-Fi network.** On the phone or the computer, open the Wi-Fi settings and choose the network whose name is `Gairdener-` followed by four characters, such as `Gairdener-A52B`. It has no password. The phone may warn that this network has no Internet access: stay connected to it.
3. **Open the page of the device.** Many phones and computers open it by themselves after joining the network. Otherwise open `http://192.168.4.1` in a browser. Type the address with `http://` in front: the device does not answer on `https://`. The page is titled **Gairdener setup**.
4. **Fill in the fields:**
   - **Wi-Fi network:** choose your network from the list. If it is not in the list, type its name in the field below.
   - **Wi-Fi password:** the password of that network.
   - **Pairing code:** the code of [section 5.2](#52-add-the-device-and-get-the-pairing-code). Capitals, spaces and the hyphen do not matter.
5. **Select Connect.** The page says what happens next, and the setup network disappears: the phone goes back to its usual network.

The part of the page named **Advanced** holds the address and the port of Olaf's computer. Leave the address empty: the device finds the computer by itself. Fill it in only in the cases of [section 5.8](#58-if-the-page-of-the-device-reports-a-failure) and [section 16](#16-security).

In setup mode the valve is kept closed and the device does not water on its own.

### 5.4 What the device does next

The light of the device blinks slowly while it works through three steps:

1. **It joins your Wi-Fi network,** waiting up to 30 seconds.
2. **It finds Olaf's computer** (discovery). The device asks on the local network who runs Gairdener, and the service answers with its address and port.
3. **It pairs.** The device presents the pairing code to the service; the service answers with the name you gave the device and a password generated for it, which nobody ever sees. The device stores both and from then on connects with them. The code is used up at that moment.

A device that found the computer by itself looks for it again at every start, and whenever it has not been able to connect for two minutes: it follows the computer when its address changes. An address typed under **Advanced** is never replaced.

When the light changes to a short flash every few seconds, the device is running and connected. The whole sequence takes up to two minutes. If something goes wrong, the setup network comes back and its page says why: see [section 5.8](#58-if-the-page-of-the-device-reports-a-failure).

| Light | Meaning |
|---|---|
| Fast blink | Setup mode: the device waits for you on its setup network. Also during the first 5 seconds after power-on ([section 5.9](#59-set-a-device-up-again)). |
| Slow blink | The device is joining the Wi-Fi network, looking for the computer or pairing. |
| Short flash every few seconds | Running and connected to the service. |
| Steady | The valve is being switched. |

### 5.5 Verify that the device is connected

```bash
olaf gairdener status
```

**Expected result,** within two minutes of sending the setup page:

```text
Gairdener 1.0.0 - 1 device; the devices connect to port 1883 of 192.0.2.10
  Limits:    120 s per watering, 600 s per device per day, 30 min between two waterings, battery at least 3300 mV
  Autonomy:  ask (Olaf proposes a watering and waits for the OK)
  Weather:   0 mm of rain in the next 12 hours, 4.4 mm in the next 24 hours, up to 27 °C

  balcony - "Balcony herbs": connected, last reading just now, firmware 2.0.0
      Battery    3962 mV (76%), charging
      Valve      closed; today 0 s in 0 waterings, 600 s left
      soil1      52.1 % (ok)
      soil2      34.2 % (dry)
      Failsafe   on: after 24 hours without this computer, 45 s at most once a day when soil1 is below 30%
```

The device is listed as `connected`, and its sensors appeared with its first reading. The valve reads `unknown` until the device has reported its state. A device that still reads `waiting for its device` has not paired: see [section 5.8](#58-if-the-page-of-the-device-reports-a-failure).

### 5.6 Name the sensors

The sensors arrive with the names the firmware gives them: `soil1`, `soil2`. Tell the service what each one measures: Olaf uses the labels in its messages, and does not decide on a sensor that has none.

```bash
olaf gairdener sensor balcony soil1 label Basil
olaf gairdener sensor balcony soil2 label Tomatoes
```

```text
Label of soil1 saved.
```

To find out which sensor is which, hold one in your hand, or dip it in a glass of water, and ask for a reading with `olaf gairdener measure balcony`: after a few seconds `olaf gairdener sensors balcony` shows which value moved. Everything else about sensors is in [section 6](#6-sensors).

### 5.7 Write the garden notes, calibrate, check the safety rule

- **The garden notes** tell Olaf what the sensors cannot: where the device stands, whether rain reaches its plants, how much water the valve gives, the dose you usually give. Fill them in now: [section 7](#7-the-garden-notes).
- **Calibration** fixes what 0% and 100% mean for each moisture sensor. Do it once per sensor, before putting it in the soil: [section 6.4](#64-calibration).
- **The safety rule of the device** is on from the start: after 24 hours without Olaf's computer, the device waters for 45 seconds, at most once a day, when its first moisture sensor reads below 30%. It relies on the calibration. Choose the sensor and the values that suit your plants, or turn the rule off: [section 8.6](#86-the-safety-rule-of-the-device).

The device is ready. From the next review ([section 9](#9-the-two-daily-reviews)) Olaf includes it in its decisions.

### 5.8 If the page of the device reports a failure

When a step of [section 5.4](#54-what-the-device-does-next) fails, the device opens its setup network again. Join it and open `http://192.168.4.1`: the reason is at the top of the page.

| Sentence on the page | What to do |
|---|---|
| `Could not join the Wi-Fi network: check its name and password.` | Type the password again, minding capitals. Check that the network is a 2.4 GHz one and that its signal reaches the device. |
| `The computer was not found on this network.` | Check that the service is running (`olaf service status gairdener`) and that the device and Olaf's computer are on the same network: a guest network, or one that isolates its clients, keeps them apart. Check the firewall of Olaf's computer ([section 4.2](#42-turn-it-on)). The automatic search needs the settings `ADDRESS=0.0.0.0` and `DISCOVERY=yes`, which are the defaults. Otherwise type the address of Olaf's computer under **Advanced**: it is the one at the end of the first line of `olaf gairdener status`. |
| `The pairing code was not accepted: it may have expired. Ask for a new one.` | A code lasts 15 minutes, works once, and is cancelled by a restart of the service. Get a new one with `olaf gairdener device pair balcony` ([section 5.9](#59-set-a-device-up-again)) and type it again. After five wrong codes from the same address in ten minutes, the service refuses that address for ten minutes. |
| `The pairing did not complete: try again.` | The connection dropped during the exchange. Send the form again with the same code; if the code is then refused, get a new one. If it happens repeatedly, move the device closer to the Wi-Fi access point. |

The page also checks what is typed before it accepts the form: `Type the Wi-Fi network and the pairing code.` when one of the two is missing, and `The port must be a number from 1 to 65535.` for the port under **Advanced**.

### 5.9 Set a device up again

To change the Wi-Fi network of a device, to move it to another installation, or to repeat a setup that did not complete:

1. **Ask for a new pairing code:**

   ```bash
   olaf gairdener device pair balcony
   ```

   ```text
   New pairing code for the device "balcony".

     Pairing code:  8SP4-U7SB   (valid until 19:01)
   ```

   The same steps as in [section 5.2](#52-add-the-device-and-get-the-pairing-code) follow. The device keeps its name, its sensors, their labels and its history. The password it uses now keeps working until a device completes the pairing with the new code; then it is replaced. While the code is valid, `olaf gairdener status` shows it under the device: `Pairing    a new pairing code is valid until 19:01`.

2. **Put the device in setup mode.** Disconnect its power and connect it again. During the first 5 seconds its light blinks fast: in that time, press the BOOTSEL button of the Pico and hold it for 3 seconds. The setup network appears. Press the button after connecting the power, not before: a Pico that is powered with the button already held starts as a USB drive instead of running its firmware.
3. Continue from [section 5.3](#53-join-the-setup-network-and-fill-in-the-page).

A replacement board takes the place of a broken one in the same way: the new board, never set up, starts in setup mode by itself, and the board it replaces can no longer connect once the new one has paired.

### 5.10 Through Olaf, on Telegram

The same path can start from the chat. Olaf adds the device, gives you the code and the steps, and tells you when the device has connected.

> **You:** Add my new Gairdener device. It is on the balcony, with the herbs.
>
> **Olaf:** I added it as "balcony", with the label "Balcony herbs". Pairing code: K7QM-2XRD, valid until 19:01. 1. Power the device: it opens the Wi-Fi network "Gairdener-" followed by four characters. 2. Join that network with your phone and open http://192.168.4.1. 3. Type the name and the password of your home Wi-Fi, and the code. Tell me when it is done.
>
> **You:** Done. The light flashes every few seconds.
>
> **Olaf:** "balcony" is connected. First reading: soil1 52%, soil2 34%, battery 3962 mV (76%) and charging, Wi-Fi signal -61 dBm. What does each of the two moisture sensors measure?
>
> **You:** soil1 is the basil, soil2 the tomatoes in the large pot by the wall.
>
> **Olaf:** Saved: soil1 "Basil", soil2 "Tomatoes", with a note about the pot. For the garden notes: does rain reach these pots, and how much water does the valve give?

Olaf then offers to calibrate the moisture sensors with you, and tells you when the daily reviews run and how much it may do alone. If the device does not connect, it asks what the page of the device says and answers as in [section 5.8](#58-if-the-page-of-the-device-reports-a-failure).

- The password of your Wi-Fi network is typed on the page of the device, never in the chat.
- The pairing code may travel in the chat: it works once, for 15 minutes, and only from your local network.
- Olaf adds a device when you ask. It asks for your confirmation before removing a device or pairing one again, and it never runs the commands of [section 5.12](#512-without-the-setup-page-the-settings-file), which print a password.

### 5.11 Remove a device

```bash
olaf gairdener device remove balcony
```

```text
Device "balcony" removed. Its readings stay in the data folder of the service.
```

The device can no longer connect, and its plan is cancelled. Its readings stay in `services/gairdener/data/balcony`; delete that folder by hand if you do not want them. A device added again with the same name continues that history.

### 5.12 Without the setup page: the settings file

A device can also be set up by writing its settings in a file, as described in [Gairdener firmware](gairdener-firmware.md). This suits a device without the setup page ([section 17](#17-devices-that-speak-the-earlier-protocol)), and whoever prefers a file to a page. Add the device with `--manual`: the command prints the password of the device instead of a pairing code.

```bash
olaf gairdener device add --manual bed Vegetable bed
```

**Expected result:**

```text
Device "bed" added.

  Device name:  bed
  Password:     k3VbQx7TzW2mNc8LpRy4HsJd
  Server:       192.0.2.10, port 1883

The password is shown only now: copy it into the file settings.py of the device
(see the firmware guide of Gairdener). A lost password is replaced with:
  olaf gairdener device password bed
```

Copy the four values into the file `settings.py` of the device: `DEVICE_NAME`, `PASSWORD`, `BROKER` (the address of the server) and `PORT`, next to the name and the password of your Wi-Fi network. The password is shown this one time: the service keeps only a fingerprint of it. If it is lost, `olaf gairdener device password bed` generates a new one and prints it in the same way, after the line `New password for the device "bed". The previous one no longer works.`

Run these two commands yourself, in a terminal: Olaf does not run them, because a password is never written in a message.

## 6. Sensors

### 6.1 How sensors appear

A device describes its sensors by the readings it sends: there is nothing to declare in the service. Each value becomes a sensor the first time it arrives.

```bash
olaf gairdener sensors balcony
```

```text
Sensors of balcony ("Balcony herbs") - last reading just now
  soil1   Basil     52.1 %      ok        dry below 45, wet above 80; raw 35849
  soil2   Tomatoes  34.2 %      dry       dry below 40, wet above 85; raw 41398; note: Large pot, next to the wall
  vbat    vbat      3962 mV
  vpanel  vpanel    5580 mV
  rssi    rssi      -61 dBm
  uptime  uptime    (off)
```

| Kind | Sent by the reference device | Meaning |
|---|---|---|
| Moisture, in percent | `soil1`, `soil2` | The moisture next to the sensor, relative to its calibration. `raw` is the electrical value the percentage is computed from. |
| Voltage, in millivolts | `vbat`, `vpanel` | The battery and the solar panel. `olaf gairdener status` turns the battery voltage into a charge percentage for a single lithium cell, and reads `charging` when the panel is more than 200 mV above the battery. |
| Signal, in dBm | `rssi` | The strength of the Wi-Fi signal at the device. Around -60 is good; below -80 the connection becomes unreliable. |
| Seconds | `uptime` | The time since the device last started. A value that keeps falling back to zero means that the device restarts. |

A device of your own design can also send temperatures (°C) and pressures (hPa): the names of the values are described in [Gairdener firmware](gairdener-firmware.md). A device has at most 24 sensors.

### 6.2 Labels, notes, switching a sensor off

| Command | Effect |
|---|---|
| `olaf gairdener sensor balcony soil2 label Tomatoes` | Says what the sensor measures. Prints `Label of soil2 saved.` |
| `olaf gairdener sensor balcony soil2 note Large pot, next to the wall` | A note of up to 300 characters, shown with the sensor. Prints `Note of soil2 saved.` Without text, the note is removed. |
| `olaf gairdener sensor balcony uptime off` | The sensor is ignored: its level is not computed and Olaf does not count it. Its readings are still stored. Prints `Sensor uptime of "balcony" is off.` Turn it on again with `on`. |

Switch off a moisture sensor that is not in the soil, or that has broken: otherwise Olaf sees a plant that is permanently dry.

### 6.3 Thresholds and levels

Every moisture sensor has two thresholds, in percent. New sensors start with 40 and 85.

```bash
olaf gairdener sensor balcony soil1 limits 45 80
```

```text
Thresholds of soil1 saved: dry below 45%, wet above 80%.
```

The service turns the value and the thresholds into a level, shown in brackets by `olaf gairdener status`:

| Level | When | What Olaf does |
|---|---|---|
| `critical` | Below half of the dry threshold | Waters now, at any time of the day, with a small dose |
| `dry` | Below the dry threshold | Waters at the next good moment |
| `ok` | Between the two thresholds | Nothing, unless the trend says the soil will be dry before the next review |
| `wet` | Above the wet threshold | Does not water; tells you if it lasts for days |

Set the thresholds for the plant next to the sensor. As a starting point: Mediterranean herbs (rosemary, thyme, sage, lavender) prefer to dry out between waterings, with a dry threshold around 30; basil, parsley, lettuce and other leafy plants want even moisture, with a dry threshold of 40 to 50; tomatoes, cucumbers and courgettes in fruit do best between 50 and 80; succulents are watered rarely, below 15 to 20.

**If it fails:**

- *`Error: the dry threshold must be lower than the wet threshold.`* The first number is the dry threshold, the second the wet one.
- *`Error: only a moisture sensor has dry and wet thresholds.`* The sensor named is a voltage, a signal or another kind.
- *`Error: the device "balcony" has no sensor "soil9".`* Check the names with `olaf gairdener sensors balcony`.

### 6.4 Calibration

A capacitive moisture sensor gives an electrical value, and every sensor gives slightly different ones. Calibration records the value of each sensor in dry air and in water; the device computes the percentage between the two.

1. Hold the sensor in the air, clean and dry. Run `olaf gairdener measure balcony`, wait a few seconds, and read its `raw` value with `olaf gairdener sensors balcony`. This is the dry value.
2. Dip the sensor in a glass of water up to the line marked on it, never above the electronics. Read the `raw` value again. This is the wet value.
3. Send both to the device:

   ```bash
   olaf gairdener device calibrate balcony soil1 52000 21000
   ```

   ```text
   The device "balcony" confirmed the calibration of soil1.
   ```

The device stores the calibration and applies it from the next reading. The readings already stored are not recomputed.

**If it fails:**

- *`Error: the device "balcony" is not connected.`* The calibration is stored on the device: it must be connected.
- *`Error: the device did not confirm the settings within 10 seconds.`* Repeat the command; if it happens again, see [section 18](#18-if-something-does-not-work).
- *`Error: the dry and wet values of soil1 cannot be equal.`* The sensor gave the same value in air and in water: check its wiring.

### 6.5 Reading the moisture correctly

- **The percentage is relative, not a quantity of water.** 0 is the sensor in dry air and 100 is the sensor in water. Two sensors are not comparable with each other: compare each one with its own thresholds and with its own past.
- **The trend says more than the value.** A slow, steady fall is normal drying. A sudden rise is a watering or rain. `olaf gairdener history balcony soil2 --hours 48` shows both ([section 14](#14-command-reference)).
- **A value that does not make sense is a sensor, not a plant.** A value fixed at 0 or at 100, one that jumps without reason, or one that does not move for days points to a sensor out of the soil, unplugged or broken.
- **After a watering, the sensor next to a dripper rises within minutes.** If nothing has moved after half an hour, the water did not arrive: an empty tank, a closed tap, a loose hose, the valve.

## 7. The garden notes

The file `services/gairdener/garden.md` in Olaf's folder holds what the sensors cannot tell. Olaf reads it before every decision about watering, and what it says comes before Olaf's general knowledge of plants. The service creates it with these headings:

```text
# Garden notes

Olaf reads these notes before every decision about watering. Write here what the
sensors cannot tell.

## Devices

For each device: where it is, whether rain reaches its plants, and how much water
its valve gives (for example "about one litre every 30 seconds, over six drippers").

-

## Plants

For each sensor: the plant it sits next to, the size of the pot or of the bed,
when it was planted.

-

## Preferences

- Preferred time for watering:
- Times to avoid:
- Usual dose in seconds:

## Notes

```

What matters most:

- **Whether rain reaches the plants.** Olaf skips a watering when rain is expected, but only for plants in the open. Pots under a roof get none.
- **How much water a second of open valve gives.** The dose is a number of seconds; what it means depends on your pump, pressure and drippers.
- **The usual dose.** Without one, Olaf starts with 30 seconds and adjusts on what the sensors show afterwards.
- **What you want.** Times to avoid, plants to keep on the dry side, a holiday during which nobody can refill the tank.

Edit the file with a text editor (see "Editing a file" in section 7 of [Using Olaf](usage.md)), from the Gairdener page of the dashboard, or by telling Olaf on Telegram: when you tell it something lasting about the plants, it adds it to the notes. The file is free text: keep or change the headings as you like.

## 8. Watering

### 8.1 By hand

```bash
olaf gairdener water balcony 30 --why "Tomatoes dry, no rain before the evening"
```

**Expected result:**

```text
The valve of "balcony" is open: it closes after 30 seconds.
```

The command waits until the device confirms that the valve is open, which takes some seconds: a latching valve is switched by a pulse that the device prepares first. The valve then closes by itself. The reason after `--why` is optional and goes into the journal of the service; put it in quotes.

While the valve is open, `olaf gairdener status` shows it:

```text
      Valve      OPEN since 18:35, until 18:36; today 30 s in 1 watering, 570 s left
```

To close the valve before its time:

```bash
olaf gairdener close balcony
```

```text
The valve of "balcony" is closed.
```

Closing is always allowed, passes no limit and needs no confirmation, also for Olaf. The page in the dashboard has the same two actions as buttons ([section 11](#11-the-page-in-the-dashboard)).

### 8.2 The limits

Every request to open a valve is checked by the service, whoever makes it: you, the dashboard, Olaf, a plan. A request that does not pass is refused with its reason, and the refusal is recorded in the journal of the service.

| Check | Setting, default | Refusal |
|---|---|---|
| A single watering is not longer than the limit | `MAX_DOSE_SECONDS`, 120 | `The dose is longer than the limit of 120 seconds.` |
| The waterings of one device in one day do not exceed the limit | `MAX_DAILY_SECONDS`, 600 | `The daily limit of 600 seconds would be exceeded: 540 used today.` |
| Enough time has passed since the previous watering of the device | `MIN_INTERVAL_MINUTES`, 30 | `The previous watering ended 12 minutes ago: the minimum interval is 30 minutes.` |
| The battery of the device is charged enough | `MIN_BATTERY_MV`, 3300 | `The battery is low (3250 mV): the minimum is 3300 mV.` |
| The device is connected | | `The device "balcony" is not connected.` |
| The valve is not already open | | `The valve of "balcony" is already open.` |

In a terminal the sentence follows `Error:`, as in `Error: the dose is longer than the limit of 120 seconds.`

- The day is the calendar day of the clock of Olaf's computer. What counts is the time the valve really stayed open, including a watering closed early and an opening made by the device itself.
- The battery is checked on a reading at most one hour old. A device without a battery sensor is not checked.
- An opening made by the device itself, by its safety rule or at its console, is not asked to the service and cannot be refused. The service records it, counts it, and sends a closing command if the valve is still open after `MAX_DOSE_SECONDS`.
- Olaf's rules tell it to treat a refusal as an answer: it does not split a dose or wait out the interval to get around a limit, and it tells you what was refused.

### 8.3 Through Olaf

The setting `AUTONOMY` says how much Olaf may do alone. `olaf gairdener status` shows it.

**`ask`, the default.** Olaf proposes each watering, and each plan that contains one, and waits for your explicit OK on Telegram. With no answer, it does not water.

> **Olaf:** Morning review. Basil 52%, fine. Tomatoes 34%, below their dry threshold of 40% and falling since yesterday; no rain before Friday. I propose to water "Balcony herbs" for 30 seconds now. Do you confirm?
>
> **You:** OK
>
> **Olaf:** Done: the valve was open for 30 seconds and is closed. Today's total is 30 of 600 seconds. I will look at the Tomatoes sensor again in half an hour.

**`auto`.** Olaf waters and saves plans on its own, within the limits, and tells you afterwards. It still asks when something is unusual: a dose larger than the usual one, a sensor it does not trust, a refusal of the service.

> **Olaf:** Morning review. Tomatoes were at 34%, below their dry threshold, with no rain before Friday: I watered "Balcony herbs" for 30 seconds at 06:02. Twenty minutes later the sensor reads 57%. Basil 52%, battery 76% and charging.

In both modes:

- closing a valve, asking for a reading, adding a note and cancelling a plan need no confirmation;
- thresholds, calibration, the interval between readings and the safety rule of a device are changed only when you ask;
- a device is added when you ask ([section 5.10](#510-through-olaf-on-telegram)); removing one, or pairing one again, needs your confirmation;
- turning the service on or off and changing its settings, `AUTONOMY` included, are critical operations: Olaf does them only after your confirmation, like for every service.

How Olaf decides is written in the rules it receives from the service. In short: the default is not to water. It waters when an enabled moisture sensor is `dry` or `critical`, or is falling fast enough to be dry before the next review with no rain coming. It does not water when 2 mm of rain or more are expected within 12 hours on plants in the open, when the soil is `wet` or still rising, when a reading is suspicious or more than an hour old, or when the battery is low. It prefers the early morning, then the evening, and two short doses half an hour apart to a long one. After each watering it compares the moisture before and after and records what it learned.

The `auto` mode depends on rules that the model follows, not on a technical control. The limits of [section 8.2](#82-the-limits) are the technical control: set them so that the most Olaf could water in a day is harmless.

### 8.4 With a plan

A plan is a list of waterings and readings at set times, for one device. The service runs it without Olaf: at each time it sends the command, and each watering passes the limits again at that moment.

```bash
olaf gairdener plan set balcony --why "Tomatoes dry, no rain until Friday" "2026-12-09 06:15 water 30" "2026-12-09 06:50 water 30" "2026-12-09 19:00 measure"
```

**Expected result:**

```text
Plan 1 saved.
Plan 1 of balcony (command, saved 2026-12-08 18:36, until 2026-12-09 20:00)
  Reason: Tomatoes dry, no rain until Friday
   1  2026-12-09 06:15  water 30 s   pending
   2  2026-12-09 06:50  water 30 s   pending
   3  2026-12-09 19:00  measure      pending
```

- Each action is one quoted text: a date, a time, then `water` and the seconds, or `measure`, which asks the device for a reading at that time. Times are local times of Olaf's computer.
- A device has one plan: a new plan replaces the previous one. A plan holds at most 48 actions and ends at most 7 days from now. Without `--until "YYYY-MM-DD HH:MM"` it ends one hour after its last action.
- An action is run at its time, or up to 10 minutes late when the device or the service was not available. After that it is recorded as `missed` and Olaf is told.
- The state of an action is `pending`, `running`, `done`, `failed` (refused by a limit, or not confirmed by the device), `missed` or `skipped` (the plan was replaced or cancelled first).

`olaf gairdener plan` shows the plans of all devices; `olaf gairdener plan cancel balcony --why "Rain arrived earlier than expected"` cancels one and prints `Plan 1 of "balcony" cancelled.`

**If it fails:**

- *`Error: this is not an action: "…". An action is "YYYY-MM-DD HH:MM water SECONDS" or "YYYY-MM-DD HH:MM measure".`* Write each action in that form, in quotes.
- *`Error: action 1: the time (2020-01-01 06:15) is already past.`* Check the date.
- *`Error: action 1: the dose must be between 1 and 120 seconds.`* The dose exceeds `MAX_DOSE_SECONDS`.
- *`Error: the plan waters for 660 seconds on 2026-12-09: the daily limit is 600 seconds.`* The waterings of one day exceed `MAX_DAILY_SECONDS`.
- *`Error: the plan ends before its last action.`* The time after `--until` is earlier than an action.
- *`Error: a plan cannot end more than 7 days from now.`* Shorten the plan.

### 8.5 When the device does not answer

The service follows every watering until the device reports that the valve is closed.

- **The opening is not confirmed within 40 seconds.** The service sends a closing command, records the watering as failed and does not count its dose. Olaf receives `watering of "Balcony herbs" failed: the device did not confirm the opening.`
- **The closing is not reported.** The device closes its valve by itself when the seconds have passed. If its report has not arrived 40 seconds after that time, the service sends a closing command and repeats it every 20 seconds. After four commands without an answer, Olaf receives `the valve of "Balcony herbs" may still be open: the device did not confirm the closing. Check it.`, or `the device disconnected during a watering.` in place of the middle part. The service asks again each time the device reconnects.
- **Until a closing is confirmed** the valve is considered open, and every watering of that device is refused with `The valve of "balcony" is already open.`
- **A closing asked while the device is away** is remembered: `Error: the device "balcony" is not connected: the valve will be closed as soon as it reconnects.`

On the valve alert Olaf's rules tell it to run `olaf gairdener close` at once and to write to you immediately. If the closing is still not confirmed, the tap has to be closed by hand.

### 8.6 The safety rule of the device

A device waters on its own when it has not reached Olaf's computer for a long time, so that a failure of the computer or of the network does not leave the plants dry. The rule is part of the firmware and is **on from the first start**, with these values:

| What | Default |
|---|---|
| Time without the computer before the rule applies | 24 hours |
| Sensor the device looks at | its first moisture sensor (`soil1`) |
| It waters when the moisture is below | 30% |
| Dose | 45 seconds |
| Doses | at most one every 24 hours |
| Battery, when it is measured, at least | 3300 mV |

The device reports its rule to the service at every connection, and `olaf gairdener status` shows it under the device:

```text
      Failsafe   on: after 24 hours without this computer, 45 s at most once a day when soil1 is below 30%
```

> **Warning:** the rule decides on the percentage of the sensor, and the percentage means something only after the sensor has been calibrated ([section 6.4](#64-calibration)). Calibrate the moisture sensors before the device is left alone, or turn the rule off until you have. A watering by this rule is not asked to the service: the limits of [section 8.2](#82-the-limits) do not apply to it, only the dose set here and the longest opening the firmware allows.

**To change the rule:**

```bash
olaf gairdener device failsafe balcony on soil2 25 30 --after 12
```

```text
The device "balcony" confirmed: after 12 hours without this computer, it waters for 30 seconds, at most once a day, when soil2 is below 25%.
```

The four values are the sensor to watch, the moisture below which to water, the dose in seconds, and with `--after` the hours without contact (the value in use when omitted). `--battery <millivolts>` sets the battery voltage below which the device does not water. The dose cannot exceed `MAX_DOSE_SECONDS`.

**To turn the rule off:**

```bash
olaf gairdener device failsafe balcony off
```

```text
The device "balcony" confirmed: it never waters on its own.
```

The device must be connected for both commands, and it keeps what it was told also after a restart. A board that takes the place of another ([section 5.9](#59-set-a-device-up-again)) starts with the default rule again: check the `Failsafe` row after pairing it.

When the device reaches the computer again, it reports how many times it watered, and Olaf is told ([section 10](#10-events)).

## 9. The two daily reviews

Turning the service on creates two scheduled activities ([Scheduled activities](scheduling.md)):

| ID | Name | When | What Olaf does |
|---|---|---|---|
| `gairdener-morning` | Gairdener morning review | Every day at 06:00 | Reads the state, the sensors, the garden notes, the forecast for 48 hours and the journal of the last day. Judges every enabled moisture sensor against its thresholds and its trend. Decides, device by device: nothing, a watering now, or a plan for the day, following the autonomy. Writes to you how the plants are, the weather that matters, what it decided and why, and anything wrong. |
| `gairdener-evening` | Gairdener evening check | Every day at 19:00 | Checks that the waterings of the day took place and that the soil answered. Decides an evening watering if a sensor is dry and no rain is coming. Writes one line when there is nothing to report. |

They are ordinary scheduled activities, and from their creation they are yours:

- **To change the time,** use the **Schedule** section of the dashboard, or edit the `when` line of the file `schedule/gairdener-morning.md` in Olaf's folder (section 7 of [Scheduled activities](scheduling.md)). Early morning is the best time to water: keep the morning review before the hot hours.
- **To suspend one,** run `olaf schedule off gairdener-evening`; `olaf schedule on gairdener-evening` resumes it.
- **To see the next and the last run,** run `olaf schedule`.
- **Turning the service off disables both;** turning it on again enables the ones it had disabled. One that you suspended yourself stays suspended. One that you removed is not created again.

A review is delivered only while Olaf is running, and is skipped when it cannot be delivered within 15 minutes of its time. The plans of [section 8.4](#84-with-a-plan) do not have this limit: they are run by the service.

Between the reviews you can ask at any time:

> **You:** How are the plants?
>
> **Olaf:** Basil 58%, tomatoes 61% after this morning's 30 seconds. Battery 3.96 V and charging. Rain is expected tomorrow night, so I do not plan to water tomorrow evening.

## 10. Events

When something needs attention, the service sends Olaf one line that begins with `[Service event "Gairdener"]`. Olaf assesses it with the rules of the service, writes the entry in its journal and tells you on Telegram what you need to know.

| Event | When | What Olaf does |
|---|---|---|
| `device "Balcony herbs" has been silent for 31 minutes.` | No reading for longer than `SILENT_MINUTES` | Looks at the last battery and signal values and tells you. Decides nothing for that device until it is back. |
| `device "Balcony herbs" is back after 47 minutes of silence.` | The first reading after a silence | Checks the values and tells you in one line. |
| `the battery of "Balcony herbs" is low: 3250 mV (8%).` | A battery reading below `MIN_BATTERY_MV`, once a day | Tells you, and says whether the panel has been charging. Watering stays refused below the limit. |
| `watering of "Balcony herbs" failed: the device did not confirm the opening.` | A watering that did not take place. Other reasons: `the device was busy.`, `the device refused the command.`, `it was stopped before the valve opened.`, or the refusal of a limit for a watering of a plan | Reads the journal of the service and asks for a reading to see whether the device answers. Tries again once at most, and tells you. |
| `the valve of "Balcony herbs" may still be open: the device did not confirm the closing. Check it.` | [Section 8.5](#85-when-the-device-does-not-answer) | Runs `olaf gairdener close` at once and writes to you immediately. |
| `planned watering of "Balcony herbs" at 06:15 was missed: The device "balcony" is not connected.` | An action of a plan could not be run within 10 minutes of its time | Judges whether the watering is still needed, with the usual rules and the autonomy, and tells you. |
| `"Balcony herbs" watered on its own 2 times while this computer was unreachable.` | The device reports what its safety rule did | Finds out why the device could not reach the computer, and tells you. |
| `watering of "Balcony herbs" done: 30 seconds (plan).` | Every completed watering, only with `REPORT=all` | Tells you in one line if you did not already know. |

- With `REPORT=problems`, the default, the last event is not sent: a watering that went well is recorded in the journal of the service and nothing else.
- The names between quotes are the labels of your devices. The sentences are fixed: a device cannot put text of its own into an event.
- A newer event about the same matter of the same device replaces an older one that is still waiting. An event waits while Olaf is not ready and expires after 6 hours; the valve alert and the report of the safety rule wait up to 24 hours. A service sends at most 12 events per hour. These limits are described in [Services](services.md).

## 11. The page in the dashboard

The service has a page in the web dashboard: the state of the garden, the charts of the sensors, and buttons for what the `olaf gairdener` command does. The dashboard is optional and must be on: see [The web dashboard](dashboard.md).

**To open it:** in the dashboard, select **Services**, then **Open** on the card of Gairdener. The address is the one of the dashboard followed by `/services/gairdener/`, for example `http://127.0.0.1:8484/services/gairdener/`.

![The Garden section of the Gairdener page: the summary and the cards of two devices, each with battery, valve, watering of today, moisture charts, other readings and plan](images/gairdener-page.png)

- The page requires the sign-in of the dashboard, and whoever is signed in can use every button on it.
- It updates by itself. The label at the top right reads **Running**, and the line at the bottom gives the time of the last update, on the clock of Olaf's computer. The button **Dashboard** leads back to the dashboard.
- While the service is off, or its process has stopped, the page shows `Gairdener is not running` with the command that turns it on, and keeps trying.
- What is done from the page is recorded in the journal of the service with the word `dashboard`, and passes the same limits as everything else: a refusal is shown with the sentence of [section 8.2](#82-the-limits).

The page has four sections: **Garden**, **Journal**, **Devices** and **Garden notes**.

### 11.1 Garden

At the top, four facts: the **Devices** (how many, and how many are waiting to be set up), the **Weather** (the rain expected in the next 12 and 24 hours), the **Limits**, and **Who decides a watering**. The last three are settings of the service: they are changed in the dashboard, section **Services**, **Settings** of Gairdener.

Below, one card for each device, with its label, its state (**Connected**, **Not connected**, **Waiting for its device**, and **Silent** when it has stopped sending) and the time of its last reading.

| Element | Meaning |
|---|---|
| **Battery** | The voltage and the charge, **Charging** or **Not charging**, and a remark when it is too low for a watering. |
| **Valve** | **Open** with the time it opened and the time left, **Opening** while the device has not confirmed yet, **Closed**, or **Unknown** when the device has not reported its valve yet. |
| **Watering today** | The seconds used today, the seconds left, and the last watering. |
| **Water** | Opens the valve. A window asks for the **Seconds** and, optionally, a **Reason** that goes into the journal. The notice `Watering of "Balcony herbs" requested: 30 seconds.` follows, and the card shows the valve opening and closing. |
| **Close valve** | Closes the valve now. |
| **Read now** | Asks the device for a reading: it arrives within a few seconds. |
| **Sensors** | Each moisture sensor has a tile with its value, its level, its thresholds and a chart; the other sensors follow, each with its chart. **24 hours**, **7 days** and **30 days** choose the period of the charts. A chart marks the waterings of the period; **Readings as a table** shows the same values as text. |
| **Edit**, on a sensor | Its **Label**, its **Note**, the thresholds **Dry below** and **Wet above**, and the switch that turns the sensor on or off ([section 6](#6-sensors)). |
| **Plan** | The active plan with its actions and their outcome, or `No active plan.` **New plan** builds one from rows of date, time and action; **Cancel plan** cancels the active one ([section 8.4](#84-with-a-plan)). |

A device that has not paired yet shows, in place of all this, the buttons **Show the steps** and **New code**.

![The window of the Water button for the device "Balcony herbs": 30 seconds, a reason, and the hint with the limits that apply](images/gairdener-water.png)

### 11.2 Journal

What happened, newest first: waterings, refusals, alerts, plans, changes to the devices, and the notes written by you or by Olaf. **Add a note** writes a line of your own, about one device or about **The whole garden**. The list starts with the most recent entries; **Show the last 7 days** extends it.

![The Journal section of the Gairdener page: the field to add a note and the entries of the last day, with plans, notes, an alert, a refusal and waterings](images/gairdener-journal.png)

### 11.3 Devices

![The Devices section of the Gairdener page: two connected devices with their facts, their Failsafe rule and their buttons, and a device waiting for its hardware](images/gairdener-devices.png)

The first line gives the port and the address the devices connect to. Each device is a row with its label, its name, its state, its firmware, model and hardware number, and its safety rule as the device reported it: `Failsafe on: …` with its values, or `Failsafe off: the device never waters on its own.`

| Button | Action |
|---|---|
| **Add a device** | The guided procedure of [section 5](#5-setting-up-a-device), in four steps. **Name:** the name and the label. **Pairing code:** the code, the time it stays valid, and the three steps to do on the device. **Connection:** the page waits and ticks off the pairing, the connection and the first reading. **Sensors:** what each moisture sensor measures. The window can be closed while the device connects: the device stays in the list as **Waiting for its device**, with the same steps. |
| **Show the steps**, **New code** | For a device that waits: the steps again, and a new pairing code. A code is displayed only when it is created: after the page was reloaded, ask for a new one, which replaces the earlier one. |
| **Settings** | For a connected device with the current firmware: the seconds between two readings, the calibration of a moisture sensor (the window shows the raw value the sensor gives now) and the safety rule, called **Failsafe** on the page. Each part is saved when the device confirms it, within 10 seconds. |
| **Pair again** | A new pairing code for a device that is already set up ([section 5.9](#59-set-a-device-up-again)). |
| **New password** | For a device set up from a file: after a confirmation, shows a new password once, with **Copy the password**. The password in use stops working at once. |
| **Change label** | The label of the device. |
| **Remove** | Removes the device, after a confirmation ([section 5.11](#511-remove-a-device)). |

In the first step of **Add a device**, the link **I set devices up with a file** adds the device as `olaf gairdener device add --manual` does, and shows its password once ([section 5.12](#512-without-the-setup-page-the-settings-file)).

The second step of **Add a device**, with the pairing code and the steps to do on the device:

![The "Add a device" window at step 2 of 4: the pairing code, the time it stays valid, the three steps to do on the device and the address to type if the device does not find the computer](images/gairdener-add-device.png)

The last step, after the device has paired, connected and sent its first reading:

![The "Add a device" window at step 4 of 4: the sensors of the new device with their first values, and the fields that say what each moisture sensor measures](images/gairdener-add-device-connected.png)

The **Settings** window of a device:

![The Settings window of the device "Balcony herbs": the seconds between two readings, the calibration of a moisture sensor with its raw value, and the failsafe with its values](images/gairdener-settings.png)

### 11.4 Garden notes

The text of `services/gairdener/garden.md` ([section 7](#7-the-garden-notes)). **Save** writes the file and answers `Saved.`; **Reload** reads it again and discards what was not saved. If the file was changed in the meantime, by Olaf or in an editor, the page does not overwrite it: it says so, and adds `Your text is still here: copy what you want to keep, then press Reload.`

## 12. The weather forecast

With a position in the settings, the service reads the forecast from [Open-Meteo](https://open-meteo.com), a public weather service that needs no account and no key.

- **What is sent.** The latitude and the longitude of the settings, rounded to two decimals (about one kilometre), and the list of the values asked for: temperature, precipitation, probability of precipitation and evapotranspiration, hour by hour, for three days. Nothing else: no name, no reading, no identifier of the installation. As for every connection, Open-Meteo sees the public IP address the request comes from.
- **How often.** When the service starts, then every 30 minutes, and when a forecast is asked for and the stored one is older than that.
- **What is done with it.** `olaf gairdener status` shows the rain expected in the next 12 and 24 hours and the highest temperature; `olaf gairdener weather` shows the hours ([section 14](#14-command-reference)). Olaf reads both. The service itself does not act on the forecast.
- **Without a position** there is no request and no forecast: `No weather forecast. The position is not set: set LATITUDE and LONGITUDE in the settings of the service.`
- **Without a connection** the last forecast read is used for up to 6 hours. After that: `No weather forecast. The weather forecast could not be read.` The log of the service records each failed request. Olaf then decides on the sensors alone, and says so.

## 13. Settings reference

The settings are in `services/gairdener/settings.conf` in Olaf's folder. Show them with `olaf service settings gairdener`; change one with `olaf service set gairdener <KEY> <value>` or from the **Services** section of the dashboard; then run `olaf service restart gairdener`.

| Key | Values | Default | Meaning |
|---|---|---|---|
| `ADDRESS` | An IPv4 address | `0.0.0.0` | The address of Olaf's computer on which the devices connect. `0.0.0.0` means every network the computer is connected to. |
| `PORT` | 1024 to 65535 | `1883` | The port on which the devices connect. It is the standard MQTT port: change it only if another program uses it. |
| `DISCOVERY` | `yes`, `no` | `yes` | Let the devices find this computer: a device asks on the local network where the computer is, and the service answers ([section 5.4](#54-what-the-device-does-next)). It works only with `ADDRESS=0.0.0.0`. With `no`, the address of the computer is typed on the setup page of the device. |
| `LATITUDE` | -90 to 90, or empty | empty | For the weather forecast, with a point for the decimals, such as `48.86`. Empty: no forecast. |
| `LONGITUDE` | -180 to 180, or empty | empty | For the weather forecast, such as `2.35`. |
| `AUTONOMY` | `ask`, `auto` | `ask` | `ask`: Olaf proposes a watering and waits for your OK. `auto`: Olaf waters on its own, within the limits, and reports. |
| `MAX_DOSE_SECONDS` | 1 to 3600 | `120` | No opening of a valve lasts longer than this, whoever asks for it. |
| `MAX_DAILY_SECONDS` | 1 to 86400 | `600` | The most seconds of watering for one device in one day. |
| `MIN_INTERVAL_MINUTES` | 0 to 1440 | `30` | A device is not watered again before this time has passed since its previous watering. `0`: no minimum. |
| `MIN_BATTERY_MV` | 0 to 5000 | `3300` | Below this battery voltage the valve is not opened and the low battery is reported. `0`: no check. |
| `SILENT_MINUTES` | 5 to 1440 | `30` | A device that sends nothing for this long is reported to Olaf. Keep it well above the interval between two readings of the device. |
| `REPORT` | `problems`, `all` | `problems` | What is reported to Olaf: problems only, or every completed watering too. |
| `KEEP_DAYS` | 0 to 3650 | `365` | Readings older than this are deleted. `0`: keep everything. |

A value that is not valid is refused with the reason, for example `Error: the value is not valid. It must be one of: ask, auto.` If the file is edited by hand and a value in it is not valid, the service does not start, and its log says which one.

Two settings are kept on each device, and are sent to it by the service:

| Command | Meaning |
|---|---|
| `olaf gairdener device interval balcony 600` | The seconds between two readings, from 60 to 3600. A longer interval saves battery. Prints `The device "balcony" confirmed: one reading every 600 seconds.` |
| `olaf gairdener device failsafe …` | The safety rule of [section 8.6](#86-the-safety-rule-of-the-device). |

## 14. Command reference

`olaf gairdener` asks the running service. Times are local times of Olaf's computer. Every command accepts `--json`, which prints the answer of the service as one line of JSON, with times as seconds since 1 January 1970 UTC. A command that fails prints a line that begins with `Error:` and ends with exit code 1.

### State and readings

| Command | What it prints |
|---|---|
| `olaf gairdener` or `olaf gairdener status` | The limits, the autonomy, the weather in short, and for each device the connection, the battery, the valve, today's waterings, the moisture sensors and the plan ([section 5.5](#55-verify-that-the-device-is-connected)). |
| `olaf gairdener sensors [<device>]` | Every sensor with its value, label, thresholds, raw value and note ([section 6.1](#61-how-sensors-appear)). |
| `olaf gairdener history <device> <sensor> [--hours <n>]` | The readings of one sensor over the last hours, 24 when omitted. |
| `olaf gairdener weather [--hours <n>]` | The forecast hour by hour, 24 hours when omitted, 72 at most. |
| `olaf gairdener journal [--hours <n>]` | What happened in the last hours, 24 when omitted. |
| `olaf gairdener measure <device>` | Asks the device for a reading now. Prints `Reading requested from "balcony": it arrives within a few seconds.` |
| `olaf gairdener note [--device <device>] <text>` | Adds a line to the journal of the service. Prints `Note added to the journal.` |

```bash
olaf gairdener history balcony soil2 --hours 24
```

```text
History of soil2 ("Tomatoes") of balcony, last 24 hours: 287 readings
  Now 22.4 %, at the start 44.8 % (change -22.4); lowest 22.4, highest 54.1, average 38.64
  Waterings in the period: 1
    2026-12-08 07:35   30 s (plan)
  Averages over 1 hour:
    2026-12-07 18:00   44.4
    2026-12-07 19:00   43.4
    …
    2026-12-08 06:00   31.4
    2026-12-08 07:00   40.3
    2026-12-08 08:00   53.2
    …
    2026-12-08 17:00   25.7
    2026-12-08 18:00   23
```

The list holds about 24 lines: each line is the average of 15 minutes for a period of up to 6 hours, and of a longer interval for a longer period.

```bash
olaf gairdener weather --hours 6
```

```text
Weather forecast (Open-Meteo, read at 18:35)
  Next 12 hours: 0 mm of rain. Next 24 hours: 4.4 mm of rain, up to 27 °C, evapotranspiration 1.9 mm.

  Hour                 °C   Rain mm  Chance   ET0 mm
  2026-12-08 18:00   16.8         0     10%        0
  2026-12-08 19:00     18         0     10%        0
  2026-12-08 20:00   19.4         0     10%     0.06
  2026-12-08 21:00     21         0     10%     0.12
  2026-12-08 22:00   22.6         0     10%     0.18
  2026-12-08 23:00     24         0     10%     0.22
```

The columns are the temperature, the rain of the hour, its probability and the evapotranspiration, which is the water that soil and plants lose to the air.

```bash
olaf gairdener journal
```

```text
2026-12-08 18:35  watering balcony: Watering requested: 30 seconds (command): Tomatoes dry, no rain before the evening
2026-12-08 18:35  refused  balcony: Watering of 10 seconds refused (command): The valve of "balcony" is already open.
2026-12-08 18:36  watering balcony: Watering done: 30 seconds (command).
2026-12-08 18:36  plan     balcony: Plan 1 saved (command): 2 waterings, 60 seconds in all, until 2026-12-09 20:00. Reason: Tomatoes dry, no rain until Friday
2026-12-08 18:36  plan     balcony: Plan 1 cancelled (command): Rain arrived earlier than expected
2026-12-08 18:36  note     balcony: No watering tonight: 4 mm of rain expected
2026-12-08 18:36  alert    bed: The battery is low: 3250 mV (8%).
```

Each line has the time, the kind (`watering`, `refused`, `valve`, `alert`, `plan`, `device`, `note`), the device and the text. The word in brackets says who asked: `command` (a terminal, or Olaf), `dashboard`, `plan`, or `device`. For a change made by the device itself it is the word the device reports, such as `local` (at its console), `failsafe` (its safety rule) or `boot` (the closing at its start).

### Valve and plans

| Command | What it does |
|---|---|
| `olaf gairdener water <device> <seconds> [--why "<reason>"]` | Opens the valve for the seconds given and waits up to 45 seconds for the device to confirm ([section 8.1](#81-by-hand)). With `--no-wait` it returns at once and prints `Watering of "balcony" requested: 30 seconds.` |
| `olaf gairdener close <device>` | Closes the valve now and waits up to 15 seconds for the confirmation. |
| `olaf gairdener plan [<device>]` | Shows the active plans. Without one: `The device "balcony" has no active plan.` |
| `olaf gairdener plan set <device> [--until "<date time>"] [--why "<reason>"] "<action>" …` | Replaces the plan of the device ([section 8.4](#84-with-a-plan)). |
| `olaf gairdener plan cancel <device> [--why "<reason>"]` | Cancels the plan of the device. |

### Devices and sensors

| Command | What it does |
|---|---|
| `olaf gairdener device` | Lists the devices. |
| `olaf gairdener device add <name> [<label>]` | Adds a device and prints its pairing code ([section 5.2](#52-add-the-device-and-get-the-pairing-code)). |
| `olaf gairdener device add --manual <name> [<label>]` | Adds a device and prints its password, for a device set up from a file ([section 5.12](#512-without-the-setup-page-the-settings-file)). |
| `olaf gairdener device pair <name>` | Prints a new pairing code for a device ([section 5.9](#59-set-a-device-up-again)). |
| `olaf gairdener device password <name>` | Generates a new password for a device set up from a file, and prints it once. |
| `olaf gairdener device label <name> <label>` | Changes the label. Prints `Label of "balcony" saved.` |
| `olaf gairdener device remove <name>` | Removes a device ([section 5.11](#511-remove-a-device)). |
| `olaf gairdener device interval <name> <seconds>` | The seconds between two readings ([section 13](#13-settings-reference)). |
| `olaf gairdener device calibrate <name> <sensor> <dry> <wet>` | The calibration of a moisture sensor ([section 6.4](#64-calibration)). |
| `olaf gairdener device failsafe <name> off` or `on <sensor> <percent> <seconds> [--after <hours>] [--battery <millivolts>]` | The safety rule of the device ([section 8.6](#86-the-safety-rule-of-the-device)). |
| `olaf gairdener sensor <device> <sensor> on` or `off`, `label <text>`, `note <text>`, `limits <dry> <wet>` | [Sections 6.2](#62-labels-notes-switching-a-sensor-off) and [6.3](#63-thresholds-and-levels). |
| `olaf gairdener help` | Lists the commands. |

```bash
olaf gairdener device
```

```text
  balcony   connected       last reading just now, firmware 2.0.0 - "Balcony herbs"
  bed       not connected   last reading never - "Vegetable bed"
  shed      waiting for its device (pairing code valid until 19:01)
```

A device that waits without a valid code reads `waiting for its device (get a pairing code with: olaf gairdener device pair shed)`.

With `--json`, the same command that adds a device prints the answer of the service:

```bash
olaf gairdener device add --json shed
```

```text
{"id":"shed","code":"887Z-MGS4","until":1796752884,"port":1883,"addresses":["192.0.2.10"]}
```

### Errors common to all commands

| Message | Meaning |
|---|---|
| `Error: Gairdener is not running. Turn it on with: olaf service on gairdener` | The service is off, or its process stopped: `olaf service status gairdener` says which. |
| `Error: there is no device "garden".` | Check the names with `olaf gairdener device`. |
| `Error: the device "balcony" is not connected.` | The command needs the device now: see [section 18](#18-if-something-does-not-work). |
| `Error: unknown command "…". See: olaf gairdener help` and `Error: unknown option --…. See: olaf gairdener help` | Check the spelling against `olaf gairdener help`. |
| `Error: the number of seconds must be a whole number, not "ten".` | Write numbers in digits, without units. |

## 15. Files

Everything the service keeps is text, in the folder `services/gairdener` in Olaf's folder. On Linux and macOS the folder and its files are readable by your user only.

```text
services/gairdener/
  settings.conf                 the settings (section 13)
  garden.md                     the garden notes (section 7)
  devices.json                  the devices: label, sensors with labels, notes and thresholds,
                                the settings confirmed by the device, the fingerprint of its password
  state.json                    the last values, the state of each valve, today's totals
  journal.jsonl                 what happened, one line per entry; the last 5000 are kept
  plans/<device>.json           the active plan of a device
  plans/history.jsonl           the plans that ended, with the outcome of each action
  data/<device>/YYYY-MM-DD.jsonl   the readings and the valve changes of one day
  outbox.json                   the events waiting to be delivered to Olaf
  run.json, enabled, activities.json   working files of the services mechanism
log/service-gairdener.log       the log of the process
```

A line of a data file is one reading, or one change of the valve:

```text
{"t":1796751342,"v":{"soil1":52.1,"soil2":34.2,"vbat":3962,"vpanel":5580,"rssi":-61,"uptime":144000},"r":{"soil1":35849,"soil2":41398}}
{"t":1796751342,"valve":1,"by":"command"}
{"t":1796751372,"valve":0,"by":"command"}
```

`t` is the time in seconds since 1 January 1970 UTC; `v` holds the values by sensor, `r` the raw values where the device sends them; `valve` is 1 for open and 0 for closed. A line of the journal has the same time, a kind, the device and the text:

```text
{"t":1796751372,"kind":"watering","device":"balcony","text":"Watering done: 30 seconds (command)."}
```

- **Size.** One device that reads every five minutes writes about 40 KB a day. Data files older than `KEEP_DAYS` are deleted when the service starts and once a day.
- **Backup.** The folder is part of Olaf's folder and is saved with it (section 12 of [Using Olaf](usage.md)). To move the service to another computer, copy the folder while the service is off. The devices then have to find the new computer: with the automatic search they do so by themselves within a few minutes; a device with a typed address has to be set up again ([section 5.9](#59-set-a-device-up-again)).
- **Editing by hand.** `settings.conf` and `garden.md` are yours to edit. Leave the other files to the service: it rewrites them while it runs.
- **Uninstalling.** Turning the service off and uninstalling Olaf leave the folder in place.

## 16. Security

Read this together with the section on services of [Security](security.md).

**The broker listens on the local network.** With the default settings, any program on your local network can open a connection to port 1883 of Olaf's computer. It gets no further without the name and the password of a device, or a valid pairing code.

- **Never open the port to the Internet:** no port forwarding on the router for 1883.
- **The connection is not encrypted.** The devices speak plain MQTT: the password of a device, and its readings, cross your Wi-Fi network protected only by the encryption of the Wi-Fi itself. Whoever is on the same network and can observe its traffic can read them. Use the service on a network you trust, not on a shared or public one.
- **To keep the broker off a network,** set `ADDRESS` to the address of Olaf's computer on the network of the devices, instead of `0.0.0.0`. The automatic search then stops: type the address under **Advanced** when setting up a device.

**What a device can do.** Each device has its own password, generated by the service and stored there only as a fingerprint. A connected device can publish only under its own name and receive only its own commands: it cannot read or imitate another device. Five wrong passwords or codes from one address block that address for ten minutes. A connection that sends oversized or malformed data is closed.

**What a compromised or faulty device can cause.** False readings. A device that reports dry soil can lead Olaf to water; a device that reports a low battery or stays silent produces alerts. The damage is bounded by the limits of [section 8.2](#82-the-limits), which the readings cannot change, and with `AUTONOMY=ask` by your confirmation. A device cannot put text of its own into Olaf's session: the events are fixed sentences that contain only numbers and the labels you chose, and labels cannot contain quotes or square brackets.

**The safety rule of the device.** After a day without Olaf's computer a device waters on its own, when its soil is dry ([section 8.6](#86-the-safety-rule-of-the-device)). The service does not take part in that decision, and its limits do not apply: a computer that stays off, or a network that keeps the device away, results in at most the one dose a day set in the rule. A sensor that reads dry by mistake has the same effect. Keep the dose small, calibrate the sensors, or turn the rule off.

**The setup of a device.**

- **The setup network is open.** While a device is in setup mode, anyone within reach of its Wi-Fi can join `Gairdener-XXXX` and send its page. The password of your Wi-Fi network travels from your phone to the device over that open network, unencrypted: someone listening nearby at that moment could read it. Set a device up where this is not a concern, and do not leave a device in setup mode. A device enters setup mode only when it has never been set up, or when someone holds its button while powering it: this needs the device in hand.
- **The pairing is not encrypted either.** The pairing code, and the password the service sends in return, cross your Wi-Fi network like the rest of the traffic. The code is valid for 15 minutes and for one pairing.
- **Discovery trusts the network.** The device accepts the first answer to its search. On a network you trust this is your computer. Where it might not be, type the address of the computer under **Advanced**: a typed address is never replaced by a search.
- **A pairing code is a credential for 15 minutes.** Whoever has it, and is on your network, can connect a device of their own under that name. Do not post it; if a code went astray, a restart of the service cancels it.

**The page and the command.** The page of the dashboard reaches the service only for a signed-in session, through the dashboard, which is the only program that talks to it besides the command. The service answers them on a port of the loopback address, with a key kept in a file readable by your user only. Whoever can sign in to the dashboard can open the valve within the limits and change the service's settings: what [Security](security.md) says about the dashboard applies.

**Privacy.** The readings stay on Olaf's computer. The only data that leaves it is the position sent to the weather service ([section 12](#12-the-weather-forecast)), and what Olaf itself processes when it reads the state, as for every task.

**Rules, not locks.** That Olaf asks before watering in `ask` mode is a rule the model follows. The limits are enforced by the service. Rely on the limits.

## 17. Devices that speak the earlier protocol

The firmware of this repository announces itself to the service after every connection and closes its own valve. A device that only publishes readings and accepts the commands `open` and `close`, such as one built on an earlier version of the firmware or a simple device of your own, also works, with these differences. `olaf gairdener status` marks it with `(earlier protocol)`.

- **The service times the watering.** It sends `open`, and `close` when the seconds have passed. If the service, the computer or the network fails in between, the valve stays open until the service reaches the device again; a closing that is due is sent as soon as the device reconnects, also after a restart of the service. Keep `MAX_DOSE_SECONDS` low for such a device, and prefer the current firmware where you can.
- **No settings from the service.** `device interval`, `device calibrate` and `device failsafe` answer `Error: the firmware of "bed" does not take settings from the service: change them on the device.`
- **No setup page and no pairing.** Add the device with `olaf gairdener device add --manual` and write its name and password in its own configuration ([section 5.12](#512-without-the-setup-page-the-settings-file)).
- **No report of waterings made on its own** while the computer was unreachable.

The messages such a device must send and accept are listed in [Gairdener firmware](gairdener-firmware.md).

## 18. If something does not work

Two commands show what happened: `olaf service log gairdener` prints the last lines of the log of the process (connections, refusals, events, errors), and `olaf gairdener journal --hours 48` prints what happened to the plants (waterings, refusals, alerts, plans).

### The service does not start

`olaf service on gairdener` ends with `Error: the service "gairdener" did not start.` and the last lines of the log.

| Last line of the log | Correction |
|---|---|
| `port 1883 is already used by another program (change PORT in the settings of the service), not starting.` | Another program listens on that port, typically another MQTT broker such as Mosquitto. Stop it, or choose another port: `olaf service set gairdener PORT 1884`, then `olaf service on gairdener`. Devices set up with the automatic search follow the new port by themselves; for the others, change the port on the device. |
| `the address 192.0.2.77 does not belong to this computer, not starting.` | `ADDRESS` holds an address this computer does not have. The service waits two minutes for it to appear (`the address 192.0.2.77 is not available on this computer yet: trying again for two minutes.`), then gives up. Set `ADDRESS` to `0.0.0.0` or to a current address of the computer. |
| `the setting <KEY> is not valid: it must be …, not starting.` | A value in `settings.conf` is not valid. Correct it with `olaf service set gairdener <KEY> <value>`. |
| `another process of this service is already running, not starting.` | Run `olaf service restart gairdener`. |

For the other cases, see section 14 of [Services](services.md).

### A device does not connect

`olaf gairdener status` shows the device as `waiting for its device` (it never paired) or as `NOT connected` (it paired, and is away now).

1. **Look at the light of the device** ([section 5.4](#54-what-the-device-does-next)). A fast blink means that it is in setup mode: join its setup network and read the reason on its page ([section 5.8](#58-if-the-page-of-the-device-reports-a-failure)). A slow blink that never ends means that it cannot join the Wi-Fi network or cannot reach the computer. No light at all: check the power and the battery.
2. **Look at the log:** `olaf service log gairdener`.

| Line of the log | Meaning |
|---|---|
| `the pairing of "balcony" connected from 192.0.2.31.` | A device presented the pairing code of `balcony` and was accepted. The line `device "balcony" connected from …` follows within seconds. |
| `device "balcony" connected from 192.0.2.31.` | The device reached the service. If it is still shown as not connected, it disconnected again: look further down. |
| `connection refused from 192.0.2.31 (wrong device name or password).` | A wrong or expired pairing code, or a device that presents a name or a password the service does not know: it was removed, another device was paired in its place, it was given a new password, or it belongs to another installation. Set it up again ([section 5.9](#59-set-a-device-up-again)). |
| `connection refused from 192.0.2.31 (wrong device name or password; the address is blocked for ten minutes).` | Five refusals in ten minutes. Correct the cause, then wait ten minutes or run `olaf service restart gairdener`, which clears the block. |
| `device "balcony" disconnected (silent beyond its keep-alive).` | The device stopped answering: weak Wi-Fi signal, or a battery that ran out. Look at the last `rssi` and `vbat` values in `olaf gairdener sensors balcony`. |
| `device "balcony" disconnected (replaced by a new connection).` | The device connected again before the service noticed that the old connection had dropped. Harmless when occasional; when continuous, two devices are using the same name. |
| `devices cannot find this computer by themselves (UDP port 1883: …).` | Written when the service starts: it cannot answer the devices that look for the computer, for the reason in brackets. The devices still connect when the address of the computer is typed under **Advanced** on their setup page. |
| No line about the device | The device does not reach the computer at all: a different network, a firewall on Olaf's computer ([section 4.2](#42-turn-it-on)), or a wrong address or port on the device. |

### A device is reported as silent

The device is connected, or was, but sends no readings. Ask for one with `olaf gairdener measure balcony`. If none arrives, the device has stopped: restart it by disconnecting and reconnecting its power. If the interval between readings of the device is longer than `SILENT_MINUTES`, every pause is reported: raise `SILENT_MINUTES` or shorten the interval ([section 13](#13-settings-reference)).

### There is no weather forecast

- `Weather:   no forecast: the position is not set (LATITUDE and LONGITUDE in the settings)`: set both and restart the service ([section 4.1](#41-the-settings-to-look-at-first)).
- `Weather:   the forecast could not be read`: the log has a line `the weather forecast could not be read (…).` with the reason. Check that Olaf's computer reaches the Internet; the service tries again by itself.

### A watering is refused or fails

- **Refused:** the sentence names the limit ([section 8.2](#82-the-limits)). `olaf gairdener status` shows what is left for today. A limit is changed in the settings, not worked around.
- **`Error: the watering failed: the device did not confirm the opening.`** The device received the command and did not open, or did not receive it. Ask for a reading with `olaf gairdener measure balcony`: if it arrives, the device answers and the problem is in the valve circuit or in its battery; see [Gairdener hardware](gairdener-hardware.md).
- **The valve opens and the moisture does not rise:** the water does not arrive. Check the tank, the tap and the hoses.
- **An action of a plan is `missed`:** the result of the action says why, in `olaf gairdener plan balcony` while the plan is active and in the journal afterwards.

### The valve alert

Olaf wrote that a valve may still be open, or `olaf gairdener status` shows `OPEN` past its time.

1. Run `olaf gairdener close balcony`.
2. If it answers `The valve of "balcony" is closed.`, the device confirmed. Look at the journal to see what happened.
3. If it does not, close the water by hand, then look after the device: its power, its connection, its valve circuit. The service sends the closing command again when the device reconnects.

### Events do not arrive, or Olaf does not follow the rules

- **Nothing on Telegram after a problem.** `olaf service log gairdener` shows `event delivered to Olaf:` for each event that reached the session. If the line is there, the event arrived and the matter is with Olaf: check that `CLAUDE.md` has the section `# Services` ([section 3](#3-requirements-and-conventions)). If the line is missing, Olaf was not running, or the event is still waiting: see section 10 of [Services](services.md).
- **The reviews do not arrive.** `olaf schedule` shows whether `gairdener-morning` and `gairdener-evening` are on, and their last run ([Scheduled activities](scheduling.md)).
- **Olaf waters without asking, or does not know the commands.** Check `AUTONOMY` in `olaf gairdener status`, and that the folder `.claude/skills/gairdener` exists in Olaf's folder: it is created by `olaf service on gairdener` and written again by `olaf service restart gairdener`.

When reporting a problem, include the output of `olaf service status gairdener`, of `olaf gairdener status` and the last lines of the log, after removing addresses and labels you do not want to share. The log and the journal never contain a password.
