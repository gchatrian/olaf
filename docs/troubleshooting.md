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
| `Last nightly job:` and `Next nightly job:` | a date and a time; on macOS the second row reads `every day at 03:45 (if the Mac is on)` | `with errors` or `not scheduled`: go to [section 10](#10-the-compact-memory-is-not-updated). `never run` is the expected value on the first day. |
| `Claude login:` | `Login method:` and `Sign-in ends:` with future dates | `not detected`, or past dates: go to [section 12](#12-sign-in-ends-notice-and-expired-login). |
| `Telegram token:` | `configured` | `missing`: see [section 1](#1-olaf-does-not-reply-on-telegram), item C. |
| `Telegram plugin:` | `enabled in this folder` | `not enabled`: see [section 1](#1-olaf-does-not-reply-on-telegram), item D. |

On Windows the row `Window:` replaces `tmux session:`. Read the rows as follows.

| Row | Normal value | Any other value |
|---|---|---|
| `Service:` | `running` | `stopped`: the Olaf window is not open; start Olaf with `olaf start`. `running (as administrator)`: Olaf runs with administrator privileges and the command was run from a regular window; no action is needed. |
| `Window:` | `open` | `absent`: Olaf is stopped. |
| `Claude running since:` | a date and a duration | `waiting to be relaunched`: Claude closed and is about to start again. If the value persists, go to [section 8](#8-olaf-restarts-continuously). `unknown (it runs as administrator)`: Olaf runs with administrator privileges and the command was run from a regular window; no action is needed. |
| `Autostart:` | `enabled (scheduled task "olaf")`, or `enabled (shortcut in the Startup folder)` | `disabled (run install.ps1 again)`: go to [section 7](#7-olaf-does-not-start-after-the-computer-restarts). |
| `Last nightly job:` and `Next nightly job:` | a date and a time | `with errors`, `interrupted`, `error 0x…` or `not scheduled`: go to [section 10](#10-the-compact-memory-is-not-updated). `never run` is the expected value on the first day; `in progress` means the job is running now. |
| `Claude login:` | `Login method:` and `Sign-in ends:` with future dates | `not detected`, or past dates: go to [section 12](#12-sign-in-ends-notice-and-expired-login). |
| `Telegram token:` | `configured` | `missing`: see [section 1](#1-olaf-does-not-reply-on-telegram), item C. |
| `Telegram plugin:` | `enabled in this folder` | `not enabled`: see [section 1](#1-olaf-does-not-reply-on-telegram), item D. |

### `olaf log`

The command prints the last 40 lines of two logs: the service log (`log/service.log`), which records every start and exit of Claude, and the nightly log (`log/nightly.log`). Every line begins with a date and a time. The relevant lines are those that contain `ERROR` or `Warning`, and those reporting several times in a row that Claude exited.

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
| `Error: Olaf was not stopped.` or `Error: cannot start the scheduled task "olaf": …`, followed by a line that begins with `Olaf runs as administrator:` (Windows) | Olaf is installed with administrator privileges: the command must be run from a PowerShell window opened as administrator. See [section 11](#11-olaf-reports-that-it-lacks-administrator-privileges). |
| `Error: the nightly job reported errors: …` | Go to [section 10](#10-the-compact-memory-is-not-updated). |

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

- `disabled (enable with: olaf start)`: run `olaf start`. Besides starting Olaf, it enables autostart again.

**macOS.** Olaf starts when your user logs in to the Mac, not before. After a restart it stays stopped until someone logs in to the desktop.

- For Olaf to come back unattended, automatic login is required (section 2 of the macOS installation guide; it is not available while FileVault is on). Also check that the Mac does not go to sleep (same section).
- You are logged in, but the row `Service:` reads `stopped`: check under **Allow in the Background** in **System Settings > General > Login Items** (**Login Items & Extensions** on recent versions of macOS) that the item for Olaf (it can be listed as `bash`) has not been turned off, then run `olaf start`.
- The row `Autostart:` reads `disabled (run install.sh again)`: run the installer again (section 6 of the installation guide), then `olaf start`.
- The row `Service:` reads `loaded but not running`: run `olaf restart`, then `olaf log`.

**Windows.** Olaf starts when your user signs in to Windows: its window opens on the desktop. After a restart (including those Windows performs for updates) it stays stopped until you sign in.

- For Olaf to come back unattended, see automatic sign-in in section 2 of the Windows installation guide; the same section covers sleep.
- The row `Autostart:` reads `disabled (run install.ps1 again)`: run the installer again (section 6 of the installation guide).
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

- **The nightly job is not scheduled.** `Next nightly job: not scheduled`, or `Last nightly job: never run` after more than one day. Run the installer again.
- **On Windows the row `Last nightly job:` still reads `never run` after an `olaf compact`.** The row counts only the runs started automatically at the scheduled time. Runs started manually are in `olaf log`.
- **The computer was off or asleep at that time.** On Linux the job is set to run at the first power-on afterward. On macOS it runs on wake if the Mac was asleep; if it was off, the job is skipped until the following night. On Windows it is set to run as soon as possible. On macOS and Windows your user must be logged in. A computer that hosts Olaf should stay on.
- **`NIGHT_TIME` was changed and the installer was run again.** The nightly job does not run immediately: it runs at the new time.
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
- the installer, to update or to change `NIGHT_TIME`, with `-Admin` at the end of the command, and the uninstaller;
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
- the output of `claude --version`.

> **Warning:** Never paste any of the following, anywhere:
>
> - the bot token, or the content of the `.env` file in `~/.claude/channels/telegram/` (on Windows, in the folder `.claude\channels\telegram` inside your user folder);
> - the content of the `.claude` folder (it holds your Claude login);
> - passwords and pairing codes;
> - pages of the journal or of the compact memory that you have not reread: they describe what you do with the computer.

The output of `olaf status` is designed to be shared: it shows neither the token nor your email address. It does show the path of the folder, which contains your user name. The output of `olaf log` can contain what Claude replied during the compaction: reread it before pasting it.

If the token may have been seen by someone else, replace it immediately with `/revoke` in BotFather: see [Security](security.md).
