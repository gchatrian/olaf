# Installing Olaf on Linux

This guide installs Olaf on a Linux computer that stays on, using a Raspberry Pi with Raspberry Pi OS as the worked example. It starts from a blank microSD card and ends with an assistant that answers your messages on Telegram, starts again without intervention after the computer restarts, keeps a journal of its work and renews its compact memory every night.

The guide assumes no previous experience with a terminal, SSH, Claude Code or Telegram bots. Every action is written out, in order.

- If you already have a running Linux computer (Debian, Ubuntu or similar), read section 1 and the first paragraphs of section 2, then continue from [step 2.9](#29-update-the-system).
- For a Mac or a Windows PC, use [install-macos.md](install-macos.md) or [install-windows.md](install-windows.md).

## Contents

- [1. Requirements](#1-requirements)
- [2. Prepare the computer](#2-prepare-the-computer)
- [3. Install the prerequisites](#3-install-the-prerequisites)
- [4. Install Claude Code and sign in](#4-install-claude-code-and-sign-in)
- [5. Create the Telegram bot](#5-create-the-telegram-bot)
- [6. Install Olaf](#6-install-olaf)
- [7. Connect Telegram](#7-connect-telegram)
- [8. Start Olaf and pair your Telegram account](#8-start-olaf-and-pair-your-telegram-account)
- [9. Verify the installation](#9-verify-the-installation)
- [10. Verify autostart after a reboot](#10-verify-autostart-after-a-reboot)
- [11. Optional: administrator privileges](#11-optional-administrator-privileges)
- [12. Next steps](#12-next-steps)

---

## 1. Requirements

### 1.1 Hardware

- A Raspberry Pi 4 or 5 with at least 4 GB of RAM, the minimum that Claude Code requires.
- The official power supply for the model: 27 W USB-C for the Pi 5, 15 W USB-C for the Pi 4. An underpowered supply is a common cause of unexplained freezes.
- A microSD card of at least 32 GB.
- A microSD card reader for your computer (many laptops have one built in).
- Another computer (Windows, macOS or Linux), used to prepare the card and to send commands to the Raspberry Pi. This guide calls it "the workstation".
- A network connection for the Raspberry Pi: Wi-Fi or, preferably for a machine that is always on, a network cable to the router.
- Somewhere to write down four values: the host name, the user name and the password chosen in step 2.3, and the user name of the bot created in step 5.2.

A monitor, a keyboard and a mouse for the Raspberry Pi are not required: it is operated from the workstation.

### 1.2 Accounts

- A Claude subscription, **Pro or higher**. The free plan does not include Claude Code.
- A Telegram account (created from the Telegram app with your phone number) and the Telegram app installed on your phone.

### 1.3 Time

One to two hours, most of it spent waiting for downloads and installations to finish. The work can be split over several days (see step 1.6).

### 1.4 Before you start

> **Warning:** Olaf is not a chat service. It is a program that executes real commands on the computer and, in the default configuration, does so without asking for permission each time. The confirmations for critical operations depend on the rules written in `CLAUDE.md`: they are instructions that the assistant follows, not a technical barrier. Give Olaf a dedicated computer (a Raspberry Pi is well suited) and keep no data on it that you cannot afford to lose. Read [security.md](security.md) before relying on it.

- The connection to Telegram uses a Claude Code feature called "channels", which is a research preview. Some commands in this guide may change in future releases.
- If your Claude account belongs to an organization (Team or Enterprise plan), an administrator of the organization must enable this feature. A personal subscription requires no action.

### 1.5 Conventions used in this guide

The guide is divided into numbered sections, and each section into numbered steps (2.1, 2.2 and so on). Follow the steps in order.

**Where each step is carried out.** Each step states where you act:

| Label | Meaning |
|---|---|
| **On the workstation** | On the computer you use every day. |
| **On the Raspberry Pi** | In the terminal window connected to the Raspberry Pi (step 2.7). Everything typed there is executed by the Raspberry Pi, not by the workstation. |
| **In Claude Code** | In the input box of Claude Code, which runs in the terminal window connected to the Raspberry Pi. |
| **In Telegram** | In the Telegram app, on the phone or on the workstation. |

**Terminal, command, prompt.** A terminal is a window in which you type commands instead of clicking. A command is a line of text: type it, press Enter, and the computer executes it. When the terminal is ready for a command it displays the prompt, a line that ends with `$`, for example `<user>@<hostname>:~ $`.

**Code blocks.** The gray blocks in this guide contain either a command to enter or text to compare with the screen.

- A block that follows an instruction ("run", "enter", "send") is a command. Copy it in full, paste it and press Enter. Enter one command at a time and wait for the prompt to return before entering the next one.
- A block that follows the words "Expected result" shows what appears on the screen. Do not enter it.

**Copy and paste in a terminal.** The shortcuts differ from those of other applications.

| System | Copy (after selecting the text with the mouse) | Paste |
|---|---|---|
| Windows (PowerShell) | Right-click the selection, or press Enter | Right-click, or Ctrl+V |
| macOS | Cmd+C | Cmd+V |
| Linux | Ctrl+Shift+C | Ctrl+Shift+V |

> **Warning:** in a terminal, Ctrl+C does not copy: it interrupts the program that is running. A command interrupted this way stops and must be run again.

**Placeholders.** Text in angle brackets, such as `<user>`, `<hostname>` or `<token>`, is a placeholder: replace it, brackets included, with your own value. Each step says which value. Enter everything else exactly as written, including expressions such as `$USER` and `$(date +%F)`: these are not placeholders, the terminal expands them by itself.

**The home folder and `~`.** Every user of the computer has a home folder for personal files (`/home/<user>` on the Raspberry Pi). In commands it is abbreviated to `~` (tilde): `~/olaf` is the folder `olaf` inside your home folder.

**Two kinds of commands.** Most commands are entered in the terminal, at the prompt. Commands that begin with a slash, such as `/exit`, are Claude Code commands: they are entered inside the Claude Code screen. Each step says which of the two applies.

**Passwords.** When a terminal asks for a password, nothing is displayed while you type, not even asterisks. Type the password and press Enter.

**After each step.** "Expected result" describes how to tell that the step succeeded. "If it fails" lists the likely causes and their fixes. For anything not covered there, see [troubleshooting.md](troubleshooting.md).

### 1.6 Interrupting and resuming

The procedure can be interrupted at the end of any step: the Raspberry Pi can stay on and nothing is lost. Note the step you reached. To resume, open a terminal on the workstation (step 2.6), reconnect to the Raspberry Pi (step 2.7) and continue from the first step not yet completed.

---

## 2. Prepare the computer

This section writes the operating system to the microSD card, starts the Raspberry Pi, connects to it from the workstation and updates it.

**On a Linux computer that is already installed and running** (Debian, Ubuntu or similar), skip steps 2.1 to 2.8. Olaf needs a regular user account (not `root`) that can use `sudo`, systemd with user services (`systemctl --user`) and a package manager. Open a terminal on that computer and continue from step 2.9, reading the rest of the guide as follows:

- "On the Raspberry Pi" means in the terminal of that computer; "On the workstation" means on the same computer, for example in its browser.
- "Reconnect (step 2.8)" means close the terminal and open a new one.
- "The password from step 2.3" means the password of your user.
- `<user>` is your user name, as printed by the command `whoami`.
- On a distribution that does not use `apt`, substitute the equivalent commands of its package manager for the `apt` commands.

### 2.1 Install Raspberry Pi Imager

Raspberry Pi Imager is the free program that writes the operating system to the microSD card and, at the same time, sets the name of the Raspberry Pi, the user and password used to log in, and the network it joins. This guide follows Raspberry Pi Imager version 2.

**On the workstation**

1. Open <https://www.raspberrypi.com/software/> in a browser.
2. Download Raspberry Pi Imager for your system (Windows, macOS or Linux) and install it like any other application.
3. Insert the microSD card into the card reader of the workstation.
4. Start Raspberry Pi Imager. If the system asks for administrator authorization (a dialog asking whether the program may make changes, or a request for your password), grant it: it is required to write to the card.

**Expected result:** a window with a sequence of steps: **Device**, **OS**, **Storage**, **Customisation**, **Writing**, **Done**. They are completed in this order; the **Next** button moves to the following one.

> **Warning:** writing erases everything on the microSD card. Copy anything you need from it before you continue.

### 2.2 Select the device, the operating system and the card

**On the workstation**

1. In **Device**, select your Raspberry Pi model (for example **Raspberry Pi 5**), then select **Next**.
2. In **OS**, select **Raspberry Pi OS (64-bit)**, normally the recommended entry at the top of the list, then select **Next**. A "Lite" variant without a graphical desktop is also listed and works with Olaf; select the recommended version unless you have a reason to prefer the other.
3. In **Storage**, select your microSD card, then select **Next**. Leave the option that excludes system drives enabled: it prevents the disk of the workstation from being erased by mistake.

**If it fails:** if the card is not listed, remove it and insert it again, or use another card reader.

### 2.3 Set the customization options

**On the workstation**

Do not skip the **Customisation** step (the program offers a button to skip it). Without it the Raspberry Pi has no user account and cannot be reached over the network.

Before filling in the screens, choose three values and write them down:

- the **host name**, the name of the Raspberry Pi on the network: short, all lowercase, without spaces or accented letters (for example `assistant`). This guide writes it as `<hostname>`;
- the **user name**: short, lowercase, without spaces. This guide writes it as `<user>`;
- the **password** of that user: a strong one, written down exactly as typed (uppercase and lowercase letters are distinct). It is requested when you connect and every time a command needs administrator privileges.

Then fill in the screens that the program presents, one per topic:

| Screen | Value to enter |
|---|---|
| Host name | The host name you wrote down. |
| Localization (language, time zone, keyboard) | Your time zone and your keyboard layout. |
| User and password | The user name and the password you wrote down. |
| Wi-Fi | The name and the password of your network, and your country. Leave empty if the Raspberry Pi is connected to the router with a cable. |
| Remote access | Enable SSH and select password authentication. |
| Raspberry Pi Connect | Not required: leave it off. |

SSH is the standard way to operate one computer from another over the network. It is used from step 2.7 onward; if it is not enabled here, the connection is not possible.

### 2.4 Write the card

**On the workstation**

In **Writing**, review the summary, select the button that starts the write and confirm that the card is to be erased.

**Expected result:** a progress bar for the write, then one for the verification, a few minutes in total. When the **Done** step appears, close the program and remove the microSD card. Do not remove the card before the program reports that it has finished.

**If it fails:** if the write or the verification fails, repeat this step. If it fails again the card is probably defective: use another one.

### 2.5 Start the Raspberry Pi

**On the Raspberry Pi** (hardware only: nothing is typed in this step)

1. Insert the microSD card into the Raspberry Pi. The slot is on the underside of the board, on the side opposite the USB ports. The card fits one way only: if it does not slide in, turn it over instead of forcing it.
2. If you use a network cable, connect it between the Raspberry Pi and the router.
3. Connect the power supply. The Raspberry Pi powers on by itself.
4. Wait five minutes. On the first start the system configures itself and may restart once.

**Expected result:** an LED on the Raspberry Pi blinks irregularly while it works.

### 2.6 Open a terminal on the workstation

**On the workstation**

- **Windows:** open the Start menu, type `PowerShell` and press Enter.
- **macOS:** press Cmd+Space, type `Terminal` and press Enter.
- **Linux:** open the Terminal application.

**Expected result:** a window with text and a blinking cursor. This is the terminal of the workstation.

To check copy and paste (step 1.5), copy this command, paste it into the terminal and press Enter:

```bash
echo "hello"
```

**Expected result:** the terminal prints `hello` and displays the prompt again.

### 2.7 Connect to the Raspberry Pi

**On the workstation**

Run this command, replacing `<user>` and `<hostname>` with the values written down in step 2.3. The two are separated by an at sign, and `.local` follows the host name:

```bash
ssh <user>@<hostname>.local
```

For example, with the user `admin` and the host name `assistant` the command is `ssh admin@assistant.local`.

**Expected result,** in three stages:

1. On the first connection, a question that ends with `Are you sure you want to continue connecting (yes/no)?`. The workstation is reporting that it has not connected to this Raspberry Pi before. Type `yes` (the whole word) and press Enter.
2. The request for the password. Type the password from step 2.3 and press Enter. Nothing is displayed while you type.
3. A few lines of welcome text, then a prompt like this:

```text
<user>@<hostname>:~ $
```

From this point the window is connected to the Raspberry Pi: what you type in it is executed there.

Write down the complete connection command that worked: it is needed every time you reconnect.

**If it fails:**

- *The `ssh` command is not recognized (Windows).* A Windows component is missing. Close PowerShell; open the Start menu, type `PowerShell`, right-click **Windows PowerShell** and select **Run as administrator**. In the window that opens, run the command below. Then close that window, open a regular PowerShell window and repeat the connection command.

  ```powershell
  Add-WindowsCapability -Online -Name OpenSSH.Client~~~~0.0.1.0
  ```

- *A message such as `Could not resolve hostname`, or no response.* Wait two more minutes and retry: the Raspberry Pi may not have finished starting. If the error persists, the workstation cannot find the Raspberry Pi by name: use its numeric address (IP address) instead. The address is listed in the administration page of your router, among the connected devices: find the device named like your `<hostname>` and copy its address (four numbers separated by dots). The address of the router page and the password to enter it are usually printed on the label of the router. Then connect with this command, replacing `<ip-address>`:

  ```bash
  ssh <user>@<ip-address>
  ```

- *The Raspberry Pi is not listed on the router either.* It has not joined the network. Check that it is powered. With Wi-Fi, the network name or password entered in step 2.3 may be wrong: connect a network cable to the router, or write the card again starting from step 2.1.
- *`Permission denied`.* The user name or the password is wrong. Uppercase and lowercase letters are distinct.
- *A warning that contains `REMOTE HOST IDENTIFICATION HAS CHANGED`.* It appears when the card has been written again after an earlier connection. Run the command below (replacing `<hostname>`), then repeat the connection command.

  ```bash
  ssh-keygen -R <hostname>.local
  ```

**Alternative without SSH.** With a monitor, a keyboard and a mouse attached to the Raspberry Pi, and the desktop version of Raspberry Pi OS, log in on the Raspberry Pi itself and open the Terminal application from the menu or the taskbar. In that case "On the Raspberry Pi" means in that terminal, and "reconnect (step 2.8)" means close the terminal and open a new one.

### 2.8 Disconnect and reconnect

Several steps of this guide contain the instruction "reconnect (step 2.8)". This is the procedure.

**On the Raspberry Pi**, to close the connection:

```bash
exit
```

**Expected result:** the prompt of the workstation returns. The Raspberry Pi stays on and keeps working: only the connection used to operate it is closed.

**On the workstation**, to reconnect, repeat the command from step 2.7 (the one you wrote down). In the same window, the Up arrow key recalls the commands entered earlier in that window. In a new window the command must be typed again.

### 2.9 Update the system

Two programs appear in this step for the first time:

- `apt` installs and updates software on Debian-based systems such as Raspberry Pi OS.
- `sudo`, placed before a command, runs that command with administrator privileges. It asks for the **password of your user** (the one from step 2.3) and does not ask again for a few minutes.

**On the Raspberry Pi**

Refresh the list of available packages:

```bash
sudo apt update
```

**Expected result:** the request for the password, then a list of lines, then the prompt.

Install the available updates:

```bash
sudo apt full-upgrade -y
```

**Expected result:** many lines of output. The first upgrade can take 10 to 15 minutes; it is finished when the prompt returns. If a question appears in the terminal, or a full-screen dialog with a blue background asks you to choose something, press Enter to accept the proposed choice.

---

## 3. Install the prerequisites

### 3.1 Install the system packages

**On the Raspberry Pi**

```bash
sudo apt install -y tmux git curl unzip
```

| Package | Purpose |
|---|---|
| `tmux` | A terminal multiplexer: it keeps a program running after the terminal window is closed. Olaf runs inside tmux. |
| `git` | Downloads the files of Olaf. |
| `curl` | Downloads the installers of Bun and Claude Code. |
| `unzip` | Required by the Bun installer (step 3.2). |

**Expected result:** the missing packages are installed (those already present are skipped), then the prompt returns.

Check the result:

```bash
tmux -V
```

**Expected result:** a line with the version, for example `tmux 3.5a` (the number may differ).

**If it fails:** if the answer is `command not found`, repeat the `sudo apt install` command and read its output for an error message.

### 3.2 Install Bun

Bun is a JavaScript runtime used by the component that connects Claude Code to Telegram. It is never used directly, but it must be installed.

**On the Raspberry Pi**

```bash
curl -fsSL https://bun.sh/install | bash
```

**Expected result:** the download, then a final message that the installation succeeded.

**If it fails:** if the error mentions `unzip`, step 3.1 was skipped: run it and repeat this step.

### 3.3 Verify Bun

Reconnect (step 2.8), so that the terminal finds the new program. Then:

**On the Raspberry Pi**

```bash
bun --version
```

**Expected result:** a version number, for example `1.4.4`.

**If it fails:** if the answer is `command not found`, try the full path:

```bash
~/.bun/bin/bun --version
```

If this works, Bun is installed but its folder is not in the `PATH`, the list of folders in which the terminal looks for programs. Add it with the command below, reconnect (step 2.8) and run `bun --version` again.

```bash
echo 'export PATH="$HOME/.bun/bin:$PATH"' >> ~/.bashrc
```

---

## 4. Install Claude Code and sign in

### 4.1 Install Claude Code

**On the Raspberry Pi**

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

This is the official installer: it downloads Claude Code and places it in your home folder.

**Expected result:** a few progress lines and a final message that the installation succeeded. The last lines may include a notice that `~/.local/bin` is not in the `PATH`; step 4.2 covers that case.

### 4.2 Verify Claude Code

**On the Raspberry Pi**

```bash
claude --version
```

**Expected result:** a line such as `2.1.337 (Claude Code)` (the number may differ).

**If it fails:** if the answer is `command not found`, the folder of Claude Code is not in the `PATH` yet. Add it with this command:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
```

Then reconnect (step 2.8) and run `claude --version` again.

### 4.3 Sign in

Signing in links Claude Code to your Claude subscription. The Raspberry Pi has no screen, so the sign-in is completed in the browser of the workstation: the Raspberry Pi displays a web address, you open it on the workstation, and you bring back a code.

> **Note:** Claude Code asks its questions by displaying a list of answers. The selected answer is marked with `❯`. Move the selection with the Up and Down arrow keys and confirm with Enter. Check which answer is selected before pressing Enter: the preselected one is not always the one required.

**On the Raspberry Pi**

```bash
claude
```

**Expected result:** the Claude Code screen, which on the first start asks a few setup questions.

1. At the initial setup questions (for example about the color theme), press Enter to accept the proposed choice.
2. When asked how to sign in, select the option for a **Claude account** (the account that holds the subscription).
3. A long web address that starts with `https://` appears, and Claude Code waits for a code. Do not close this window and do not press Ctrl+C: it must stay in this state until you return with the code. Select the address with the mouse, from the first to the last character, and copy it (step 1.5).

**On the workstation**

4. Open the browser, paste the address into the address bar and press Enter. Sign in with your Claude account and authorize the access.
5. The page displays a code. Copy all of it (if it contains a `#`, that character is part of the code).

**On the Raspberry Pi** (the terminal window left open)

6. Paste the code at the point where Claude Code waits for it (a line similar to `Paste code here if prompted`) and press Enter.
7. A message confirms the sign-in. If Claude Code asks you to press Enter to continue, do so.

**The folder trust question.** Before or after the sign-in, depending on the version, Claude Code also asks whether you trust the folder in which it was started. The screen is similar to this:

```text
Accessing workspace:
/home/<user>

Quick safety check: Is this a project you created or one you trust? ...

❯ No, exit
  Yes, I trust this folder

Enter to confirm · Esc to cancel
```

The preselected answer is **No, exit**. Press the Down arrow key once, so that `❯` is in front of **Yes, I trust this folder**, then press Enter. For the home folder the answer applies to the current run only: if the question appears again later, answer the same way.

**Expected result at the end:** the Claude Code screen, with an input box. Nothing has to be typed in it at this point.

**If it fails:**

- *The copied address does not open, returns an error or is split in two.* The address is long and wraps over several lines in the terminal, so part of it can be lost when it is copied. Enlarge the terminal window as far as possible (full screen) and select the address again, from the beginning to the end.
- *Enter was pressed at the trust question without changing the selection.* Claude Code closed and the prompt returned. Run `claude` again and press the Down arrow key before Enter.
- *The code is rejected, or the window was closed before the end.* The codes expire quickly. Start over: if Claude Code is still open press Ctrl+C twice to close it, then run the command below and repeat items 3 to 7. When the sign-in is complete, run `claude`, answer any questions as described above and continue from step 4.4.

  ```bash
  claude auth login
  ```

### 4.4 Exit Claude Code

**In Claude Code**

Type this command in the input box and press Enter:

```text
/exit
```

**Expected result:** the Claude Code screen closes and the prompt of the terminal returns.

### 4.5 Verify the sign-in

**On the Raspberry Pi**

```bash
claude auth status --text
```

**Expected result:** a few lines, including one that starts with `Login method:` (your type of subscription) and one that starts with `Sign-in ends:` followed by two dates.

The sign-in expires. When it does, Olaf stops answering until the sign-in is renewed with `claude auth login`. The dates do not have to be remembered: the command `olaf status`, used later in this guide, displays them. A notice from Claude Code that contains the words "sign-in ends" refers to this expiry; what to do, and when, is described in [usage.md](usage.md).

---

## 5. Create the Telegram bot

A bot is a Telegram contact operated by a program instead of a person. In this section you create one of your own: it is the contact you write to in order to reach Olaf. Bots are created by talking to **BotFather**, the bot that Telegram provides for managing bots.

At the end of this section you have a token: a long sequence of characters that works as the password of the bot.

The token has to be entered in a terminal in step 7.4. Carrying out this section in Telegram on the workstation makes it possible to copy and paste it: download Telegram Desktop from <https://desktop.telegram.org/> and link it to your account by scanning the displayed code with the phone. Alternatively, do everything on the phone and type the token by hand in step 7.4, character by character.

### 5.1 Open the chat with BotFather

**In Telegram**

Open <https://t.me/BotFather>, or search for `@BotFather` in Telegram. Check that the user name is exactly `@BotFather`: imitations exist. Open the chat and select **Start**.

### 5.2 Create the bot

> **Warning:** at the end of this step BotFather gives you the token, which is the password of your bot. Whoever knows it can control the bot in your place. Do not send it to anyone, do not publish it, do not paste it into shared documents and do not show it in photos or screenshots.

**In Telegram**

Send this message to BotFather:

```text
/newbot
```

BotFather asks two questions, one after the other:

1. **The name of the bot.** It is the name displayed at the top of the chat. Any text is accepted, spaces included (for example `My assistant`).
2. **The user name of the bot.** It is the address of the bot and must be unique in all of Telegram. It must be 5 to 32 characters long, contain only unaccented letters, digits and underscores, and end with `bot` (for example `my_assistant_73_bot`). It cannot be changed later. If BotFather replies that the user name is taken, enter another one.

**Expected result:** a confirmation message that contains the link to your bot (`t.me/` followed by the user name) and the **token**, a line of this form (the one below is a fake example):

```text
1234567890:AAExampleExampleExampleExampleExample
```

The token is the whole line: the digits, the colon and everything that follows. It does not have to be written down: it stays in the chat with BotFather, where you retrieve it in step 7.4.

Write down the **user name of the bot**: it is needed in step 8.4.

**If the token is lost or exposed.** To display the token again, send BotFather the command `/token` and select your bot. If someone else may have seen the token, send `/revoke` and select your bot: BotFather issues a new token and the old one stops working. If Olaf was already connected at that point, give it the new token with the procedure in step 7.7.

### 5.3 Prevent the bot from being added to groups

**In Telegram**

The bot must talk only to you. Send this message to BotFather:

```text
/setjoingroups
```

Select your bot from the list, then select **Disable**.

**Expected result:** a confirmation message. From now on nobody can add the bot to a group.

Anyone who knows the user name of the bot can still write to it in a private chat. Section 8 restricts the bot to your account.

---

## 6. Install Olaf

At the end of this section your home folder contains two separate folders:

| Folder | Contents |
|---|---|
| `~/olaf-src` | The files downloaded from GitHub: they are used to install Olaf and, later, to update it. No work is done in this folder. |
| `~/olaf` | The working folder of the assistant: its rules (`CLAUDE.md`), its settings (`olaf.conf`), its journal (`journal/`). The installer creates it. |

### 6.1 Copy the repository URL

**On the workstation**

A repository is a collection of files published on GitHub. Open the GitHub page of Olaf in the browser: it is the site on which this guide is published. If the page shows a folder of the repository (for example `docs`), go back to the main page: the one with the list of files and the green **Code** button. Select **Code**, select the **HTTPS** tab and select the copy icon next to the URL.

If you are reading this guide from a copy (a file on a computer or a printout), obtain the address of the page from whoever gave you the guide.

**Expected result:** the copied URL has this form:

```text
https://github.com/<account>/<repository>.git
```

### 6.2 Download the files

**On the Raspberry Pi**

Type `git clone`, a space, paste the copied URL in place of `<repository-url>`, a space, and then `~/olaf-src`:

```bash
git clone <repository-url> ~/olaf-src
```

**Expected result:** a few lines that start with `Cloning into`, then the prompt.

**If it fails:**

- *git asks for a user name and a password.* Press Ctrl+C to interrupt the command. The URL was not pasted in full: copy it again as described in step 6.1 and repeat this step.
- *`already exists and is not an empty directory`.* The folder is already there from an earlier download: continue with the next step.

### 6.3 Enter the folder

**On the Raspberry Pi**

```bash
cd ~/olaf-src
```

The command `cd` changes the current folder.

**Expected result:** the prompt changes and shows the name of the folder, for example `<user>@<hostname>:~/olaf-src $`.

### 6.4 Run the installer

The installer does not ask for the password and does not install other programs. It does the following:

1. checks that Claude Code, Bun and tmux are present;
2. creates the folder `~/olaf` with the rules, the settings and the journal;
3. registers Olaf as a service, that is a program that the system keeps running in the background, also when nobody is connected, and starts again when the computer is powered on. It also schedules the nightly job. It does **not** start Olaf yet;
4. creates the `olaf` command, used to manage Olaf.

The command must be entered **without `sudo`**. There are two forms: use only one.

**Form A: the assistant is called Olaf.** This is the standard choice.

**On the Raspberry Pi**

```bash
./install.sh
```

**Form B: the assistant has another name.** Replace `<assistant-name>` with the name you prefer (in quotation marks if it contains spaces).

**On the Raspberry Pi**

```bash
./install.sh --name <assistant-name>
```

Form B changes only the name with which the assistant refers to itself: the folder and the commands remain `olaf`, as in the rest of this guide.

**Expected result:** a report like this one (with your user name in place of `<user>`):

```text
Installing Olaf (Linux)

Required programs:
  [ok]      claude  /home/<user>/.local/bin/claude
  [ok]      bun     /home/<user>/.bun/bin/bun
  [ok]      tmux    /usr/bin/tmux

Working folder: /home/<user>/olaf
  [copied]  script/ (common.sh start.sh service.sh nightly.sh olaf.sh dashboard.sh run-service.sh)
  [copied]  script/scheduler/ (cli.js schedule.js scheduler.js)
  [copied]  script/dashboard/ (server.js public/)
  [copied]  script/services/ (gairdener)
  [copied]  script/templates/ (session.service nightly.service nightly.timer dashboard.service service.service)
  [created] script/compaction-prompt.md
  [created] olaf.conf
  [created] CLAUDE.md
  [created] journal/recent.md
  [created] schedule/

Autostart and nightly job (every day at 03:45):
  [ok]      systemd units in /home/<user>/.config/systemd/user: olaf.service, olaf-nightly.service, olaf-nightly.timer
  [ok]      start at boot (linger enabled)

Command: olaf  (/home/<user>/.local/bin/olaf)

Installation complete. Olaf is NOT running yet.

Next steps:
  1. Enable the Telegram plugin in the working folder:
       cd /home/<user>/olaf
       claude plugin install telegram@claude-plugins-official --scope project
  2. Connect the bot: run "claude" in that folder, enter
       /telegram:configure <token>
     then /exit
  3. Start Olaf and pair it with your Telegram account:
       olaf start
       olaf show
```

Meaning of the tags:

| Tag | Meaning |
|---|---|
| `[ok]` | The check passed. |
| `[missing]` | Something is not present (see "If it fails" below). |
| `[copied]`, `[created]` | Files placed in the folder `~/olaf`. |
| `[kept]` | A file that already existed and was not modified. It appears when the installer is run again to update Olaf. |

> **Note:** do not carry out the "Next steps" from the report. They are an abbreviated reminder that omits the pairing with your Telegram account and the restriction of access to the bot. Sections 7 and 8 of this guide contain the same steps in full. In `<token>`, the angle brackets are not typed: they mark the place where the token goes.

**If it fails:**

- *`[missing]` appears next to a program.* The installer stops, names the missing program and prints `No changes were made.` Repeat the step that installs that program (Claude Code: step 4.1; Bun: step 3.2; tmux: step 3.1), then repeat this step. The installer can be run any number of times: it deletes nothing.
- *`[missing] start at boot` appears, followed by a command that starts with `sudo loginctl enable-linger`.* The installation succeeded, but one authorization is missing: copy that command and run it. It allows Olaf to start when the computer is powered on, also when nobody logs in to the Raspberry Pi.
- *A `[note]` says that `~/.local/bin` is not in the `PATH`.* Run the command displayed in the note (it starts with `echo 'export PATH=`), then reconnect (step 2.8).
- *`Error: do not run the installer as root or with sudo.`* The command was entered with `sudo` in front: repeat it without.
- *`Permission denied`.* Run `bash install.sh` in place of `./install.sh`.

### 6.5 Verify the `olaf` command

**On the Raspberry Pi**

```bash
olaf help
```

**Expected result:** the list of the available commands.

```text
Usage: olaf COMMAND

  status              show whether Olaf is running, and its configuration state
  start               start Olaf and enable autostart
  stop                stop Olaf until "olaf start" or the next reboot
  restart             stop and start Olaf (required after editing olaf.conf)
  show                attach to Olaf's session
  compact             run the nightly job now (compact memory and restart)
  log                 show the last lines of the logs
  autostart on|off    enable or disable the start of Olaf at boot
  nightly on|off      enable or disable the scheduled nightly job
                      ("on" also applies a new NIGHT_TIME)
  schedule            list the scheduled activities ("olaf schedule help" for the other commands)
  send TEXT           type a message into Olaf's session
  dashboard           show the state of the web dashboard
  dashboard on|off    start and enable the web dashboard, or stop and disable it
  dashboard restart   restart the web dashboard
  dashboard password  set the password of the web dashboard
  service             list the services ("olaf service help" for the other commands)
  help                show this list

Working folder: /home/<user>/olaf
```

**If it fails:** if the answer is `command not found`, reconnect (step 2.8) and retry. If the command is still not found, use the full path `~/.local/bin/olaf` in place of `olaf` (for example `~/.local/bin/olaf help`).

---

## 7. Connect Telegram

This section installs the component that connects Claude Code to Telegram (a plugin, that is an add-on for Claude Code) and gives it the token of the bot.

### 7.1 Enter Olaf's folder

**On the Raspberry Pi**

```bash
cd ~/olaf
```

**Expected result:** the prompt shows `~/olaf`. The next two steps work correctly only when they are run from this folder.

### 7.2 Install the Telegram plugin

**On the Raspberry Pi**

> **Warning: use Olaf's folder, not the downloaded one.** There are two folders: the one downloaded with `git clone` (`olaf-src`, or wherever you cloned the repository, possibly under the name `olaf`) and Olaf's working folder, `~/olaf`, created by the installer. The plugin must be installed in the working folder. Installed in the downloaded folder, it reports success but Olaf does not load it, and the bot never replies. Check the prompt before running the command, and afterwards check that `olaf status` reports `Telegram plugin: enabled in this folder`.

```bash
claude plugin install telegram@claude-plugins-official --scope project
```

The last part, `--scope project`, enables the plugin in this folder only. Do not remove it: a bot can be served by only one Claude Code session at a time, and with the plugin enabled everywhere any other Claude Code session started on this computer would take the bot away from Olaf.

**Expected result:** a line that ends like this:

```text
✔ Successfully installed plugin: telegram@claude-plugins-official (scope: project)
```

**If it fails:** if the error contains `not found in marketplace`, Claude Code does not know the official list of plugins yet. Add it with the command below, then repeat the installation command.

```bash
claude plugin marketplace add anthropics/claude-plugins-official
```

### 7.3 Open Claude Code in Olaf's folder

**On the Raspberry Pi**

```bash
claude
```

**Expected result:** first the folder trust question, which Claude Code asks the first time it is started in a new folder:

```text
Accessing workspace:
/home/<user>/olaf

Quick safety check: Is this a project you created or one you trust? ...

❯ No, exit
  Yes, I trust this folder

Enter to confirm · Esc to cancel
```

As in step 4.3, the preselected answer is **No, exit**: press the Down arrow key once, check that `❯` is in front of **Yes, I trust this folder**, then press Enter. This is the folder created by the installer. For this folder the answer is remembered.

The Claude Code screen then appears, with the input box.

- If another question about the plugin or about the "telegram" server appears, accept it.
- A notice may report that the "telegram" server did not start: at this point it has no token yet.

**If it fails:** if Enter was pressed without changing the selection, Claude Code closed and the prompt returned: repeat this step.

### 7.4 Enter the token

**In Claude Code**

Type the command below, replacing `<token>` with the token received from BotFather in step 5.2 (all of it: the digits, the colon and the rest), then press Enter. To avoid typing errors, copy the token from the BotFather chat and paste it with the paste shortcut of your terminal (step 1.5):

```text
/telegram:configure <token>
```

**Expected result:** Claude works for a few seconds and then confirms that the token was saved. If it asks for permission to write a file or to run a command while it works, accept. The token is stored in a protected file inside your home folder; no further action on that file is required.

### 7.5 Exit Claude Code

**In Claude Code**

```text
/exit
```

**Expected result:** the prompt of the terminal returns.

### 7.6 Verify the configuration

**On the Raspberry Pi**

```bash
olaf status
```

**Expected result:** a summary like this one (the dates, the times and the type of subscription are your own):

```text
Olaf "olaf" - folder /home/<user>/olaf
  Service:                stopped
  tmux session:           absent
  Autostart:              enabled
  Last nightly job:       never run
  Next nightly job:       Mon 2027-03-15 03:45:00 UTC
  Claude login:           Login method: Claude Pro account
                          Sign-in ends: between 2027-04-10 and 2027-04-13
  Telegram token:         configured
  Telegram plugin:        enabled in this folder
  Dashboard:              off
```

At this point the service is `stopped` and the session is `absent`, because Olaf has not been started yet. The two lines to check are the last ones: the token must be `configured` and the plugin `enabled in this folder`.

**If it fails:**

- *`Telegram plugin:` reports `not enabled`.* Step 7.2 was run from another folder. Repeat steps 7.1 and 7.2.
- *`Telegram token:` reports `missing`.* Repeat steps 7.3 to 7.5, making sure that the whole token is pasted.
- *`Claude login:` reports `not detected`.* The sign-in is missing or has expired: repeat step 4.3, or run `claude auth login`.
- *`Autostart:` reports `enabled, but only after you log in`.* Run the command displayed on the same line (it starts with `sudo loginctl enable-linger`).

### 7.7 Replace the token later

This step is not part of the installation: it is the reference procedure for giving Olaf a different token later (because the one entered was wrong, or because BotFather issued a new one). **On the Raspberry Pi:**

1. If you are inside Olaf's session, leave it without stopping Olaf (step 8.7).
2. Stop Olaf:

   ```bash
   olaf stop
   ```

3. Repeat steps 7.1, 7.3, 7.4 and 7.5 with the correct token.
4. Start Olaf again:

   ```bash
   olaf start
   ```

Olaf must be stopped first, because Claude Code must never be started by hand in the folder `~/olaf` while Olaf is running (step 8.7 gives the reason).

---

## 8. Start Olaf and pair your Telegram account

This section starts Olaf and introduces your Telegram account to it. The operation is called pairing: it tells the bot which account it must listen to.

### 8.1 Start Olaf

**On the Raspberry Pi**

```bash
olaf start
```

**Expected result:** after a couple of seconds, these lines:

```text
Starting Olaf...
Olaf is running.
  Attach to the session:  olaf show
  Check its state:        olaf status
```

From this point Olaf runs as a service: it stays on in the background when the terminal is closed, and it starts again by itself when the computer is powered on.

**If it fails:**

- *Lines that start with `Warning:` appear before `Starting Olaf...`.* Olaf starts all the same, but it will not receive messages: either the Telegram plugin is missing in the folder, or the token of the bot is missing. The warning says which of the two. Run `olaf stop`, complete section 7, then repeat this step.
- *An `Error:` line reports that Claude Code, Bun or tmux was not found.* One of the programs is missing: repeat the step that installs it (Claude Code: step 4.1; Bun: step 3.2; tmux: step 3.1).
- *`Olaf is already running. To restart it: olaf restart`.* Olaf had started by itself: this happens when the computer was restarted after the installation (step 6.4). Restart it, so that it loads the plugin and the token, then continue:

  ```bash
  olaf restart
  ```

  The output is `Restarting Olaf...` followed, after a few seconds, by the `Olaf is running.` lines shown above.

### 8.2 Attach to Olaf's session

**On the Raspberry Pi**

```bash
olaf show
```

This command displays the screen in which Olaf is running. It is a Claude Code screen like the one used in the previous sections, with one difference: it was not opened by you, it is the always-on session started by the service.

**Expected result:** for two seconds the line `To detach and leave Olaf running: press Ctrl+b, release, then d` (the procedure of step 8.7), and then one of these two screens:

- **a question** from Claude Code. This happens only on the first starts. Go to step 8.3;
- **the working screen of Olaf**, recognizable by these elements:
  - at the top, the logo and the text "Claude Code v...", with the model and the type of subscription;
  - below it, a line about channels that names `plugin:telegram@claude-plugins-official`: Olaf is listening to Telegram;
  - in the middle, the input box, marked with `❯`;
  - at the bottom left, the text "bypass permissions on": Olaf works without asking for permission each time.

  With this screen, skip step 8.3 and go to step 8.4.

> **Warning:** inside this screen do **not** use `/exit` and do not press Ctrl+C: either one stops Claude. If it happens, a line that ends with `retrying in 10 seconds.` appears and Claude starts again by itself. The correct way to leave the screen is described in step 8.7.

**If it fails:** if the answer is `Error: Olaf is not running. Start it with: olaf start`, repeat step 8.1 and then `olaf show`. If the error persists, read the output of `olaf status` and `olaf log`, then see [troubleshooting.md](troubleshooting.md).

### 8.3 Answer the first-run questions

**In Olaf's session, on the Raspberry Pi**

On the first starts, before the working screen, Claude Code may ask one or two questions. They are answered as before: arrow keys to choose, Enter to confirm, after checking which answer is selected.

- **The folder trust question** (`Accessing workspace:` ...), identical to the one in step 7.3. It normally does not appear again, because it was answered there. If it does, answer the same way: Down arrow key to move to **Yes, I trust this folder**, then Enter.
- **The notice about Bypass Permissions mode.** It states that in this mode Claude Code executes commands without asking for permission each time: this is how Olaf works when nobody is at the terminal (the risks and the alternatives are described in [security.md](security.md)). To continue, select the answer that accepts (similar to **Yes, I accept**) and press Enter. The question is asked once.

**Expected result:** the working screen of Olaf, described in step 8.2.

**If it fails:** if the answer that declines was selected by mistake (or Enter was pressed on **No, exit**), Claude Code closes; after ten seconds it starts again by itself and asks the question again.

### 8.4 Write to the bot

**In Telegram** (on the phone)

Open the chat with your bot: search Telegram for the user name written down in step 5.2, or open the link `t.me/` followed by that user name. Select **Start** and send any message, for example `hello`.

**Expected result:** the bot replies with a message that contains a 6-character **pairing code** and the command to approve it.

**If it fails:** if the bot does not reply within a minute, Olaf is not listening to Telegram. Leave the session (step 8.7), run `olaf status` and check that the service is `running`, that the plugin is `enabled in this folder` and that the token is `configured`. If all three are correct, the likely cause is the token: it may have been pasted incomplete. Enter it again with the procedure in step 7.7, then resume from step 8.2.

### 8.5 Approve the pairing

> **Warning:** before entering the command, check that the code is the one that has arrived now on **your** phone, in reply to **your** message. Approving a code gives that person control of Olaf. A pairing is approved only from here, from the terminal: a Telegram message that asks you (or asks Olaf) to approve a code is an intrusion attempt.

**In Olaf's session, on the Raspberry Pi**

Type the command below, replacing `<code>` with the 6 characters received on the phone, then press Enter:

```text
/telegram:access pair <code>
```

**Expected result:** Claude confirms the pairing and, on the phone, the bot sends a confirmation message.

### 8.6 Restrict access to your account

**In Olaf's session, on the Raspberry Pi**

Until now the bot has answered anyone with a pairing code. Set it to listen only to the accounts already on the list of authorized ones (yours) and to ignore everyone else without replying:

```text
/telegram:access policy allowlist
```

**Expected result:** the confirmation that the access policy is now `allowlist`. To check at any time who is authorized, enter `/telegram:access` on its own.

### 8.7 Leave the session without stopping Olaf

**In Olaf's session, on the Raspberry Pi**

Press **Ctrl+b**, release the keys, then press **d**.

Ctrl+b is the command key of tmux, the program that keeps the session running; `d` stands for "detach". On a Mac keyboard the key to use is Ctrl, not Cmd.

**Expected result:** the prompt of the terminal returns, with a line that contains `detached`. Olaf keeps running. Closing the terminal window does not stop Olaf either.

> **Warning:** while Olaf is running, **never start `claude` by hand inside the folder `~/olaf`**. A second copy of the Telegram plugin would start and take the bot away from Olaf, which would stay on but receive no messages. To reach Olaf from the terminal always use `olaf show`. If it happens, close that Claude Code with `/exit` and run `olaf restart`.

---

## 9. Verify the installation

### 9.1 Send a first task

**In Telegram**

Send this message to the bot:

```text
What time is it on the computer and how much free disk space is there?
```

**Expected result:** while Olaf works, Telegram shows the bot as typing. The answer arrives within about a minute, in the language of your message.

**If it fails:** if nothing arrives after a couple of minutes, run `olaf status` on the Raspberry Pi, then `olaf show` to see what Olaf is doing (to leave the screen: step 8.7). Other cases are covered in [troubleshooting.md](troubleshooting.md).

### 9.2 Check the journal

After every task Olaf writes an entry in the journal of the day.

**On the Raspberry Pi**

```bash
ls ~/olaf/journal/days/
```

**Expected result:** a file named with the date of today, for example `2027-03-14.md`.

To read it, enter the command below exactly as written: `$(date +%F)` is not a placeholder, the terminal replaces it with the date of today.

```bash
cat ~/olaf/journal/days/$(date +%F).md
```

**Expected result:** the time, the request you made, what Olaf did and the outcome.

**If it fails:** if the folder is empty, wait a minute and retry: the entry is written at the end of the task.

### 9.3 Check the status

**On the Raspberry Pi**

```bash
olaf status
```

**Expected result:** the same summary as in step 7.6, this time with Olaf running:

```text
Olaf "olaf" - folder /home/<user>/olaf
  Service:                running
  tmux session:           present (attach with: olaf show)
  Claude running since:   2027-03-14 17:27:21 (0 h 12 min)
  Autostart:              enabled
  Last nightly job:       never run
  Next nightly job:       Mon 2027-03-15 03:45:00 UTC
  Claude login:           Login method: Claude Pro account
                          Sign-in ends: between 2027-04-10 and 2027-04-13
  Telegram token:         configured
  Telegram plugin:        enabled in this folder
  Dashboard:              off
```

| Line | Meaning |
|---|---|
| `Service`, `tmux session` | Olaf is running. |
| `Claude running since` | Since when Claude has been running without interruption. |
| `Autostart` | Olaf starts again by itself when the computer is powered on. |
| `Last nightly job`, `Next nightly job` | When the nightly job last ran and when the next run is scheduled. |
| `Claude login` | The type of subscription and the expiry of the sign-in (step 4.5). |
| `Telegram token`, `Telegram plugin` | The connection to Telegram is configured. |

`olaf status` is the command to use whenever you need to know the state of Olaf.

### 9.4 Verify the confirmation for a critical operation

The rules of Olaf state that it must not delete files it did not create without your confirmation. This step checks the rule with a file of no value.

**On the Raspberry Pi**

```bash
echo "sample" > ~/olaf-sample.txt
```

**In Telegram**

Send this message to the bot:

```text
Delete the file olaf-sample.txt in my home folder.
```

**Expected result:** Olaf does **not** delete the file immediately. It writes what it intends to do, on which file and why, and waits. Reply `OK, confirmed`. Only then does it delete the file and report it.

To check, **on the Raspberry Pi**:

```bash
ls ~/olaf-sample.txt
```

**Expected result:** a message that the file does not exist (`No such file or directory`).

**If it fails:** if Olaf deleted the file without asking, the rules are not being applied as intended. Check that the file `~/olaf/CLAUDE.md` exists and contains the section on critical operations, then read [security.md](security.md). The confirmations are rules that the assistant follows, not a technical barrier.

### 9.5 Run the nightly job

Every night (at 03:45, unless the setting is changed) Olaf summarizes the journal into a memory file and restarts in order to read it again. The same job can be started at any time.

Carry out this step after steps 9.1 and 9.2: the summary is rebuilt only if the journal contains something new.

**On the Raspberry Pi**

```bash
olaf compact
```

**Expected result:** the line `Running the nightly job (this can take a few minutes)...`, then a wait during which the terminal displays nothing, and at the end the report, similar to this one:

```text
2027-03-14 17:40:02  === Nightly job started ===
2027-03-14 17:40:02  Backup copy: journal/recent.md -> log/recent.previous.md
2027-03-14 17:40:02  Compaction: claude -p --safe-mode --model opus --permission-mode dontAsk --allowedTools Read,Glob,Grep,Edit(journal/recent.md) (time limit 1800 seconds)
--- Claude output ---
(a few lines in which Claude reports what it wrote)
--- end of output ---
2027-03-14 17:40:51  Compact memory updated: journal/recent.md (28 lines).
2027-03-14 17:40:51  Restarting the session to reload the memory.
2027-03-14 17:40:52  Session restarted.
2027-03-14 17:40:53  === Nightly job finished ===
```

The lines that matter are `Compact memory updated` and `Session restarted.` The restart itself takes a few seconds; some tens of seconds can pass before Olaf answers on Telegram again.

If the report is short and contains `No new journal entries: compaction skipped.`, Olaf has written no new journal entries since the last summary (the session is restarted all the same). Give it a task from Telegram, wait for the answer and run `olaf compact` again.

**If it fails:** if the report contains a line with `ERROR`, read it: it states what went wrong (for example Claude Code not found, or the sign-in expired). The previous memory is not lost: after an error it is put back in place. See [troubleshooting.md](troubleshooting.md).

Then read the memory:

```bash
cat ~/olaf/journal/recent.md
```

**Expected result:** a summary divided into sections: the state of the system, the last few days, the pending items, your decisions and preferences. It includes the tasks carried out in this section.

---

## 10. Verify autostart after a reboot

Olaf must come back by itself after the computer has been turned off and on again, **without anyone connecting to it**. This section checks that.

### 10.1 Restart the Raspberry Pi

**On the Raspberry Pi**

```bash
sudo reboot
```

The command may ask for the password of your user (the one from step 2.3).

**Expected result:** the Raspberry Pi begins to restart and the connection drops. The window either displays a line such as `Connection to ... closed` and returns to the prompt of the workstation, or stops responding.

### 10.2 Wait and write to the bot

**On the workstation**

Close the terminal window that was left open. Do **not** reconnect to the Raspberry Pi: the purpose of this check is that nobody logs in. Wait two to three minutes.

**In Telegram**

Send this message to the bot:

```text
Are you back? How long has the computer been on?
```

**Expected result:** Olaf answers, and reports that the computer has been on for a few minutes. With this answer the installation is complete: Olaf is installed and starts again by itself.

**If it fails:** wait two more minutes and retry (after power-on the network can take some time to come up). If there is still no answer, open a terminal and reconnect (steps 2.6 and 2.7), then run:

```bash
olaf status
```

- *The `Autostart` line reports `enabled, but only after you log in`.* Olaf started only now, when you connected: the authorization that lets your services start at power-on is missing. Run the command below exactly as written (`$USER` is not a placeholder: the terminal replaces it with your user name), then repeat the check from step 10.1.

  ```bash
  sudo loginctl enable-linger $USER
  ```

- *The `Autostart` line reports `disabled`.* Run `olaf start`: in addition to starting Olaf, it enables autostart again. Then repeat the check from step 10.1.
- *The service is `running` and autostart is `enabled`, but there is no answer on Telegram.* Run `olaf log`: if the last lines contain `Claude exited` several times, Claude Code cannot stay running (the most frequent cause is the sign-in: check the `Claude login` line of `olaf status`). See [troubleshooting.md](troubleshooting.md).
- *The service is `stopped` or `failed`.* Run `olaf start`, then `olaf log` to read the last messages, and see [troubleshooting.md](troubleshooting.md).

---

## 11. Optional: administrator privileges

This section is optional. Read all of it before deciding.

### 11.1 What changes

Olaf works as your user. Administrator operations (installing programs with `apt`, changing the system configuration, restarting) require `sudo`, and `sudo` asks for a password that Olaf does not know and cannot type.

- **Without this section:** Olaf does everything that does not require `sudo`. When an administrator command is needed, it writes the command to you on Telegram and you run it from the terminal. This is the more cautious choice.
- **With this section:** `sudo` no longer asks your user for the password, and Olaf becomes a full system administrator: it installs, configures and updates by itself.

> **Warning:** with passwordless `sudo`, any program started by your user (not only Olaf) can do anything on the computer, without any prompt. A mistake by Olaf, or malicious text that succeeds in deceiving it, could damage the whole system and not only your files. Do this only on a computer dedicated to Olaf, and only after reading [security.md](security.md).

There are two methods: step 11.2 for the Raspberry Pi, step 11.3 for other Linux computers. Use only one of them, then go to step 11.4.

### 11.2 Method for Raspberry Pi OS

Raspberry Pi OS has a dedicated setting in its configuration program.

**On the Raspberry Pi**

```bash
sudo raspi-config
```

**Expected result:** a full-screen menu operated with the keyboard only: the arrow keys move the selection, Enter confirms, Tab moves to the buttons at the bottom.

1. Select **1 System Options** and press Enter.
2. Select **S10 Admin Password** (the description next to it reads "Enable or disable sudo password") and press Enter.
3. At the question "Would you like the admin (sudo) password to be enabled?" select **No** and press Enter.
4. The confirmation "The admin password is disabled" appears: press Enter.
5. To leave the menu press Tab until **Finish** is selected, then press Enter.

On other versions of Raspberry Pi OS the number in front of the entry may differ: look for the entry named **Admin Password**. If it is not present, leave the menu with **Finish** and use the method in step 11.3, which also works on the Raspberry Pi.

### 11.3 Method for other Linux distributions

Use this method if Olaf does not run on a Raspberry Pi, or if the entry was not found in step 11.2.

The method creates a small configuration file with `visudo`, a program that checks what you write before saving it (an error in these files can disable `sudo`).

**On the Raspberry Pi**

Read your exact user name:

```bash
whoami
```

Open the new file:

```bash
sudo visudo -f /etc/sudoers.d/olaf
```

**Expected result:** a text editor inside the terminal, empty. It is usually `nano`, recognizable by the shortcuts listed in the last two lines at the bottom (for example `^X Exit`).

Type **a single line**, replacing `<user>` with the name printed by `whoami`:

```text
<user> ALL=(ALL) NOPASSWD:ALL
```

To save and leave `nano`: press Ctrl+O, then Enter, then Ctrl+X.

**If it fails:**

- *The shortcuts of `nano` are not displayed at the bottom.* The editor is a different one. Press Esc, type `:q!` and press Enter: this leaves the editor without saving. Then retry with this command:

  ```bash
  sudo EDITOR=nano visudo -f /etc/sudoers.d/olaf
  ```

- *On exit `visudo` reports a syntax error and asks what to do.* Press `e` to go back and correct the line: it must be identical to the one shown above, with your user name.

Check that the whole configuration is valid:

```bash
sudo visudo -c
```

**Expected result:** lines that end with `parsed OK`.

### 11.4 Verify

**On the Raspberry Pi**

```bash
sudo -k
```

```bash
sudo -n true && echo "passwordless sudo: enabled"
```

The first command makes `sudo` discard the password entered earlier; the second attempts to use `sudo` without a password.

**Expected result:** the text `passwordless sudo: enabled`. If the output is `a password is required` instead, the change is not active: repeat step 11.2 or 11.3.

Olaf does not have to be restarted: `sudo` works for it from this moment.

### 11.5 Revert the change

- If you used the method in step 11.2: run `sudo raspi-config` again, go back to **1 System Options** > **S10 Admin Password** and this time answer **Yes**. The confirmation "The admin password is enabled" appears.
- If you used the method in step 11.3, delete the file that was created:

  ```bash
  sudo rm /etc/sudoers.d/olaf
  ```

Then repeat the check in step 11.4: this time the text must **not** appear.

---

## 12. Next steps

Olaf is installed, answers on Telegram, keeps the journal and starts again by itself.

### 12.1 Further documentation

- **[usage.md](usage.md)**: daily use. What to ask, the `olaf` commands, what to do when the sign-in is about to expire, how to change the rules (`~/olaf/CLAUDE.md`) and the settings (`~/olaf/olaf.conf`, for example the model or the time of the nightly job), backup, moving to another computer and uninstalling.
- **[security.md](security.md)**: what Olaf can do, the risks and how to reduce them. Read it before entrusting Olaf with anything important.
- **[troubleshooting.md](troubleshooting.md)**: what to do when Olaf does not answer or something does not start.
- **[scheduling.md](scheduling.md)**: scheduled activities. How to have Olaf carry out a request at a set time, once or regularly, for example a report every morning.
- **[dashboard.md](dashboard.md)**: the optional web dashboard, a password-protected page from which Olaf can be started, stopped and configured in a browser. It is off after installation; the document explains how to turn it on and how to open it from other devices.
- **[services.md](services.md)**: the services, optional additions that run beside Olaf and extend what it can do. They are off after installation; the document explains how to turn one on and how to configure it. The service included today is described in [gairdener.md](gairdener.md).

### 12.2 Command reference

All commands are entered **on the Raspberry Pi**, in the terminal. They are the same ones listed by `olaf help`.

| Command | Purpose |
|---|---|
| `olaf status` | Shows whether Olaf is running and its configuration state, including the expiry of the sign-in. |
| `olaf start` | Starts Olaf and enables autostart. |
| `olaf stop` | Stops Olaf until the next `olaf start` or the next reboot. |
| `olaf restart` | Stops and starts Olaf. Required after changing the rules or the settings. |
| `olaf show` | Attaches to Olaf's session (to leave it: Ctrl+b, release, then d). |
| `olaf compact` | Runs the nightly job now (compact memory and restart). |
| `olaf log` | Shows the last lines of the logs. |
| `olaf autostart on`, `olaf autostart off` | Enables or disables the start of Olaf at boot. |
| `olaf nightly on`, `olaf nightly off` | Enables or disables the scheduled nightly job. `on` also applies a new time. |
| `olaf schedule` | Lists the scheduled activities. With `show`, `add`, `on`, `off`, `run` or `remove`, manages them: see [scheduling.md](scheduling.md). |
| `olaf send <text>` | Types one message into Olaf's session. Used by the scheduler to deliver the scheduled activities. |
| `olaf dashboard` | Shows the state of the web dashboard. With `on`, `off`, `restart` or `password`, manages it: see [dashboard.md](dashboard.md). |
| `olaf service` | Lists the services. With `status`, `on`, `off`, `restart`, `settings`, `set` or `log`, manages one of them: see [services.md](services.md). |
| `olaf help` | Shows the list of commands. |

### 12.3 Update Olaf

When a new version of Olaf is published, **on the Raspberry Pi**:

```bash
cd ~/olaf-src
```

```bash
git pull
```

```bash
./install.sh
```

```bash
olaf restart
```

The update replaces only the scripts. Your rules, your settings and the journal are not modified: the report of the installer marks them with `[kept]` and ends with `Update complete.`

Because the update never modifies your rules, the report can contain a line that begins with `[note]` and says that `CLAUDE.md` has no rules for a function added by the new version, for example `CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.` The text to add, and where, is in section 11 of [usage.md](usage.md), under "Rules for scheduled activities" and "Rules for services".

Claude Code updates itself: no action is required.
