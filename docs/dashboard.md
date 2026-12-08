# The web dashboard

The dashboard is a web page, served by Olaf's computer, that shows the state of an Olaf installation and lets you operate it from a browser: start, stop and restart the assistant, turn autostart and the nightly job on and off, schedule activities, turn the services on and off and configure them, change the settings, edit the rules, and read the journal and the logs.

It is optional and it is off after installation. It works the same way on Linux, macOS and Windows. Everything it does can also be done in a terminal with the `olaf` command and a text editor; the dashboard adds a second way to do it, not new capabilities.

![The Overview section of the dashboard](images/dashboard.png)

> **Warning:** Whoever can sign in to the dashboard can change Olaf's rules and settings and can give Olaf requests, and can therefore have commands run on the computer. Before making the dashboard reachable from other devices, read [section 4](#4-open-the-dashboard-from-another-device) and what [Security](security.md) says about the dashboard.

## Contents

- [1. What the dashboard does](#1-what-the-dashboard-does)
- [2. Requirements and conventions](#2-requirements-and-conventions)
- [3. Turn the dashboard on](#3-turn-the-dashboard-on)
- [4. Open the dashboard from another device](#4-open-the-dashboard-from-another-device)
- [5. The sections of the dashboard](#5-the-sections-of-the-dashboard)
- [6. When a change takes effect](#6-when-a-change-takes-effect)
- [7. Password, address, port, turning it off](#7-password-address-port-turning-it-off)
- [8. Command reference](#8-command-reference)
- [9. Files](#9-files)
- [10. Updates and uninstallation](#10-updates-and-uninstallation)
- [11. If something does not work](#11-if-something-does-not-work)

## 1. What the dashboard does

The page has seven sections.

| Section | What it shows | What you can do there |
|---|---|---|
| **Overview** | The state of the assistant, of the nightly job, of the Telegram connection, of the Claude login and of the dashboard itself. | Start, stop and restart the assistant. Turn autostart on and off. Turn the nightly job on and off, and run it immediately. |
| **Schedule** | The scheduled activities: the requests Olaf receives at a set time. | Create, edit and delete activities, turn each one on and off, and deliver one to Olaf immediately. |
| **Services** | The services, the optional additions to Olaf, with their state. | Turn each service on and off, restart it, change its settings, and open its page. |
| **Settings** | The settings in `olaf.conf`. | Change the model, the reasoning effort, the permissions, browser use, the number of days of journal in the compact memory, and the time of the nightly job. |
| **Rules** | The rules of the assistant (`CLAUDE.md`) and the instructions for the nightly summary (`script/compaction-prompt.md`). | Edit and save both documents. |
| **Journal** | The daily journal files and the compact memory. | Read them. They cannot be changed from the dashboard. |
| **Logs** | The service log, the nightly log, the log of the scheduled activities, the log of the dashboard and the log of each service. | Read them, with an optional automatic refresh. |

### What stays in the terminal

The following cannot be done from the dashboard. They are done in a terminal on Olaf's computer, as described in [Using Olaf](usage.md).

| Not available in the dashboard | Where it is done |
|---|---|
| Showing or setting the Telegram bot token | In Claude Code, with `/telegram:configure` (installation guide, section 7). The dashboard reports only whether a token is configured. |
| Pairing a Telegram account, or changing the list of accounts that may write to Olaf | In Olaf's session, with `/telegram:access` (section 9 of [Using Olaf](usage.md)). The dashboard shows only the policy in force and how many accounts are paired, never the accounts. |
| Turning the dashboard off, or changing its password, address or port | `olaf dashboard`, see [section 7](#7-password-address-port-turning-it-off). |
| Changing the technical name of the installation (`ID`) or the command that starts Claude Code (`CLAUDE_COMMAND`) | They are written by the installer and are not meant to be changed. The dashboard displays them. |
| Renewing the Claude login | `claude auth login` (section 8 of [Using Olaf](usage.md)). The dashboard shows when the login ends. |
| Looking at Olaf's session, or answering a question that is waiting in it | `olaf show` (section 4 of [Using Olaf](usage.md)). |
| Updating or uninstalling Olaf | The installer and the uninstaller (sections 11 and 13 of [Using Olaf](usage.md)). |
| Adding a service to Olaf, or removing one | Services are part of Olaf's files and are copied by the installer (section 15 of [Services](services.md)). The dashboard turns on and off the services that are installed. |

The reason is the same for all of them. These operations decide who can reach the computer, with which credentials, and which program is run on it. They are reserved to a person who already has a terminal on Olaf's computer, so that someone who obtained the dashboard password cannot use the dashboard to widen that access, to take over the bot, or to lock you out. No credential is ever displayed by the dashboard or typed into it, other than the dashboard's own password at sign-in.

### How it works

The dashboard is a small web server stored in Olaf's folder (`script/dashboard/`). It runs as a service of your user, next to Olaf's session and independently of it: it keeps working while Olaf is stopped, which is what allows you to start Olaf again from the page. It is run by Bun, the JavaScript runtime that Olaf already requires for the Telegram plugin; nothing else has to be installed.

Every operation is performed by running the same `olaf` command you would type in a terminal (`olaf restart`, `olaf nightly off`, `olaf service on gairdener`, and so on), and the page shows the output of that command. Settings, rules, scheduled activities and the settings of the services are saved to the same files a text editor would change. The page of a service is made of files of that service; what it shows and does is asked of the process of the service, which answers on Olaf's computer only, with the dashboard in between.

The server answers on the address `127.0.0.1`, port `8484`, unless you change them. `127.0.0.1` is the address by which a computer refers to itself: with this setting the page can be opened only in a browser that runs on Olaf's computer. The connection is plain HTTP, without encryption. [Section 4](#4-open-the-dashboard-from-another-device) explains what this means when the dashboard is opened from another device.

## 2. Requirements and conventions

Requirements:

- An installed Olaf (see the installation guide for your platform). No additional program is needed.
- A current web browser, on the device from which the dashboard is opened.

If Olaf was installed from a version of the repository that did not include the dashboard, update it first, as described in section 11 of [Using Olaf](usage.md). The update adds the dashboard files and the commands used in this document, and does not modify your rules, settings or journal.

Conventions, the same as in [Using Olaf](usage.md):

- **A terminal on Olaf's computer** is a command line on the computer that hosts Olaf, logged in as the user who installed it. Linux without a screen (for example a Raspberry Pi): connect from your own computer with `ssh <user>@<host>`, as during installation. Linux with a desktop: open the **Terminal** application. macOS: open **Terminal** (press Command+Space, type `Terminal`, press Return). Windows: right-click the **Start** button and select **Terminal** (Windows 11) or **Windows PowerShell** (Windows 10).
- To run a command, type or paste it on one line and press Enter. The `olaf` commands in this document are the same on all platforms.
- On Linux and macOS, never put `sudo` in front of `olaf`.
- On Windows, if Olaf was installed with administrator privileges (installer option `-Admin`), run `olaf dashboard on`, `off`, `restart` and `password` in a PowerShell window opened as administrator: right-click the **Start** button and select **Terminal (Admin)** or **Windows PowerShell (Admin)**. From a regular window these commands end with an error followed by a line that begins with `Olaf runs as administrator:`.
- **Olaf's folder** is `~/olaf` on Linux and macOS and `C:\Users\<user>\olaf` on Windows.
- If Olaf was installed with a technical name other than the default (installer option `--id`, or `-Id` on Windows), the command has that name instead of `olaf`, and so have the names in the messages.
- Text in angle brackets, such as `<user>` or `<address>`, is a placeholder: replace it, brackets included, with the actual value.
- The messages of the `olaf` command are quoted as they appear on Linux and macOS. On Windows the same messages write paths with a backslash, for example `log\dashboard.log` instead of `log/dashboard.log`.
- The examples use the initial port, `8484`. If you changed `DASHBOARD_PORT`, use your port wherever `8484` appears.

## 3. Turn the dashboard on

### 3.1 Set the password

The dashboard does not start without a password. The password is set in a terminal, never from the web page.

Choose a password of at least 10 characters (the maximum is 200). A sentence of several words is suitable. Do not reuse the password of the computer, of your Claude account or of any other service.

**In a terminal on Olaf's computer:**

```bash
olaf dashboard password
```

The command asks for the password:

```text
New dashboard password (at least 10 characters):
```

Type the password and press Enter. On Linux and macOS nothing appears while you type; on Windows an asterisk appears for each character. The command then asks for it a second time:

```text
Repeat the password:
```

Type the same password and press Enter.

**Expected result:**

```text
Dashboard password set.
```

The password itself is not stored anywhere. Olaf's folder receives the file `dashboard.auth`, which contains a hash of it: a value from which the password can be checked but not read back.

**If it fails:**

- *`Error: the two passwords are different. Nothing was changed.`* The second entry did not match the first. Run the command again.
- *`Error: the password must be at least 10 characters long. Nothing was changed.`* Run the command again with a longer password.
- *`Unknown command: dashboard`, followed by the list of commands.* The installed scripts do not include the dashboard. Update Olaf (section 11 of [Using Olaf](usage.md)), then repeat this step.
- *An error that reports that Bun was not found.* Bun is installed during the installation of Olaf: repeat the step of the installation guide that installs it, open a new terminal, and repeat this step.

### 3.2 Turn the dashboard on

**In a terminal on Olaf's computer:**

```bash
olaf dashboard on
```

**Expected result:**

```text
Starting the dashboard...
The dashboard is running: http://127.0.0.1:8484
```

From this point the dashboard is a service, like Olaf. It keeps running after the terminal is closed, and it starts again by itself: on Linux when the computer is powered on, on macOS and Windows each time your user logs in. It stays on until you run `olaf dashboard off`.

On macOS, the system can display a notification about a new background item named `bash`: it is the dashboard's service. Leave it enabled in **System Settings > General > Login Items** (**Login Items & Extensions** on recent versions of macOS).

**If it fails:**

- *`Error: no dashboard password is set. Run: olaf dashboard password`.* Carry out step 3.1, then repeat this step.
- *`Error: the dashboard did not start. Last lines of log/dashboard.log:`, followed by some lines of the log.* The last line states the reason. The most frequent one is `port 8484 is already used by another program, not starting.`: choose another port as described in [section 7.2](#72-change-the-address-or-the-port), then repeat this step. The other reasons are listed in section 15 of [Troubleshooting](troubleshooting.md).

### 3.3 Verify the state

**In a terminal on Olaf's computer:**

```bash
olaf dashboard
```

**Expected result** (on Windows the folder is written `C:\Users\<user>\olaf`):

```text
Dashboard "olaf" - folder /home/<user>/olaf
  State:                  on, running
  Address:                http://127.0.0.1:8484
  Reachable from:         this computer only
  Password:               set
```

The row `Reachable from:` is the one to check whenever the settings of the dashboard are changed: `this computer only` means that no other device can open the page.

### 3.4 Open the dashboard and sign in

With the initial settings, the page can be opened only **in a browser on Olaf's computer**. This requires a computer with a screen and a desktop.

> **Note:** A computer without a screen, such as a Raspberry Pi that you reach with `ssh`, has no browser to open. In that case go to [section 4.1](#41-through-an-ssh-tunnel): an SSH tunnel makes the same address available in the browser of your own computer, without changing any setting.

1. On Olaf's computer, open a web browser.
2. In the address bar, type the address below, including `http://`, and press Enter:

   ```text
   http://127.0.0.1:8484
   ```

3. The page **Olaf dashboard** appears, with a **Password** field. Type the password chosen in step 3.1 and select **Sign in**.

**Expected result:** the **Overview** section, with the cards **Assistant**, **Nightly job**, **Telegram**, **Claude** and **Dashboard**. At the top right, a label shows the state of the assistant (for example **Running**), next to the **Sign out** button.

**If it fails:**

- *The browser reports that it cannot connect, or that the site cannot be reached.* Check that the browser is running on Olaf's computer and not on another device: `127.0.0.1` always means the device on which the browser itself runs. Then check, with `olaf dashboard`, that the row `State:` reads `on, running`.
- *The browser changes the address to `https://` and shows a security or connection error.* The dashboard uses `http://`. Type the complete address again, beginning with `http://`.
- *`Wrong password.`* Type the password again. If you no longer know it, set a new one (step 3.1).
- *`Too many failed attempts. Wait ten minutes and try again.`* After 5 wrong passwords from the same address within ten minutes, sign-in from that address is refused, also with the correct password; after 30 wrong passwords in total, it is refused from every address. Wait ten minutes.

A sign-in lasts 12 hours on that browser; after that the page asks for the password again. To end it earlier, select **Sign out**.

## 4. Open the dashboard from another device

The dashboard uses plain HTTP: it does not encrypt what it sends and receives. While the page is opened on Olaf's computer itself (`127.0.0.1`), the data never leaves the machine and this has no consequence. From another device, it matters how the data travels and who else can reach the page.

There are three ways to open the dashboard from another device. They are listed from the safest to the least safe: use the first one that fits your situation.

| Method | Who can reach the sign-in page | Is the connection encrypted | Setting to change |
|---|---|---|---|
| [4.1 SSH tunnel](#41-through-an-ssh-tunnel) | Only someone who can log in to Olaf's computer with SSH | Yes, by SSH | None |
| [4.2 Tailscale](#42-over-tailscale) | The devices of your Tailscale network | Yes, by Tailscale | `DASHBOARD_ADDRESS` set to the Tailscale address |
| [4.3 Home network](#43-on-the-home-network) | Every device connected to the same network | No | `DASHBOARD_ADDRESS=0.0.0.0` |

> **Warning:** Whichever method you use, never make the dashboard reachable from the internet. Do not forward its port on the router, do not place Olaf's computer in the router's DMZ, and do not publish the page through a service that gives it a public address. The dashboard is designed for a private connection between you and Olaf's computer.

### 4.1 Through an SSH tunnel

An SSH tunnel carries one port of Olaf's computer to your own computer, inside the encrypted SSH connection. The dashboard keeps listening on `127.0.0.1` only, and no setting changes.

This method requires that you can already connect to Olaf's computer with `ssh`. That is the case for a Raspberry Pi set up with the Linux installation guide. On a Mac, SSH access is the **Remote Login** switch in **System Settings > General > Sharing**. On Windows it requires the optional Windows feature **OpenSSH Server**.

1. **On your own computer** (not on Olaf's), open a terminal: **Terminal** on macOS and Linux, **Terminal** or **Windows PowerShell** on Windows.
2. Run the command below. `<user>` and `<address>` are the user name and the address you normally use to connect to Olaf's computer with `ssh`.

   ```bash
   ssh -L 8484:127.0.0.1:8484 <user>@<address>
   ```

   The command logs in as `ssh` always does: it asks for the password of that user, unless you use an SSH key. It then leaves you at the command line of Olaf's computer. Keep this window open: the tunnel exists for as long as this connection stays open.

3. **On your own computer**, open a web browser and go to:

   ```text
   http://127.0.0.1:8484
   ```

**Expected result:** the sign-in page of the dashboard. Sign in as in step 3.4.

To close the tunnel, type `exit` in the terminal window of step 2 and press Enter. The dashboard keeps running on Olaf's computer.

**If it fails:**

- *The `ssh` command prints a message that contains `Address already in use`.* Another program on your own computer is using port 8484. Choose another number for the first port in the command, for example `ssh -L 9000:127.0.0.1:8484 <user>@<address>`, and open `http://127.0.0.1:9000` in the browser.
- *The browser cannot connect.* In the terminal window of step 2, which is a terminal on Olaf's computer, run `olaf dashboard` and check that the row `State:` reads `on, running` and that the row `Address:` reads `http://127.0.0.1:8484`. If the port is different, use that number as the last number of the `ssh` command.

On a phone, an SSH tunnel requires an SSH app that supports local port forwarding. For regular use from a phone, the method of section 4.2 is more practical.

### 4.2 Over Tailscale

Tailscale creates a private, encrypted network between your own devices, wherever they are. Setting it up on Olaf's computer and on your devices is described in [Remote access with Tailscale](remote-access.md): complete that document first.

With this method the dashboard listens on the address that Tailscale assigned to Olaf's computer, and on that address only.

1. Find the Tailscale address of Olaf's computer. **In a terminal on Olaf's computer:**

   ```bash
   tailscale ip -4
   ```

   **Expected result:** one address that begins with `100.`, for example `100.64.0.10`. If the `tailscale` command is not found (this can happen on macOS, depending on how the app was installed), read the address in the Tailscale app or in the list of machines of the Tailscale admin console.

2. Open `olaf.conf` in an editor, as described under "Editing a file" in section 7 of [Using Olaf](usage.md), and set the line `DASHBOARD_ADDRESS` to that address:

   ```text
   DASHBOARD_ADDRESS=<tailscale-address>
   ```

   If the file has no line that begins with `DASHBOARD_ADDRESS=`, add this line at the end of the file. Save and close the editor.

3. **In a terminal on Olaf's computer**, restart the dashboard:

   ```bash
   olaf dashboard restart
   ```

   **Expected result:**

   ```text
   Restarting the dashboard...
   The dashboard is running: http://<tailscale-address>:8484
   ```

4. **On a device that belongs to your Tailscale network**, with Tailscale connected, open a browser and go to the address below, where `<tailscale-name>` is the name of Olaf's computer in Tailscale (its `100.` address works as well):

   ```text
   http://<tailscale-name>:8484
   ```

**Expected result:** the sign-in page of the dashboard. Sign in as in step 3.4.

Consequences of this setting:

- The dashboard is reachable only through Tailscale. Devices on the home network that are not in your Tailscale network cannot open it.
- `http://127.0.0.1:8484` no longer answers, not even on Olaf's computer: on that computer too, use the Tailscale address.
- The traffic between two devices of a Tailscale network is encrypted by Tailscale, although the page itself is served over HTTP.
- Every device of your Tailscale network can reach the sign-in page. The password is still required; keep in that network only devices that are yours.
- The dashboard can listen on this address only while Tailscale is connected on Olaf's computer, because the address exists only then. When the dashboard starts before Tailscale is connected, as can happen when the computer is switched on, it waits: it tries again every five seconds for two minutes, and comes up by itself as soon as the address is available. If Tailscale is still not connected after two minutes, the dashboard gives up and stays down until you run `olaf dashboard restart`.

**If it fails:**

- *`Error: the dashboard did not start. Last lines of log/dashboard.log:`, and the last line reads `the address <address> is not available on this computer yet: trying again for two minutes.`* The address in `olaf.conf` is not one of the addresses of the computer at this moment: it is mistyped, or Tailscale is not connected on Olaf's computer. Check the address with `tailscale ip -4`. If the address is right, connect Tailscale: the dashboard is still trying and comes up by itself within the two minutes; verify with `olaf dashboard`. If the address is wrong, correct `olaf.conf` and run `olaf dashboard restart` again.
- *The log contains `the address <address> does not belong to this computer, not starting.`* The two minutes passed without the address becoming available, and the dashboard stopped trying. Correct the address or connect Tailscale, then run `olaf dashboard restart`.
- *The browser on the other device cannot connect.* Check that Tailscale is connected on that device and on Olaf's computer, and that `olaf dashboard` on Olaf's computer reports `on, running` with the Tailscale address in the row `Address:`.

To return to the initial setting, set `DASHBOARD_ADDRESS=127.0.0.1` and run `olaf dashboard restart`.

### 4.3 On the home network

With this method the dashboard accepts connections from every network Olaf's computer is connected to.

> **Warning:** Read this before proceeding.
>
> - The connection is plain HTTP. On a network, the password you type and the session that follows travel unencrypted: anyone who can observe the traffic of that network, such as another person on the same Wi-Fi or a compromised device, can capture them.
> - Whoever gets into the dashboard controls the assistant: they can rewrite its rules and settings, and through them have commands run on the computer, with everything your user can do there.
> - Use this method only on a network on which you trust every connected device, never on a shared or public network. On a guest or shared network, use section 4.1 or 4.2 instead.
> - The port must never be forwarded on the router or exposed to the internet in any other way.

1. Open `olaf.conf` in an editor, as described under "Editing a file" in section 7 of [Using Olaf](usage.md), and set:

   ```text
   DASHBOARD_ADDRESS=0.0.0.0
   ```

   If the file has no line that begins with `DASHBOARD_ADDRESS=`, add this line at the end of the file. Save and close the editor.

2. **In a terminal on Olaf's computer**, restart the dashboard:

   ```bash
   olaf dashboard restart
   ```

   **Expected result:**

   ```text
   Restarting the dashboard...
   The dashboard is running: http://<address of this computer>:8484
     This computer:  http://127.0.0.1:8484
   ```

   The first address is printed with the words `<address of this computer>` as they are: the command does not know which of the computer's addresses you will use.

3. Find the address of Olaf's computer on the network. It is the address you use to connect to it with `ssh`, if you do. Otherwise:

   - **Linux:** run `hostname -I` in a terminal on Olaf's computer. The first address printed is the one on the local network, for example `192.0.2.10`.
   - **macOS:** open **System Settings > Network**, select the connection in use (Wi-Fi or Ethernet), then **Details…**: the IP address is displayed there.
   - **Windows:** run `ipconfig` in PowerShell and read the line `IPv4 Address` of the connection in use.

4. **On another device connected to the same network**, open a browser and go to:

   ```text
   http://<address>:8484
   ```

**Expected result:** the sign-in page of the dashboard. Sign in as in step 3.4. On Olaf's computer itself, `http://127.0.0.1:8484` keeps working.

**If it fails:**

- *The browser on the other device cannot connect, while `http://127.0.0.1:8484` works on Olaf's computer.* A firewall on Olaf's computer is blocking the port. On Windows, when a program starts listening on the network, Windows Defender Firewall can ask on the desktop whether to allow it: allow `bun` for private networks only. If no question appeared, or it was dismissed, allow `bun` under **Windows Security > Firewall & network protection > Allow an app through firewall**. On macOS, if the firewall is on (**System Settings > Network > Firewall**), allow incoming connections for `bun` when the system asks, or add it under **Options…** in the same panel. On Linux, if a firewall is active, allow incoming TCP connections on port 8484 from the local network only.
- *The two devices are on different networks.* A guest Wi-Fi network, for example, is usually separated from the main one. Connect both devices to the same network.

To return to the initial setting, set `DASHBOARD_ADDRESS=127.0.0.1` and run `olaf dashboard restart`.

## 5. The sections of the dashboard

### 5.1 Elements common to all sections

- **Top bar.** The name `Olaf`, the technical name of the installation, a label with the state of the assistant (**Running**, **Stopped**, **Failed**, **Starting**, **Stopping** or **Unknown**), and the **Sign out** button.
- **Section tabs.** **Overview**, **Schedule**, **Services**, **Settings**, **Rules**, **Journal**, **Logs**.
- **Automatic refresh.** The state is read again every 5 seconds while the page is visible. The last line of the page reads `Updated at <date and time> (clock of Olaf's computer)`. All dates and times in the dashboard are those of Olaf's computer, not of the device you are using.
- **Operation panel.** When you select a button or a switch that runs an `olaf` command, a panel appears above the section. It shows the command being run (for example `olaf restart`), the output of the command exactly as a terminal would show it, and its outcome: **Running…**, then **Done** or **Failed (exit code *n*)**. **Hide** closes the panel; the operation is not affected. Operations run one at a time: while one is running, the buttons and switches are disabled.
- **Restart notice.** When the rules or the settings were changed after the assistant started, a notice at the top says so and offers the **Restart now** button. See [section 6](#6-when-a-change-takes-effect).
- **Confirmations.** Before an operation that interrupts or disables something, the browser asks for confirmation. Selecting **Cancel** leaves everything as it is.

### 5.2 Overview

The **Assistant** card:

| Element | Meaning |
|---|---|
| `Service` | The state of the service that keeps Olaf running: `running`, `stopped`, `starting`, `stopping`, `failed (see the Logs section)` or `unknown`. |
| `Session` | `present` when Olaf's session is open (the tmux session on Linux and macOS, the Olaf window on Windows), `absent` otherwise. |
| `Claude running since` | The date and time at which Claude last started, with the elapsed time. `waiting to be relaunched (see the Logs section)` means that Claude closed and is about to be started again. `not running` means that Olaf is stopped. |
| **Start** | Runs `olaf start`. It is disabled while Olaf is running. Like the command, it also enables autostart. |
| **Restart** | Runs `olaf restart`, after the confirmation `Restart the assistant? A task in progress is interrupted.` |
| **Stop** | Runs `olaf stop`, after the confirmation `Stop the assistant? It will not answer on Telegram until it is started again.` The dashboard stays on, so Olaf can be started again from the page. |
| **Start at boot** (Linux) or **Start at login** (macOS and Windows) | A switch. Turning it on runs `olaf autostart on`; turning it off runs `olaf autostart off`, after the confirmation `Disable the automatic start? After the next restart of the computer Olaf stays off until it is started by hand.` The switch does not start or stop Olaf now: it decides only whether Olaf starts by itself the next time. |

On Linux, the note `Enabled, but on this computer Olaf starts only after you log in. The installation guide explains how to enable the start at boot.` can appear under the switch. It corresponds to the value `enabled, but only after you log in` in `olaf status`: see section 7 of [Troubleshooting](troubleshooting.md).

The **Nightly job** card:

| Element | Meaning |
|---|---|
| Label | **Scheduled** when the job runs every night, **Off** otherwise. |
| `Time` | The time of the job, for example `every day at 03:45`. It is changed in the **Settings** section. |
| `Last run` | The date and time of the last run; `never` if the job has not run yet. The addition `(with errors: see the nightly job log)` means that the last run reported errors: read the nightly log in the **Logs** section. |
| `Next run` | When the job will run next, in the form reported by `olaf status` on your platform. `not scheduled` when the job is off. |
| `Days of journal in the memory` | The value of `MEMORY_DAYS`. It is changed in the **Settings** section. |
| **Run now** | Runs `olaf compact`, after the confirmation `Run the nightly job now? It rewrites the compact memory and restarts the assistant. It can take a few minutes.` On Linux and Windows the operation panel stays on **Running…** until the job has finished. On macOS, while the nightly job is scheduled, the job is launched in the background and the panel reports only that it was launched: follow it in the **Logs** section, in the nightly log. |
| **Run every night** | A switch. Turning it on runs `olaf nightly on`; turning it off runs `olaf nightly off`, after the confirmation `Disable the nightly job? The compact memory is no longer updated every night and the assistant is no longer restarted every night.` |

What the nightly job does is described in section 5 of [Using Olaf](usage.md).

The **Telegram** card:

| Element | Meaning |
|---|---|
| Label | **Configured** when both the token and the plugin are in place, **Not configured** otherwise. |
| `Bot token` | `configured`, or `missing (connect the bot from a terminal: see the installation guide)`. The token itself is never shown. |
| `Plugin` | `enabled in the working folder`, or `not enabled (see the installation guide)`. |
| `Access policy` | The policy in force for the bot, for example `allowlist` (only paired accounts are listened to) or `pairing`. The policy to keep is `allowlist`: see section 9 of [Using Olaf](usage.md). |
| `Paired accounts` | How many Telegram accounts may write to Olaf. |
| `Pairing requests waiting` | How many pairing requests have not been approved or discarded yet. |

The last three rows read `not available` when the access information of the Telegram plugin cannot be read, for example before the first pairing. This card is read-only. It is a quick check that the policy is `allowlist` and that the number of paired accounts is the one you expect.

The **Claude** card:

| Element | Meaning |
|---|---|
| `Model`, `Reasoning effort`, `Permissions`, `Browser use` | The current settings. `Reasoning effort` reads `default of the model` when the setting is empty. They are changed in the **Settings** section. |
| `Login method`, `Sign-in ends` | The Claude login stored on Olaf's computer and the range of dates within which it ends, as in `olaf status`. `checking…` appears while the information is being read. `not detected (sign in from a terminal: claude auth login)` means that there is no valid login: see section 8 of [Using Olaf](usage.md). |
| **Check the login again** | Reads the login again; this takes a few seconds. Without it, the information is read when the dashboard starts and then at most every 15 minutes. The text next to the button gives the time of the last check. |

The **Dashboard** card shows the `Address` and the `Port` on which the dashboard listens, who can reach it (`Reachable from`: `this computer only`, `every network this computer is connected to`, or `the address <address> only`), the `Working folder`, and under `Installation` the platform and the technical name. These values are changed only from a terminal: see [section 7](#7-password-address-port-turning-it-off).

### 5.3 Schedule

The section manages the scheduled activities: requests that Olaf receives at a set time, once or regularly, as if you had sent them on Telegram. What they are, how the time is written and what happens when a run cannot be delivered are described in [Scheduled activities](scheduling.md); this section describes the page.

![The Schedule section of the dashboard: the list of the scheduled activities, each with its switch and the Run now, Edit and Delete buttons](images/dashboard-schedule.png)

The card **Scheduled activities** shows, at the top right, the label **Scheduler running** or **Scheduler not running**. The scheduler runs while Olaf is running: the second label means that Olaf is stopped, and that no activity is delivered until it is started again.

**The list.** With no activities, the list reads `No scheduled activities yet.` Otherwise each activity shows:

| Element | Meaning |
|---|---|
| Name and ID | The name of the activity and, next to it, its ID: the name of its file in the folder `schedule` and the name used by the `olaf schedule` command. |
| Time | The time in words, for example `Monday to Friday at 07:30`, or `Cron schedule` followed by the five fields when the time has no short description. For a file with an error: `Not valid, it does not run.` followed by the reason. |
| Request | The text Olaf receives. |
| `Next run:` | The date and time of the next run. `none, the activity is off` for an activity that is switched off; `none, its time is past` for a single run already over. |
| `Last run:` | `never`, or the date and time of the last run and its outcome: `delivered`; `delivered, run by hand` after **Run now** or `olaf schedule run`; `missed (Olaf was not ready in time.)` when the run was skipped because more than 15 minutes had passed; `failed` followed by the reason. |
| The switch **On** / **Off** | Turns the activity on or off. An activity that is off stays in the list and does not run. The switch is disabled for a file with an error. |
| **Run now** | Delivers the activity to Olaf immediately, whatever its schedule and whether it is on or off, after the confirmation `Send "<name>" to Olaf now? It is delivered as a request, whatever its schedule.` The operation panel shows the command `olaf schedule run <id>` and ends with `Activity "<id>" delivered to Olaf's session.` |
| **Edit** | Opens the form with the activity. |
| **Delete** | Deletes the activity, after the confirmation `Delete the activity "<name>"? Its file is removed from the schedule folder.` No previous version is kept: a deleted activity has to be created again. |

**Refresh** reads the list again. The list is also read again when the section is opened, and it is kept up to date every few seconds while the section stays open: a change made from a terminal or by Olaf appears by itself.

**The form.** **New activity** opens an empty form below the list; **Edit** opens it with the values of an activity.

| Field | Content |
|---|---|
| **Name** | The name of the activity: 1 to 80 characters, without double quotes or square brackets. It is shown in the list and at the start of the line Olaf receives. |
| **ID** | 1 to 40 characters: lowercase letters, digits and hyphens, beginning with a letter or a digit. For a new activity the field follows the name until you type in it (`Morning report` gives `morning-report`). It cannot be changed after the activity is saved. |
| **When** | How often the activity runs: **Every day**, **Monday to Friday**, **On chosen days of the week**, **Every month, on one day**, **Every hour**, **One time only** or **Custom (cron expression)**. According to the choice, the fields **Time**, the days **Mon** to **Sun**, **Day of the month**, **At minute** or **Date** appear, or a text field for the five fields described in section 6 of [Scheduled activities](scheduling.md). |
| **Request** | What Olaf has to do, written as you would write it on Telegram. At most 4000 characters. |

Under the fields of **When**, one line repeats the choice in words and lists the next three runs, for example `Monday to Friday at 07:30. Next runs: 2027-03-15 07:30, 2027-03-16 07:30, 2027-03-17 07:30.` For a single run whose moment has passed it reads `Its time is already past: it will not run.` While a field is incomplete, the line says what is missing: `Enter the time.`, `Enter the date.`, `Choose at least one day of the week.`, `The day of the month must be between 1 and 31.`, `The minute must be between 0 and 59.` or `Enter the cron expression: minute hour day-of-month month day-of-week.` All times are those of the clock of Olaf's computer. A day of the month that a month does not have is skipped in that month.

**Save** writes the activity. **Cancel** closes the form; with changes that were not saved, **Cancel**, **Edit** on another activity and **New activity** first ask `Discard the changes you have not saved?`

**Expected result of Save:** the form closes and the message `Activity created.` (for a new activity) or `Activity saved.` appears next to the buttons of the list. A new activity is switched on. The change is used by the scheduler within 15 seconds; Olaf does not have to be restarted.

**If it fails:**

- *`An activity with the ID "<id>" already exists. Choose another ID.`* Change the field **ID**.
- *`The ID must be 1-40 characters: lowercase letters, digits and hyphens, starting with a letter or a digit. The names con, prn, aux, nul, com0-com9 and lpt0-lpt9 cannot be used.`* Correct the field **ID**.
- *`The name must be 1-80 characters, without double quotes or square brackets.`* Correct the field **Name**.
- *`The request is empty: write what Olaf has to do.`* or *`The request is too long (the limit is 4000 characters).`* Correct the field **Request**.
- *A message that begins with a time in quotes and continues with `is not a valid schedule:`.* The cron expression is not valid; the rest of the message says which field is wrong.
- *`The date and time are already past: choose a later moment.`* Choose a later date or time for the single run.
- *`The activity "<id>" was changed in the meantime, by Olaf or from a terminal. Reload the list, then make your change again.`* The file of the activity is no longer the one the form was opened with. Select **Refresh**, open the activity again with **Edit**, and repeat the change.
- *`The activity "<id>" no longer exists. Reload the list.`* The activity was removed in the meantime. Select **Refresh**.
- *`The activity "<id>" is not valid: correct it first.`, followed by the reason.* **Run now** and the switch do not act on a file with an error. Select **Edit**, correct the activity and save it.
- *`Another operation is still running. Wait for it to finish.`* **Run now** was selected while another operation was in progress. Wait for the operation panel to show **Done** or **Failed**, then repeat.
- *`The scheduler files are missing from the script folder: run the installer again.`* The installation is incomplete: run the installer again (section 11 of [Using Olaf](usage.md)).

Every change made here is recorded in the dashboard log with the address it came from: see section 5.8.

> **Note:** An activity created here is a request that Olaf will carry out with nobody watching, and **Run now** gives Olaf a request at once. Section 9 of [Scheduled activities](scheduling.md) describes how to word a request; [Security](security.md) describes what this means for whoever can sign in.

### 5.4 Services

The section manages the services: optional additions to Olaf, each with a process of its own, its own settings and, for some, its own page. What a service is, what turning it on does and how it reaches Olaf are described in [Services](services.md); what each service does is described in its own guide. This section describes the page.

![The Services section of the dashboard: the card of the Gairdener service, turned on and running, with its buttons, and below it the form of its settings](images/dashboard-services.png)

**The list.** Each service is a card. With no service among Olaf's files, the list reads `No service is installed.`

| Element | Meaning |
|---|---|
| Name and ID | The name of the service and, next to it, its ID: the name used by the `olaf service` command. |
| Labels | **On** or **Off**. For a service that is on, also **Running** or **Not running**. |
| Description | What the service does. |
| `It is on, but its process is not running: its log (log/service-<id>.log) says why.` | The service is on and its process could not start, or stopped. Select **Log**, then see section 17 of [Troubleshooting](troubleshooting.md). |
| `The service does not start until this setting is corrected:` followed by the name of a setting (or `these settings are corrected:` followed by several) | A value in the settings file of the service is not accepted. Select **Settings** and correct it. |
| The switch **On** / **Off** | Turning it on runs `olaf service on <id>`: the service is prepared and started, and from then on it starts by itself at boot (Linux) or at login (macOS and Windows). Turning it off runs `olaf service off <id>`, after the confirmation `Turn off "<name>"? It stops now and stays off until it is turned on again. Olaf no longer follows its rules and its scheduled activities are disabled. Its settings and its data are kept.` |
| **Restart** | For a service that is on. Runs `olaf service restart <id>`, after the confirmation `Restart "<name>"? What it is doing is interrupted.` |
| **Open** | For a service that is on and has a page. Opens the page of the service: see below. |
| **Settings** | For a service that has settings. Opens the form below the list. |
| **Log** | Opens the **Logs** section on the log of the service. |
| `Version` | The version of the service. |

The switch and **Restart** use the operation panel, which shows the output of the command: the same lines a terminal would show, described in sections 4, 5 and 7 of [Services](services.md). When the command fails, the panel ends with **Failed** and the reason is in that output.

The list is read again when the section is opened and every few seconds while it stays open: a service turned on or off from a terminal appears by itself. If the state cannot be read, a notice that begins with `The state of the services could not be read:` shows the answer of the `olaf` command.

**The settings form.** **Settings** opens the form `Settings of "<name>"`, with the path of the file it writes, `services/<id>/settings.conf`. The form has one field for each setting of the service, with its name, its unit and its explanation; the settings themselves are described in the guide of the service.

| Kind of field | In the form |
|---|---|
| A text, an address | A text field. |
| A number, a port | A number field. The line under it gives the accepted range, for example `From 1 to 90.` |
| A choice | A drop-down list of the accepted values. |
| Yes or no | A switch. |
| A time | A time field, on the 24-hour clock. |
| A secret, such as a password | A password field that is always empty: the stored value is never sent to the page. `(set: leave empty to keep it)` in the field means that a value is stored, and an empty field leaves it as it is; `(not set)` means that there is none. To replace the value, type the new one. For a secret that is optional, the box **Remove the stored value** deletes it at the next **Save**. |

A field whose explanation ends with `It can be left empty.` or `It is optional.` may be left without a value; every other field requires one.

**Save** checks every value and writes the file. **Discard changes** puts back the values currently in the file. **Close** closes the form; with changes that were not saved, **Close** and **Settings** on another service first ask `Discard the changes you have not saved?`

After **Save**, one of these messages appears:

| Message | Meaning |
|---|---|
| `Saved. The service uses the new settings after a restart.`, with the button **Restart now** | The file was written and the service is on. A service reads its settings when it starts: select **Restart now**, which restarts the service after the usual confirmation, or restart it later. |
| `Saved.` | The file was written and the service is off: it uses the new settings when it is turned on. |
| `Nothing to save: the settings are unchanged.` | The form contains the same values as the file. |
| `Nothing was saved: correct the values that are not valid.` | At least one value was refused, and the file was not changed. The reason is written under each field concerned, for example `It must be a whole number between 1 and 90.` or `A value is required.` Correct the fields and save again. |
| `The settings of "<name>" were changed in the meantime, by Olaf or from a terminal. Reload them, then make your change again.` | The file is no longer the one the form was opened with. Select **Discard changes**, which reads the file again, and repeat the change. |

Only the lines of the changed settings are rewritten; the comments and every other line of the file are left as they are. No previous version of the file is kept.

**The page of a service.** **Open** leads to the page that the service provides, at the address of the dashboard followed by `/services/<id>/`, for example `http://127.0.0.1:8484/services/gairdener/`. The page belongs to the service and is described in its guide. It is available to signed-in browsers only: without a session, the address leads to the sign-in page. It works while the service is running; when the service is off or not running, the page cannot obtain its data and shows `The service is not running.`

**If it fails:**

- *`Another operation is still running. Wait for it to finish.`* The switch or **Restart** was selected while another operation was in progress. Wait for the operation panel to show **Done** or **Failed**, then repeat.
- *`There is no service "<id>". Reload the list.`* The service is no longer among Olaf's files. Reload the page.
- *`The files of the services are missing from the script folder: run the installer again.`* The installation is incomplete: run the installer again (section 11 of [Using Olaf](usage.md)).
- *The operation panel ends with **Failed**.* The output in the panel gives the reason; the messages of `olaf service on` are listed in section 4 of [Services](services.md).

Turning a service on, off or restarting it, and every change to its settings, are recorded in the dashboard log with the address they came from: see section 5.8.

> **Note:** A service that is on runs unattended and reports to Olaf, and its page can act on what the service controls. [Security](security.md) describes what this means for whoever can sign in.

### 5.5 Settings

The form shows the settings stored in `olaf.conf`. Change one or more fields, then select **Save**. **Discard changes** puts back the values currently in the file.

| Field | Key in `olaf.conf` | Values |
|---|---|---|
| **Model** | `MODEL` | `opus`, `sonnet`, `haiku`, `fable`, or **Other (full model name)**, which opens a text field for the full name of a model (letters, digits and the characters `.` `_` `:` `-` `[` `]`, at most 100 characters). |
| **Reasoning effort** | `EFFORT` | **Default of the model**, `low`, `medium`, `high`, `xhigh`, `max`. |
| **Permissions** | `PERMISSIONS` | `bypassPermissions` (no permission prompts, the assistant acts on its own) or `auto` (an automatic check blocks risky actions). Read [Security](security.md) before changing it. |
| **Browser use** | `BROWSER` | `no` or `yes`. `yes` requires the setup described in section 10 of [Using Olaf](usage.md). |
| **Days of journal in the compact memory** | `MEMORY_DAYS` | A whole number from 1 to 9999. |
| **Time of the nightly job** | `NIGHT_TIME` | A time of day, in the 24-hour format `HH:MM`. |

The meaning of each setting is described in section 7 of [Using Olaf](usage.md).

After **Save**, one of these messages appears next to the buttons:

| Message | Meaning |
|---|---|
| `Saved. Restart the assistant to apply the change.` | At least one of the saved settings is read by the assistant only when it starts. The restart notice appears at the top of the page. |
| `Saved.` | The saved settings need no restart. |
| `Nothing to save: the settings are unchanged.` | The form contains the same values as the file. |
| `The value of <KEY> is not valid.` | The value was refused and nothing was saved. Correct the field and save again. |

Only the lines of the changed settings are rewritten; the comments and every other line of `olaf.conf` are left as they are. Before each change, the previous version of the file is copied to `log/olaf.previous.conf` in Olaf's folder.

The card **Fixed by the installation** displays the technical name (`ID`), the Claude Code command (`CLAUDE_COMMAND`) and the working folder. They cannot be changed from the dashboard.

### 5.6 Rules

The section edits two documents. Select the document in the drop-down list at the top of the section.

| Document | File | Used |
|---|---|---|
| **Rules of the assistant (CLAUDE.md)** | `CLAUDE.md` in Olaf's folder | The assistant reads it when it starts: restart it to apply a change. What the rules contain, and which parts must not be removed, is described in section 6 of [Using Olaf](usage.md). |
| **Instructions for the nightly summary (script/compaction-prompt.md)** | `script/compaction-prompt.md` in Olaf's folder | The nightly job follows it to write the compact memory, from its next run. The words in double braces, `{{TODAY}}` and `{{DAYS}}`, are filled in by the nightly job at every run: keep them. |

To change a document:

1. Select the document in the list. Its current text appears in the editing area, and the line under the buttons reads `Last modified:` followed by a date and time.
2. Edit the text.
3. Select **Save**.

**Expected result:** `Saved. Restart the assistant to apply the new rules.` for the rules, or `Saved. The next nightly job uses the new instructions.` for the instructions. For the rules, the restart notice appears at the top of the page: select **Restart now** when no task is in progress.

Before each change, the previous version is copied to `log/CLAUDE.previous.md` or to `log/compaction-prompt.previous.md` in Olaf's folder. Only the last previous version is kept.

**Reload** reads the document again from the file. If the editing area contains changes that were not saved, switching document or selecting **Reload** first asks `Discard the changes you have not saved?`, and the browser asks for confirmation before the page is closed.

**If it fails:**

- *`CLAUDE.md was changed in the meantime, by Olaf or from a terminal. Reload it, then make your change again.`* (or the same message for `script/compaction-prompt.md`). The file on Olaf's computer is no longer the one you started from, and saving would overwrite the other change. Copy your text elsewhere if it is long, select **Reload**, and make the change again on the current version.
- *`CLAUDE.md cannot be empty.`* An empty document is not saved.
- *`The text is too long (the limit is 256 KB).`* Shorten the text.

> **Note:** The rules are the instructions the assistant obeys. Changing them changes what Olaf does on the computer, including which operations require your confirmation. Reread the whole text before saving.

### 5.7 Journal

The drop-down list contains **Compact memory (journal/recent.md)** and one entry for each day of journal, **Journal of *date***, the most recent first. Select an entry to read it. **Newer** and **Older** move from one day to the next; **Refresh** reads the list and the document again.

The line above the text gives the date and time of the last modification. For the compact memory it adds `Rewritten by the nightly job.` For a very long file, only the last part is shown, and the line says so.

The section is read-only. The journal is written only by Olaf, and the compact memory only by the nightly job (section 5 of [Using Olaf](usage.md)).

### 5.8 Logs

Select the log and the number of lines in the two drop-down lists.

| Log | File | Content |
|---|---|---|
| **Service** | `log/service.log` | Every start and exit of Claude. |
| **Nightly job** | `log/nightly.log` | The runs of the nightly job. |
| **Scheduled activities** | `log/schedule.log` | What the scheduler did: every delivery, every missed run, every file that is not valid. Its lines are described in section 11 of [Scheduled activities](scheduling.md). |
| **Dashboard** | `log/dashboard.log` | The activity of the dashboard: starts and stops, every sign-in and every failed sign-in with the address it came from, every operation run from the page, and every change to the settings, the rules, the instructions, the scheduled activities or the settings of a service. |
| ***name* service**, one entry for each installed service | `log/service-<id>.log` | What the process of the service recorded: its starts and stops, the reason when it could not start, the events delivered to Olaf. The lines common to all services are described in section 7 of [Services](services.md), the others in the guide of the service. |

**Refresh** reads the log again. With **Refresh every 5 seconds** selected, the log is read again automatically while the section is open. How to read the first two logs is described in [Troubleshooting](troubleshooting.md).

The lines of the dashboard log have this form:

```text
2027-03-14 09:41:12  dashboard: sign-in from 127.0.0.1
2027-03-14 09:41:30  dashboard: running "olaf restart" (requested from 127.0.0.1)
2027-03-14 09:41:44  dashboard: "olaf restart" finished with exit code 0
2027-03-14 09:43:05  dashboard: settings changed from 127.0.0.1: MODEL=sonnet
2027-03-14 09:44:51  dashboard: rules (CLAUDE.md) changed from 127.0.0.1
2027-03-14 09:46:20  dashboard: nightly summary instructions (script/compaction-prompt.md) changed from 127.0.0.1
2027-03-14 09:50:02  dashboard: scheduled activity "morning-report" created from 127.0.0.1: 0 8 * * *
2027-03-14 09:50:40  dashboard: running "olaf schedule run morning-report" (requested from 127.0.0.1)
2027-03-14 09:52:10  dashboard: running "olaf service on gairdener" (requested from 127.0.0.1)
2027-03-14 09:52:14  dashboard: "olaf service on gairdener" finished with exit code 0
2027-03-14 09:52:14  dashboard: service "gairdener" turned on from 127.0.0.1
2027-03-14 09:53:30  dashboard: service "gairdener" settings changed from 127.0.0.1
```

A line that contains `failed sign-in from` records a wrong password. Such lines from an address you do not recognize mean that someone else is trying to get in: see the incident response in [Security](security.md).

## 6. When a change takes effect

| Change | Takes effect |
|---|---|
| **Model**, **Reasoning effort**, **Permissions**, **Browser use** | At the next restart of the assistant. |
| Rules of the assistant (`CLAUDE.md`) | At the next restart of the assistant. |
| Instructions for the nightly summary | At the next run of the nightly job. No restart is needed. |
| **Days of journal in the compact memory** | At the next run of the nightly job. No restart is needed. |
| **Time of the nightly job** | Immediately. When the nightly job is on, the dashboard runs `olaf nightly on` as soon as the setting is saved, and the operation panel shows `Nightly job enabled: every day at <time>.` When the nightly job is off, the new time is saved and is used when the job is turned on again. |
| The switches **Start at boot** (or **Start at login**) and **Run every night** | Immediately. |
| A scheduled activity that was created, edited, deleted or switched on or off | Within 15 seconds, at the next check of the scheduler. No restart is needed. |
| The switch of a service, and its **Restart** button | Immediately. Olaf does not have to be restarted. |
| The settings of a service | At the next restart of that service: **Restart now** in the notice of the form, or **Restart** on its card. The assistant does not have to be restarted. |
| The address and the port of the dashboard (changed in a terminal) | After `olaf dashboard restart`. |

**The restart notice.** When a change that requires a restart was made after the assistant started, this notice appears at the top of every section:

```text
The settings were changed after the assistant started: the change takes effect at the next restart.
```

The notice begins with `The rules were` or `The rules and the settings were` according to what changed. It concerns the settings in `olaf.conf`, not those of the services. It is displayed for settings saved from the dashboard, and for `CLAUDE.md` also when the file was changed in a terminal or by Olaf itself. **Restart now** runs `olaf restart` after the usual confirmation; a task in progress is interrupted, so choose a moment in which Olaf is idle. The nightly job restarts the assistant in any case, so a change that can wait is applied by the following morning.

## 7. Password, address, port, turning it off

These operations are performed **in a terminal on Olaf's computer**.

### 7.1 Change the password

```bash
olaf dashboard password
```

The command works as in step 3.1. When the dashboard is on, it is restarted so that the new password applies at once, and the output continues with:

```text
Restarting the dashboard...
The dashboard is running: http://127.0.0.1:8484
```

Every browser that was signed in is signed out and must sign in again with the new password. This is also the remedy for a forgotten password: the old one is not needed to set a new one.

### 7.2 Change the address or the port

The two settings are in `olaf.conf`, in Olaf's folder:

| Key | Initial value | Purpose |
|---|---|---|
| `DASHBOARD_ADDRESS` | `127.0.0.1` | The address on which the dashboard listens. `127.0.0.1`: reachable from Olaf's computer only. `0.0.0.0`: reachable from every network the computer is connected to. One of the addresses of the computer: reachable on that address only. See [section 4](#4-open-the-dashboard-from-another-device) before changing it. |
| `DASHBOARD_PORT` | `8484` | The port, a number from 1024 to 65535. |

1. Open `olaf.conf` in an editor, as described under "Editing a file" in section 7 of [Using Olaf](usage.md).
2. Change the value after the `=` sign, with no spaces and no quotes. If the file has no line for the key (an `olaf.conf` created before the dashboard existed does not have them), add the line at the end of the file, for example `DASHBOARD_PORT=8585`.
3. Save, close the editor, and run:

   ```bash
   olaf dashboard restart
   ```

**Expected result:** `Restarting the dashboard...`, then `The dashboard is running:` followed by the new address. Browsers that were signed in must sign in again, at the new address.

A value that is not valid is not used. The `olaf dashboard` commands print a warning, `Warning: DASHBOARD_PORT=<value> in olaf.conf is not a port between 1024 and 65535: using 8484.` or `Warning: DASHBOARD_ADDRESS=<value> in olaf.conf is not a valid address: using 127.0.0.1.`, and the dashboard starts with the initial value. Correct the line in `olaf.conf`, run `olaf dashboard restart`, and verify the result with `olaf dashboard`.

### 7.3 Restart the dashboard

```bash
olaf dashboard restart
```

A restart signs out every browser. If the dashboard is off, the command answers `Error: the dashboard is off. Turn it on with: olaf dashboard on`.

### 7.4 Turn the dashboard off

```bash
olaf dashboard off
```

**Expected result:**

```text
The dashboard is off.
```

The page no longer answers, and the dashboard does not start again by itself. The password is kept: `olaf dashboard on` turns the dashboard on again with the same password. Olaf itself is not affected.

Turn the dashboard off whenever you do not use it for a long time.

## 8. Command reference

All commands are run in a terminal on Olaf's computer.

### `olaf dashboard`

| Command | Action | Output when it succeeds |
|---|---|---|
| `olaf dashboard` or `olaf dashboard status` | Shows the state of the dashboard. | The four rows described below. |
| `olaf dashboard password` | Asks twice for a new password and stores its hash. Restarts the dashboard if it is on. | `Dashboard password set.` |
| `olaf dashboard on` | Starts the dashboard and makes it start by itself at boot (Linux) or at login (macOS and Windows). Refuses if no password is set. | `Starting the dashboard...`, then `The dashboard is running: http://127.0.0.1:8484` |
| `olaf dashboard off` | Stops the dashboard and no longer starts it by itself. | `The dashboard is off.` |
| `olaf dashboard restart` | Stops and starts the dashboard. Required after changing `DASHBOARD_ADDRESS` or `DASHBOARD_PORT`. | `Restarting the dashboard...`, then `The dashboard is running: http://127.0.0.1:8484` |

Rows of `olaf dashboard status`:

| Row | Values |
|---|---|
| `State:` | `on, running`; `off`; `on, but not running (see log/dashboard.log)`: the dashboard is turned on but its server is not answering, see section 15 of [Troubleshooting](troubleshooting.md). |
| `Address:` | The address to type in the browser. With `DASHBOARD_ADDRESS=0.0.0.0` it reads `http://<address of this computer>:8484`. |
| `Reachable from:` | `this computer only`; `every network this computer is connected to`; `the address <address> only`. |
| `Password:` | `set`; `not set (run: olaf dashboard password)`. |

The command `olaf status` also reports the dashboard, in its last row: `Dashboard:` followed by `off`, by `on - ` and the address, or by `on, but not running (see log/dashboard.log)`. When the file `log/dashboard.log` exists and is not empty, `olaf log` prints its last lines as its last block.

### `olaf autostart`

| Command | Action | Output |
|---|---|---|
| `olaf autostart off` | Olaf no longer starts by itself: at boot on Linux, at login on macOS and Windows. A running Olaf keeps running. | `Autostart disabled: Olaf will not start at the next boot.` (macOS and Windows: `... at the next login.`) |
| `olaf autostart on` | Olaf starts by itself again. A stopped Olaf stays stopped until the next boot or login, or until `olaf start`. | `Autostart enabled: Olaf starts at the next boot.` (macOS and Windows: `... at the next login.`) |

`olaf start` also enables autostart. While autostart is off, `olaf status` reports `Autostart: disabled (enable with: olaf autostart on)`.

### `olaf nightly`

| Command | Action | Output |
|---|---|---|
| `olaf nightly off` | The nightly job is no longer run every night: the compact memory is not updated and Olaf is not restarted, until the job is turned on again. | `Nightly job disabled. Run it by hand with: olaf compact` |
| `olaf nightly on` | The nightly job runs every night at the time set in `NIGHT_TIME`. The command also applies a new value of `NIGHT_TIME` to the schedule. | `Nightly job enabled: every day at 03:45.` |

`olaf compact` runs the job immediately, also while the nightly job is off. While it is off, `olaf status` reports `Next nightly job: disabled (enable with: olaf nightly on)`.

### `olaf service`

The **Services** section runs three commands: `olaf service on <name>`, `olaf service off <name>` and `olaf service restart <name>`. They are described, with the other `olaf service` commands and their messages, in section 12 of [Services](services.md). The settings form writes the same file as `olaf service set`, with the same checks.

## 9. Files

All paths are relative to Olaf's folder.

| File or folder | Content |
|---|---|
| `dashboard.auth` | The hash of the dashboard password, written by `olaf dashboard password`. On Linux and macOS it is readable by your user only. It does not contain the password. Deleting it leaves the dashboard without a password: it does not start until a new one is set. |
| `olaf.conf` | The keys `DASHBOARD_ADDRESS` and `DASHBOARD_PORT`, with the other settings. |
| `log/dashboard.log` | The log of the dashboard: starts, sign-ins, operations and changes. |
| `log/olaf.previous.conf` | The version of `olaf.conf` that preceded the last change saved from the dashboard. |
| `log/CLAUDE.previous.md` | The version of `CLAUDE.md` that preceded the last change saved from the dashboard. |
| `log/compaction-prompt.previous.md` | The version of `script/compaction-prompt.md` that preceded the last change saved from the dashboard. |
| `services/<name>/settings.conf` | The settings of a service, written by the **Services** section and by the `olaf service set` command. See section 6 of [Services](services.md). No previous version of this file is kept. |
| `schedule/` | The scheduled activities, one file each, written by the **Schedule** section and by the `olaf schedule` command. See section 7 of [Scheduled activities](scheduling.md). No previous version of these files is kept. |
| `script/dashboard/` | The web server and the page. Replaced at every update of Olaf. It uses the files in `script/scheduler/` to read and write the scheduled activities, and those in `script/services/lib/` to read and write the settings of the services and to reach their processes. |
| `script/services/<name>/public/` | The page of a service, served by the dashboard at `/services/<name>/`. |
| `script/dashboard.sh` (Linux and macOS), `script\dashboard.ps1` (Windows) | The script that starts the web server. |
| `script/templates/` (Linux and macOS) | The definitions from which `olaf dashboard on`, `olaf nightly on`, `olaf autostart on` and `olaf service on` register what the system has to start. |

To put back a previous version, copy the file from `log/` over the current one. For the rules, on Linux and macOS:

```bash
cp -p ~/olaf/log/CLAUDE.previous.md ~/olaf/CLAUDE.md
```

On Windows:

```powershell
Copy-Item "$HOME\olaf\log\CLAUDE.previous.md" "$HOME\olaf\CLAUDE.md"
```

Then restart Olaf with `olaf restart`.

The service that runs the dashboard is named `olaf-dashboard.service` on Linux (a systemd user unit), `local.olaf.dashboard` on macOS (a LaunchAgent) and `olaf-dashboard` on Windows (a scheduled task). These are managed by `olaf dashboard on` and `olaf dashboard off`; there is no need to act on them directly.

## 10. Updates and uninstallation

**Updates.** The installer copies the dashboard files at every run and turns nothing on: after an installation or an update the dashboard is in the state in which it was. If the dashboard is on, the installer restarts it with the new files and reports it in a line marked `[ok]`; browsers that were signed in must sign in again. The password, the address and the port are not modified.

**The rules of an existing installation.** Updates never modify your `CLAUDE.md`. New installations include, in the list of critical operations, a rule that makes Olaf ask for your confirmation before it acts on the dashboard. To have the same rule in an installation made before the dashboard existed, add this line to the list that follows `Critical operations:` in `CLAUDE.md` (from the **Rules** section of the dashboard, or with an editor), then restart Olaf:

```text
- turning the web dashboard on or off, or changing its address, port or password
```

The **Schedule** section relies on further rules, which tell Olaf how to treat a scheduled request. For an installation made before the scheduled activities existed, they are listed under "Rules for scheduled activities" in section 11 of [Using Olaf](usage.md). In the same way, the services rely on the rules listed under "Rules for services" in that section: add them before turning a service on.

**Backup and migration.** The file `dashboard.auth` is part of Olaf's folder and is included when the folder is copied. On another computer the same password keeps working; the dashboard itself must be turned on there with `olaf dashboard on`.

**Uninstallation.** The uninstaller stops the dashboard and removes its service, in lines marked `[removed]`, together with autostart, the nightly job and the `olaf` command. The file `dashboard.auth` and the logs stay in Olaf's folder with the other files.

## 11. If something does not work

Section 15 of [Troubleshooting](troubleshooting.md) lists the symptoms and their remedies: the page does not open, the dashboard does not start, sign-in is refused, an operation is refused. For a service that does not start, a setting that is refused or the page of a service that does not open, see section 17 of the same document.

Two checks answer most questions. **In a terminal on Olaf's computer:**

```bash
olaf dashboard
```

```bash
olaf log
```

The first shows whether the dashboard is on, on which address, and whether a password is set. The second prints, as its last block, the last lines of `log/dashboard.log`, where the dashboard writes why it could not start.

---

Other documents: [Using Olaf](usage.md) for the `olaf` command and the settings; [Scheduled activities](scheduling.md); [Services](services.md); [Security](security.md) for the risks and the safeguards; [Remote access with Tailscale](remote-access.md); [Troubleshooting](troubleshooting.md); the installation guides for [Linux](install-linux.md), [macOS](install-macos.md) and [Windows](install-windows.md).
