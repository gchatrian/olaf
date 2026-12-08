# Troubleshooting

This document is organized by symptom. Find the symptom in the contents; each section states how to identify the cause and how to fix it.

The commands are run in a terminal on the computer that hosts Olaf, logged in as the user who installed it:

- Linux without a screen (for example a Raspberry Pi): connect from your own computer with `ssh <user>@<host>`, as during installation.
- Linux with a desktop: open the **Terminal** application.
- macOS: open **Terminal** (press Command+Space, type `Terminal`, press Return).
- Windows: right-click the **Start** button and select **Terminal** (Windows 11) or **Windows PowerShell** (Windows 10). Use this regular window, not the Olaf window, and not a window opened as administrator unless a step says so.

The conventions are those of [Using Olaf](usage.md). Olaf's folder is `~/olaf` on Linux and macOS and `C:\Users\<user>\olaf` on Windows, written `"$HOME\olaf"`, with the quotes, in PowerShell commands. The repository folder, from which the installer is run, is `~/olaf-src` in the examples. If Olaf was installed with a technical name other than `olaf`, the command and the names in the messages use that name.

## Contents

- [Standard diagnostics](#standard-diagnostics)
- [1. Olaf does not reply on Telegram](#1-olaf-does-not-reply-on-telegram)
- [2. The bot does not send a pairing code](#2-the-bot-does-not-send-a-pairing-code)
- [3. Duplicate or intermittent replies, error 409 Conflict](#3-duplicate-or-intermittent-replies-error-409-conflict)
- [4. The terminal does not find the `olaf` command](#4-the-terminal-does-not-find-the-olaf-command)
- [5. The installer stops with an error](#5-the-installer-stops-with-an-error)
- [6. The Telegram plugin does not install](#6-the-telegram-plugin-does-not-install)
- [7. Olaf does not start after the computer restarts](#7-olaf-does-not-start-after-the-computer-restarts)
- [8. Olaf restarts continuously](#8-olaf-restarts-continuously)
- [9. Olaf's session is waiting on a question](#9-olafs-session-is-waiting-on-a-question)
- [10. The compact memory is not updated](#10-the-compact-memory-is-not-updated)
- [11. Olaf reports that it lacks administrator privileges](#11-olaf-reports-that-it-lacks-administrator-privileges)
- [12. Sign-in ends notice and expired login](#12-sign-in-ends-notice-and-expired-login)
- [13. Reinstalling without losing the journal](#13-reinstalling-without-losing-the-journal)
- [14. Reporting a problem](#14-reporting-a-problem)
- [15. The web dashboard](#15-the-web-dashboard)
- [16. Scheduled activities](#16-scheduled-activities)
- [17. Services](#17-services)

## Standard diagnostics

Whatever the problem, start with these three commands.

### `olaf status`

The command summarizes the state of the installation. On Linux and macOS, read the rows as follows.

| Row | Normal value | Any other value |
|---|---|---|
| `Service:` | `running` | `stopped`: start Olaf with `olaf start`. `starting (or waiting to restart)` or `stopping`: wait a few seconds and repeat the command; if the value does not change, read `olaf log`. `failed`: read `olaf log`. `loaded but not running` (macOS): run `olaf restart`, then read `olaf log`. `unknown (systemd/launchd not reachable)`: you are logged in as a different user; log in directly as the user who installed Olaf. |
| `tmux session:` | `present` | `absent`: Olaf is stopped, or it is restarting. |
| `Claude running since:` | a date and a duration | `waiting to be relaunched`: Claude closed and is about to start again. If the value persists, go to [section 8](#8-olaf-restarts-continuously). |
| `Autostart:` | `enabled`; on macOS `enabled (starts at login)` | Go to [section 7](#7-olaf-does-not-start-after-the-computer-restarts). |
| `Last nightly job:` and `Next nightly job:` | a date and a time; on macOS the second row reads `every day at 03:45 (if the Mac is on)` | `with errors`, `not scheduled` or `disabled (enable with: olaf nightly on)`: go to [section 10](#10-the-compact-memory-is-not-updated). `never run` is the expected value on the first day. |
| `Claude login:` | `Login method:` and `Sign-in ends:` with future dates | `not detected`, or past dates: go to [section 12](#12-sign-in-ends-notice-and-expired-login). |
| `Telegram token:` | `configured` | `missing`: see [section 1](#1-olaf-does-not-reply-on-telegram), item C. |
| `Telegram plugin:` | `enabled in this folder` | `not enabled`: see [section 1](#1-olaf-does-not-reply-on-telegram), item D. |
| `Dashboard:` | `off`, or `on - ` followed by the address of the web dashboard | `on, but not running (see log/dashboard.log)`: go to [section 15](#15-the-web-dashboard). |
| `Service <name>:`, one row for each service that is on; no row when no service is on | `on, running` | `on, but not running (see log/service-<name>.log)`: go to [section 17](#17-services). |

On Windows the row `Window:` replaces `tmux session:`. Read the rows as follows.

| Row | Normal value | Any other value |
|---|---|---|
| `Service:` | `running` | `stopped`: the Olaf window is not open; start Olaf with `olaf start`. `running (as administrator)`: Olaf runs with administrator privileges and the command was run from a regular window; no action is needed. |
| `Window:` | `open` | `absent`: Olaf is stopped. |
| `Claude running since:` | a date and a duration | `waiting to be relaunched`: Claude closed and is about to start again. If the value persists, go to [section 8](#8-olaf-restarts-continuously). `unknown (it runs as administrator)`: Olaf runs with administrator privileges and the command was run from a regular window; no action is needed. |
| `Autostart:` | `enabled (scheduled task "olaf")`, or `enabled (shortcut in the Startup folder)` | `disabled (enable with: olaf autostart on)`: go to [section 7](#7-olaf-does-not-start-after-the-computer-restarts). |
| `Last nightly job:` and `Next nightly job:` | a date and a time | `with errors`, `interrupted`, `error 0x…`, `not scheduled` or `disabled (enable with: olaf nightly on)`: go to [section 10](#10-the-compact-memory-is-not-updated). `never run` is the expected value on the first day; `in progress` means the job is running now. |
| `Claude login:` | `Login method:` and `Sign-in ends:` with future dates | `not detected`, or past dates: go to [section 12](#12-sign-in-ends-notice-and-expired-login). |
| `Telegram token:` | `configured` | `missing`: see [section 1](#1-olaf-does-not-reply-on-telegram), item C. |
| `Telegram plugin:` | `enabled in this folder` | `not enabled`: see [section 1](#1-olaf-does-not-reply-on-telegram), item D. |
| `Dashboard:` | `off`, or `on - ` followed by the address of the web dashboard | `on, but not running (see log\dashboard.log)`: go to [section 15](#15-the-web-dashboard). |
| `Service <name>:`, one row for each service that is on; no row when no service is on | `on, running` | `on, but not running (see log\service-<name>.log)`: go to [section 17](#17-services). |

### `olaf log`

The command prints the last 40 lines of two logs: the service log (`log/service.log`), which records every start and exit of Claude, and the nightly log (`log/nightly.log`). Every line begins with a date and a time. The relevant lines are those that contain `ERROR` or `Warning`, and those reporting several times in a row that Claude exited. Two more blocks follow once the corresponding log has content: the log of the scheduled activities (`log/schedule.log`, see [section 16](#16-scheduled-activities)) and the log of the web dashboard (`log/dashboard.log`, see [section 15](#15-the-web-dashboard)). The logs of the services are not part of this output: read them with `olaf service log <name>` (see [section 17](#17-services)).

### `olaf show`

On Linux and macOS the command opens the screen in which Olaf runs: an error or a question waiting for an answer is displayed there. To leave the screen without stopping Olaf, press **Ctrl+b**, release, then press **d**. On Windows the command brings the Olaf window, which is already open on the desktop, to the foreground: read it, then minimize it without closing it.

### A general remedy

When the cause is not evident, restart Olaf. Only a task in progress is interrupted.

```bash
olaf restart
```

Wait one minute and write to the bot again.

### Errors printed by the `olaf` command

| Message | Action |
|---|---|
| `Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo.` | On Linux and macOS the `olaf` commands are run without `sudo`. Repeat the command without it. |
| `Error: <folder>/olaf.conf is missing.` (on Windows the path is written with `\`) | The settings file is no longer in Olaf's folder, and the scripts stop without it. Run the installer again with the command printed below the error: it creates a new `olaf.conf` and does not touch the rules or the journal. |
| `Error: Claude Code not found …`, `Error: Bun not found …`, `Error: tmux not found …` | One of the required programs is missing. Repeat the step of the installation guide that installs it, open a new terminal, and try again. |
| `Error: the "olaf" service is not installed: run install.sh again.` | Run the installer again. It deletes nothing. |
| `Warning: the service started but the session has not appeared yet.` (Windows: `Warning: the start was requested but the loop has not appeared yet.`) | Wait 30 seconds (on macOS a restart can take that long) and run `olaf status`. If Olaf is still stopped, read `olaf log`. |
| `Error: Olaf was not stopped.` (on macOS preceded by `Error: launchctl could not stop …`) | Olaf is still running. Wait a few seconds and repeat `olaf stop`. On macOS, run it from the Terminal of the Mac itself, not over a remote connection. |
| `Error: launchctl could not load …` (macOS) | The command must be run from the Terminal of the Mac, with your user logged in to the desktop. Also check that the item for Olaf (it can be listed as `bash`) is enabled under **Allow in the Background** in **System Settings > General > Login Items** (**Login Items & Extensions** on recent versions of macOS). |
| `Error: Olaf was not stopped.`, `Error: cannot start the scheduled task "olaf": …` or another error of `olaf autostart`, `olaf nightly`, `olaf dashboard` or `olaf service`, followed by a line that begins with `Olaf runs as administrator:` (Windows) | Olaf is installed with administrator privileges: the command must be run from a PowerShell window opened as administrator. See [section 11](#11-olaf-reports-that-it-lacks-administrator-privileges). |
| `Error: the nightly job reported errors: …` | Go to [section 10](#10-the-compact-memory-is-not-updated). |
| An error that mentions the dashboard | Go to [section 15](#15-the-web-dashboard). |
| An error of `olaf schedule` or `olaf send`, or the message `Olaf is not ready to receive messages …` | Go to [section 16](#16-scheduled-activities). |
| An error of `olaf service`, or of the command of a service (`olaf <name> ...`) | Go to [section 17](#17-services). |

## 1. Olaf does not reply on Telegram

Run `olaf status` and go through the items below in order. Stop at the first one that applies.

**A. The service is stopped.** Run `olaf start`. On macOS and Windows, Olaf also stops when your user logs out, and it stays stopped while the computer is at the login screen. On Windows it stops if its window is closed. A computer that is asleep or suspended does not reply.

**B. The Claude login is missing or has expired.** Go to [section 12](#12-sign-in-ends-notice-and-expired-login).

**C. The Telegram token is missing or wrong.** Set it again, with Olaf stopped. The procedure is the one in section 7, "Connect Telegram", of the installation guide for your platform. In short:

1. Run `olaf stop`.
2. Change to Olaf's folder (`cd ~/olaf`; on Windows `cd "$HOME\olaf"`) and run `claude`.
3. In Claude Code, type `/telegram:configure <token>` with the token received from BotFather and press Enter. Then type `/exit` and press Enter.
4. Run `olaf start`.

**D. The Telegram plugin is not enabled.** Install it from Olaf's folder, with Olaf stopped:

```bash
olaf stop
```

```bash
cd ~/olaf
```

```bash
claude plugin install telegram@claude-plugins-official --scope project
```

```bash
olaf start
```

On Windows the second command is `cd "$HOME\olaf"`.

**E. Another `claude` is open in Olaf's folder.** If `claude` was started manually inside Olaf's folder while Olaf was running, the second copy took the bot over. Close it by typing `/exit` in it, then run `olaf restart`. The reason is explained in section 4 of [Using Olaf](usage.md).

**F. Olaf is running but does not recognize you.** In Olaf's session (`olaf show`; on Windows, the Olaf window), type:

```text
/telegram:access
```

Read the list of authorized people. If it is empty, or if you are writing from a Telegram account other than the paired one, the bot silently ignores you. Repeat the pairing: type `/telegram:access policy pairing`, write to the bot from the phone, approve the code with `/telegram:access pair <code>`, then close access again with `/telegram:access policy allowlist`.

**G. A question is waiting on the screen.** Go to [section 9](#9-olafs-session-is-waiting-on-a-question).

**H. The screen shows a message about usage limits.** The usage limits of your subscription are exhausted for the moment. Wait until they reset, or select a lighter model (key `MODEL`, section 7 of [Using Olaf](usage.md)).

**I. The computer is not connected to the internet.** Run:

```bash
ping -c 3 api.telegram.org
```

On Windows the command is `ping api.telegram.org`. If no replies arrive, the problem is the network, not Olaf.

**J. None of the above.** Run `olaf restart`, wait one minute and write to the bot again. Also check that you are writing to the right bot: the one with the username you created.

## 2. The bot does not send a pairing code

Run `olaf status`: service, token and plugin must be in order (otherwise start from [section 1](#1-olaf-does-not-reply-on-telegram)). Then, in Olaf's session, type `/telegram:access` to see the policy in force.

Possible causes:

- **The token is wrong or incomplete.** The bot never replies, to anyone. During a first installation this is the first cause to check: set the token again (section 1, item C).
- **The policy is already `allowlist`.** In that case the bot silently ignores unknown senders, as intended. For a new pairing, switch temporarily to `/telegram:access policy pairing`, and at the end return to `/telegram:access policy allowlist`.
- **You are already paired.** There is then no code to receive: your messages reach Olaf directly.
- **The Start button in the bot's chat was not pressed,** or you are writing to a bot with a similar name.
- **The code has expired.** Codes have a limited validity: write to the bot again to receive a new one.

If Olaf is listening, you can also send the bot the message `/status`: it replies by saying whether you are paired.

## 3. Duplicate or intermittent replies, error 409 Conflict

A Telegram bot can be listened to by one program at a time. If two programs use the same token they interfere with each other: lost messages, duplicate or delayed replies, and errors containing `409 Conflict` on Olaf's screen.

Identify what else is using the token:

- a `claude` opened manually in Olaf's folder;
- a second Olaf on another computer, connected to the same bot (for example after a migration);
- another program that was given the same token.

Close the other program (or run `olaf stop` on the other computer), then run `olaf restart`. The restart is necessary: after several failed attempts the plugin stops retrying.

If the other program cannot be identified, request a new token from BotFather with `/revoke` (the old one stops working everywhere) and set it in Olaf as in section 1, item C.

## 4. The terminal does not find the `olaf` command

The message is `olaf: command not found`; on Windows, an error in red states that the term `olaf` is not recognized.

Try the full path. On Linux and macOS:

```bash
~/.local/bin/olaf status
```

On Windows (the leading `&` is part of the command):

```powershell
& "$HOME\.local\bin\olaf.cmd" status
```

- **The full path works.** The command exists, but the terminal does not know where to look for it. Close the terminal and open a new one (over SSH: disconnect and reconnect). If that is not enough:
  - on Linux, run the command below and open a new terminal; on macOS, use the same command with `~/.zshrc` in place of `~/.bashrc`;

    ```bash
    echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
    ```

  - on Windows, run the installer again and read the `Command:` part of its report: if it could not add the folder to the PATH, it says so and explains how to add it manually.
- **The full path does not work either.** The command was not created: run the installer again (it deletes nothing).
- **Olaf was installed with a different technical name** (option `--id`; `-Id` on Windows). The command then has that name, not `olaf`.

## 5. The installer stops with an error

Read the last lines printed by the installer. The installer can be run any number of times: it does not delete or overwrite your files. When it stops before changing anything, it says so: `No changes were made.`

On Linux and macOS (`./install.sh`):

| Message | Action |
|---|---|
| `[missing] claude`, then `Error: Claude Code is missing.` | Install Claude Code (section 4 of the installation guide), then run the installer again. |
| `[missing] bun`, then `Error: Bun is missing (required by the Telegram plugin).` | Install Bun as described in the installation guide. If it was installed a moment ago, close the terminal and open a new one. |
| `[missing] tmux`, then `Error: tmux is missing.` | Install tmux (section 3 of the installation guide). |
| `Error: do not run the installer as root or with sudo.` | Run `./install.sh` without `sudo`. |
| `Error: the path "…" contains spaces or special characters.` | Olaf's folder must have a plain path. Use the default one (`~/olaf`). |
| `Error: the working folder must be a dedicated folder (for example …/olaf).` | The folder given with `--dir` cannot be Olaf's folder (for example, your home folder). Use the default one (`~/olaf`). |
| `Error: service registration failed (see the messages above).` | The reason is in the lines printed immediately above that error: look them up in this table (usually the line about systemd or the one about launchctl). |
| `Error: cannot reach the user systemd instance (systemctl --user).` (Linux) | You switched to this user with `su` or `sudo`. Log in to the computer directly as your user and try again. |
| `[missing] start at boot`, followed by a command `sudo loginctl enable-linger …` (Linux) | This does not stop the installation. Run that command. See also [section 7](#7-olaf-does-not-start-after-the-computer-restarts). |
| `Error: launchctl could not load …` (macOS) | Run the installer from the Terminal of the Mac, with your user logged in to the desktop, not over a remote connection. |
| `Error: NIGHT_TIME=… in …/olaf.conf is not a valid time` | Correct `NIGHT_TIME` in `olaf.conf` (format `HH:MM`, for example `03:45`). |
| `Error: the ID "olaf" is already used by the installation in …` | Olaf is already installed in another folder. To update that installation, use the command printed below the error (`./install.sh --dir …`). For a second assistant next to the first, choose another technical name with `--id`. |
| `Error: this folder is already installed with ID=…` | Remove the `--id` option from the command. |
| `Error: … already exists and is not an Olaf command.`, `Error: a command named "…" already exists` or `Error: a system service named "…" already exists` | The technical name chosen with `--id` is already used by another program: choose a different one. |
| `Permission denied` as soon as `./install.sh` is launched | Run `bash install.sh`. |
| `no such file or directory: ./install.sh` | The terminal is not in the repository folder: run `cd ~/olaf-src` first. |

On Windows (`install.ps1`):

| Message | Action |
|---|---|
| `[missing] claude`, then `Error: Claude Code is missing.`; or `[missing] bun`, then `Error: Bun is missing (required by the Telegram plugin).` | Install the program as described in the installation guide (Claude Code: section 4; Bun: section 3), open a new PowerShell window and run the installer again. |
| `Error: this PowerShell window is opened as administrator, but the -Admin option is missing.` | Close the window, open PowerShell in the regular way and repeat. |
| `Error: the -Admin option requires a PowerShell window opened as administrator.` | Follow the instructions printed below the error (section 11 of the installation guide). |
| `Error: Olaf "olaf" is installed as administrator.` | Olaf has administrator privileges: run the installer from a PowerShell window opened as administrator, with `-Admin` at the end of the command. |
| `Error: the working folder path cannot contain the characters " % [ ].` | Use the default folder, or choose another one with `-Dir`. |
| `Error: the assistant name cannot be empty, longer than 40 characters, or contain line breaks or curly braces.` | After `-Name`, give a name of at most 40 characters without curly braces (for example `-Name Olaf`). |
| `Error: NIGHT_TIME=… in …\olaf.conf is not a valid time` | Correct `NIGHT_TIME` in `olaf.conf` (format `HH:MM`, for example `03:45`). |
| `Error: this folder is already installed with ID=…` | Remove the `-Id` option from the command. |
| `[note]    Git for Windows not found: Claude Code will run commands with PowerShell.` | This is not an error: the installation continues. |
| `[missing] scheduled task "olaf": …`, followed by `[ok]      fallback: shortcut in the Startup folder` | The installation succeeded: Olaf is started at sign-in by the shortcut instead of the scheduled task. With `-Admin` this fallback is not available. |
| `[missing] scheduled task "olaf-nightly": …` | The nightly job will not run automatically: see [section 10](#10-the-compact-memory-is-not-updated). |
| An error in red stating that running scripts is disabled on this system | The script was started without the first part of the command. Use the complete command, starting with `powershell -ExecutionPolicy Bypass -File`. |
| An error stating that the file `.\install.ps1` does not exist | The window is not in the repository folder: run `cd "$HOME\olaf-src"` first. |

## 6. The Telegram plugin does not install

Read the error printed by `claude plugin install …`.

- **The error contains `not found in marketplace`.** Claude Code does not yet know the official plugin list. Add it and repeat the installation of the plugin:

  ```bash
  claude plugin marketplace add anthropics/claude-plugins-official
  ```

- **Network or download errors.** The plugin is downloaded from GitHub: check the internet connection and try again.
- **The installation succeeds but `olaf status` still reports the plugin as not enabled.** The command was run from another folder. Change to Olaf's folder (`cd ~/olaf`; on Windows `cd "$HOME\olaf"`) and repeat it, with `--scope project` at the end.

At the first start after the installation the plugin may have to download its components: for about a minute Olaf may not reply.

## 7. Olaf does not start after the computer restarts

After switching the computer on, wait two or three minutes (the network can take some time) and write to the bot. If it does not reply, log in to the computer and run `olaf status`.

**Linux.** Read the row `Autostart:`.

- `enabled, but only after you log in`: Olaf started only now, when you logged in. The setting that starts your services at power-on (user lingering) is missing. Run the command below as it is; `$USER` is not to be replaced.

  ```bash
  sudo loginctl enable-linger $USER
  ```

- `disabled (enable with: olaf autostart on)`: autostart was turned off, with `olaf autostart off` or from the web dashboard. Run `olaf autostart on`, then `olaf start` if Olaf is stopped.

**macOS.** Olaf starts when your user logs in to the Mac, not before. After a restart it stays stopped until someone logs in to the desktop.

- For Olaf to come back unattended, automatic login is required (section 2 of the macOS installation guide; it is not available while FileVault is on). Also check that the Mac does not go to sleep (same section).
- You are logged in, but the row `Service:` reads `stopped`: check under **Allow in the Background** in **System Settings > General > Login Items** (**Login Items & Extensions** on recent versions of macOS) that the item for Olaf (it can be listed as `bash`) has not been turned off, then run `olaf start`.
- The row `Autostart:` reads `disabled (enable with: olaf autostart on)`: autostart was turned off, with `olaf autostart off` or from the web dashboard. Run `olaf start`: besides starting Olaf, it enables autostart again.
- The row `Service:` reads `loaded but not running`: run `olaf restart`, then `olaf log`.

**Windows.** Olaf starts when your user signs in to Windows: its window opens on the desktop. After a restart (including those Windows performs for updates) it stays stopped until you sign in.

- For Olaf to come back unattended, see automatic sign-in in section 2 of the Windows installation guide; the same section covers sleep.
- The row `Autostart:` reads `disabled (enable with: olaf autostart on)`: autostart was turned off, with `olaf autostart off` or from the web dashboard. Run `olaf autostart on`. If the command ends with an error, run the installer again (section 6 of the installation guide).
- The row `Autostart:` begins with `enabled`, but after sign-in the Olaf window did not open: start Olaf with `olaf start`, then read `olaf log`.

On all platforms: if the service is running but Olaf does not reply, go to [section 8](#8-olaf-restarts-continuously).

## 8. Olaf restarts continuously

Run `olaf log`. The first log shows lines like the following, repeated a few seconds apart:

```text
2027-03-14 17:16:01  loop: Claude exited (code 1) after 2 seconds; retrying in 10 seconds.
```

and, after five exits in quick succession:

```text
2027-03-14 17:16:49  loop: Claude exited (code 1) after 2 seconds; 5 fast exits in a row (login missing? check "claude auth status"): retrying in 60 seconds.
```

These lines mean that Claude closes as soon as it starts. To read the reason, look at Olaf's screen (`olaf show`): during the wait, the last error message printed by Claude remains visible.

Causes, most frequent first:

- **The login is missing or has expired.** Go to [section 12](#12-sign-in-ends-notice-and-expired-login).
- **An invalid value in `olaf.conf`.** An unsupported value in `EFFORT` or `PERMISSIONS` prevents Claude from starting; a model name that does not exist in `MODEL` can prevent it from starting or from replying. Correct the file (section 7 of [Using Olaf](usage.md)) and run `olaf restart`. On Windows, if a value contains characters that are not allowed, the log contains a line with the words `in olaf.conf is not valid`, followed by the value used instead.
- **The log contains `olaf.conf missing or not valid`** (Windows: `olaf.conf missing, not starting`). If the file `olaf.conf` still exists, the `ID` line was altered: restore it (`ID=olaf`). If the file is gone, run the installer again: it creates a new one without touching the journal or the rules.
- **On Linux the row `Service:` stays on `starting (or waiting to restart)`.** The session itself cannot start. A log line beginning with `service:` gives the reason (for example `service: tmux not found, cannot start the session.`).
- **A problem in Claude Code itself.** Check from outside Olaf's folder:

  ```bash
  cd ~
  ```

  ```bash
  claude doctor
  ```

A single exit from time to time is expected: it happens when someone types `/exit` or presses Ctrl+C in the session, and once every night for the scheduled restart (in the log: `loop: stop requested`; on Windows `restart requested: stopping Claude`).

## 9. Olaf's session is waiting on a question

Olaf does not reply and its screen (`olaf show`; on Windows, the Olaf window) shows a question with a list of answers instead of the usual working screen.

The question must be answered there. Claude Code marks the selected answer with an arrow. Move with the up and down arrow keys and confirm with Enter. Check which answer is selected before pressing Enter: the preselected one is not always the one required.

The most frequent questions:

- **Whether you trust the folder** (`Accessing workspace:` …). The preselected answer is `No, exit`. Press the down arrow to move to `Yes, I trust this folder`, then press Enter.
- **The notice about Bypass Permissions mode.** Select the answer that accepts (worded like `Yes, I accept`). It is shown once. What the mode implies is explained in [Security](security.md).
- **Whether you approve the `telegram` plugin or server.** Answer yes.
- **A permission request for a specific action.** Read it. If it corresponds to what you asked, accept; otherwise refuse and ask Olaf for an explanation on Telegram. With `PERMISSIONS=auto` these requests are more frequent.

If the answer that refuses is selected by mistake, Claude Code closes, starts again automatically after ten seconds, and presents the question again.

Then leave the screen with **Ctrl+b**, release, then **d** (on Windows, minimize the window). If the screen does not react to the keys, leave it in the same way and run `olaf restart`.

**On macOS the question can be outside the Terminal.** Look at the Mac's screen:

- A system dialog asks for the keychain password, or for permission to let Claude Code use the keychain: enter the password of your user and select **Always Allow**. With **Allow** the request returns at every start.
- An authorization request for the Documents, Desktop or Downloads folder: Olaf waits until someone answers. To avoid it, keep the files Olaf works on outside those folders.

## 10. The compact memory is not updated

In `olaf status`, read `Last nightly job:` and `Next nightly job:`. Then run `olaf log` and read the second log (`log/nightly.log`). Every run of the nightly job begins with `=== Nightly job started ===`.

Look for one of these lines in the log. On Windows the paths inside the lines are written with `\` (`journal\recent.md`, `log\recent.previous.md`).

| Log line | Meaning and action |
|---|---|
| `No new journal entries: compaction skipped.` | Expected: since the last run Olaf has written nothing in the journal. |
| `Compact memory updated: journal/recent.md (… lines).` | The run succeeded. |
| `ERROR: Claude exited with code …` | Claude could not do the work. The most frequent cause is the login: [section 12](#12-sign-in-ends-notice-and-expired-login). The lines between `--- Claude output ---` and `--- end of output ---`, immediately above, contain Claude's reply. |
| `ERROR: the compaction exceeded the time limit and was terminated.` | The compaction took more than 30 minutes. Run `olaf compact`; if it happens again, reduce `MEMORY_DAYS`. |
| `ERROR: journal/recent.md missing or empty after the compaction: backup copy restored.` | The compaction failed, and the previous memory was put back. Nothing was lost. Run `olaf compact`. |
| `Backup copy restored: log/recent.previous.md -> journal/recent.md`, on Linux and macOS preceded in an earlier run by `Nightly job interrupted by a signal.` | The job was interrupted midway (for example the computer was switched off). The previous memory was put back automatically. No action is needed: the compaction is attempted again. |
| `ERROR: journal/recent.md missing or empty after the compaction, and no backup copy to restore.` | This can happen only when no valid memory existed yet, that is, at the first compactions. The journal is intact: fix the cause (stated in the lines above) and run `olaf compact`. |
| `Warning: journal/recent.md is unchanged (Claude did not rewrite it).` | Run `olaf compact`. If `script/compaction-prompt.md` was edited, check that it still asks to rewrite `journal/recent.md`: during the compaction Claude can modify that file only. |
| `ERROR: Claude Code not found (command "claude").` | Install Claude Code again (section 4 of the installation guide). |
| `olaf.conf missing or not valid: nightly job canceled.` (Windows: `olaf.conf missing: nightly job canceled.`) | See the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command). |
| `The session was not running: not starting it.` | Olaf was stopped: the nightly job does not start it. Run `olaf start`. |
| A line that begins with `ERROR: session restart failed` | The memory is updated, but Olaf was not restarted: run `olaf restart`. On Windows, if Olaf has administrator privileges, run `olaf compact` from a PowerShell window opened as administrator. |

Other cases:

- **The nightly job is turned off.** `Next nightly job: disabled (enable with: olaf nightly on)`. The job was turned off with `olaf nightly off` or from the web dashboard. Run `olaf nightly on`: the command prints `Nightly job enabled: every day at 03:45.`, with the time set in `NIGHT_TIME`.
- **The nightly job is not scheduled.** `Next nightly job:` begins with `not scheduled`, or `Last nightly job: never run` after more than one day. Run `olaf nightly on`. If the command ends with an error, run the installer again.
- **On Windows the row `Last nightly job:` still reads `never run` after an `olaf compact`.** The row counts only the runs started automatically at the scheduled time. Runs started manually are in `olaf log`.
- **The computer was off or asleep at that time.** On Linux the job is set to run at the first power-on afterward. On macOS it runs on wake if the Mac was asleep; if it was off, the job is skipped until the following night. On Windows it is set to run as soon as possible. On macOS and Windows your user must be logged in. A computer that hosts Olaf should stay on.
- **`NIGHT_TIME` was changed.** The new time is applied by `olaf nightly on` (section 7 of [Using Olaf](usage.md)), or at once when the time is saved from the web dashboard. The nightly job does not run immediately: it runs at the new time.
- **The journal is empty.** Check with `ls ~/olaf/journal/days/` (on Windows `Get-ChildItem "$HOME\olaf\journal\days"`). If Olaf works but does not write the journal, check that `CLAUDE.md` still contains the section `Journal and memory`.

To run the job immediately: `olaf compact` (on macOS the job runs in the background; follow it with `olaf log`).

**The backup copy.** From the first successful compaction onward, the previous version of the memory is in `log/recent.previous.md` in Olaf's folder. It is copied only from a memory that has content, so a valid copy is never replaced by an empty file. To return to the previous summary, stop Olaf (`olaf stop`), copy that file over `journal/recent.md`, and start Olaf again (`olaf start`). On Linux and macOS:

```bash
cp -p ~/olaf/log/recent.previous.md ~/olaf/journal/recent.md
```

On Windows:

```powershell
Copy-Item "$HOME\olaf\log\recent.previous.md" "$HOME\olaf\journal\recent.md"
```

## 11. Olaf reports that it lacks administrator privileges

Olaf writes that a command requires administrator privileges and names the command to run. On Linux and macOS this happens when `sudo` is needed, because `sudo` asks for a password that Olaf does not know. On Windows it happens when the system would display a confirmation prompt on screen, which Olaf cannot answer.

This is the intended behavior until you decide otherwise. There are two options.

- **Run the command yourself** in a terminal, then tell Olaf. This is the more conservative option.
- **Grant Olaf administrator privileges.** The procedure is section 11, "Optional: administrator privileges", of the installation guide for your platform. Read [Security](security.md) first.

To find out whether the privileges are already granted, on Linux and macOS:

```bash
sudo -n true && echo "passwordless sudo: enabled"
```

If the command prints nothing, or asks for a password, they are not granted. On Windows, read `olaf status`: the row `Autostart:` contains the words `as administrator`.

**On Windows, after granting administrator privileges,** some commands must be run from a PowerShell window opened as administrator (right-click the **Start** button, then **Terminal (Admin)** or **Windows PowerShell (Admin)**):

- `olaf stop` and `olaf start`: from a regular window they end with an error followed by `Olaf runs as administrator: …`;
- `olaf autostart`, `olaf nightly` and, to turn on, turn off or restart the web dashboard or to change its password while it is on, `olaf dashboard`: from a regular window they end in the same way;
- the installer, to update, with `-Admin` at the end of the command, and the uninstaller;
- `olaf restart` after an update. From a regular window it restarts Claude only (it prints `Claude restarted: it starts again in about 10 seconds with the settings in olaf.conf.`): this is sufficient after a change to the rules or the settings, not after an update.

## 12. Sign-in ends notice and expired login

In `olaf status` the row `Sign-in ends:` shows dates that are near or already past, or instead of the two login rows the report reads `not detected (run: claude auth login)`. Or `olaf log` contains a notice with the words `sign-in ends`.

The Claude Code login has an end date, and using Olaf does not extend it. Until that date Olaf works; afterward it stops replying.

Log in again, from outside Olaf's folder:

```bash
cd ~
```

```bash
claude auth login
```

The login is completed in a browser, as during installation (section 4 of the installation guide): open the address the command displays, sign in with your Claude account, and paste the code shown by the page back into the terminal. Then:

```bash
olaf restart
```

Check with `olaf status` that the dates have changed. The full procedure is in section 8 of [Using Olaf](usage.md).

## 13. Reinstalling without losing the journal

When the state of the installation is unclear, everything can be reinstalled while keeping the journal.

On Linux and macOS, in a terminal:

```bash
olaf stop
```

```bash
cp -Rp ~/olaf ~/olaf-backup
```

```bash
cd ~/olaf-src
```

```bash
./uninstall.sh
```

```bash
git pull
```

```bash
./install.sh
```

On Windows, in PowerShell (if Olaf has administrator privileges, see [section 11](#11-olaf-reports-that-it-lacks-administrator-privileges)):

```powershell
olaf stop
```

```powershell
Copy-Item -Recurse "$HOME\olaf" "$HOME\olaf-backup"
```

```powershell
cd "$HOME\olaf-src"
```

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

```powershell
git pull
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

> **Warning:** At the end of its report the uninstaller also shows a command that deletes the working folder (`rm -rf <folder>`; on Windows `Remove-Item -Recurse -Force <folder>`). Do not run it: it deletes the journal, the rules and the settings.

The uninstaller removes the services and the command, and does not touch Olaf's folder. The installer recreates only the files that are missing. Therefore:

- to keep everything as it was, do nothing else;
- to return to the original rules, rename the file before running the installer: `mv ~/olaf/CLAUDE.md ~/olaf/CLAUDE.md.old` (on Windows, rename it in File Explorer). The installer creates a new one. The same applies to `olaf.conf` and to `script/compaction-prompt.md`;
- the journal (`journal/days/`) is never touched, in any case.

Then run `olaf status`, fix whatever is reported as missing (plugin, token), and start Olaf with `olaf start`. If the command answers that Olaf is already running (this happens if the computer was restarted in the meantime, or if you logged out and back in), run `olaf restart`.

To reset the Telegram side as well: request a new token from BotFather with `/revoke`, set it in Olaf ([section 1](#1-olaf-does-not-reply-on-telegram), item C) and repeat the pairing (section 9 of [Using Olaf](usage.md)).

## 14. Reporting a problem

When asking for help (for example on the Issues page of the project's repository), include:

- the system (Raspberry Pi, other Linux, macOS or Windows) and its version;
- the step of the guide you had reached, the command you ran and the exact text of the error, copied rather than paraphrased;
- the output of `olaf status`;
- the relevant lines of `olaf log`;
- for a problem with a service, the output of `olaf service status <name>` and the relevant lines of `olaf service log <name>`;
- the output of `claude --version`.

> **Warning:** Never paste any of the following, anywhere:
>
> - the bot token, or the content of the `.env` file in `~/.claude/channels/telegram/` (on Windows, in the folder `.claude\channels\telegram` inside your user folder);
> - the content of the `.claude` folder (it holds your Claude login);
> - passwords and pairing codes;
> - pages of the journal or of the compact memory that you have not reread: they describe what you do with the computer.

The output of `olaf status` is designed to be shared: it shows neither the token nor your email address. It does show the path of the folder, which contains your user name. The output of `olaf log` can contain what Claude replied during the compaction: reread it before pasting it.

If the token may have been seen by someone else, replace it immediately with `/revoke` in BotFather: see [Security](security.md).

## 15. The web dashboard

This section applies only if the optional web dashboard is in use ([The web dashboard](dashboard.md)). Start with these two commands, in a terminal on Olaf's computer:

```bash
olaf dashboard
```

```bash
olaf log
```

The first command reports the state of the dashboard:

| Row | Normal value | Any other value |
|---|---|---|
| `State:` | `on, running` | `off`: the dashboard is turned off; turn it on with `olaf dashboard on`. `on, but not running (see log/dashboard.log)`: see [The dashboard does not start](#the-dashboard-does-not-start). `unknown (systemd/launchd not reachable)`: you are logged in as a different user; log in directly as the user who installed Olaf. |
| `Address:` | the address to open in the browser, `http://127.0.0.1:8484` with the initial settings | With `DASHBOARD_ADDRESS=0.0.0.0` the row reads `http://<address of this computer>:8484`: replace the words in angle brackets with the address of Olaf's computer. |
| `Reachable from:` | `this computer only` | `every network this computer is connected to` or `the address <address> only`: the dashboard accepts connections from other devices. If you did not choose this, set `DASHBOARD_ADDRESS=127.0.0.1` in `olaf.conf` and run `olaf dashboard restart`. |
| `Password:` | `set` | `not set (run: olaf dashboard password)`: the dashboard cannot start without a password. |

The second command prints, as its last block, the last lines of the dashboard log (`log/dashboard.log` in Olaf's folder). Every line has the form `<date> <time>  dashboard: <message>`. When the dashboard could not start, its last line ends with `not starting.` and states the reason.

### The page does not open

The browser reports that it cannot connect, that the site cannot be reached, or it waits without showing anything. Go through the items in order.

**A. The dashboard is not running.** Run `olaf dashboard`. If the row `State:` does not read `on, running`, see the table above.

**B. The address in the browser is not the one of the dashboard.** Compare it with the row `Address:`. The address begins with `http://`, not `https://`: a browser that changes it to `https://` shows a connection or security error. Type the complete address again, including `http://` and the port.

**C. The browser is on another device and the dashboard listens on `127.0.0.1`.** The row `Reachable from:` reads `this computer only`. This is the initial setting: `127.0.0.1` in the browser of a phone or of another computer refers to that device, not to Olaf's computer. Use one of the methods in section 4 of [The web dashboard](dashboard.md).

**D. An SSH tunnel is in use.** The page opens only while the terminal window with the `ssh -L` command is open and connected. If the connection dropped, run the `ssh -L` command again.

**E. The dashboard listens on a Tailscale address.** Tailscale must be connected on Olaf's computer and on the device you are using. With this setting `http://127.0.0.1:8484` does not answer, not even on Olaf's computer: use the Tailscale address there too.

**F. The dashboard listens on every network (`0.0.0.0`) and the page opens on Olaf's computer but not from another device.** The two devices are on different networks (a guest Wi-Fi network is usually separated from the main one), or a firewall on Olaf's computer blocks the port: see the end of section 4.3 of [The web dashboard](dashboard.md).

### The dashboard does not start

`olaf dashboard on` or `olaf dashboard restart` ends with one of these messages, or `olaf dashboard` reports `on, but not running`.

| Message of the command | Cause and action |
|---|---|
| `Error: no dashboard password is set. Run: olaf dashboard password` | No password has been set, or the file `dashboard.auth` was deleted. Run `olaf dashboard password`, then `olaf dashboard on`. |
| `Error: Bun not found (required by the dashboard). Install it (see the installation guide) and retry.` | Repeat the step of the installation guide that installs Bun, open a new terminal, and try again. |
| An error stating that the dashboard files are missing or that `server.js` was not found, ending with `run install.sh again.` (Windows: `run install.ps1 again.`) | The dashboard files are not in Olaf's folder. Run the installer again (section 11 of [Using Olaf](usage.md)): it deletes nothing. |
| `Error: the dashboard is off. Turn it on with: olaf dashboard on` | `olaf dashboard restart` restarts only a dashboard that is on. Run `olaf dashboard on`. |
| `Error: the dashboard did not start. Last lines of log/dashboard.log:` followed by lines of the log | The reason is in the last of those lines: see the next table. |

Reasons written in the dashboard log:

| Line in `log/dashboard.log` | Cause and action |
|---|---|
| `port 8484 is already used by another program, not starting.` | Another program on the computer listens on that port. Choose another port: set `DASHBOARD_PORT` in `olaf.conf` to a free number from 1024 to 65535, for example `8585`, and run `olaf dashboard restart`. The address to open changes accordingly. |
| `the address <address> is not available on this computer yet: trying again for two minutes.` | The value of `DASHBOARD_ADDRESS` is not one of the addresses of the computer at this moment. Either it is mistyped, or it is the Tailscale address and Tailscale is not connected. The dashboard tries again every five seconds for two minutes: if the address is right, connect Tailscale and the dashboard comes up by itself (verify with `olaf dashboard`). If the address is wrong, correct it in `olaf.conf` and run `olaf dashboard restart`. |
| `the address <address> does not belong to this computer, not starting.` | The two minutes passed and the address is still not available: the dashboard stopped trying. Correct the value of `DASHBOARD_ADDRESS` or connect Tailscale, then run `olaf dashboard restart`. |
| `no password is set (run: olaf dashboard password), not starting.` | Run `olaf dashboard password`. If the dashboard is on, the command restarts it. |
| `cannot listen on <address>:<port> (<reason>), not starting.` | The system refused the address or the port; the text in parentheses is the reason given by the system. Restore the initial values (`DASHBOARD_ADDRESS=127.0.0.1`, `DASHBOARD_PORT=8484`) and run `olaf dashboard restart`. |
| `<folder>/olaf.conf is missing, not starting.` | See `olaf.conf is missing` in the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command). |
| `Bun not found, not starting.` | As for the message `Bun not found` in the table above. |
| `DASHBOARD_ADDRESS=<value> in olaf.conf is not valid: using 127.0.0.1.` or `DASHBOARD_PORT=<value> in olaf.conf is not valid: using 8484.` | Not an error that prevents the start: the value in `olaf.conf` was not usable and the initial value was used instead. Correct the line in `olaf.conf` and run `olaf dashboard restart`. |

**The dashboard was running and did not come back after the computer restarted.** When `DASHBOARD_ADDRESS` is the Tailscale address, the dashboard can start before Tailscale is connected. It then waits for the address for two minutes and comes up by itself. If Tailscale connected later than that, the log ends with `does not belong to this computer, not starting.`: run `olaf dashboard restart`. On macOS and Windows the dashboard, like Olaf, starts only when your user logs in.

### Sign-in is refused

| Message on the sign-in page | Cause and action |
|---|---|
| `Wrong password.` | The password is not the one set with `olaf dashboard password`. Check the keyboard layout and Caps Lock, and type it again. |
| `Too many failed attempts. Wait ten minutes and try again.` | After 5 wrong passwords from the same address within ten minutes, sign-in from that address is refused, also with the correct password; after 30 wrong passwords in total, it is refused from every address. Wait ten minutes, or run `olaf dashboard restart` in a terminal on Olaf's computer: a restart clears the count. If the wrong attempts were not yours, read the lines `failed sign-in from` in the dashboard log and see the incident response in [Security](security.md). |

**The password is forgotten.** It cannot be recovered: only a hash of it is stored. Set a new one in a terminal on Olaf's computer; the old password is not needed.

```bash
olaf dashboard password
```

The command prints `Dashboard password set.` and, if the dashboard is on, restarts it. Sign in with the new password.

### The page asks for the password again

The sign-in page appears while you are using the dashboard. A sign-in ends in these cases:

- 12 hours have passed since you signed in;
- the dashboard was restarted: with `olaf dashboard restart`, by an update of Olaf, or because the computer restarted;
- the password was changed with `olaf dashboard password`;
- the address or the port in the browser changed: a sign-in is valid for the address at which it was made.

Sign in again. If none of the cases applies, read the dashboard log: a line `listening on` at that time shows that the dashboard restarted.

### An operation or a change is refused

| Message on the page | Cause and action |
|---|---|
| `Another operation is still running. Wait for it to finish.` | The dashboard runs one `olaf` command at a time, and one was started from another browser tab or device, or is not finished yet. The operation panel shows it. Wait for **Done** or **Failed**, then repeat. A nightly job started with **Run now** can take several minutes. |
| `Another operation is still running. Wait for it to finish, then save again.` | The same, while saving a new time for the nightly job: the time cannot be applied until the running operation has finished. Nothing was saved. Select **Save** again afterward. |
| `CLAUDE.md was changed in the meantime, by Olaf or from a terminal. Reload it, then make your change again.` (or the same message for `script/compaction-prompt.md`) | The file was modified after the page loaded it, and saving would overwrite that modification. If your text is long, copy it elsewhere first. Select **Reload**, then make the change again on the current version. |
| `CLAUDE.md cannot be empty.` (or the same message for `script/compaction-prompt.md`) | An empty document is not saved. |
| `The text is too long (the limit is 256 KB).` | Shorten the text. |
| `CLAUDE.md was not found in the working folder.` (or the same message for `script/compaction-prompt.md`) | The file is missing from Olaf's folder. Run the installer again: it creates the missing file from the original and does not touch the others. |
| `The value of <KEY> is not valid.` | The value entered for that setting was refused and nothing was saved. The accepted values are in section 5.5 of [The web dashboard](dashboard.md). |
| A message about a scheduled activity, for example `An activity with the ID "<id>" already exists. Choose another ID.` or `The activity "<id>" was changed in the meantime, by Olaf or from a terminal. Reload the list, then make your change again.` | The messages of the **Schedule** section are listed, with their remedies, in section 5.3 of [The web dashboard](dashboard.md). |
| `Request refused.` or `Request refused: it comes from another site.` | The request did not come from the dashboard's own page. Reload the page in the browser and repeat. If the dashboard is reached through a proxy or another program that rewrites the address, open it directly at the address shown by `olaf dashboard`. |
| `Internal error: see log/dashboard.log.` | An unexpected error. Read the last lines of the dashboard log (`olaf log`), run `olaf dashboard restart`, and repeat. |

**The operation panel ends with `Failed (exit code …)`.** The `olaf` command run by the dashboard ended with an error. The panel shows its output, which is the same text the command prints in a terminal: look the message up in the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command) or in the section of this document for that symptom.

### The state cannot be read, or the dashboard does not answer

| Message on the page | Cause and action |
|---|---|
| `The dashboard does not answer. Check that Olaf's computer is on and reachable.` | The browser no longer reaches the dashboard: the computer is off or asleep, the network, the SSH tunnel or Tailscale dropped, or the dashboard was turned off or is restarting. The page tries again by itself every few seconds. If the message stays, go to [The page does not open](#the-page-does-not-open). |
| `The state could not be read:` followed by some text | The dashboard runs `olaf status` to read the state, and the command ended with an error: the text that follows is its output. The usual case is `Error: <folder>/olaf.conf is missing.`: see the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command). Run `olaf status` in a terminal to see the same error. |

### A change made from the dashboard has no effect

- **Model, reasoning effort, permissions, browser use, rules.** They are read by the assistant when it starts. The notice at the top of the page says that a restart is needed: select **Restart now**, or run `olaf restart`.
- **Instructions for the nightly summary and days of journal in the memory.** They are used at the next run of the nightly job.
- **Scheduled activities.** A change is used within 15 seconds, but activities run only while Olaf is running: see [section 16](#16-scheduled-activities).
- **Time of the nightly job.** If the nightly job is off (**Run every night** is off), the new time is saved and applies when the job is turned on again.
- **Address and port of the dashboard.** They are changed in `olaf.conf` and applied by `olaf dashboard restart`.

### Undoing a change

Before each change the dashboard copies the previous version of the file to the `log` folder in Olaf's folder: `olaf.previous.conf`, `CLAUDE.previous.md`, `compaction-prompt.previous.md`. Only the last previous version of each file is kept. To put one back, copy it over the current file, as described in section 9 of [The web dashboard](dashboard.md), then run `olaf restart`.

## 16. Scheduled activities

This section applies to the activities Olaf carries out at a set time ([Scheduled activities](scheduling.md)). Start with these two commands, in a terminal on Olaf's computer:

```bash
olaf schedule
```

```bash
olaf log
```

The first command lists the activities with their state, their next run and the outcome of their last run. The second prints, among its blocks, the last lines of the log of the scheduler (`log/schedule.log` in Olaf's folder), where every delivery and every skipped run is recorded.

| In `olaf schedule` | Normal value | Any other value |
|---|---|---|
| `Scheduler:` | `running` | `not running (it runs while Olaf is running)`: see [The scheduler is not running](#the-scheduler-is-not-running). |
| Column `State` | `on` | `off`: the activity is suspended; turn it on with `olaf schedule on <id>`. `error` followed by a reason: the file of the activity is not valid, see [An activity is listed with an error](#an-activity-is-listed-with-an-error). |
| Column `Next run` | a date and a time | `disabled`: the activity is off. `done`: a single run whose time is past. `none`: the time does not occur in the next five years, for example day 30 of February. |
| Column `Last run` | a date and a time followed by `delivered`; `never` for an activity that has not run yet | `missed`: see [A run is reported as missed](#a-run-is-reported-as-missed). `failed`: see [A run is reported as failed](#a-run-is-reported-as-failed). |

### The scheduler is not running

The scheduler has no service of its own: it starts and stops together with Olaf.

**A. Olaf is stopped.** `olaf status` reports `Service: stopped`. Start Olaf with `olaf start`, wait half a minute and run `olaf schedule` again. If Olaf does not stay running, go to [section 8](#8-olaf-restarts-continuously).

**B. Olaf is running, and after one minute the scheduler is still reported as not running.** Run `olaf log` and read the first block, the service log. The lines are quoted as they appear on Linux and macOS; on Windows they begin with `loop:` instead of `service:` and name `install.ps1`.

| Line in `log/service.log` | Cause and action |
|---|---|
| `service: Bun not found, scheduled activities will not run.` | Bun is not installed, or it is not found by the service. Repeat the step of the installation guide that installs Bun, then run `olaf restart`. |
| A line that ends with `scheduler.js not found, scheduled activities will not run (run install.sh again).` | The scheduler files are missing from Olaf's folder. Run the installer again (section 11 of [Using Olaf](usage.md)), then restart Olaf as described there. |
| `service: the scheduler has stopped, starting it again.` | The scheduler ended and was started again. No action is needed unless the next line follows. |
| `service: the scheduler keeps stopping: scheduled activities will not run until Olaf is restarted (see log/schedule.log).` | The scheduler ended several times in a row. Read the last lines of the block `log/schedule.log` for the reason, then run `olaf restart`. |

**C. Olaf was updated from a version without scheduled activities and has not been restarted since.** The scheduler is started by the new scripts: restart Olaf as described in section 11 of [Using Olaf](usage.md) (`olaf restart` on Linux and Windows, `olaf stop` followed by `olaf start` on macOS).

### An activity did not run at its time

Go through the items in order.

1. **The scheduler was not running.** See above. Activities run only while Olaf is running.
2. **The activity is off.** Its state is `off`: run `olaf schedule on <id>`.
3. **Its file is not valid.** Its state is `error`: see [An activity is listed with an error](#an-activity-is-listed-with-an-error).
4. **The run was missed or failed.** The column `Last run` says so: see the two sections below.
5. **The time is not the one intended.** The column `When` shows in words how the time was understood, and `Next run` the next date and time. An hour is written on the 24-hour clock (`19`, not `7`, for seven in the evening); in the day-of-week field `1` is Monday and `0` or `7` is Sunday; all times are those of the clock and time zone of Olaf's computer. Check the clock with `date` (on Windows `Get-Date`). The notation is described in section 6 of [Scheduled activities](scheduling.md).
6. **The run was delivered.** The column `Last run` ends with `delivered`: go to [A run was delivered, but nothing arrived on Telegram](#a-run-was-delivered-but-nothing-arrived-on-telegram).

### A run is reported as missed

The log contains a line of this form:

```text
2027-03-15 03:46:20  schedule: missed "morning-report" (it was due at 2027-03-15 03:30): Olaf was not ready in time.
```

At the time of the activity, and for the 15 minutes that followed, Olaf could not receive the request: it was stopped or restarting, or the computer was off or asleep. A missed run is not carried out later.

- To carry it out now, run `olaf schedule run <id>`.
- If it happens repeatedly at the same time, compare that time with the time of the nightly job (`Next nightly job:` in `olaf status`): the nightly job ends by restarting Olaf. Move the activity away from it (section 6.4 of [Scheduled activities](scheduling.md)).
- If it happens in the morning or after periods without use, the computer goes to sleep. Disable sleep as described in section 2 of the installation guide for your platform. On macOS and Windows, Olaf also stops when your user logs out.
- A line `"<id>" is due (<time>) but Olaf is not ready: waiting up to 15 minutes.` that is followed by `delivered` is not a problem: the request was delivered late, within the 15 minutes.

### A run is reported as failed

The log contains a line that begins with `failed "<id>"` and ends with the reason: the message of the `olaf send` command, which types the request into Olaf's session. Run `olaf schedule run <id>` to see the same message in the terminal.

| Reason | Cause and action |
|---|---|
| `Error: the message must be a single line without control characters.` | The name or the request of the activity contains a character that cannot be typed, usually pasted from another program. Open the file of the activity (section 7 of [Scheduled activities](scheduling.md)) and type the text again. |
| `Error: another message is being typed into the session: retry in a moment.` | Another delivery was in progress for more than 20 seconds. Run `olaf schedule run <id>`. |
| `Error: tmux could not type the message into the session.` or `Error: the message was typed but tmux could not submit it.` (Linux and macOS) | The session closed during the delivery. Check with `olaf status` that Olaf is running, then run `olaf schedule run <id>`. After the second message, open the session with `olaf show`: if the text of the request is on the input line, press Enter to submit it. |
| A message that begins with `Error: the message could not be typed`, or `Error: the message was typed but could not be submitted.` (Windows) | The request could not be written into the Olaf window. Check that the window is open (`olaf status` reports `Window: open`), then run `olaf schedule run <id>`. If the message ends with `access to the session window was denied.` and is followed by a line that begins with `Olaf runs as administrator:`, the command was run from a regular window while Olaf runs with administrator privileges: repeat it from a PowerShell window opened as administrator. After the second message, look at the Olaf window: if the text of the request is on the input line, press Enter there to submit it. |
| `the command did not finish within 60 seconds` | The delivery did not complete. Run `olaf restart`, then `olaf schedule run <id>`. |
| Another message that begins with `Error:` | Look it up in the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command). |

A failed run is not attempted again by itself; the activity runs at its next scheduled time.

### A run was delivered, but nothing arrived on Telegram

`delivered` means that the request was typed into Olaf's session. Open the session to see what happened next:

```bash
olaf show
```

The line of the request begins with `[Scheduled activity "<name>"]`. To leave the screen on Linux and macOS, press **Ctrl+b**, release, then press **d**. On Windows the command brings the Olaf window to the foreground: read it, then minimize it without closing it.

- **Olaf is working on the request.** Wait for it to finish.
- **Olaf asked for a confirmation and is waiting.** The request needs a critical operation: the question is in your chat on Telegram. Answer there.
- **The session is waiting on a question of Claude Code.** Go to [section 9](#9-olafs-session-is-waiting-on-a-question).
- **Olaf answered on the screen and not on Telegram, or did not treat the line as a request.** The rules in `CLAUDE.md` do not mention the scheduled activities: they still say that orders come only from Telegram, and they give no instruction to write to your chat when no Telegram message precedes the request. This is the case of an installation made before the scheduled activities existed: the installer reports it with the line `[note]    CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.` Add the rules as described under "Rules for scheduled activities" in section 11 of [Using Olaf](usage.md), then run `olaf restart`.
- **Nothing on the screen refers to the request.** Olaf was restarted after the delivery: a restart opens a new session with an empty screen. Read the journal of the day to see whether the request was carried out; if not, run `olaf schedule run <id>`.

### An activity is listed with an error

The state of the activity is `error`, followed by the reason; the log contains `"<id>" is not valid and will not run:` with the same reason. The file `schedule/<id>.md` in Olaf's folder was edited by hand and no longer has the expected form. The reasons and their corrections are in section 7 of [Scheduled activities](scheduling.md). Correct the file with a text editor, or select **Edit** in the **Schedule** section of the dashboard, correct the fields and save. Then run `olaf schedule`: a valid activity is listed with its time and its next run.

A file that does not appear in the list at all has a name that is not an ID followed by `.md`: lowercase letters, digits and hyphens only, for example `morning-report.md`.

### Errors of `olaf schedule` and `olaf send`

| Message | Cause and action |
|---|---|
| `Unknown command: schedule` or `Unknown command: send`, followed by the list of commands | The installed scripts do not include the scheduled activities. Update Olaf (section 11 of [Using Olaf](usage.md)). |
| `Error: Bun not found (required by the scheduled activities). Install it (see the installation guide) and retry.` | Repeat the step of the installation guide that installs Bun, open a new terminal, and try again. |
| An error that names the file `cli.js` and ends with `run install.sh again.` (Windows: `run install.ps1 again.`) | The scheduler files are missing from Olaf's folder. Run the installer again: it deletes nothing. |
| `Olaf is not ready to receive messages (it is not running, or it has just started).` | Printed by `olaf send` and by `olaf schedule run`. Olaf is stopped, or Claude started less than 20 seconds ago. Check with `olaf status`, start Olaf if needed, wait half a minute and repeat. |
| `Error: no message given. Use: olaf send TEXT` | Write the text after `olaf send`, in quotes. |
| `Error: the message is <n> characters long: the limit is 5000.` | Shorten the text. |
| `Error: there is no activity "<id>". List the activities with: olaf schedule` | The ID is not the one of an existing activity. Read it in the first column of `olaf schedule`. |
| `Error: use: olaf schedule add [--name NAME] ID WHEN TEXT   (see: olaf schedule help)` | A part of the command is missing. The time must be one argument, in quotes: `"0 8 * * *"`. |
| A message that contains `is not a valid schedule:` | The time is not written correctly; the rest of the message says which field is wrong. See section 6 of [Scheduled activities](scheduling.md). |

The other messages of `olaf schedule` are listed in section 10 of [Scheduled activities](scheduling.md).

### An activity asked on Telegram is not in the list

Olaf saves an activity only after you have confirmed it. Look at the chat: if Olaf described the activity and asked for your confirmation, answer; without an explicit confirmation nothing is saved. If Olaf answered that it does not know how to schedule an activity, the rules do not mention the scheduled activities: add them as described under "Rules for scheduled activities" in section 11 of [Using Olaf](usage.md), then run `olaf restart`.

### An activity you did not create is in the list, or a request you did not schedule was carried out

Treat it as a security incident. Turn the activity off with `olaf schedule off <id>`, read its request with `olaf schedule show <id>`, and follow the incident response in [Security](security.md): the dashboard log shows whether the activity was created from the dashboard, and the journal whether Olaf created it.

## 17. Services

This section applies to the services, the optional additions to Olaf ([Services](services.md)). The problems that belong to one service, such as its devices, are covered in the guide of that service; for the service included today, see [Gairdener](gairdener.md).

Start with these two commands, in a terminal on Olaf's computer, where `<name>` is the name of the service as listed by `olaf service`:

```bash
olaf service status <name>
```

```bash
olaf service log <name>
```

The first command shows whether the service is on, whether its process is running and whether its settings are valid. The second prints the last 40 lines of the log of the service (`log/service-<name>.log` in Olaf's folder), where the process records why it could not start. The messages are quoted as they appear on Linux; on Windows the paths in them are written with `\`.

| In `olaf service status <name>` | Normal value | Any other value |
|---|---|---|
| `State:` | `on, running`; `off` for a service you do not use | `on, but not running (see log/service-<name>.log)`: see [A service does not start, or is on but not running](#a-service-does-not-start-or-is-on-but-not-running). |
| `Settings:` | the path of the settings file; `default values (the file is created when the service is turned on)` before the first use | `not valid:` followed by one or more keys: see [A setting is refused](#a-setting-is-refused). |

### A service does not start, or is on but not running

`olaf service on` or `olaf service restart` ended with one of the messages below, or `olaf service` shows the service as `on, not running`.

| Message of the command | Cause and action |
|---|---|
| `Error: the setting <KEY> is not valid.` followed by the reason | A value in the settings file is not accepted, and nothing was started. See [A setting is refused](#a-setting-is-refused). |
| `Error: the program "<program>" was not found. It is required` followed by the purpose | The service needs a program that is not installed, or that is not in the PATH. Install it as described in the guide of the service, open a new terminal, and repeat the command. |
| `Error: the file <path> is missing: run the installer again.` | The files of the service are incomplete. Run the installer again (section 11 of [Using Olaf](usage.md)). It deletes nothing. |
| `Error: the service "<name>" did not start. Last lines of log/service-<name>.log:` followed by those lines | The process was started and did not report `ready.` within 30 seconds. Find the reason in the lines printed, with the table below. The service stays on: after correcting the cause, run `olaf service restart <name>`. |
| `Error: could not start the service "<name>".` (Linux and macOS) | systemd or launchd refused to start the process; its own message is printed above the error. On Linux, run the command logged in directly as the user who installed Olaf, not after `su`. On macOS, run it from the Terminal of the Mac, with your user logged in to the desktop. |
| `Error: cannot register the scheduled task "olaf-service-<name>":` or `Error: cannot start the scheduled task "olaf-service-<name>":` followed by the reason, or `Error: the copy that is running could not be stopped` (Windows) | The Task Scheduler refused the operation, or a process of the service could not be ended. If a line that begins with `Olaf runs as administrator:` follows, repeat the command from a PowerShell window opened as administrator. |

Lines in the log of the service. Each is preceded by the date, the time and the name of the service.

| Line in `log/service-<name>.log` | Cause and action |
|---|---|
| `the setting <KEY> is not valid: it must be …, not starting.` | A value in the settings file is not accepted. See [A setting is refused](#a-setting-is-refused), then run `olaf service restart <name>`. |
| `another process of this service is already running, not starting.` | The previous process of the service had not ended yet. Wait one minute and run `olaf service restart <name>`. |
| `Bun not found, not starting.` | Bun is not installed, or it is not found by the service. Repeat the step of the installation guide that installs Bun, then run `olaf service restart <name>`. |
| A line that names a file and ends with `not found (run install.sh again), not starting.` or `is missing (run the installer again), not starting.` (Windows: `run install.ps1 again`) | The files of the services are missing from Olaf's folder. Run the installer again (section 11 of [Using Olaf](usage.md)), then run `olaf service restart <name>`. |
| `the service "<name>" is not valid:` followed by a reason and by `not starting.` | The file `service.json` of the service is damaged. Run the installer again. |
| `there is no service "<name>".` followed by `not starting.` | The service is on, but it is no longer among the files of Olaf. Turn it off with `olaf service off <name>`. |
| `olaf.conf missing, not starting.` (Windows) | The settings file of Olaf is no longer in Olaf's folder. See the table [Errors printed by the `olaf` command](#errors-printed-by-the-olaf-command). |
| Another line that ends with `not starting.` | The service found a condition in which it cannot work, stated in the line: for example a port that another program is using. The guide of the service lists these lines. Correct the cause, then run `olaf service restart <name>`. |
| `stopped by an error:` followed by an error and by lines that begin with `at` | The program of the service ended unexpectedly. The system starts it again by itself. If the line repeats, report it as described in [section 14](#14-reporting-a-problem), with these lines. |
| `the process ended with code <number>; relaunching it in 15 seconds.` (Windows) | The same as the previous row. After five short runs in a row the pause becomes 60 seconds. |

**The service does not start after the computer restarts.** A service starts under the same conditions as Olaf: at boot on Linux, where "start at boot" must be enabled for your user, and at the login of your user on macOS and Windows. If Olaf does not start either, go to [section 7](#7-olaf-does-not-start-after-the-computer-restarts).

**The log is empty, or the command prints `The service "<name>" has not written a log yet.`** The process never started. On Linux, read what systemd recorded:

```bash
journalctl --user -u olaf-service-<name> -n 30 --no-pager
```

On macOS, open the file `log/service-<name>.launchd.log` in Olaf's folder.

### A setting is refused

`olaf service set` answers `Error: the value is not valid.` followed by the reason, and saves nothing. The reason states what the setting accepts:

| Reason | What to write |
|---|---|
| `A value is required.` | The setting cannot be left empty. |
| `It must be a whole number between <min> and <max>.` | Digits only, without a unit and without decimals: `30`, not `30s` or `30.5`. |
| `It must be a number between <min> and <max>, with a point for the decimals.` | `45.5`, not `45,5`. |
| `It must be one of:` followed by the accepted values | One of those words, in lowercase as listed. |
| `It must be yes or no.` | The word `yes` or the word `no`. |
| `It must be a port number between 1024 and 65535.` | A port in that range. Lower ports require administrator privileges and are not accepted. |
| `It must be an IPv4 address such as 192.168.1.10, or 0.0.0.0 for every network.` | Four numbers separated by points. A name such as `localhost` is not accepted. |
| `It must be a time written as HH:MM, such as 07:30.` | The 24-hour clock, with two digits for the hour and two for the minutes. |
| `It must be at most 200 characters.`, `It must be one line, without control characters.` | A shorter text on a single line; type it again if it was pasted from another program. |

`olaf service settings <name>` describes every setting, and marks with `NOT VALID:` the ones whose value in the file is not accepted. A value that contains spaces must be enclosed in quotes in the command: `olaf service set <name> <KEY> "two words"`.

Other messages:

- `Error: "<KEY>" is not a setting of the service "<name>". List them with: olaf service settings <name>`. The key is misspelled. Keys are written in capital letters.
- `Error: the setting <KEY> is not valid.` when turning the service on or restarting it. The value was written by hand in `services/<name>/settings.conf`. Correct it with `olaf service set <name> <KEY> <value>`, or delete the line in the file to return to the default value.
- **The new value has no effect.** A service reads its settings when it starts: run `olaf service restart <name>`.

### The page of a service does not open, or the Services section shows a problem

This applies to the **Services** section of the web dashboard and to the pages of the services, at the address of the dashboard followed by `/services/<name>/`. For the dashboard itself, see [section 15](#15-the-web-dashboard).

| Symptom | Cause and action |
|---|---|
| The address of the page of a service leads to the sign-in page | The pages of the services are shown to signed-in browsers only. Sign in, then select **Services** and **Open** on the card of the service. |
| The card of the service has no **Open** button | The button is present only while the service is on, for a service that has a page. Turn the service on with its switch. |
| The page opens and shows `The service is not running.` | The page obtains its data from the process of the service, which is off or not running. Go back to the dashboard: if the card reads **Off**, turn the service on; if it reads **Not running**, select **Log** and see [A service does not start, or is on but not running](#a-service-does-not-start-or-is-on-but-not-running). |
| The page shows `The dashboard does not answer. Check that Olaf's computer is on and reachable.` | The browser no longer reaches the dashboard. See [The state cannot be read, or the dashboard does not answer](#the-state-cannot-be-read-or-the-dashboard-does-not-answer) in section 15. |
| The browser shows `{"error":"Not found."}` | The address is not the one of a page: the name of the service is misspelled, or the service has no page. Open the page from the **Services** section. |
| The card reads **Not running**, with the line `It is on, but its process is not running` | See [A service does not start, or is on but not running](#a-service-does-not-start-or-is-on-but-not-running). |
| The card shows `The service does not start until this setting is corrected:` followed by the name of a setting | A value in the settings file is not accepted. Select **Settings**: the reason is written under the field. Correct it, select **Save**, then **Restart**. |
| After the switch or **Restart**, the operation panel ends with **Failed** | The output in the panel is the one of `olaf service on`, `off` or `restart`: look the message up in [A service does not start, or is on but not running](#a-service-does-not-start-or-is-on-but-not-running). |
| `Nothing was saved: correct the values that are not valid.` in the settings form | The reason is written under each field concerned: see [A setting is refused](#a-setting-is-refused). |
| `The settings of "<name>" were changed in the meantime, by Olaf or from a terminal. Reload them, then make your change again.` | The settings file is no longer the one the form was opened with. Select **Discard changes**, which reads the file again, and repeat the change. |
| `Another operation is still running. Wait for it to finish.` | Wait for the operation panel to show **Done** or **Failed**, then repeat. |
| A notice that begins with `The state of the services could not be read:` | The `olaf` command did not answer the dashboard; its message follows. Run `olaf service` in a terminal and look the message up in [Errors of `olaf service` and of the command of a service](#errors-of-olaf-service-and-of-the-command-of-a-service). |
| `The files of the services are missing from the script folder: run the installer again.` | The installation is incomplete. Run the installer again (section 11 of [Using Olaf](usage.md)). |
| The dashboard has no **Services** section | The dashboard is running with files that precede the services. Update Olaf (section 11 of [Using Olaf](usage.md)), or run `olaf dashboard restart` if it was already updated. |

### Olaf does not receive the events of a service

Read the log of the service with `olaf service log <name>` and look for the event.

| Line in the log | Cause and action |
|---|---|
| `event delivered to Olaf:` followed by the text | The event was typed into Olaf's session. See [An event was delivered, but nothing arrived on Telegram](#an-event-was-delivered-but-nothing-arrived-on-telegram). |
| `event not delivered in time:` followed by the text | Olaf could not receive the event for as long as the event was kept, 6 hours unless the service sets another time: Olaf was stopped, or the computer was off or asleep. Check with `olaf status` that Olaf is running. The event is not delivered later; the state it reported is shown by the command of the service. |
| `too many events, dropped:` followed by the text | The service had already sent 12 events in the last hour, which is the limit. Look for the cause of so many events in the guide of the service; a device that keeps crossing a threshold is the usual one. |
| `event not delivered (<reason>):` followed by the text | The delivery failed five times. The reason is the message of the `olaf send` command: look it up in the table under [A run is reported as failed](#a-run-is-reported-as-failed) in section 16. |
| `the events for Olaf could not be delivered:` followed by a reason | The file of the waiting events could not be read or written. Check that the disk is not full and that the folder `services/<name>` in Olaf's folder belongs to your user. |
| No line about the event | The service did not send one. Check that it is running (`olaf service status <name>`), then read in its guide when it sends an event: a service reports a condition when it begins, not at every check, and an event that is waiting for Olaf to be ready is recorded only when it is delivered or dropped. |

### An event was delivered, but nothing arrived on Telegram

`delivered` means that the event was typed into Olaf's session. Open the session to see what happened next:

```bash
olaf show
```

The line of the event begins with `[Service event "<name>"]`. To leave the screen on Linux and macOS, press **Ctrl+b**, release, then press **d**. On Windows the command brings the Olaf window to the foreground: read it, then minimize it without closing it.

- **Olaf is working on the event,** or on a task that came before it. Wait for it to finish.
- **Olaf assessed the event and decided that nothing had to be reported.** The rules of a service can tell Olaf to act or to take note without writing to you. The journal of the day records what it did.
- **Olaf does not treat the line as an event.** The rules in `CLAUDE.md` do not mention the services: add them as described under "Rules for services" in section 11 of [Using Olaf](usage.md), then run `olaf restart`.
- **The session is waiting on a question.** Go to [section 9](#9-olafs-session-is-waiting-on-a-question).

### Olaf does not follow the rules of a service

Olaf answers that it does not know the service, does not use its command, or does not act as the guide of the service describes.

1. **The service is off.** Olaf has the rules of a service only while it is on. Check with `olaf service`.
2. **The rules are not in place.** While the service is on, the folder `.claude/skills/<name>` in Olaf's folder contains the file `SKILL.md`. If the folder is missing, run `olaf service restart <name>`: the command writes it again.
3. **Another skill has the same name.** `olaf service on` and `olaf service restart` printed the line below. A folder `.claude/skills/<name>` that was not created by the service exists, and it was not replaced. Rename or remove that folder, then run `olaf service restart <name>`.

   ```text
   A skill named "<name>" already exists in .claude/skills and was not replaced: Olaf does not have the rules of this service.
   ```

4. **The rules in `CLAUDE.md` do not mention the services.** The installer reported `CLAUDE.md has no rules for services`. Add them as described under "Rules for services" in section 11 of [Using Olaf](usage.md), then run `olaf restart`.
5. **Olaf was already running when the service was turned on, and still does not know it.** Run `olaf restart`: Olaf reads the rules of the services that are on when it starts.
6. **The files of the rules were changed.** The folder is written again, with the original content, by `olaf service restart <name>`.

### A scheduled activity of a service is missing, or does not run

The activities of a service are created the first time it is turned on, and listed by `olaf schedule` with an ID that begins with the name of the service.

- **`olaf service on` printed `The scheduled activities of this service were not created: the scheduler is not installed.`** The scheduler files are missing from Olaf's folder. Run the installer again (section 11 of [Using Olaf](usage.md)), then run `olaf service restart <name>`.
- **The activity is listed as `off`.** The service is off, or you turned the activity off: `olaf service on` turns on again only the activities that `olaf service off` had turned off. Turn it on with `olaf schedule on <id>`.
- **The activity is not in the list.** It was deleted. A service does not create again an activity that was deleted: create it with `olaf schedule add`, with the time and the request given in the guide of the service.
- For everything else, go to [section 16](#16-scheduled-activities).

### Errors of `olaf service` and of the command of a service

| Message | Cause and action |
|---|---|
| `Unknown command: service` | The installed Olaf does not include the services. Update it as described in section 11 of [Using Olaf](usage.md). |
| `Error: there is no service "<name>". List the services with: olaf service` | The name is not the one of an installed service. Read it in the first column of `olaf service`. |
| `Error: use: olaf service <command> NAME`, with the command you typed | The name of the service is missing from the command. |
| `Error: use: olaf service [list\|status\|on\|off\|restart\|settings\|set\|log\|help]` | The word after `service` is not one of the commands. `olaf service help` lists them. |
| `Error: the service "<name>" is off. Turn it on with: olaf service on <name>` | `olaf service restart` was run on a service that is off. |
| `Error: the service "<name>" was not turned off.` | The system could not stop the process. Repeat the command. On Windows, if a line that begins with `Olaf runs as administrator:` follows, repeat it from a PowerShell window opened as administrator. |
| `Error: Bun not found (required by the services). Install it (see the installation guide) and retry.` | Repeat the step of the installation guide that installs Bun, open a new terminal, and try again. |
| An error that names the file `cli.js` and ends with `run install.sh again.` (Windows: `run install.ps1 again.`) | The files of the services are missing from Olaf's folder. Run the installer again. |
| An error that names a file in `~/.config/systemd/user` and ends with `already exists and does not belong to the service "<name>".` (Linux) | A systemd unit with the name that Olaf uses for the service exists and was not created by Olaf. Move that file elsewhere, then repeat the command. |
| `Error: the service "<name>" has no command of its own.` | `olaf <name>` was run for a service that has no command. Its guide says how it is used. |
| `Error: The service is not running.`, or a message of the service that says it is not running | The command of a service asks its running process. Turn the service on with `olaf service on <name>`; if it is on, see [A service does not start, or is on but not running](#a-service-does-not-start-or-is-on-but-not-running). |

### A service you did not turn on is on

Treat it as a security incident. Turn the service off with `olaf service off <name>` and follow the incident response in [Security](security.md): the dashboard log shows whether the service was turned on from the dashboard, and the journal whether Olaf turned it on.
