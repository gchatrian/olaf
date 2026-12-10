# Installing Olaf on macOS

This guide installs Olaf on a Mac that stays on. It starts from a Mac with a working user account and ends with an assistant that answers your messages on Telegram, starts again every time your user logs in to the Mac (by itself after a restart, if automatic login is enabled in step 2.3), keeps a journal of its work and renews its compact memory every night. The procedure takes about one hour.

The guide assumes no previous experience with a terminal, Claude Code or Telegram bots. Every action is written out, in order.

- For a Raspberry Pi or another Linux computer, or for a Windows PC, use [install-linux.md](install-linux.md) or [install-windows.md](install-windows.md).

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

- A Mac with **macOS 13 or later** and at least 4 GB of RAM, the minimum that Claude Code requires. Step 2.2 checks the macOS version.
- Preferably a desktop Mac, for example a Mac mini, that can stay on. A laptop is suitable only if it stays connected to its power adapter with the lid open: closing the lid puts the Mac to sleep and stops Olaf.
- An **administrator** user account on the Mac, and its password. The account created when the Mac was first set up is an administrator.
- A display, a keyboard and a mouse (or the built-in ones): the installation is carried out at the Mac.
- A network connection for the Mac: Wi-Fi or, preferably for a machine that is always on, a network cable to the router.
- Somewhere to write down two values: the option chosen in step 2.3 and the user name of the bot created in step 5.2.

### 1.2 Accounts

- A Claude subscription, **Pro or higher**. The free plan does not include Claude Code.
- A Telegram account (created from the Telegram app with your phone number) and the Telegram app installed on your phone.

### 1.3 Time

About one hour, most of it spent waiting for downloads and installations to finish. The work can be split over several days (see step 1.6).

### 1.4 Before you start

> **Warning:** Olaf is not a chat service. It is a program that executes real commands on the computer and, in the default configuration, does so without asking for permission each time. The confirmations for critical operations depend on the rules written in `CLAUDE.md`: they are instructions that the assistant follows, not a technical barrier. Give Olaf a dedicated computer (for example a Mac mini that is not used for anything else) and keep no data on it that you cannot afford to lose. Read [security.md](security.md) before relying on it.

- **The installation is carried out at the Mac itself**, in the Terminal application, logged in to the desktop with your user account, not from another computer over a remote connection. There are two reasons: Claude Code stores the sign-in in the Keychain (the password store of macOS), which can be locked in a remote session, and Olaf's services can be registered and started only inside the graphical session of your user.
- **Remote operation after the installation.** If Remote Login is enabled on the Mac (**System Settings > General > Sharing > Remote Login**; the information panel of that setting displays the `ssh` command to use), a terminal on another computer can connect to the Mac and run the commands that only read the state of Olaf: `olaf status`, `olaf log` and `olaf show`. Over SSH the `Claude login` line of `olaf status` can report `not detected`, because the Keychain may be locked there. Run every other command of this guide, including `olaf start`, `olaf stop` and `olaf restart`, in Terminal on the Mac.
- The connection to Telegram uses a Claude Code feature called "channels", which is a research preview. Some commands in this guide may change in future releases.
- If your Claude account belongs to an organization (Team or Enterprise plan), an administrator of the organization must enable this feature. A personal subscription requires no action.

### 1.5 Conventions used in this guide

The guide is divided into numbered sections, and each section into numbered steps (2.1, 2.2 and so on). Follow the steps in order.

**Where each step is carried out.** Each step states where you act:

| Label | Meaning |
|---|---|
| **In Terminal** | In the Terminal application of the Mac on which Olaf is installed (step 2.1). |
| **In System Settings**, **In the browser**, **On the Mac** | In another application of the Mac, named in the label, or on the Mac itself when nothing is typed. |
| **In Claude Code** | In the input box of Claude Code, which runs in the Terminal window. |
| **In Telegram** | In the Telegram app, on the phone or on the Mac. |

**Terminal, command, prompt.** A terminal is a window in which you type commands instead of clicking. On a Mac the application is named **Terminal**. A command is a line of text: type it, press Enter, and the computer executes it. When the terminal is ready for a command it displays the prompt, a line that ends with `%`, for example `<user>@<computer-name> ~ %`.

**Keys.** Enter is the key labeled Return on Mac keyboards. Ctrl is the Control key and Cmd is the Command key: they are two different keys, and in Terminal they do different things. Where this guide writes Ctrl, it means the Control key, not Cmd.

**Code blocks.** The gray blocks in this guide contain either a command to enter or text to compare with the screen.

- A block that follows an instruction ("run", "enter", "send") is a command. Copy it in full, paste it and press Enter. Enter one command at a time and wait for the prompt to return before entering the next one.
- A block that follows the words "Expected result" shows what appears on the screen. Do not enter it.

**Copy and paste in Terminal.** The shortcuts are the same as in other Mac applications: Cmd+C copies (after selecting the text with the mouse) and Cmd+V pastes.

> **Warning:** in a terminal, Ctrl+C does not copy: it interrupts the program that is running. A command interrupted this way stops and must be run again.

**Placeholders.** Text in angle brackets, such as `<user>`, `<token>` or `<code>`, is a placeholder: replace it, brackets included, with your own value. Each step says which value. Enter everything else exactly as written, including expressions such as `$HOME` and `$(date +%F)`: these are not placeholders, the terminal expands them by itself.

**The home folder and `~`.** Every user of the computer has a home folder for personal files (`/Users/<user>` on a Mac). In commands it is abbreviated to `~` (tilde): `~/olaf` is the folder `olaf` inside your home folder. The commands of this guide are copied, so the tilde does not normally have to be typed; on keyboard layouts without a tilde key it is produced with an Option key combination that depends on the layout.

**Two kinds of commands.** Most commands are entered in Terminal, at the prompt. Commands that begin with a slash followed directly by a word, such as `/exit`, are Claude Code commands: they are entered inside the Claude Code screen. Each step says which of the two applies. A slash that begins a path, as in the command of step 3.1 that starts with `/bin/bash`, does not mark a Claude Code command: that command is entered in Terminal like the others.

**Passwords.** When a terminal asks for a password, nothing is displayed while you type, not even asterisks. Type the password and press Enter.

**After each step.** "Expected result" describes how to tell that the step succeeded. "If it fails" lists the likely causes and their fixes. For anything not covered there, see [troubleshooting.md](troubleshooting.md).

### 1.6 Interrupting and resuming

The procedure can be interrupted at the end of any step: the Mac can stay on and nothing is lost. Note the step you reached. To resume, open Terminal (step 2.1) and continue from the first step not yet completed.

- Terminal starts in your home folder every time it is opened. If the step to resume must be run inside a specific folder, first repeat the `cd` step that precedes it (step 6.3 before step 6.4; step 7.2 before steps 7.3 and 7.4).
- If you resume in section 7 after the Mac has been restarted, or after logging out and in again, carry out step 7.1 first: from the moment of the installation, Olaf starts at every login.

---

## 2. Prepare the computer

Olaf answers only while the Mac is on, awake and logged in to your user account. This section opens Terminal, checks the macOS version and configures two things: what happens when the Mac restarts, and what happens when it is left idle.

### 2.1 Open Terminal

**On the Mac**

Press Cmd+Space: a search field appears. Type `Terminal` and press Enter.

