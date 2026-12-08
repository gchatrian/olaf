# Olaf

Olaf turns [Claude Code](https://claude.com/claude-code) into an always-on **personal assistant** that lives on a computer at home and that you talk to from Telegram. It is also that computer's **system administrator**.

![Olaf at work: a request sent from Telegram, the confirmation asked before a critical operation, and the journal written on the host](docs/images/demo.gif)

It runs as a user-level service on Linux, macOS or Windows. You send it tasks in a Telegram chat, by text or from your phone wherever you are; it carries them out and reports back.

> **Warning:** Olaf executes real commands on the host and, in the default configuration, does so without asking for permission each time. Read [docs/security.md](docs/security.md) before leaving it unattended.

## Not just a sysadmin: a personal assistant

Olaf has two jobs.

**System administrator.** It looks after the computer it runs on: "how much disk space is left?", "install this package", "update the system", "why is the network slow?". It installs, configures and fixes, and asks you before anything risky.

**Personal assistant.** The same agent works for you, not only for the machine. Because it never switches off, remembers what happened on previous days and can use a browser with your accounts, you can hand it the small recurring jobs of your day:

- **Your websites and accounts.** Check your site's visitors, read a dashboard, follow an order, fill in a form for you to review.
- **Social media.** Collect replies and mentions on X, draft answers and posts, publish only after your OK.
- **Email.** Summarize what arrived, draft replies, tell you on Telegram when something important comes in.
- **Your projects.** Run long jobs on the home computer and tell you when they are done.
- **Reminders and routines.** Ask for something at a set time, once or regularly: a reminder on a given date, a report every morning. Everything pending is also written down in its journal, so it can remind you tomorrow of what you left open today.

Anything you can describe in a sentence and that a computer with a browser can do is a candidate. You add a new skill by writing a rule in plain English in its `CLAUDE.md`.

## Examples

From what works right after installation, to the optional browser, to hardware.

### 1. Looking after the computer

The animation at the top shows the basic job. You ask how much disk space is left and get the answer. You ask to delete the backups older than 30 days: these are files Olaf did not create, so it stops, tells you what it is about to delete and waits for your OK. After the deletion it confirms and records everything in the day's journal.

### 2. A report every morning, on a schedule

You want to find the state of the computer in the chat every morning, without asking. You tell Olaf once:

> **You:** Every morning at 8 tell me how much disk space is left and whether system updates are waiting.
>
> **Olaf:** I am going to save this scheduled activity. Name: Morning report. When: every day at 08:00. Request: "Tell me how much disk space is left on this computer and whether system updates are waiting." Do you confirm?
>
> **You:** OK
>
> **Olaf:** Saved. The next run is tomorrow at 08:00.

From then on the request reaches Olaf every day at 08:00, as if you had just sent it, and the answer arrives on Telegram. A single date works in the same way: "on 15 January at 10:00 remind me to renew the domain". With the browser set up, the same mechanism covers a morning summary of your email or of your site's visitors.

![The Schedule section of the web dashboard, with five scheduled activities, their times and their next and last run](docs/images/dashboard-schedule.png)

Each activity is a small text file in Olaf's folder. You can also create, change, suspend and remove activities from a terminal with `olaf schedule` or, as in the picture, from the web dashboard. A scheduled request is carried out with nobody watching: critical operations still wait for your confirmation on Telegram. Details: [docs/scheduling.md](docs/scheduling.md).

### 3. Website statistics, through the browser

You run a small website and want to know how it is doing, without opening a laptop. Once, on Olaf's computer, you sign in to the site's analytics dashboard in Chrome. From then on, from your phone:

> **You:** How many real visitors did the site have this week, and which pages did they read?
>
> **Olaf:** 14 visits in 7 days, 3 of them yesterday. Most read: the home page and two articles. Almost all other traffic was bots.

Olaf opens the dashboard in Chrome, reads the figures and replies in the chat.

### 4. Managing an X account, through the browser

You are signed in to your X account in Chrome on Olaf's computer. From your phone you ask what is new; Olaf reads the notifications, drafts a reply without sending it, and posts it only after your OK.

![Olaf managing an X account: the request on Telegram, the reply drafted in Chrome, the confirmation and the journal entry](docs/images/x-account.gif)

In the same way you can ask Olaf to draft a post from a few notes, collect the questions people ask under your posts, or check how your last posts performed. Olaf only reads on its own: every post, reply or message goes out only after you have seen it and said OK. Follow X's rules on automated accounts.

The same works for any website you use through a browser: checking an order, reading a report, filling in a form for you to review. Olaf never types your passwords: you do the logins yourself, and actions such as sending, buying or publishing still require your confirmation. Setup and rules: [docs/usage.md](docs/usage.md#10-browser-use-optional); risks: [docs/security.md](docs/security.md).

### 5. Watering plants: sensors, weather and a valve

Here the assistant meets the physical world. A small device in the garden, powered by a solar panel and a battery, measures the moisture of the soil and drives a valve on the irrigation line. Olaf reads its measurements, looks at the weather forecast and decides when to water.

> **You:** How are the plants?
>
> **Olaf:** Basil 58%, tomatoes 61% after this morning's 30 seconds of water. Battery 3.96 V and charging. Rain is expected tomorrow night, so I do not plan to water tomorrow evening.

This is Gairdener, a service included with Olaf. It has a section of its own below: [Gairdener](#gairdener-plants-watered-on-what-the-soil-says).

## Where it is going

Olaf is built to grow into the assistant of the whole house. Planned directions:

- **Home automation.** Lights, heating, plugs and sensors through Home Assistant or similar platforms: "turn off the heating, I'm back on Sunday".
- **Cameras.** Watching home cameras with on-device AI and sending you a clip only when something happens.
- **Real-time triggers.** Acting on events, not only on your messages and at set times: a new email, a sensor, a website change.
- **Several agents, the best one for each task.** One Olaf coordinating dedicated Claude Code sessions, each with the model that suits its job.
- **Voice.** Voice messages in, short spoken answers out.

These are directions, not features of the current release. Contributions and ideas are welcome.

## Features

- **Telegram interface.** Tasks arrive from a Telegram bot you own; replies go to the same chat. Only accounts you have paired can talk to it.
- **Written rules.** Behavior is defined in a plain-text rules file (`CLAUDE.md`) that you can read and edit.
- **Confirmation for critical operations.** Deleting data, changing network or user settings, restarting the machine, spending money, publishing in your name and changing its own rules all require your explicit confirmation.
- **Journal.** Every task is recorded in a dated journal file.
- **Compact memory.** A nightly job summarizes the recent journal into a compact memory file and restarts the session, so context carries over from day to day.
- **Supervised session.** The session starts at boot or login and is restarted automatically if it exits.
- **Scheduled activities.** Olaf can carry out a request at a set time, once or regularly: "every weekday at 07:30 check my email and send me a summary". You create them from a terminal, from the web dashboard or by asking Olaf on Telegram, which saves them only after your confirmation. See [docs/scheduling.md](docs/scheduling.md).
- **Remote access (optional).** With Tailscale you can reach Olaf's computer from anywhere, for example to restart Olaf when it does not reply on Telegram or to sign in to a website in its browser. See [docs/remote-access.md](docs/remote-access.md).
- **Browser (optional).** With the Claude in Chrome extension, Olaf can use the Chrome browser on its own computer, with the websites you are signed in to there.
- **Web dashboard (optional).** A password-protected page, served by Olaf's computer, shows the state of the installation and lets you start and stop the assistant, switch autostart and the nightly job on and off, change the settings, edit the rules, manage the scheduled activities and the services, and read the journal and the logs from a browser. See [docs/dashboard.md](docs/dashboard.md).
- **Services (optional).** Additions that run next to Olaf, each with a process of its own: a service is turned on and off with one command, has its own settings and, for some, its own page in the dashboard, and tells Olaf when something needs attention. See [docs/services.md](docs/services.md).
- **Gairdener (optional service).** Plant care: devices with soil moisture sensors and an irrigation valve, watering limits enforced by the service, the weather forecast, and two reviews a day in which Olaf decides whether to water. See [docs/gairdener.md](docs/gairdener.md).

## The web dashboard

Olaf is operated from Telegram and, on its own computer, from a terminal. The optional web dashboard adds a page in the browser for what is awkward to do in a chat: seeing the state of the installation at a glance, starting, stopping and restarting the assistant, switching autostart and the nightly job on and off, changing the settings, editing the rules, managing the scheduled activities and the services, reading the journal and the logs.

![The Overview section of the web dashboard: the state of the assistant, the nightly job, the Telegram connection, the Claude settings and the dashboard itself](docs/images/dashboard.png)

The dashboard is off until you set its password and turn it on:

```bash
olaf dashboard password
olaf dashboard on
```

It then answers at `http://127.0.0.1:8484`, on Olaf's own computer only, unless you decide otherwise. To open it from your phone or from another computer, see [docs/remote-access.md](docs/remote-access.md). Everything else is in [docs/dashboard.md](docs/dashboard.md).

## Services

A service is an optional addition to Olaf that does one job all the time: a program of its own, kept running by the system next to the assistant and independent of it. A service is off until you turn it on. It has its own settings and data, and it can bring a command, a page in the web dashboard, rules that Olaf follows while the service is on, and scheduled activities. When something needs attention, the service tells Olaf, and Olaf tells you on Telegram.

```bash
olaf service                      # the services and their state
olaf service settings gairdener   # the settings of one service
olaf service on gairdener         # turn it on: it starts now, and by itself from then on
olaf service off gairdener        # turn it off: its settings and data are kept
```

The **Services** section of the web dashboard does the same from a browser, and opens the page of a service.

![The Services section of the web dashboard: the Gairdener service, turned on and running, with the buttons to restart it, open its page, change its settings and read its log](docs/images/dashboard-services.png)

The service included with Olaf is Gairdener, presented in the next section. How services work, and how to write one, is in [docs/services.md](docs/services.md).

## Gairdener: plants watered on what the soil says

Gairdener looks after the plants of a garden or of a balcony. A device next to the plants measures the moisture of the soil and opens a valve on the irrigation line. Olaf decides when to water, and how much, from what the soil says, from the weather forecast and from a few rules of yours, and keeps you informed on Telegram.

An irrigation timer waters at fixed times, whether the soil needs it or not. Gairdener waters when the soil is dry and no rain is coming, tells you what it did and why, and warns you when something is wrong: a device that stopped answering, a battery running low, a watering that did not take place.

### How the parts fit

| Part | What it does |
|---|---|
| **Device** | A Raspberry Pi Pico 2 W on a solar panel and a battery. It sends its readings over Wi-Fi every few minutes, opens the valve for the number of seconds it is told and closes it by itself. |
| **Service** | A process on Olaf's computer. It receives the readings and keeps their history, enforces the watering limits you set, runs the watering plans and follows every watering until the valve is closed again. The devices connect to it directly: no other program has to be installed. |
| **Olaf** | Reviews the plants every morning and every evening: it reads the sensors, the forecast and your notes about the garden, and decides. You choose whether it asks you before each watering or waters on its own within the limits. |
| **Dashboard** | A page with the state of every device, the charts of its sensors, the buttons to water and to close the valve, the plans and the journal. It is optional: everything can also be done from a terminal and through Olaf. |

![The Gairdener page of the web dashboard: a device with its soil moisture sensors, its battery and its valve](docs/images/gairdener-page.png)

Three things do not depend on Olaf's judgement. The limits (the longest single watering, the most seconds per day, the shortest time between two waterings, the lowest battery voltage) are checked by the service on every opening, whoever asks for it. The device closes its own valve when the seconds have passed, also if the network fails in the meantime. And the service never decides to water: it does so only when you, Olaf or a saved plan ask for it.

### What you need to build a device

- A Raspberry Pi Pico 2 W, running MicroPython.
- Capacitive soil moisture sensors: two in the reference device.
- A latching 9 V solenoid valve for the irrigation line, switched by a short pulse through a boost converter and an H-bridge, so that it draws no current while it stays open or closed.
- A lithium cell, a solar panel and a solar charger module.
- An ADS1115 converter, which measures the voltages of the battery and of the panel.

![The solar charger module of a Gairdener device, with the connectors for the panel and for the battery](docs/images/gairdener-charger.jpg)

The full list of parts, the circuit and the wiring are in [docs/gairdener-hardware.md](docs/gairdener-hardware.md).

### Setup in four steps

1. **Build the device and copy the firmware to it.** The firmware is a few MicroPython files from this repository: [docs/gairdener-firmware.md](docs/gairdener-firmware.md).
2. **Turn the service on,** after giving it your position for the weather forecast:

   ```bash
   olaf service set gairdener LATITUDE 48.86
   olaf service set gairdener LONGITUDE 2.35
   olaf service on gairdener
   ```

3. **Add the device.** Run `olaf gairdener device add balcony`, or ask Olaf on Telegram to add it: you get a pairing code. Power the device, join the Wi-Fi network it opens with your phone, and type on its page the name and the password of your Wi-Fi network and the code. The device finds Olaf's computer by itself and connects: no file to edit, no password to copy.
4. **Tell Olaf about the garden:** what each sensor measures, whether rain reaches the plants, how much water the valve gives. Calibrate the moisture sensors once.

From then on Olaf reviews the plants every day at 06:00 and at 19:00, and the device appears in the dashboard.

### On Telegram

With the default setting, Olaf proposes each watering and waits for your OK:

> **Olaf:** Morning review. Basil 52%, fine. Tomatoes 34%, below their dry threshold of 40% and falling since yesterday; no rain before Friday. I propose to water "Balcony herbs" for 30 seconds now. Do you confirm?
>
> **You:** OK
>
> **Olaf:** Done: the valve was open for 30 seconds and is closed. Today's total is 30 of 600 seconds. I will look at the Tomatoes sensor again in half an hour.

With the setting `AUTONOMY=auto` it waters on its own within the limits and tells you afterwards.

> **Warning:** Gairdener opens a water valve with nobody watching. Set the limits so that the most it can water in a day is harmless, and make sure that a valve left open cannot cause damage. The devices connect over your local network without encryption: use the service on a network you trust. See [section 16 of the guide](docs/gairdener.md#16-security).

| Guide | Contents |
|---|---|
| [docs/gairdener.md](docs/gairdener.md) | The service: turning it on, setting up a device, sensors, watering and its limits, the daily reviews, the page in the dashboard, settings and commands |
| [docs/gairdener-hardware.md](docs/gairdener-hardware.md) | The device: parts, circuit, wiring |
| [docs/gairdener-firmware.md](docs/gairdener-firmware.md) | The firmware of the device: installation, setup, the messages it exchanges with the service |

## Requirements

- A computer that stays on, with at least 4 GB of RAM: a Raspberry Pi 4 or 5, any other Linux system with systemd, a Mac running macOS 13 or later, or a PC running Windows 10 or 11.
- A Claude subscription that includes Claude Code (Pro or higher).
- A Telegram account.

The Telegram connection uses the Claude Code "channels" feature, which is a research preview: its commands may change in future releases.

## Installation

Follow the guide for the host operating system. Each guide covers the full path from a blank machine to a running, paired installation.

| Platform | Guide |
|---|---|
| Linux (worked example: Raspberry Pi) | [docs/install-linux.md](docs/install-linux.md) |
| macOS | [docs/install-macos.md](docs/install-macos.md) |
| Windows | [docs/install-windows.md](docs/install-windows.md) |

In short, on Linux and macOS:

```bash
git clone <repository-url> ~/olaf-src
cd ~/olaf-src
./install.sh
```

On Windows, from PowerShell:

```powershell
git clone <repository-url> "$HOME\olaf-src"
cd "$HOME\olaf-src"
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

`<repository-url>` is the URL shown by the **Code** button on the repository page.

The installer creates Olaf's working folder (`~/olaf` by default) and registers the session and the nightly job for the current user. The scheduler, the web dashboard and the services are installed with them; the dashboard and each service stay off until you turn them on. It does not require administrator privileges. Connecting the Telegram bot and pairing your account are covered in the guides.

## Documentation

| Document | Contents |
|---|---|
| [docs/usage.md](docs/usage.md) | Daily operation, the `olaf` command, configuration reference, updates, backup, uninstallation |
| [docs/security.md](docs/security.md) | What Olaf can do, the risks, the built-in safeguards and how to harden an installation |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Diagnostics and fixes, by symptom |
| [docs/remote-access.md](docs/remote-access.md) | Optional remote access with Tailscale, from outside your home network |
| [docs/scheduling.md](docs/scheduling.md) | Scheduled activities: requests Olaf carries out at a set time, how to create them and how the time is written |
| [docs/dashboard.md](docs/dashboard.md) | The optional web dashboard: turning it on, opening it from other devices, its sections, its commands |
| [docs/services.md](docs/services.md) | Services: what they are, turning them on and off, their settings, what Olaf receives from them, how to write one |
| [docs/gairdener.md](docs/gairdener.md) | The Gairdener service: plant care with soil sensors, the weather forecast and an irrigation valve |
| [docs/gairdener-hardware.md](docs/gairdener-hardware.md) | Building a Gairdener device: parts, circuit, wiring |
| [docs/gairdener-firmware.md](docs/gairdener-firmware.md) | The firmware of a Gairdener device: installation, setup, protocol |

## Architecture

```
 Telegram chat
       |
       v
 Telegram bot (yours)
       |
       v
 Claude Code Telegram plugin           (on the host)
       |
       v
 always-on Claude Code session, running in Olaf's working folder
       |-- CLAUDE.md             rules
       |-- olaf.conf             settings
       |-- schedule/             scheduled activities, one file each
       |-- services/             settings and data of the services, one folder each
       |-- journal/days/         journal, one file per day
       `-- journal/recent.md     compact memory, rewritten every night
```

The installer registers two components, both under the current user:

- **Session**: starts at boot or login and is relaunched if it exits.
- **Nightly job**: at a configurable time (03:45 by default) regenerates the compact memory from the journal and restarts the session.

The session also runs the **scheduler**, which delivers the scheduled activities to it at their time. A third component, the **web dashboard**, is installed but stays off until you turn it on with `olaf dashboard on`. It runs as a separate service of the same user.

Each of Olaf's **services** that you turn on is one more component of the same kind: a process of its own, started at boot or login and started again after a failure. It does not depend on the session, and reaches it only to report an event.

| | Linux | macOS | Windows |
|---|---|---|---|
| Autostart | systemd user service | LaunchAgent | Scheduled task |
| Session host | `tmux` | `tmux` | PowerShell window |
| Nightly job | systemd user timer | LaunchAgent with a calendar interval | Scheduled task |
| Scheduler | Started and stopped with the session | Started and stopped with the session | Started and stopped with the session |
| Web dashboard (optional) | systemd user service | LaunchAgent | Scheduled task |
| Services (optional) | systemd user service, one for each service that is on | LaunchAgent, one for each | Scheduled task, one for each |

## The `olaf` command

The installer adds one command, identical on all platforms:

| Command | Description |
|---|---|
| `olaf status` | Show service state, session, autostart, nightly job, Claude login, Telegram token and plugin, dashboard, services |
| `olaf start` | Start the session |
| `olaf stop` | Stop the session |
| `olaf restart` | Restart the session (required after editing `olaf.conf`) |
| `olaf show` | Attach to the running session |
| `olaf compact` | Run the nightly job now |
| `olaf log` | Show the most recent log lines |
| `olaf autostart on\|off` | Enable or disable the start of the session at boot or login |
| `olaf nightly on\|off` | Enable or disable the scheduled nightly job (`on` also applies a new time) |
| `olaf schedule` | List the scheduled activities; `show`, `add`, `on`, `off`, `run` and `remove` manage them |
| `olaf send TEXT` | Type a message into the session, as the scheduler does |
| `olaf dashboard` | Show the state of the web dashboard; `on`, `off`, `restart` and `password` manage it |
| `olaf service` | List the services; `status`, `on`, `off`, `restart`, `settings`, `set` and `log` manage them |
| `olaf gairdener` | The command of the Gairdener service: state, sensors, watering, plans, devices |
| `olaf help` | List the commands |

See [docs/usage.md](docs/usage.md) for details. A service adds a command with its own name, such as `olaf gairdener`, which answers while the service is on.

## Repository layout

```
install.sh, uninstall.sh         installer and uninstaller for Linux and macOS
install.ps1, uninstall.ps1       installer and uninstaller for Windows
template/                        initial files: rules, settings, empty memory,
                                 prompt for the nightly summary
unix/script/                     runtime scripts for Linux and macOS
unix/systemd/, unix/launchd/     service templates for Linux and macOS
windows/script/                  runtime scripts for Windows
scheduler/                       scheduled activities: scheduler and "olaf schedule" command
dashboard/                       web dashboard: server and page
services/lib/                    services: what all of them share, and the "olaf service" command
services/gairdener/              Gairdener: process, command, page, rules for Olaf,
                                 firmware for the device
docs/                            documentation
LICENSE                          MIT license
```

The installer is idempotent. Running it again updates the scripts and service definitions and leaves the rules, the settings, the journal and the memory untouched.

The repository contains no tokens, passwords or journals; these exist only on the host.

## Security summary

- **Anyone who can write to Olaf can run commands on the host.** After pairing, restrict access with `/telegram:access policy allowlist`, as described in the installation guides.
- **The bot token is a credential.** Do not share it or paste it into a chat.
- **Confirmations for critical operations are rules, not a technical control.** The model follows them, but nothing enforces them at the system level.
- **Scheduled requests run with nobody watching.** Schedule requests that report rather than act; critical operations still wait for your confirmation.
- **The web dashboard is a second way in.** It is off by default, requires a password and answers only on Olaf's own computer unless you decide otherwise. Never expose its port to the internet.
- **A service acts with nobody watching.** Each is off until you turn it on. Gairdener opens a water valve: its limits are enforced by the service, its devices connect over the local network without encryption, and its port must never be exposed to the internet.
- **Prefer a dedicated machine** that holds no data you cannot afford to lose.

The full discussion is in [docs/security.md](docs/security.md).

## License

Released under the [MIT License](LICENSE).
