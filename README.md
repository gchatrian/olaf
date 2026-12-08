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

### 5. Watering chili peppers: sensors, weather and a valve (in progress)

Here the assistant meets the physical world. In the garden, a Raspberry Pi Pico W runs on a solar panel and a battery. It reads soil moisture sensors, a thermometer and the panel and battery voltages, and drives a latching solenoid valve on the irrigation line. It sends its telemetry over Wi-Fi to Olaf.

Olaf combines the readings with the weather forecast and decides when to water: it skips a cycle if rain is coming, waters earlier on a hot day, and tells you on Telegram when the soil stays dry or the battery runs low.

> **You:** How are the peppers?
>
> **Olaf:** Soil moisture 31%, 24 °C, battery 3.9 V and charging. Rain expected tonight, so I skipped this evening's watering.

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
- **Web dashboard (optional).** A password-protected page, served by Olaf's computer, shows the state of the installation and lets you start and stop the assistant, switch autostart and the nightly job on and off, change the settings, edit the rules, manage the scheduled activities and read the journal and the logs from a browser. See [docs/dashboard.md](docs/dashboard.md).

## The web dashboard

Olaf is operated from Telegram and, on its own computer, from a terminal. The optional web dashboard adds a page in the browser for what is awkward to do in a chat: seeing the state of the installation at a glance, starting, stopping and restarting the assistant, switching autostart and the nightly job on and off, changing the settings, editing the rules, managing the scheduled activities, reading the journal and the logs.

![The Overview section of the web dashboard: the state of the assistant, the nightly job, the Telegram connection, the Claude settings and the dashboard itself](docs/images/dashboard.png)

The dashboard is off until you set its password and turn it on:

```bash
olaf dashboard password
olaf dashboard on
```

It then answers at `http://127.0.0.1:8484`, on Olaf's own computer only, unless you decide otherwise. To open it from your phone or from another computer, see [docs/remote-access.md](docs/remote-access.md). Everything else is in [docs/dashboard.md](docs/dashboard.md).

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

The installer creates Olaf's working folder (`~/olaf` by default) and registers the session and the nightly job for the current user. The scheduler and the web dashboard are installed with them; the dashboard stays off until you turn it on. It does not require administrator privileges. Connecting the Telegram bot and pairing your account are covered in the guides.

## Documentation

| Document | Contents |
|---|---|
| [docs/usage.md](docs/usage.md) | Daily operation, the `olaf` command, configuration reference, updates, backup, uninstallation |
| [docs/security.md](docs/security.md) | What Olaf can do, the risks, the built-in safeguards and how to harden an installation |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Diagnostics and fixes, by symptom |
| [docs/remote-access.md](docs/remote-access.md) | Optional remote access with Tailscale, from outside your home network |
| [docs/scheduling.md](docs/scheduling.md) | Scheduled activities: requests Olaf carries out at a set time, how to create them and how the time is written |
| [docs/dashboard.md](docs/dashboard.md) | The optional web dashboard: turning it on, opening it from other devices, its sections, its commands |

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
       |-- journal/days/         journal, one file per day
       `-- journal/recent.md     compact memory, rewritten every night
```

The installer registers two components, both under the current user:

- **Session**: starts at boot or login and is relaunched if it exits.
- **Nightly job**: at a configurable time (03:45 by default) regenerates the compact memory from the journal and restarts the session.

The session also runs the **scheduler**, which delivers the scheduled activities to it at their time. A third component, the **web dashboard**, is installed but stays off until you turn it on with `olaf dashboard on`. It runs as a separate service of the same user.

| | Linux | macOS | Windows |
|---|---|---|---|
| Autostart | systemd user service | LaunchAgent | Scheduled task |
| Session host | `tmux` | `tmux` | PowerShell window |
| Nightly job | systemd user timer | LaunchAgent with a calendar interval | Scheduled task |
| Scheduler | Started and stopped with the session | Started and stopped with the session | Started and stopped with the session |
| Web dashboard (optional) | systemd user service | LaunchAgent | Scheduled task |

## The `olaf` command

The installer adds one command, identical on all platforms:

| Command | Description |
|---|---|
| `olaf status` | Show service state, session, autostart, nightly job, Claude login, Telegram token and plugin, dashboard |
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
| `olaf help` | List the commands |

See [docs/usage.md](docs/usage.md) for details.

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
- **Prefer a dedicated machine** that holds no data you cannot afford to lose.

The full discussion is in [docs/security.md](docs/security.md).

## License

Released under the [MIT License](LICENSE).