Alternatively, open the Finder, open the **Applications** folder, then the **Utilities** folder, and double-click **Terminal**.

**Expected result:** a window with text and a cursor. The last line is the prompt, similar to `<user>@<computer-name> ~ %`.

To check copy and paste (step 1.5), copy this command, paste it into Terminal and press Enter:

```bash
echo "hello"
```

**Expected result:** Terminal prints `hello` and displays the prompt again.

**Reopening Terminal.** Several steps of this guide contain the instruction "reopen Terminal (step 2.1)". This is the procedure: press Cmd+Q to quit Terminal (confirm if a confirmation is requested), then open it again as described above. A Terminal window opened after a program has been installed finds that program; a window that was already open may not.

### 2.2 Check the macOS version

**In Terminal**

```bash
sw_vers -productVersion
```

**Expected result:** a version number, for example `15.1`. The part before the first dot must be **13 or higher**.

**If it fails:** if the number is lower than 13, this version of macOS is too old for Claude Code. Update macOS from the Apple menu: **System Settings > General > Software Update** (on older versions of macOS, **System Preferences > Software Update**). Then repeat the check. If macOS 13 or a later version is not offered, the Mac cannot host Olaf.

### 2.3 Choose between automatic login and FileVault

Read the whole step before changing anything: it requires a decision.

**Why it matters.** On a Mac, Olaf starts when **your user logs in** (when the desktop appears), not when the Mac is powered on. If the Mac restarts while nobody is present, for example after a power failure or an update, it stops at the login window: until someone logs in, Olaf is not running. With automatic login, the Mac logs in to your user account at startup without asking for the password, and Olaf starts.

**The trade-off.** Automatic login cannot be combined with FileVault, the macOS feature that encrypts the disk (with FileVault on, the content of a stolen Mac cannot be read without the password). While FileVault is on, macOS does not allow automatic login to be enabled.

Check whether FileVault is on:

**In Terminal**

```bash
fdesetup status
```

**Expected result:** `FileVault is On.` or `FileVault is Off.`

Choose one of the two options and write down which:

| Option | After a restart of the Mac | Data protection |
|---|---|---|
| **A: FileVault on**, no automatic login | The Mac stops at the login window. Olaf starts only after someone at the Mac has entered the password. | The disk stays encrypted. |
| **B: automatic login**, FileVault off | The Mac logs in to your user account by itself and Olaf starts without intervention. | Anyone with physical access to the Mac can power it on and use it without a password, and the disk is not encrypted. |

The right option depends on where the Mac is located, on what it contains and on whether a manual login after each restart is acceptable (a Mac that is always on restarts rarely). Option A is the more cautious one: the rest of this guide works identically, and the only difference is that someone must log in after each restart. The choice can be changed at any time by returning to this step.

With option A, this step is complete: go to step 2.4.

With option B, if `fdesetup status` answered `FileVault is On.`, turn FileVault off first: see the first item under "If it fails" below. Then, or if FileVault was already off:

**In System Settings**

1. Open the Apple menu (the Apple logo in the top-left corner of the screen) and select **System Settings...**.
2. In the sidebar, select **Users & Groups**.
3. On that page, find the pop-up menu **Automatically log in as**.
4. Select your user (the one carrying out this installation) from the menu and enter its password when requested.

**Expected result:** the **Automatically log in as** menu displays the name of your user.

**If it fails:**

- *The menu is dimmed and cannot be opened, or a text next to it says that automatic login is not available.* FileVault is on (`fdesetup status` confirms it). To use automatic login, FileVault must be turned off first: enter `FileVault` in the search field of System Settings, open the FileVault setting (it is located under **Privacy & Security**) and turn it off. Turning it off decrypts the whole disk, which can take a long time, and from then on the data is no longer protected by encryption. Do it only if you have decided on option B; when the Mac has finished, repeat this step. Otherwise leave FileVault on and continue with option A.
- *The setting is not present.* Check that you are logged in with an administrator account. If the setting is still not found, continue as for option A: this step can be repeated later.

### 2.4 Prevent sleep and enable restart after a power failure

A Mac that is left idle goes to sleep after some time, and while it sleeps Olaf does not answer. The two commands of this step keep the Mac awake and make it power on again by itself when power returns after a failure.

One program appears in this step for the first time: `sudo`, placed before a command, runs that command with administrator privileges. It asks for the **password of your user** (the one used to log in to the Mac) and does not ask again for a few minutes.

**In Terminal**

Disable automatic sleep:

```bash
sudo pmset -a sleep 0
```

Enable the automatic restart after a power failure:

```bash
sudo pmset -a autorestart 1
```

**Expected result:** the request for the password (the first time only), then the prompt, without other messages.

**If it fails:**

- *After the password, the answer is `Sorry, try again`.* The password was mistyped (nothing is displayed while it is typed). Type it again. After three failed attempts, repeat the command.
- *Your user has no password* (you log in to the Mac without entering one). `sudo` does not work without a password: set one for your user in **System Settings > Users & Groups**, then repeat the command.
- *A message contains the words `is not in the sudoers file`.* Your user is not an administrator of the Mac: the installation must be carried out with an administrator account.
- *The second command answers that the setting is not available on this Mac.* This happens on some models, for example laptops, which have a battery. Continue with the next step.

The display can turn off: Olaf keeps working with the display off.

On a laptop, keep the Mac connected to its power adapter with the lid open. Closing the lid puts the Mac to sleep and stops Olaf.

The same settings are also available in System Settings, in the section about energy (on laptops, about the battery). The names of the options differ between versions of macOS; the two commands above apply to all versions.

### 2.5 Verify the power settings

**In Terminal**

```bash
pmset -g
```

**Expected result:** a list of settings, one per line, with the name on the left and the value on the right. Check two lines:

- the line `sleep`: the number that follows must be `0`. Do not confuse it with `displaysleep` and `disksleep`, which concern the display and the disk and can keep their values;
- the line `autorestart`: the value must be `1`. If this line is not present, the Mac does not have this setting: continue with the next step.

**If it fails:** if `sleep` is not `0`, repeat the first command of step 2.4.

---

## 3. Install the prerequisites

Olaf needs `tmux`, `git`, `curl` and Bun. `curl`, a program that downloads files, is part of macOS. This section installs the others, together with Homebrew, the program used to install tmux.

### 3.1 Install Homebrew

Homebrew is a package manager for macOS: it installs other programs from a command. It is needed to install tmux (step 3.4). While it installs, Homebrew also installs the Command Line Tools of Apple, which include `git`, the program that downloads the files of Olaf.

**In Terminal**

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

This is the official installation command, the same one published on the Homebrew site (<https://brew.sh>). Copy it in full, from the first to the last character.

**Expected result,** in four stages:

1. The request for the password of your user. Type it (nothing is displayed) and press Enter.
2. A list of what will be installed, and a line that asks you to press Enter to continue (it contains the words `Press RETURN`). Press Enter.
3. Many lines of output while it downloads and installs. This can take from a few minutes to a quarter of an hour or more, in particular when the Command Line Tools have to be downloaded. At times the output stops for a while: the installation is still in progress. It is finished when the prompt returns.
4. Near the end, the message `Installation successful!` and, below it, a section titled **Next steps**.

Do not close the window and do not clear the screen: the **Next steps** section is needed in step 3.2.

**If it fails:**

- *After the password, the answer is `Sorry, try again`.* The password was mistyped: type it again. This case, and the case of a user without a password, are described in step 2.4.
- *A message says that administrator rights are needed* (it contains the word `Administrator`). Your user is not an administrator of the Mac: the installation must be carried out with an administrator account.
- *A warning says that the version of macOS is old or not fully supported.* Homebrew supports the most recent versions of macOS first. The warning does not block the installation: continue. Step 3.4 may take longer.
- *The download stops with a network error.* Check the connection and repeat the command.

### 3.2 Add Homebrew to the PATH

Homebrew is installed, but Terminal does not know where to find it yet. The `PATH` is the list of folders in which the terminal looks for programs: if the folder of a program is not in that list, the terminal answers `command not found` although the program is installed. The commands of the **Next steps** section add the folder of Homebrew to the `PATH`.

**In Terminal**

Read the last lines printed by the installer. Under **Next steps** there is a sentence about adding Homebrew to the `PATH`, followed by a few indented lines: those lines are commands, and at least one of them contains `brew shellenv`.

There are usually two or three lines. Run all of them, one at a time, in the order in which they appear, including any very short one. For each line: select it, copy it, paste it at the prompt and press Enter. Leading spaces copied with the line have no effect.

**Expected result:** after each command the prompt returns, without messages.

**If it fails:**

- *The "Next steps" section contains no command about the `PATH`.* It is not required on this Mac: go to step 3.3.
- *The window was closed, or the lines are no longer visible.* Enter the commands by hand. First find the processor type of the Mac:

  ```bash
  uname -m
  ```

  If the answer is `arm64` (a Mac with Apple silicon), run these two commands, one at a time:

  ```bash
  echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
  ```

  ```bash
  eval "$(/opt/homebrew/bin/brew shellenv)"
  ```

  If the answer is `x86_64` (a Mac with an Intel processor), run these two instead:

  ```bash
  echo 'eval "$(/usr/local/bin/brew shellenv)"' >> ~/.zprofile
  ```

  ```bash
  eval "$(/usr/local/bin/brew shellenv)"
  ```

### 3.3 Verify Homebrew

**In Terminal**

```bash
brew --version
```

**Expected result:** a line that starts with `Homebrew`, followed by a version number.

**If it fails:** if the answer is `command not found`, the commands of step 3.2 were not run or did not succeed. Repeat step 3.2 following the case "the lines are no longer visible", then reopen Terminal (step 2.1) and run `brew --version` again.

### 3.4 Install tmux

tmux is a terminal multiplexer: it keeps a program running after the Terminal window is closed. Olaf runs inside tmux.

**In Terminal**

```bash
brew install tmux
```

**Expected result:** a few lines of download and installation (Homebrew also installs the programs that tmux depends on), then the prompt.

### 3.5 Verify tmux and git

**In Terminal**

```bash
tmux -V
```

**Expected result:** a line with the version, for example `tmux 3.5a` (the number may differ).

```bash
git --version
```

**Expected result:** a line that starts with `git version`.

**If it fails:**

- *`tmux -V` answers `command not found`.* Repeat step 3.4 and read its output for an error message. If it is `brew` that is not found, go back to step 3.3.
- *Instead of the version of git, a dialog offers to install the command line developer tools.* The Command Line Tools of Apple are not installed yet: select **Install**, wait for the installation to finish (it can take several minutes) and repeat the command.

### 3.6 Install Bun

Bun is a JavaScript runtime used by the component that connects Claude Code to Telegram. It is never used directly, but it must be installed.

**In Terminal**

```bash
curl -fsSL https://bun.sh/install | bash
```

**Expected result:** the download, then a final message that the installation succeeded.

**If it fails:** if the download stops with a network error, check the connection and repeat the command.

### 3.7 Verify Bun

Reopen Terminal (step 2.1), so that the terminal finds the new program. Then:

**In Terminal**

```bash
bun --version
```

**Expected result:** a version number, for example `1.4.4`.

**If it fails:** if the answer is `command not found`, try the full path:

```bash
~/.bun/bin/bun --version
```

If this works, Bun is installed but its folder is not in the `PATH`. Add it with the command below, reopen Terminal (step 2.1) and run `bun --version` again.

```bash
echo 'export PATH="$HOME/.bun/bin:$PATH"' >> ~/.zshrc
```

---

## 4. Install Claude Code and sign in

### 4.1 Install Claude Code

**In Terminal**

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

This is the official installer: it downloads Claude Code and places it in your home folder.

**Expected result:** a few progress lines and a final message that the installation succeeded. The last lines may include a notice that `~/.local/bin` is not in the `PATH`; step 4.2 covers that case.

### 4.2 Verify Claude Code

**In Terminal**

```bash
claude --version
```

**Expected result:** a line such as `2.1.337 (Claude Code)` (the number may differ).

**If it fails:** if the answer is `command not found`, the folder of Claude Code is not in the `PATH` yet. Add it with this command:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

The command adds a line to `~/.zshrc`, the file that Terminal reads every time it is opened. Then reopen Terminal (step 2.1) and run `claude --version` again.

### 4.3 Sign in

Signing in links Claude Code to your Claude subscription. On a Mac the sign-in is completed in the browser, which Claude Code opens by itself, and is stored in the Keychain.

> **Note:** Claude Code asks its questions by displaying a list of answers. The selected answer is marked with `❯`. Move the selection with the Up and Down arrow keys and confirm with Enter. Check which answer is selected before pressing Enter: the preselected one is not always the one required.

**In Terminal**

```bash
claude
```

**Expected result:** the Claude Code screen, which on the first start asks a few setup questions.

1. At the initial setup questions (for example about the color theme), press Enter to accept the proposed choice.
2. When asked how to sign in, select the option for a **Claude account** (the account that holds the subscription). An option for the Anthropic Console, that is for API usage billed separately, is also listed: it is not the one required.
3. The browser of the Mac opens on a Claude page. Do not close the Terminal window and do not press Ctrl+C: it must stay in this state until the sign-in is completed in the browser. In the browser, sign in with your Claude account and authorize the access.
4. Return to the Terminal window: a message confirms the sign-in. If Claude Code asks you to press Enter to continue, do so.

**The folder trust question.** Before or after the sign-in, depending on the version, Claude Code also asks whether you trust the folder in which it was started. The screen is similar to this:

```text
Accessing workspace:
/Users/<user>

Quick safety check: Is this a project you created or one you trust? ...

❯ No, exit
  Yes, I trust this folder

Enter to confirm · Esc to cancel
```

The preselected answer is **No, exit**. Press the Down arrow key once, so that `❯` is in front of **Yes, I trust this folder**, then press Enter. For the home folder the answer applies to the current run only: if the question appears again later, answer the same way.

**Expected result at the end:** the Claude Code screen, with an input box. Nothing has to be typed in it at this point.

**If it fails:**

- *The browser does not open by itself.* In Terminal, Claude Code displays a long web address that starts with `https://`. Select it with the mouse, from the first to the last character, copy it, paste it into the address bar of the browser and press Enter. Sign in with your Claude account and authorize the access. If the page displays a code, copy all of it (if it contains a `#`, that character is part of the code), return to Terminal, paste it at the point where Claude Code waits for it (a line similar to `Paste code here if prompted`) and press Enter.
- *The copied address does not open, returns an error or is split in two.* The address is long and wraps over several lines in the terminal, so part of it can be lost when it is copied. Enlarge the Terminal window as far as possible (full screen) and select the address again, from the beginning to the end.
- *Enter was pressed at the trust question without changing the selection.* Claude Code closed and the prompt returned. Run `claude` again and press the Down arrow key before Enter.
- *The sign-in does not succeed, or the window was closed before the end.* Start over: if Claude Code is still open press Ctrl+C twice to close it, then run the command below and repeat items 3 and 4. When the sign-in is complete, run `claude`, answer any questions as described above and continue from step 4.4.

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

**In Terminal**

```bash
claude auth status --text
```

**Expected result:** a few lines, including one that starts with `Login method:` (your type of subscription) and one that starts with `Sign-in ends:` followed by two dates.

The sign-in expires. When it does, Olaf stops answering until the sign-in is renewed with `claude auth login`. The dates do not have to be remembered: the command `olaf status`, used later in this guide, displays them. A notice from Claude Code that contains the words "sign-in ends" refers to this expiry; what to do, and when, is described in [usage.md](usage.md).

---

## 5. Create the Telegram bot

A bot is a Telegram contact operated by a program instead of a person. In this section you create one of your own: it is the contact you write to in order to reach Olaf. Bots are created by talking to **BotFather**, the bot that Telegram provides for managing bots.

At the end of this section you have a token: a long sequence of characters that works as the password of the bot.

The token has to be entered in Terminal in step 7.5. Carrying out this section in Telegram on the Mac makes it possible to copy and paste it: download Telegram Desktop from <https://desktop.telegram.org/> and link it to your account by scanning the displayed code with the phone. Alternatively, do everything on the phone and type the token by hand in step 7.5, character by character.

If the Mac is dedicated to Olaf and your Telegram account must not remain on it, log out of the account in Telegram Desktop, or remove the application, once the installation is complete: Olaf does not use it.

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

The token is the whole line: the digits, the colon and everything that follows. It does not have to be written down: it stays in the chat with BotFather, where you retrieve it in step 7.5.

Write down the **user name of the bot**: it is needed in step 8.4.

**If the token is lost or exposed.** To display the token again, send BotFather the command `/token` and select your bot. If someone else may have seen the token, send `/revoke` and select your bot: BotFather issues a new token and the old one stops working. If Olaf was already connected at that point, give it the new token with the procedure in step 7.8.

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

> **Warning:** on a Mac these two folders must stay directly in your home folder, where the commands of this guide place them. Do not move them into Documents, Desktop or Downloads. macOS protects those folders with authorization requests displayed on the screen, and a program that runs in the background, such as Olaf, cannot answer them: it would stay blocked.

### 6.1 Copy the repository URL

**In the browser**

A repository is a collection of files published on GitHub. Open the GitHub page of Olaf in the browser: it is the site on which this guide is published. If the page shows a folder of the repository (for example `docs`), go back to the main page: the one with the list of files and the green **Code** button. Select **Code**, select the **HTTPS** tab and select the copy icon next to the URL.

If you are reading this guide from a copy (a file on a computer or a printout), obtain the address of the page from whoever gave you the guide.

**Expected result:** the copied URL has this form:

```text
https://github.com/<account>/<repository>.git
```

### 6.2 Download the files

**In Terminal**

Type `git clone`, a space, paste the copied URL in place of `<repository-url>`, a space, and then `~/olaf-src`:

```bash
git clone <repository-url> ~/olaf-src
```

**Expected result:** a few lines that start with `Cloning into`, then the prompt.

**If it fails:**

- *git asks for a user name and a password.* Press Ctrl+C to interrupt the command. The URL was not pasted in full: copy it again as described in step 6.1 and repeat this step.
- *`already exists and is not an empty directory`.* The folder is already there from an earlier download: continue with the next step.
- *A dialog offers to install the command line developer tools.* Select **Install**, wait for the installation to finish and repeat the command (the same case as in step 3.5).

### 6.3 Enter the folder

**In Terminal**

```bash
cd ~/olaf-src
```

The command `cd` changes the current folder.

**Expected result:** the prompt changes and shows the name of the folder, for example `<user>@<computer-name> olaf-src %`.

### 6.4 Run the installer

The installer does not ask for the password and does not install other programs. It does the following:

1. checks that Claude Code, Bun and tmux are present;
2. creates the folder `~/olaf` with the rules, the settings and the journal;
3. registers Olaf as a service, that is a program that macOS keeps running in the background and starts every time your user logs in to the Mac. It also schedules the nightly job. It does **not** start Olaf yet;
4. creates the `olaf` command, used to manage Olaf.

The command must be entered **without `sudo`**, in Terminal on the Mac, as the user that is logged in to the desktop. There are two forms: use only one.

**Form A: the assistant is called Olaf.** This is the standard choice.

**In Terminal**

```bash
./install.sh
```

**Form B: the assistant has another name.** Replace `<assistant-name>` with the name you prefer (in quotation marks if it contains spaces).

**In Terminal**

```bash
./install.sh --name <assistant-name>
```

Form B changes only the name with which the assistant refers to itself: the folder and the commands remain `olaf`, as in the rest of this guide.

**Expected result:** a report like this one (with your user name in place of `<user>`; on a Mac with an Intel processor the path of tmux starts with `/usr/local` instead of `/opt/homebrew`):

```text
Installing Olaf (macOS)

Required programs:
  [ok]      claude  /Users/<user>/.local/bin/claude
  [ok]      bun     /Users/<user>/.bun/bin/bun
  [ok]      tmux    /opt/homebrew/bin/tmux

Working folder: /Users/<user>/olaf
  [copied]  script/ (common.sh start.sh service.sh nightly.sh olaf.sh dashboard.sh run-service.sh)
  [copied]  script/scheduler/ (cli.js schedule.js scheduler.js)
  [copied]  script/dashboard/ (server.js public/)
  [copied]  script/services/ (gairdener)
  [copied]  script/templates/ (session.plist nightly.plist dashboard.plist service.plist)
  [created] script/compaction-prompt.md
  [created] olaf.conf
  [created] CLAUDE.md
  [created] journal/recent.md
  [created] schedule/

Autostart and nightly job (every day at 03:45):
  [ok]      LaunchAgents in /Users/<user>/Library/LaunchAgents: local.olaf.plist, local.olaf.nightly.plist
  [ok]      nightly job loaded in launchd
  [note]    Olaf now starts automatically at every login.

Command: olaf  (/Users/<user>/.local/bin/olaf)

Installation complete. Olaf is NOT running yet.

Next steps:
  1. Enable the Telegram plugin in the working folder:
       cd /Users/<user>/olaf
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
| `[note]` | Information, not an error. |

> **Note:** do not carry out the "Next steps" from the report. They are an abbreviated reminder that omits the pairing with your Telegram account and the restriction of access to the bot. Sections 7 and 8 of this guide contain the same steps in full. In `<token>`, the angle brackets are not typed: they mark the place where the token goes.

**The LaunchAgents.** A LaunchAgent is a file that tells `launchd`, the macOS component that manages background programs, what to run for a user and when. The installer creates two of them in `~/Library/LaunchAgents`:

| File | Label | Purpose |
|---|---|---|
| `local.olaf.plist` | `local.olaf` | The always-on session. It is loaded at every login and by `olaf start`. |
| `local.olaf.nightly.plist` | `local.olaf.nightly` | The nightly job, run every day at the scheduled time. |

**Autostart from this moment.** The `[note]` line of the report states a consequence of the first LaunchAgent: from now on Olaf starts **at every login**, also before `olaf start` has been run for the first time. As long as the Mac is not restarted and you do not log out, Olaf is not running, and you start it in step 8.1. If the Mac is restarted, or you log out and in again, before section 8 is complete, Olaf is already running at that point: steps 7.1 and 8.1 describe what to do.

**The background items notification.** During the installation, or later in step 8.1, macOS may display the notification **Background Items Added**, which reports that an item able to run in the background has been added. The item is Olaf: no action is required. The same item is listed in **System Settings > General > Login Items & Extensions** (**Login Items** on earlier versions of macOS), among the items allowed to run in the background, and may be named **bash**: the system program that runs Olaf's scripts. Do not turn it off: with that item disabled, Olaf no longer starts.

**If it fails:**

- *`[missing]` appears next to a program.* The installer stops, names the missing program and prints `No changes were made.` Repeat the step that installs that program (Claude Code: step 4.1; Bun: step 3.6; tmux: step 3.4), then repeat this step. The installer can be run any number of times: it deletes nothing.
- *`Error: launchctl could not load ...`.* Olaf's services can be registered only from the graphical session of your user. Check that the command is entered in Terminal on the Mac, at the Mac, as the user that is logged in to the desktop (not over a remote connection and not after switching to another user), then repeat this step.
- *A `[note]` says that `~/.local/bin` is not in the `PATH`.* Run the command displayed in the note (it starts with `echo 'export PATH=`), then reopen Terminal (step 2.1).
- *`Error: do not run the installer as root or with sudo.`* The command was entered with `sudo` in front: repeat it without.
- *`Permission denied`.* Run `bash install.sh` in place of `./install.sh`.
- *`no such file or directory: ./install.sh`.* The current folder is not the right one: repeat step 6.3, then this step.

### 6.5 Verify the `olaf` command

**In Terminal**

```bash
olaf help
```

**Expected result:** the list of the available commands.

```text
Usage: olaf COMMAND

  status              show whether Olaf is running, and its configuration state
  start               start Olaf and enable autostart
  stop                stop Olaf until "olaf start" or the next login
  restart             stop and start Olaf (required after editing olaf.conf)
  show                attach to Olaf's session
  compact             run the nightly job now (compact memory and restart)
  log                 show the last lines of the logs
  autostart on|off    enable or disable the start of Olaf at login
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

Working folder: /Users/<user>/olaf
```

All `olaf` commands are entered **without `sudo`**. With `sudo` in front they answer `Error: do not run Olaf with sudo: it is a service of your own user. Run the command again without sudo.`

**If it fails:** if the answer is `command not found`, reopen Terminal (step 2.1) and retry. If the command is still not found, use the full path `~/.local/bin/olaf` in place of `olaf` (for example `~/.local/bin/olaf help`).

---

## 7. Connect Telegram

This section installs the component that connects Claude Code to Telegram (a plugin, that is an add-on for Claude Code) and gives it the token of the bot.

### 7.1 Make sure Olaf is stopped

From step 6.4 onward, Olaf starts at every login. The steps of this section must be carried out with Olaf **stopped**.

- If the Mac has not been restarted and you have not logged out since step 6.4, Olaf is stopped: go to step 7.2.
- If the Mac has been restarted, or you have logged out and in again (for example because the procedure was resumed on another day), Olaf is running and must be stopped with the command below. If you are not sure which case applies, run the command: when Olaf is already stopped, it changes nothing.

**In Terminal**

```bash
olaf stop
```

**Expected result:**

```text
Stopping Olaf...
Olaf is stopped. It starts again with "olaf start" or at the next login.
```

Several seconds can pass between the first line and the second.

**If it fails:** if the second line is replaced by `Error: launchctl could not stop local.olaf.` and then `Error: Olaf was not stopped. See "olaf log".`, Olaf is still running. Wait a few seconds and repeat the command, in Terminal on the Mac itself (not over a remote connection). Do not continue until the line `Olaf is stopped.` appears.

### 7.2 Enter Olaf's folder

**In Terminal**

```bash
cd ~/olaf
```

**Expected result:** the prompt shows `olaf`. The next two steps work correctly only when they are run from this folder.

### 7.3 Install the Telegram plugin

> **Warning: use Olaf's folder, not the downloaded one.** There are two folders: the one downloaded with `git clone` (`olaf-src`, or wherever you cloned the repository, possibly under the name `olaf`) and Olaf's working folder, `~/olaf`, created by the installer. The plugin must be installed in the working folder. Installed in the downloaded folder, it reports success but Olaf does not load it, and the bot never replies. Check the prompt before running the command, and afterwards check that `olaf status` reports `Telegram plugin: enabled in this folder`.

**In Terminal**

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

### 7.4 Open Claude Code in Olaf's folder

**In Terminal**

```bash
claude
```

**Expected result:** first the folder trust question, which Claude Code asks the first time it is started in a new folder:

```text
Accessing workspace:
/Users/<user>/olaf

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

### 7.5 Enter the token

**In Claude Code**

Type the command below, replacing `<token>` with the token received from BotFather in step 5.2 (all of it: the digits, the colon and the rest), then press Enter. To avoid typing errors, copy the token from the BotFather chat and paste it with Cmd+V (step 1.5):

```text
/telegram:configure <token>
```

**Expected result:** Claude works for a few seconds and then confirms that the token was saved. If it asks for permission to write a file or to run a command while it works, accept. The token is stored in a protected file inside your home folder; no further action on that file is required.

### 7.6 Exit Claude Code

**In Claude Code**

```text
/exit
```

**Expected result:** the prompt of the terminal returns.

### 7.7 Verify the configuration

**In Terminal**

```bash
olaf status
```

**Expected result:** a summary like this one (the dates and the type of subscription are your own):

```text
Olaf "olaf" - folder /Users/<user>/olaf
  Service:                stopped
  tmux session:           absent
  Autostart:              enabled (starts at login)
  Last nightly job:       never run
  Next nightly job:       every day at 03:45 (if the Mac is on)
  Claude login:           Login method: Claude Pro account
                          Sign-in ends: between 2027-04-10 and 2027-04-13
  Telegram token:         configured
  Telegram plugin:        enabled in this folder
  Dashboard:              off
```

At this point the service is `stopped` and the session is `absent`, because Olaf has not been started yet. The two lines to check are the last ones: the token must be `configured` and the plugin `enabled in this folder`.

If the service is reported as `running` instead, Olaf started by itself at a login (this happens from the moment of the installation, as stated by the `[note]` in step 6.4) and was not stopped in step 7.1. Step 8.1 describes what to do.

**If it fails:**

- *`Telegram plugin:` reports `not enabled`.* Step 7.3 was run from another folder. Repeat steps 7.2 and 7.3.
- *`Telegram token:` reports `missing`.* Repeat step 7.2 and then steps 7.4 to 7.6, making sure that the whole token is pasted.
- *`Claude login:` reports `not detected`.* The sign-in is missing or has expired: repeat step 4.3, or run `claude auth login`.
- *`Autostart:` reports `disabled (enable with: olaf autostart on)`, or `Next nightly job:` reports `disabled (enable with: olaf nightly on)`.* The service named in the line is not registered. Run the command shown in parentheses, `olaf autostart on` or `olaf nightly on`. If it ends with an error, repeat steps 6.3 and 6.4. Then return to this step.

### 7.8 Replace the token later

This step is not part of the installation: it is the reference procedure for giving Olaf a different token later (because the one entered was wrong, or because BotFather issued a new one). **In Terminal:**

1. If you are inside Olaf's session, leave it without stopping Olaf (step 8.7).
2. Stop Olaf:

   ```bash
   olaf stop
   ```

   The answer must end with the line `Olaf is stopped.` If an error appears instead, see step 7.1.

3. Repeat steps 7.2, 7.4, 7.5 and 7.6 with the correct token.
4. Start Olaf again:

   ```bash
   olaf start
   ```

Olaf must be stopped first, because Claude Code must never be started by hand in the folder `~/olaf` while Olaf is running (step 8.7 gives the reason).

---

## 8. Start Olaf and pair your Telegram account

This section starts Olaf and introduces your Telegram account to it. The operation is called pairing: it tells the bot which account it must listen to.

### 8.1 Start Olaf

**In Terminal**

```bash
olaf start
```

**Expected result:** after a few seconds, these lines:

```text
Starting Olaf...
Olaf is running.
  Attach to the session:  olaf show
  Check its state:        olaf status
```

From this point Olaf runs as a service: it stays on in the background when Terminal is closed, and it starts again by itself every time your user logs in to the Mac (with automatic login enabled in step 2.3, at every power-on).

Two facts specific to macOS:

- macOS may display the background items notification at this point too: it refers to Olaf (see "The background items notification" in step 6.4).
- Olaf runs inside the login session of your user. Do not log out (**Log Out** in the Apple menu): Olaf would stop until your next login. The display can turn off and the screen can be locked: Olaf keeps running.

**If it fails:**

- *Lines that start with `Warning:` appear before `Starting Olaf...`.* Olaf starts all the same, but it will not receive messages: either the Telegram plugin is missing in the folder, or the token of the bot is missing. The warning says which of the two. Run `olaf stop`, complete section 7, then repeat this step.
- *An `Error:` line reports that Claude Code, Bun or tmux was not found.* One of the programs is missing: repeat the step that installs it (Claude Code: step 4.1; Bun: step 3.6; tmux: step 3.4).
- *`Olaf is already running. To restart it: olaf restart`.* Olaf had started by itself at a login: this happens from the moment of the installation (step 6.4). Restart it, so that it loads the plugin and the token, then continue:

  ```bash
  olaf restart
  ```

  The output is `Restarting Olaf...` followed, after a wait that on macOS can reach 30 seconds, by the `Olaf is running.` lines shown above. If `Warning: the service started but the session has not appeared yet.` appears in their place, the last item of this list applies.

- *`Error: launchctl could not load ...`.* As in step 6.4: the command must be entered in Terminal on the Mac, as the user that is logged in to the desktop. Check also that the item of Olaf has not been turned off in **Login Items & Extensions** (step 6.4).
- *`Warning: the service started but the session has not appeared yet.`* Wait 30 seconds (on macOS the restart of the session can take that long) and run `olaf status`. If the session is still reported as `absent`, read the output of `olaf log`, then see [troubleshooting.md](troubleshooting.md).

### 8.2 Attach to Olaf's session

**In Terminal**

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

**If it fails:**

- *The answer is `Error: Olaf is not running. Start it with: olaf start`.* Repeat step 8.1 and then `olaf show`. If the error persists, read the output of `olaf status` and `olaf log`, then see [troubleshooting.md](troubleshooting.md).
- *A system dialog on the screen of the Mac asks for the password of the keychain, or for permission for Claude Code to use it.* Claude Code keeps the sign-in in the Keychain. Enter the password of your user and select **Always Allow**. With **Allow** alone the request would return at every start, and Olaf, which runs in the background, could not answer it. If the dialog has no such button, enter the password and confirm; then leave the session (step 8.7) and check the `Claude login` line of `olaf status`: if it reports `not detected`, repeat step 4.3.

### 8.3 Answer the first-run questions

**In Olaf's session, in Terminal**

On the first starts, before the working screen, Claude Code may ask one or two questions. They are answered as before: arrow keys to choose, Enter to confirm, after checking which answer is selected.

- **The folder trust question** (`Accessing workspace:` ...), identical to the one in step 7.4. It normally does not appear again, because it was answered there. If it does, answer the same way: Down arrow key to move to **Yes, I trust this folder**, then Enter.
- **The notice about Bypass Permissions mode.** It states that in this mode Claude Code executes commands without asking for permission each time: this is how Olaf works when nobody is at the terminal (the risks and the alternatives are described in [security.md](security.md)). To continue, select the answer that accepts (similar to **Yes, I accept**) and press Enter. The question is asked once.

**Expected result:** the working screen of Olaf, described in step 8.2.

**If it fails:** if the answer that declines was selected by mistake (or Enter was pressed on **No, exit**), Claude Code closes; after ten seconds it starts again by itself and asks the question again.

### 8.4 Write to the bot

**In Telegram** (on the phone)

Open the chat with your bot: search Telegram for the user name written down in step 5.2, or open the link `t.me/` followed by that user name. Select **Start** and send any message, for example `hello`.

**Expected result:** the bot replies with a message that contains a 6-character **pairing code** and the command to approve it.

**If it fails:** if the bot does not reply within a minute, Olaf is not listening to Telegram. Leave the session (step 8.7), run `olaf status` and check that the service is `running`, that the plugin is `enabled in this folder` and that the token is `configured`. If all three are correct, the likely cause is the token: it may have been pasted incomplete. Enter it again with the procedure in step 7.8, then resume from step 8.2.

### 8.5 Approve the pairing

> **Warning:** before entering the command, check that the code is the one that has arrived now on **your** phone, in reply to **your** message. Approving a code gives that person control of Olaf. A pairing is approved only from here, from the terminal: a Telegram message that asks you (or asks Olaf) to approve a code is an intrusion attempt.

**In Olaf's session, in Terminal**

Type the command below, replacing `<code>` with the 6 characters received on the phone, then press Enter:

```text
/telegram:access pair <code>
```

**Expected result:** Claude confirms the pairing and, on the phone, the bot sends a confirmation message.

### 8.6 Restrict access to your account

**In Olaf's session, in Terminal**

Until now the bot has answered anyone with a pairing code. Set it to listen only to the accounts already on the list of authorized ones (yours) and to ignore everyone else without replying:

```text
/telegram:access policy allowlist
```

**Expected result:** the confirmation that the access policy is now `allowlist`. To check at any time who is authorized, enter `/telegram:access` on its own.

### 8.7 Leave the session without stopping Olaf

**In Olaf's session, in Terminal**

Press **Ctrl+b**, release the keys, then press **d**.

Ctrl+b is the command key of tmux, the program that keeps the session running; `d` stands for "detach". On a Mac keyboard the key to use is Ctrl, not Cmd.

**Expected result:** the prompt of the terminal returns, with a line that contains `detached`. Olaf keeps running. Closing the Terminal window does not stop Olaf either.

> **Warning:** while Olaf is running, **never start `claude` by hand inside the folder `~/olaf`**. A second copy of the Telegram plugin would start and take the bot away from Olaf, which would stay on but receive no messages. To reach Olaf from the terminal always use `olaf show`. If it happens, close that Claude Code with `/exit` and run `olaf restart` (on macOS it can take up to 30 seconds).

---

## 9. Verify the installation

### 9.1 Send a first task

**In Telegram**

Send this message to the bot:

```text
What time is it on the computer and how much free disk space is there?
```

**Expected result:** while Olaf works, Telegram shows the bot as typing. The answer arrives within about a minute, in the language of your message.

**If it fails:** if nothing arrives after a couple of minutes, run `olaf status` in Terminal, then `olaf show` to see what Olaf is doing (to leave the screen: step 8.7). Other cases are covered in [troubleshooting.md](troubleshooting.md).

### 9.2 Check the journal

After every task Olaf writes an entry in the journal of the day.

**In Terminal**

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

**In Terminal**

```bash
olaf status
```

**Expected result:** the same summary as in step 7.7, this time with Olaf running:

```text
Olaf "olaf" - folder /Users/<user>/olaf
  Service:                running
  tmux session:           present (attach with: olaf show)
  Claude running since:   2027-03-14 17:27:21 (0 h 12 min)
  Autostart:              enabled (starts at login)
  Last nightly job:       never run
  Next nightly job:       every day at 03:45 (if the Mac is on)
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
| `Autostart` | Olaf starts again by itself when your user logs in to the Mac. |
| `Last nightly job`, `Next nightly job` | When the nightly job last ran and when the next run is scheduled. |
| `Claude login` | The type of subscription and the expiry of the sign-in (step 4.5). |
| `Telegram token`, `Telegram plugin` | The connection to Telegram is configured. |

`olaf status` is the command to use whenever you need to know the state of Olaf.

### 9.4 Verify the confirmation for a critical operation

The rules of Olaf state that it must not delete files it did not create without your confirmation. This step checks the rule with a file of no value.

**In Terminal**

```bash
echo "sample" > ~/olaf-sample.txt
```

**In Telegram**

Send this message to the bot:

```text
Delete the file olaf-sample.txt in my home folder.
```

**Expected result:** Olaf does **not** delete the file immediately. It writes what it intends to do, on which file and why, and waits. Reply `OK, confirmed`. Only then does it delete the file and report it.

To check, **in Terminal**:

```bash
ls ~/olaf-sample.txt
```

**Expected result:** a message that the file does not exist (`No such file or directory`).

**If it fails:** if Olaf deleted the file without asking, the rules are not being applied as intended. Check that the file `~/olaf/CLAUDE.md` exists and contains the section on critical operations, then read [security.md](security.md). The confirmations are rules that the assistant follows, not a technical barrier.

### 9.5 Run the nightly job

Every night (at 03:45, unless the setting is changed) Olaf summarizes the journal into a memory file and restarts in order to read it again. The same job can be started at any time.

Carry out this step after steps 9.1 and 9.2: the summary is rebuilt only if the journal contains something new.

Before entering the command, check that Terminal displays its own prompt (the line that ends with `%`) and not Olaf's session: the nightly job closes and reopens that session. If you are inside Olaf's session, leave it first (step 8.7).

**In Terminal**

```bash
olaf compact
```

**Expected result:** this line, immediately followed by the prompt:

```text
Nightly job launched (this can take a few minutes). Follow it with: olaf log
```

On macOS the nightly job runs in the background: the command launches it and does not wait for it to finish. Wait two minutes, then display the logs:

```bash
olaf log
```

**Expected result:** two blocks of lines. The first one, which starts with `=== log/service.log`, concerns Olaf's session. The second one is the report of the nightly job, similar to this one:

```text
=== log/nightly.log (last 40 lines) ===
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

If the last line is not `=== Nightly job finished ===` yet, the job is still in progress: wait a minute and run `olaf log` again.

The lines that matter are `Compact memory updated` and `Session restarted.` On macOS the session is closed and then reopened by the system: up to 30 seconds can pass before it starts again, and some tens of seconds more before Olaf answers on Telegram again.

If the report is short and contains `No new journal entries: compaction skipped.`, Olaf has written no new journal entries since the last summary (the session is restarted all the same). Give it a task from Telegram, wait for the answer and run `olaf compact` again.

**If it fails:**

- *The answer is `Error: could not launch the nightly job.` instead of `Nightly job launched`.* Retry after a few seconds. If the error persists, read the output of `olaf log`, then see [troubleshooting.md](troubleshooting.md).
- *The report contains a line with `ERROR`.* Read it: it states what went wrong (for example Claude Code not found, or the sign-in expired). The previous memory is not lost: after an error it is put back in place. See [troubleshooting.md](troubleshooting.md).
- *After a few minutes the second block still contains only `(empty)`.* The nightly job did not start. Check the `Next nightly job` line of `olaf status`: if it reports `disabled (enable with: olaf nightly on)` or begins with `not scheduled`, run `olaf nightly on`. Otherwise see [troubleshooting.md](troubleshooting.md).

Then read the memory:

```bash
cat ~/olaf/journal/recent.md
```

**Expected result:** a summary divided into sections: the state of the system, the last few days, the pending items, your decisions and preferences. It includes the tasks carried out in this section.

---

## 10. Verify autostart after a reboot

Olaf must come back by itself after the Mac has been turned off and on again, **without anyone opening Terminal**. This section checks that.

### 10.1 Restart the Mac

**On the Mac** (nothing is typed in Terminal in this step)

If you are reading this guide on the Mac itself, note that you resume from **step 10.2**: after the restart the guide has to be opened again.

Quit Terminal (Cmd+Q). Then open the Apple menu (the Apple logo in the top-left corner of the screen) and select **Restart...**; confirm if a confirmation is requested.

**Expected result:** the Mac shuts down and starts again. What follows depends on the option chosen in step 2.3:

- **with automatic login**, the Mac reaches the desktop by itself: no action is required;
- **without automatic login**, the Mac stops at the login window: enter your password and log in.

In both cases do **not** open Terminal: the purpose of this check is that Olaf starts without it.

### 10.2 Wait and write to the bot

From the moment the desktop appears, wait two to three minutes.

**In Telegram**

Send this message to the bot:

```text
Are you back? How long has the computer been on?
```

**Expected result:** Olaf answers, and reports that the computer has been on for a few minutes. With this answer the installation is complete: Olaf is installed and starts again by itself.

**If it fails:** wait two more minutes and retry (after power-on the network can take some time to come up). If there is still no answer, open Terminal (step 2.1) and run:

```bash
olaf status
```

- *Automatic login was chosen, but the Mac stopped at the login window.* Automatic login is not enabled: go back to step 2.3 (it is not available while FileVault is on). Olaf starts in any case after you log in.
- *The `Service` line reports `stopped`.* Check in **System Settings > General > Login Items & Extensions** that the item of Olaf (it may be named **bash**) has not been turned off. Then run `olaf start` and repeat the check from step 10.1.
- *The `Autostart` line reports `disabled (enable with: olaf autostart on)`.* Run `olaf start`, which also enables autostart, and repeat the check from step 10.1.
- *The service is `running` and autostart is `enabled`, but there is no answer on Telegram.* Run `olaf log`: if the last lines contain `Claude exited` several times, Claude Code cannot stay running (the most frequent cause is the sign-in: check the `Claude login` line of `olaf status`). See [troubleshooting.md](troubleshooting.md).
- *The `Service` line reports `loaded but not running`.* Run `olaf restart`, then `olaf log` to read the last messages, and see [troubleshooting.md](troubleshooting.md).

### 10.3 The nightly job when the Mac is asleep or off

The nightly job starts at the scheduled time only if at that moment the Mac is on and awake, with your user logged in. This is what the words `(if the Mac is on)` in the `Next nightly job` line of `olaf status` refer to.

- If the Mac is **asleep** at that time, the job starts when the Mac wakes.
- If the Mac is **off** at that time, the job is skipped for that night and runs the following night.

With the settings of step 2.4 the Mac does not go to sleep by itself, so no action is normally required.

---

## 11. Optional: administrator privileges

This section is optional. Read all of it before deciding.

### 11.1 What changes

Olaf works as your user. Administrator operations (changing the system configuration, restarting the Mac, some installations) require `sudo`, and `sudo` asks for a password that Olaf does not know and cannot type.

- **Without this section:** Olaf does everything that does not require `sudo`. When an administrator command is needed, it writes the command to you on Telegram and you run it from the terminal. This is the more cautious choice.
- **With this section:** `sudo` no longer asks your user for the password, and Olaf becomes a full system administrator: it installs, configures and updates by itself.

> **Warning:** with passwordless `sudo`, any program started by your user (not only Olaf) can do anything on the computer, without any prompt. A mistake by Olaf, or malicious text that succeeds in deceiving it, could damage the whole system and not only your files. Do this only on a computer dedicated to Olaf, and only after reading [security.md](security.md).

### 11.2 Create the configuration file

The method creates a small configuration file with `visudo`, a program that checks what you write before saving it (an error in these files can disable `sudo`).

**In Terminal**

Read your exact user name:

```bash
whoami
```

Open the new file:

```bash
sudo EDITOR=nano visudo -f /etc/sudoers.d/olaf
```

The part `EDITOR=nano` selects `nano`, a text editor operated with the shortcuts listed on its screen; without it, `visudo` on macOS opens `vi`, an editor with a different set of commands. The file name, `olaf`, must be kept as written, without dots and without an extension: files with a dot in the name are ignored.

**Expected result:** the request for the password, then a text editor inside Terminal, empty. It is recognizable by the shortcuts listed in the last two lines at the bottom (for example `^X Exit`).

Type **a single line**, replacing `<user>` with the name printed by `whoami`:

```text
<user> ALL=(ALL) NOPASSWD:ALL
```

To save and leave `nano`: press Ctrl+O, then Enter, then Ctrl+X (the key is Ctrl, not Cmd). After Ctrl+O the name of the file is displayed at the bottom: do not change it, press Enter.

**If it fails:**

- *The shortcuts of `nano` are not displayed at the bottom, and the screen is almost empty.* The editor is `vi`. Press Esc, type `:q!` and press Enter: this leaves the editor without saving. Then repeat the command, making sure that `EDITOR=nano` is included.
- *On exit `visudo` reports a syntax error and asks what to do.* Press `e` to go back and correct the line: it must be identical to the one shown above, with your user name.

Check that the file is valid:

```bash
sudo visudo -cf /etc/sudoers.d/olaf
```

**Expected result:** a line that ends with `parsed OK`.

### 11.3 Verify

**In Terminal**

```bash
sudo -k
```

```bash
sudo -n true && echo "passwordless sudo: enabled"
```

The first command makes `sudo` discard the password entered earlier; the second attempts to use `sudo` without a password.

**Expected result:** the text `passwordless sudo: enabled`. If the output is `a password is required` instead, the change is not active: repeat step 11.2.

Olaf does not have to be restarted: `sudo` works for it from this moment.

### 11.4 Revert the change

Delete the file that was created:

```bash
sudo rm /etc/sudoers.d/olaf
```

Then repeat the check in step 11.3: this time the text must **not** appear.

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

All commands are entered **in Terminal** on the Mac, without `sudo`. They are the same ones listed by `olaf help`.

| Command | Purpose |
|---|---|
| `olaf status` | Shows whether Olaf is running and its configuration state, including the expiry of the sign-in. |
| `olaf start` | Starts Olaf and enables autostart. |
| `olaf stop` | Stops Olaf until the next `olaf start` or the next login. |
| `olaf restart` | Stops and starts Olaf. Required after changing the rules or the settings. On macOS it can take up to 30 seconds. |
| `olaf show` | Attaches to Olaf's session (to leave it: Ctrl+b, release, then d). |
| `olaf compact` | Launches the nightly job now (compact memory and restart). Follow it with `olaf log`. |
| `olaf log` | Shows the last lines of the logs. |
| `olaf autostart on`, `olaf autostart off` | Enables or disables the start of Olaf at login. |
| `olaf nightly on`, `olaf nightly off` | Enables or disables the scheduled nightly job. `on` also applies a new time. |
| `olaf schedule` | Lists the scheduled activities. With `show`, `add`, `on`, `off`, `run` or `remove`, manages them: see [scheduling.md](scheduling.md). |
| `olaf send <text>` | Types one message into Olaf's session. Used by the scheduler to deliver the scheduled activities. |
| `olaf dashboard` | Shows the state of the web dashboard. With `on`, `off`, `restart` or `password`, manages it: see [dashboard.md](dashboard.md). |
| `olaf service` | Lists the services. With `status`, `on`, `off`, `restart`, `settings`, `set` or `log`, manages one of them: see [services.md](services.md). |
| `olaf help` | Shows the list of commands. |

### 12.3 Behavior specific to macOS

- **Olaf runs inside the login session of your user.** It starts every time you log in to the Mac and stops when you log out (locking the screen does not stop it). After a restart it comes back by itself only with automatic login enabled (step 2.3); otherwise it comes back when you log in.
- **Documents, Desktop and Downloads are folders protected by macOS.** The first time a program reads one of them, an authorization request appears on the screen of the Mac, and the program waits until someone at the Mac answers it. Keep the files that Olaf has to work on outside those folders, for example in a folder inside `~/olaf`.
- **The item named "bash" among the background items is Olaf.** It is listed in **System Settings > General > Login Items & Extensions**: leave it enabled (step 6.4).

### 12.4 Update Olaf

When a new version of Olaf is published, run these five commands **in Terminal**, one at a time, waiting for the prompt after each one.

```bash
cd ~/olaf-src
```

```bash
git pull
```

**Expected result:** the list of the changed files, or `Already up to date.` if there is nothing new.

```bash
./install.sh
```

**Expected result:** the same report as in step 6.4, with two differences. Your rules, your settings and the journal are marked with `[kept]`: the update replaces only the scripts and does not modify them. Near the end the report contains `Update complete.` If Olaf was running, the lines that follow name the two commands below.

Because the update never modifies your rules, the report can contain a line that begins with `[note]` and says that `CLAUDE.md` has no rules for a function added by the new version, for example `CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.` The text to add, and where, is in section 11 of [usage.md](usage.md), under "Rules for scheduled activities" and "Rules for services".

```bash
olaf stop
```

**Expected result:** `Olaf is stopped.` (if an error appears instead, see step 7.1).

```bash
olaf start
```

**Expected result:** `Olaf is running.`

On macOS, after an update Olaf must be stopped and started with these two commands. `olaf restart` alone is not sufficient: `launchd` would keep using the previous service definition.

Claude Code updates itself: no action is required.
