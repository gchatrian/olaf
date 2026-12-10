# Installing Olaf on Windows

This guide installs Olaf on a PC that stays on and runs Windows 10 or Windows 11. It starts from a PC on which Windows is running and ends with an assistant that answers your messages on Telegram, starts again when you sign in to Windows after the PC restarts, keeps a journal of its work and renews its compact memory every night.

The guide assumes no previous experience with a terminal, Claude Code or Telegram bots. Every action is written out, in order.

- All the work is done on the PC itself, in PowerShell, the terminal included in Windows. No other computer is required and WSL is not used.
- For a Raspberry Pi, another Linux computer or a Mac, use [install-linux.md](install-linux.md) or [install-macos.md](install-macos.md).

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

- A PC with **Windows 10** (version 1809 or later) or **Windows 11**, with at least 4 GB of RAM, the minimum that Claude Code requires. Step 2.1 shows how to check the version.
- The PC must be able to stay on at all times. A desktop PC or a mini PC is well suited. A laptop is suitable if it stays connected to its charger.
- Your own user account on that PC: the one you sign in to Windows with. Olaf runs under this account.
- A network connection: Wi-Fi or, preferably for a machine that is always on, a network cable to the router.
- Somewhere to write down one value: the user name of the bot created in step 5.2.

### 1.2 Accounts

- A Claude subscription, **Pro or higher**. The free plan does not include Claude Code.
- A Telegram account (created from the Telegram app with your phone number) and the Telegram app installed on your phone.

### 1.3 Time

About one hour, part of it spent waiting for downloads and installations to finish. The work can be split over several days (see step 1.7).

### 1.4 Before you start

> **Warning:** Olaf is not a chat service. It is a program that executes real commands on the computer and, in the default configuration, does so without asking for permission each time. The confirmations for critical operations depend on the rules written in `CLAUDE.md`: they are instructions that the assistant follows, not a technical barrier. Give Olaf a dedicated computer (an old PC or a mini PC is well suited) and keep no data on it that you cannot afford to lose. On a PC that is also used for daily work, Olaf can read, modify and delete everything your user account has access to: documents, photos, mail. Read [security.md](security.md) before relying on it.

- The connection to Telegram uses a Claude Code feature called "channels", which is a research preview. Some commands in this guide may change in future releases.
- If your Claude account belongs to an organization (Team or Enterprise plan), an administrator of the organization must enable this feature. A personal subscription requires no action.

### 1.5 How Olaf runs on Windows

On Windows, Olaf runs in a visible PowerShell window that opens by itself every time you sign in to Windows. Three rules follow from this:

- **Olaf's window must stay open.** It can be minimized. Closing it stops Olaf until the next Windows sign-in or until Olaf is started again by hand.
- **Olaf answers only while the PC is on, is not asleep and your user is signed in to Windows.** A locked screen does not stop Olaf. Signing out of your account does.
- **After the PC restarts, Olaf starts again when you sign in to Windows.** While the PC waits at the sign-in screen, Olaf is not running.

Section 2 prepares the PC accordingly.

### 1.6 Conventions used in this guide

The guide is divided into numbered sections, and each section into numbered steps (2.1, 2.2 and so on). Follow the steps in order.

**Where each step is carried out.** Each step states where you act:

| Label | Meaning |
|---|---|
| **In PowerShell** | In a regular PowerShell window, opened as described in step 2.1. |
| **In PowerShell (administrator)** | In a PowerShell window opened as administrator (step 11.2). Used only in section 11. |
| **In Claude Code** | In the input box of Claude Code, which runs in the PowerShell window. |
| **In Olaf's window** | In the PowerShell window in which Olaf runs (step 8.2). |
| **In the browser** | In the web browser of the PC. |
| **In Telegram** | In the Telegram app, on the phone or on the PC. |
| **On the PC** | In Windows itself (Start menu, Settings, dialogs). Nothing is typed in PowerShell. |

**Terminal, command, prompt.** A terminal is a window in which you type commands instead of clicking. A command is a line of text: type it, press Enter, and the computer executes it. On Windows the terminal is PowerShell. When PowerShell is ready for a command it displays the prompt, a line that starts with `PS` and ends with `>`, for example `PS C:\Users\<user>>`.

**Code blocks.** The gray blocks in this guide contain either a command to enter or text to compare with the screen.

- A block that follows an instruction ("run", "enter", "send") is a command. Copy it in full, paste it and press Enter. Enter one command at a time and wait for the prompt to return before entering the next one.
- A block that follows the words "Expected result" shows what appears on the screen. Do not enter it.

**Copy and paste in PowerShell.** The shortcuts differ from those of other applications.

| Copy (after selecting the text with the mouse) | Paste |
|---|---|
| Right-click the selection, or press Enter | Right-click, or Ctrl+V |

If right-click or Ctrl+V does not behave as described (it depends on the version of Windows and on the type of window), use Ctrl+Shift+C to copy and Ctrl+Shift+V to paste.

> **Warning:** in a terminal, do not use Ctrl+C to copy: it interrupts the program that is running. A command interrupted this way stops and must be run again.

**Placeholders.** Text in angle brackets, such as `<user>`, `<token>` or `<code>`, is a placeholder: replace it, brackets included, with your own value. Each step says which value. Enter everything else exactly as written, including expressions such as `$HOME` and `$(Get-Date -Format yyyy-MM-dd)`: these are not placeholders, PowerShell expands them by itself.

**The home folder and `$HOME`.** Every user of the PC has a home folder for personal files: `C:\Users\<user>`. Its name is displayed in the prompt of a newly opened PowerShell window (it can differ from the name you sign in to Windows with). In commands it is written as `$HOME`: `"$HOME\olaf"` is the folder `olaf` inside your home folder. The quotation marks are part of the command: they are required when the name of the folder contains a space.

**Two kinds of commands.** Most commands are entered in PowerShell, at the prompt. Commands that begin with a slash, such as `/exit`, are Claude Code commands: they are entered inside the Claude Code screen. Each step says which of the two applies.

**Windows confirmation dialogs.** Some installers make Windows display a dialog titled **User Account Control**, which asks "Do you want to allow this app to make changes to your device?". Select **Yes**.

**After each step.** "Expected result" describes how to tell that the step succeeded. "If it fails" lists the likely causes and their fixes. For anything not covered there, see [troubleshooting.md](troubleshooting.md).

### 1.7 Interrupting and resuming

The procedure can be interrupted at the end of any step: nothing is lost. Note the step you reached. To resume, open PowerShell (step 2.1) and continue from the first step not yet completed. A new PowerShell window always starts in your home folder: when a step must be run from another folder, the guide gives the command to enter it.

From step 6.4 onward, a window titled `Olaf (olaf) - do not close this window` opens at every Windows sign-in, also when the guide is not finished. Steps 7.1 and 8.1 describe what to do with it.

---

## 2. Prepare the computer

This section opens PowerShell, keeps the PC from going to sleep and defines what happens after a restart.

### 2.1 Open PowerShell

PowerShell is the terminal of Windows. It is already installed. Almost all the commands of this guide are entered there.

**On the PC**

1. Open the Start menu: select the button with the Windows logo on the taskbar, or press the Windows key.
2. Type `PowerShell`.
3. In the list of results select **Windows PowerShell** and press Enter. Do not select the entries with **ISE** or **x86** in the name.

The window must be a regular one, not one opened as administrator: the whole guide uses the regular window, except the optional section 11. If the title of the window starts with **Administrator:**, close it and open PowerShell again as described above.

**Expected result:** a window with a few lines of text and, at the bottom, the prompt with a blinking cursor:

```text
PS C:\Users\<user>>
```

In place of `<user>` the prompt shows the name of your home folder.

To check copy and paste (step 1.6), copy this command, paste it into PowerShell and press Enter:

```powershell
echo "hello"
```

**Expected result:** PowerShell prints `hello` and displays the prompt again.

Check the version of Windows:

```powershell
winver
```

**Expected result:** a dialog titled **About Windows**, which states whether the PC runs Windows 10 or Windows 11, and the version. Every version of Windows 11 is suitable. Windows 10 requires version 1809 or later: 1809, 1903, 1909, 2004 and all the versions that contain the letter H (for example 22H2). Select **OK** to close the dialog.

### 2.2 Close PowerShell and open a new window

Several steps of this guide contain the instruction "open a new PowerShell window (step 2.2)". It is required after each installation: a window that is already open does not detect programs installed after it was opened. This is the procedure.

**In PowerShell**

1. Close the window: select the X in the top right corner, or run `exit`.
2. Open a new window as described in step 2.1.

A new window always starts in your home folder. Closing your own PowerShell window has no effect on Olaf: the only window that must not be closed is Olaf's window (step 8.2).

### 2.3 Disable sleep

By default, Windows puts the PC to sleep after a period without use. A PC that is asleep executes nothing, and Olaf does not answer.

**In PowerShell**

```powershell
powercfg /change standby-timeout-ac 0
```

```powershell
powercfg /change hibernate-timeout-ac 0
```

The first command disables sleep while the PC is plugged in; the second does the same for hibernation, a deeper form of sleep. The final `0` means "never".

**Expected result:** no output: after each command the prompt returns.

The screen may still turn off after a few minutes. This does not affect Olaf.

**If it fails:** if one of the commands returns an error, change the setting by hand in one of these two ways.

- **Settings:** open the Start menu, select **Settings**, then **System**, then the page for power settings (**Power & battery** or **Power** on Windows 11, **Power & sleep** on Windows 10). Set the option that controls after how long the PC goes to sleep when plugged in to **Never**.
- **Power Options:** press the Windows key together with R, type `powercfg.cpl` in the **Run** dialog and press Enter. In the **Power Options** window select **Change when the computer sleeps**, set **Put the computer to sleep** to **Never** in the **Plugged in** column and select **Save changes**.

**On a laptop:** these settings apply while the PC is plugged in, so keep it connected to the charger at all times. By default, closing the lid puts the PC to sleep: either keep the lid open, or open the **Power Options** window as described above, select **Choose what closing the lid does**, set **When I close the lid** to **Do nothing** in the **Plugged in** column and select **Save changes**.

### 2.4 Lock the screen instead of signing out

**On the PC** (nothing is typed in this step)

When you leave the PC, lock the screen: press the Windows key together with L. The screen that asks for the password or the PIN appears, and your programs keep running, Olaf included.

Do not sign out of your account (**Sign out**, in the Start menu under your account name): signing out closes all your programs, Olaf included.

### 2.5 Choose what happens after a restart

After a restart, including the restarts that Windows performs by itself to install updates, the PC stops at the sign-in screen and Olaf stays off until your user signs in. There are two options: choose one.

**Option A: manual sign-in.** This is the cautious choice and requires no action now. After every restart, sign in at the PC with your password or PIN: Olaf's window opens by itself. The limit: if the PC restarts while you are away, Olaf stays off until you sign in.

**Option B: automatic sign-in (optional).** Windows can be set to sign in to your account by itself at every power-on. Microsoft distributes a free utility for this purpose, **Autologon**, part of the Sysinternals collection.

> **Warning:** with automatic sign-in, anyone who powers on the PC enters your account without a password. The password is also stored on the PC: it is kept in protected form, but anyone with administrator privileges on that PC can recover it. Use this option only on a PC dedicated to Olaf, in a place accessible only to people you trust. Option A remains available at any time.

Option B requires the **password of your Windows account**, the full password and not the PIN. If you sign in only with a PIN and have no password to type, use option A.

**In the browser**

1. Open the Autologon page on the Microsoft site, <https://learn.microsoft.com/sysinternals/downloads/autologon>, and download the program. It is delivered as a compressed archive, a file whose name ends in `.zip`.

**On the PC**

2. Open the folder in which the file was downloaded (normally **Downloads**), right-click the file, select **Extract All...** and confirm.
3. Open the extracted folder and double-click `Autologon64.exe`.
4. In the **User Account Control** dialog select **Yes**: Autologon changes a system setting. On the first run the program also asks you to accept its license terms: select **Agree**.
5. In the Autologon window check the user name (normally already filled in), type the password and select **Enable**.

**Expected result:** a message confirms that automatic sign-in is configured. From now on, at every power-on, Windows signs in to your account by itself.

To remove automatic sign-in, start Autologon again and select **Disable**. To skip it once, hold down the Shift key while the PC starts.

---

## 3. Install the prerequisites

### 3.1 Install Git

Git downloads the files of Olaf and, later, its updates. Claude Code also uses it when it is present.

The command below uses `winget`, the package manager included in Windows 11 and in current versions of Windows 10.

**In PowerShell**

```powershell
winget install --id Git.Git -e
```

Two requests may appear during the installation:

- in PowerShell, the first time `winget` is used, a request to accept the source agreements: type `Y` and press Enter;
- the **User Account Control** dialog: select **Yes**.

**Expected result:** the download, the installation and a final message that the installation succeeded. Then the prompt returns.

**If it fails:** if `winget` is not recognized, or does not find the package, install Git by hand: open <https://git-scm.com/> in the browser, download the version for Windows and run the installer, accepting the proposed choice on every screen.

### 3.2 Verify Git

Open a new PowerShell window (step 2.2), so that PowerShell finds the new program. Then:

**In PowerShell**

```powershell
git --version
```

**Expected result:** a line with the version, for example `git version 2.47.1.windows.1` (the number may differ).

**If it fails:** if a red error states that the term `git` is not recognized, the installation did not complete: repeat step 3.1, using the Git website.

### 3.3 Install Bun

Bun is a JavaScript runtime used by the component that connects Claude Code to Telegram. It is never used directly, but it must be installed.

**In PowerShell**

```powershell
powershell -c "irm bun.sh/install.ps1|iex"
```

**Expected result:** the download, then a final message that the installation succeeded.

### 3.4 Verify Bun

Open a new PowerShell window (step 2.2), so that PowerShell finds the new program. Then:

**In PowerShell**

```powershell
bun --version
```

**Expected result:** a version number, for example `1.4.4`.

**If it fails:** if a red error states that the term `bun` is not recognized, try the full path (the initial `&` is part of the command):

```powershell
& "$HOME\.bun\bin\bun.exe" --version
```

If the full path does not work either, the installation did not complete: repeat step 3.3 and read its output for an error message.

If the full path works, Bun is installed but its folder is not in the `PATH`, the list of folders in which PowerShell looks for programs. Add it with the three commands below. Enter them in the same window, one after the other, and only once: repeating them adds the same folder twice.

Read the current list:

```powershell
$currentPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
```

The command prints nothing. Display the list that was read:

```powershell
$currentPath
```

**Expected result:** one or more folders, separated by semicolons. If nothing is displayed, do **not** enter the next command: it would overwrite the list and lose its contents. Open a new PowerShell window (step 2.2) and start again from the first of the three commands; if the list is still empty, stop and see [troubleshooting.md](troubleshooting.md).

Write the list back with the additional folder:

```powershell
[Environment]::SetEnvironmentVariable('PATH', "$currentPath;$env:USERPROFILE\.bun\bin", 'User')
```

The command prints nothing. Open a new PowerShell window (step 2.2) and run `bun --version` again.

---

## 4. Install Claude Code and sign in

### 4.1 Install Claude Code

**In PowerShell**

```powershell
irm https://claude.ai/install.ps1 | iex
```

This is the official installer: it downloads Claude Code and places it in your home folder.

**Expected result:** a few progress lines and a final message that the installation succeeded. The last lines may include a notice that the folder `.local\bin` is not in the `PATH`; step 4.2 covers that case.

**If it fails:** if the error states that `irm` is not recognized, the window is not PowerShell (for example it is the Command Prompt): the prompt must start with `PS` (step 2.1).

### 4.2 Verify Claude Code

Open a new PowerShell window (step 2.2). Then:

**In PowerShell**

```powershell
claude --version
```

**Expected result:** a line such as `2.1.337 (Claude Code)` (the number may differ).

**If it fails:** if a red error states that the term `claude` is not recognized, the folder of Claude Code is not in the `PATH` yet. Add it with the same procedure as in step 3.4: three commands, in the same window, one after the other and only once.

```powershell
$currentPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
```

```powershell
$currentPath
```

**Expected result:** after the second command, one or more folders separated by semicolons. If nothing is displayed, do **not** enter the next command: open a new PowerShell window (step 2.2) and start again from the first one.

```powershell
[Environment]::SetEnvironmentVariable('PATH', "$currentPath;$env:USERPROFILE\.local\bin", 'User')
```

Then open a new PowerShell window (step 2.2) and run `claude --version` again.

### 4.3 Sign in

Signing in links Claude Code to your Claude subscription. The sign-in is completed in the browser of the PC: Claude Code opens the page, you sign in with your account and authorize the access.

> **Note:** Claude Code asks its questions by displaying a list of answers. The selected answer is marked with `❯`. Move the selection with the Up and Down arrow keys and confirm with Enter. Check which answer is selected before pressing Enter: the preselected one is not always the one required. If a question appears that this guide does not describe, select the answer that continues, not the one that exits.

**In PowerShell**

```powershell
claude
```

**Expected result:** the Claude Code screen, which on the first start asks a few setup questions.

1. At the initial setup questions (for example about the color theme), press Enter to accept the proposed choice.
2. When asked how to sign in, select the option for a **Claude account** (the account that holds the subscription). The list also contains an option for the Anthropic Console, that is API usage billed by consumption: it is not the one required.
3. The browser of the PC opens on a sign-in page. Do not close the PowerShell window and do not press Ctrl+C: it must stay in this state until the sign-in in the browser is complete.

**In the browser**

4. Sign in with your Claude account and authorize the access.
5. If the page displays a code, copy all of it (if it contains a `#`, that character is part of the code).

**In PowerShell** (the window left open)

6. Return to the PowerShell window. Claude Code normally detects by itself that the sign-in succeeded. If it waits for a code instead (a line similar to `Paste code here if prompted`), paste the code from item 5 at that point and press Enter.
7. A message confirms the sign-in. If Claude Code asks you to press Enter to continue, do so.

**The folder trust question.** Before or after the sign-in, depending on the version, Claude Code also asks whether you trust the folder in which it was started. The screen is similar to this:

```text
Accessing workspace:
C:\Users\<user>

Quick safety check: Is this a project you created or one you trust? ...

❯ No, exit
  Yes, I trust this folder

Enter to confirm · Esc to cancel
```

The preselected answer is **No, exit**. Press the Down arrow key once, so that `❯` is in front of **Yes, I trust this folder**, then press Enter. For the home folder the answer applies to the current run only: if the question appears again later, answer the same way.

**Expected result at the end:** the Claude Code screen, with an input box. Nothing has to be typed in it at this point.

**If it fails:**

- *The browser does not open.* The PowerShell window displays a long web address that starts with `https://`. Select it with the mouse, from the first to the last character, and copy it (step 1.6); then open the browser, paste the address into the address bar and press Enter. Continue from item 4. The address is long and wraps over several lines, so part of it can be lost when it is copied: in that case enlarge the PowerShell window as far as possible (full screen) and select the address again, from the beginning to the end.
- *Enter was pressed at the trust question without changing the selection.* Claude Code closed and the prompt returned. Run `claude` again and press the Down arrow key before Enter.
- *The code is rejected, or the window was closed before the end.* The codes expire quickly. Start over: if Claude Code is still open press Ctrl+C twice to close it, then run the command below and repeat items 3 to 7. When the sign-in is complete, run `claude`, answer any questions as described above and continue from step 4.4.

  ```powershell
  claude auth login
  ```

### 4.4 Exit Claude Code

**In Claude Code**

Type this command in the input box and press Enter:

```text
/exit
```

**Expected result:** the Claude Code screen closes and the prompt of PowerShell returns.

### 4.5 Verify the sign-in

**In PowerShell**

```powershell
claude auth status --text
```

**Expected result:** a few lines, including one that starts with `Login method:` (your type of subscription) and one that starts with `Sign-in ends:` followed by two dates.

The sign-in expires. When it does, Olaf stops answering until the sign-in is renewed with `claude auth login`. The dates do not have to be remembered: the command `olaf status`, used later in this guide, displays them. A notice from Claude Code that contains the words "sign-in ends" refers to this expiry; what to do, and when, is described in [usage.md](usage.md).

---

## 5. Create the Telegram bot

A bot is a Telegram contact operated by a program instead of a person. In this section you create one of your own: it is the contact you write to in order to reach Olaf. Bots are created by talking to **BotFather**, the bot that Telegram provides for managing bots.

At the end of this section you have a token: a long sequence of characters that works as the password of the bot.

The token has to be entered in a terminal in step 7.4. Carrying out this section in Telegram on the PC makes it possible to copy and paste it: install Telegram Desktop from <https://desktop.telegram.org/>, or open Telegram in the browser at <https://web.telegram.org>, and link it to your account by scanning the displayed code with the phone. Alternatively, do everything on the phone and type the token by hand in step 7.4, character by character.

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
| `C:\Users\<user>\olaf-src` | The files downloaded from GitHub: they are used to install Olaf and, later, to update it. No work is done in this folder. |
| `C:\Users\<user>\olaf` | The working folder of the assistant: its rules (`CLAUDE.md`), its settings (`olaf.conf`), its journal (`journal\`). The installer creates it. |

### 6.1 Copy the repository URL

**In the browser**

A repository is a collection of files published on GitHub. Open the GitHub page of Olaf in the browser: it is the site on which this guide is published. If the page shows a folder of the repository (for example `docs`), go back to the main page: the one with the list of files and the green **Code** button. Select **Code**, select the **HTTPS** tab and select the copy icon next to the URL.

If you are reading this guide from a copy (a file on a computer or a printout), obtain the address of the page from whoever gave you the guide.

**Expected result:** the copied URL has this form:

```text
https://github.com/<account>/<repository>.git
```

### 6.2 Download the files

**In PowerShell**

Type `git clone`, a space, paste the copied URL in place of `<repository-url>`, a space, and then `"$HOME\olaf-src"`, quotation marks included:

```powershell
git clone <repository-url> "$HOME\olaf-src"
```

**Expected result:** a few lines that start with `Cloning into`, then the prompt.

**If it fails:**

- *A GitHub sign-in request appears, in a separate window or in the browser.* Close it, return to PowerShell and press Ctrl+C to interrupt the command. The URL was not pasted in full: copy it again as described in step 6.1 and repeat this step.
- *An error states that the repository was not found.* The URL is not the correct one: repeat step 6.1.
- *`already exists and is not an empty directory`.* The folder is already there from an earlier download: continue with the next step.
- *The term `git` is not recognized.* Git is missing: repeat steps 3.1 and 3.2.

### 6.3 Enter the folder

**In PowerShell**

```powershell
cd "$HOME\olaf-src"
```

The command `cd` changes the current folder.

**Expected result:** the prompt changes and shows the folder: `PS C:\Users\<user>\olaf-src>`.

### 6.4 Run the installer

The installer does not ask for a password, does not require administrator privileges and does not install other programs. It does the following:

1. checks that Claude Code and Bun are present;
2. creates the folder `C:\Users\<user>\olaf` with the rules, the settings and the journal;
3. registers two scheduled tasks in Windows. A scheduled task is an instruction that makes Windows start a program when an event occurs: the task `olaf` opens Olaf's window every time you sign in to Windows, the task `olaf-nightly` runs the nightly job every night. The installer does **not** start Olaf yet;
4. creates the `olaf` command, used to manage Olaf.

By default Windows does not run PowerShell scripts (files whose name ends in `.ps1`, such as `install.ps1`). The option `-ExecutionPolicy Bypass` in the command below allows it for that command only: it does not change the settings of the PC.

The command must be entered in a **regular** PowerShell window, from the folder entered in step 6.3. There are two forms: use only one.

**Form A: the assistant is called Olaf.** This is the standard choice.

**In PowerShell**

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**Form B: the assistant has another name.** Replace `<assistant-name>` with the name you prefer (at most 40 characters; in quotation marks if it contains spaces).

**In PowerShell**

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Name <assistant-name>
```

Form B changes only the name with which the assistant refers to itself: the folder and the commands remain `olaf`, as in the rest of this guide.

**Expected result:** a report like this one (with the name of your home folder in place of `<user>`):

```text
Installing Olaf (Windows)

Required programs:
  [ok]      PowerShell 5.1
  [ok]      claude  C:\Users\<user>\.local\bin\claude.exe
  [ok]      bun     C:\Users\<user>\.bun\bin\bun.exe

Working folder: C:\Users\<user>\olaf
  [copied]  script\ (Common.ps1 start.ps1 nightly.ps1 olaf.ps1 dashboard.ps1 run-service.ps1)
  [copied]  script\scheduler\ (cli.js schedule.js scheduler.js)
  [copied]  script\dashboard\ (server.js public\app.css public\app.js public\index.html public\service-kit.js)
  [copied]  script\services\ (gairdener)
  [created] script\compaction-prompt.md
  [created] olaf.conf
  [created] CLAUDE.md
  [created] journal\recent.md
  [created] schedule\

Autostart and nightly job (every day at 03:45):
  [ok]      scheduled task "olaf" (starts Olaf at login)
  [ok]      scheduled task "olaf-nightly" (nightly job)

Command: olaf  (C:\Users\<user>\.local\bin\olaf.cmd)

Installation complete. Olaf is NOT running yet.

Next steps:
  1. Enable the Telegram plugin in the working folder:
       cd "C:\Users\<user>\olaf"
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
| `[ok]` | The operation was carried out, or the check passed. |
| `[missing]` | A program is not present, or an operation failed (see "If it fails" below). |
| `[note]` | Information, not an error. |
| `[copied]` | The scripts of Olaf, placed in the folder `olaf\script`. They are replaced every time the installer is run. |
| `[created]` | A file or a folder placed in the folder `olaf`. |
| `[kept]` | A file that already existed and was not modified. It appears when the installer is run again to update Olaf. |
| `[removed]` | A shortcut in the Startup folder, left by an earlier run of the installer and no longer needed, was deleted. |

The report may contain these additional lines, which are not errors:

- under the programs, `[note]    Git for Windows not found: Claude Code will run commands with PowerShell.`: the installer did not find Git in its usual installation folders. Olaf works all the same;
- under `Command:`, a line `[ok]` that ends with `added to the user PATH`;
- a longer heading for the next steps: `Next steps (in a new PowerShell window, where the "olaf" command is available):`. The new window is opened in step 6.5.

> **Note:** do not carry out the "Next steps" from the report. They are an abbreviated reminder that does not describe the pairing with your Telegram account and omits the restriction of access to the bot. Sections 7 and 8 of this guide contain the same steps in full. In `<token>`, the angle brackets are not typed: they mark the place where the token goes.

> **Note:** the installer has not started Olaf, but from now on Windows opens Olaf's window at every sign-in. If the PC is restarted, or you sign out and sign in again, before the guide is finished, a PowerShell window titled `Olaf (olaf) - do not close this window` appears. At that point Olaf is not connected to Telegram yet: step 7.1 describes what to do.

**If it fails:**

- *`[missing]` appears next to a program.* The installer stops, prints an error line for each missing program (`Error: Claude Code is missing.` or `Error: Bun is missing (required by the Telegram plugin).`, each followed by what to do) and ends with `No changes were made.` Repeat the step that installs the program (Claude Code: step 4.1; Bun: step 3.3), open a new PowerShell window (step 2.2), enter the folder again (step 6.3) and repeat this step. The installer can be run any number of times: it deletes nothing.
- *`[missing]` appears next to `scheduled task "olaf":`, followed by `[ok]      fallback: shortcut in the Startup folder`.* The installation succeeded: Windows did not accept the scheduled task, and Olaf is started at sign-in by a shortcut in the Startup folder instead. No action is required.
- *The report contains `Warning: some steps failed: see the lines marked [missing] above.`* The lines marked `[missing]`, and the line that follows each of them, state what failed and with what consequence (for example: `The compact memory will not be regenerated automatically: run "olaf compact" by hand.`). The rest of the guide can be completed; then see [troubleshooting.md](troubleshooting.md).
- *A red error mentions that running scripts is disabled on this system.* The script was started without the first part of the command: copy the command again in full, from `powershell` onward.
- *An error states that the file `.\install.ps1` does not exist.* The current folder is not the correct one: repeat step 6.3.
- *`Error: this PowerShell window is opened as administrator, but the -Admin option is missing.`* PowerShell was opened as administrator, while the standard installation is done from a regular window. Nothing was changed. The error is followed by four numbered instructions (close the window, open PowerShell normally, return to the repository folder, run the installer again): they correspond to steps 2.1, 6.3 and 6.4 of this guide. Ignore the last line, about `-Admin`: administrator privileges are an optional addition, described in section 11.
- *`Error: the working folder path cannot contain the characters " % [ ].`, followed by `Choose another folder with the -Dir option.`* The name of your home folder contains one of those characters. Run the installer with the option `-Dir` followed by a folder whose path does not contain them, and use that folder in place of `"$HOME\olaf"` in the rest of this guide.
- *`Error: the assistant name cannot be empty, longer than 40 characters, or contain line breaks or curly braces.`* With form B the name was left empty, was too long or contained characters that are not allowed: repeat the command with a valid name.

**Installer options.** The commands of this guide assume the default working folder and the default technical name. The installer also accepts these options:

| Option | Effect |
|---|---|
| `-Name <name>` | Name of the assistant (default: `Olaf`). This is form B above. |
| `-Dir <folder>` | Working folder (default: `olaf` in your home folder). |
| `-Id <id>` | Technical name: lowercase letters, digits and hyphens (default: `olaf`). It is the name of the command and of the scheduled tasks (`<id>` and `<id>-nightly`). A second installation on the same PC requires a different technical name and a different working folder. |
| `-Admin` | Olaf runs with administrator privileges (section 11). |
| `-Help` | Displays the list of options. |

### 6.5 Verify the `olaf` command

Open a new PowerShell window (step 2.2), so that PowerShell finds the new command. Then:

**In PowerShell**

```powershell
olaf help
```

**Expected result:** the list of the available commands.

```text
Usage: olaf COMMAND

  status              show whether Olaf is running, and its configuration state
  start               start Olaf and enable autostart
  stop                stop Olaf until "olaf start" or the next login
  restart             stop and start Olaf (required after editing olaf.conf)
  show                bring Olaf's window to the foreground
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

Working folder: C:\Users\<user>\olaf
```

**If it fails:** if a red error states that the term `olaf` is not recognized, open a new PowerShell window (step 2.2) and retry. If the command is still not found, use the full path in place of `olaf`, as below (the initial `&` is part of the command):

```powershell
& "$HOME\.local\bin\olaf.cmd" help
```

---

## 7. Connect Telegram

This section installs the component that connects Claude Code to Telegram (a plugin, that is an add-on for Claude Code) and gives it the token of the bot.

### 7.1 Stop Olaf and enter its folder

The steps of this section must be carried out while Olaf is stopped, that is while its window is not open. The installer did not start Olaf, but from step 6.4 onward Olaf's window opens at every Windows sign-in.

- If the PC has not been restarted and you have not signed out since step 6.4, Olaf is stopped.
- If the PC has been restarted, or you have signed out and signed in again, a PowerShell window titled `Olaf (olaf) - do not close this window` is open on the desktop or on the taskbar: Olaf is running and must be stopped.

In both cases run the command below: when Olaf is already stopped it changes nothing.

**In PowerShell**

```powershell
olaf stop
```

**Expected result:** one of these two lines. With the first one, Olaf's window closes.

```text
Olaf is stopped. It starts again with "olaf start" or at the next login.
```

```text
Olaf is not running.
```

If Olaf's window opens again while this section is in progress (it does at every new Windows sign-in), stop Olaf again in the same way before continuing. In particular Olaf must be stopped when `claude` is started in Olaf's folder in step 7.3 (step 8.7 gives the reason).

**If it fails:** if the answer is `Error: Olaf was not stopped.`, close Olaf's window with the X in its top right corner and repeat the command: the answer must be `Olaf is not running.`

Then enter Olaf's folder:

```powershell
cd "$HOME\olaf"
```

**Expected result:** the prompt becomes `PS C:\Users\<user>\olaf>`. The next two steps work correctly only when they are run from this folder.

### 7.2 Install the Telegram plugin

> **Warning: use Olaf's folder, not the downloaded one.** There are two folders: the one downloaded with `git clone` (`olaf-src`, or wherever you cloned the repository, possibly under the name `olaf`) and Olaf's working folder, `C:\Users\<user>\olaf`, created by the installer. The plugin must be installed in the working folder. Installed in the downloaded folder, it reports success but Olaf does not load it, and the bot never replies. Check the prompt before running the command, and afterwards check that `olaf status` reports `Telegram plugin: enabled in this folder`.

**In PowerShell**

```powershell
claude plugin install telegram@claude-plugins-official --scope project
```

The last part, `--scope project`, enables the plugin in this folder only. Do not remove it: a bot can be served by only one Claude Code session at a time, and with the plugin enabled everywhere any other Claude Code session started on this computer would take the bot away from Olaf.

**Expected result:** a line that ends like this:

```text
✔ Successfully installed plugin: telegram@claude-plugins-official (scope: project)
```

**If it fails:** if the error contains `not found in marketplace`, Claude Code does not know the official list of plugins yet. Add it with the command below, then repeat the installation command.

```powershell
claude plugin marketplace add anthropics/claude-plugins-official
```

### 7.3 Open Claude Code in Olaf's folder

**In PowerShell**

```powershell
claude
```

**Expected result:** first the folder trust question, which Claude Code asks the first time it is started in a new folder:

```text
Accessing workspace:
C:\Users\<user>\olaf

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

Type the command below, replacing `<token>` with the token received from BotFather in step 5.2 (all of it: the digits, the colon and the rest), then press Enter. To avoid typing errors, copy the token from the BotFather chat and paste it with the paste shortcut of PowerShell (step 1.6). In Telegram on the PC, select the token with the mouse and copy it with Ctrl+C: Telegram is not a terminal, and Ctrl+C copies there.

```text
/telegram:configure <token>
```

**Expected result:** Claude works for a few seconds and then confirms that the token was saved. If it asks for permission to write a file or to run a command while it works, accept. The token is stored in a protected file inside your home folder; no further action on that file is required.

**If it fails:**

- *Claude answers that it does not know the command `/telegram:configure`.* The plugin is not active in this session: Claude Code was started from another folder, or step 7.2 did not complete. Enter `/exit` and repeat steps 7.1, 7.2 and 7.3.
- *Enter was pressed before the whole token was typed, or the token contains an error.* Repeat the command with the correct token: the new one replaces the previous one.

### 7.5 Exit Claude Code

**In Claude Code**

```text
/exit
```

**Expected result:** the prompt of PowerShell returns.

### 7.6 Verify the configuration

**In PowerShell**

```powershell
olaf status
```

**Expected result:** a summary like this one (the dates, the times and the type of subscription are your own):

```text
Olaf "olaf" - folder C:\Users\<user>\olaf
  Service:                stopped
  Window:                 absent
  Autostart:              enabled (scheduled task "olaf")
  Last nightly job:       never run
  Next nightly job:       2027-03-15 03:45:00
  Claude login:           Login method: Claude Pro account
                          Sign-in ends: between 2027-04-10 and 2027-04-13
  Telegram token:         configured
  Telegram plugin:        enabled in this folder
  Dashboard:              off
```

At this point the service is `stopped` and the window is `absent`, because Olaf has not been started yet. (If the service is reported as `running`, Olaf's window opened again at a Windows sign-in: step 8.1 covers this case.) The two lines to check are the last ones: the token must be `configured` and the plugin `enabled in this folder`. The value `configured` states only that a token was saved, not that it is the correct one: a wrong token shows in step 8.4, when the bot does not reply.

**If it fails:**

- *`Telegram plugin:` reports `not enabled`.* Step 7.2 was run from another folder. Repeat steps 7.1 and 7.2.
- *`Telegram token:` reports `missing`.* Repeat steps 7.1 and 7.3 to 7.5, making sure that the whole token is pasted.
- *`Claude login:` reports `not detected`.* The sign-in is missing or has expired: run `claude auth login`, or repeat step 4.3.
- *`Autostart:` reports `disabled (enable with: olaf autostart on)`, or `Next nightly job:` reports `disabled (enable with: olaf nightly on)`.* The scheduled task named in the line is not registered or is disabled. Run the command shown in parentheses, `olaf autostart on` or `olaf nightly on`. If it ends with an error, repeat steps 6.3 and 6.4.
- *`Autostart:` reports `enabled (shortcut in the Startup folder)`.* This is the fallback described in step 6.4: no action is required.

### 7.7 Replace the token later

This step is not part of the installation: it is the reference procedure for giving Olaf a different token later (because the one entered was wrong, or because BotFather issued a new one). **In PowerShell:**

1. Stop Olaf (its window closes):

   ```powershell
   olaf stop
   ```

2. Repeat steps 7.1, 7.3, 7.4 and 7.5 with the correct token.
3. Start Olaf again:

   ```powershell
   olaf start
   ```

Olaf must be stopped first, because Claude Code must never be started by hand in the folder `olaf` while Olaf is running (step 8.7 gives the reason).

---

## 8. Start Olaf and pair your Telegram account

This section starts Olaf and introduces your Telegram account to it. The operation is called pairing: it tells the bot which account it must listen to.

### 8.1 Start Olaf

**In PowerShell**

```powershell
olaf start
```

**Expected result:** after a few seconds, two things. A second PowerShell window opens by itself on the desktop: it is Olaf's window. In your own window these lines appear:

```text
Olaf is running. Its window is on the desktop: do not close it.
  Show the window:        olaf show
  Check its state:        olaf status
```

From this point Olaf is running. It keeps running as long as its window stays open, and the window opens again by itself at every Windows sign-in.

**If it fails:**

- *Lines that start with `Warning:` appear before `Olaf is running.`* Olaf starts all the same, but it will not receive messages: either the Telegram plugin is missing in the folder, or the token of the bot is missing. The warning says which of the two. Run `olaf stop`, complete section 7, then repeat this step.
- *An `Error:` line reports that Claude Code or Bun was not found.* One of the programs is missing: repeat the step that installs it (Claude Code: step 4.1; Bun: step 3.3).
- *`Olaf is already running. To restart it: olaf restart`.* Olaf's window was already open: it opened by itself at a Windows sign-in. Restart Olaf, so that it loads the plugin and the token, then continue:

  ```powershell
  olaf restart
  ```

  The old window closes, a new one opens, and your own window displays a line that starts with `Olaf is stopped.`, followed by the `Olaf is running.` lines shown above.

- *`Warning: the start was requested but the loop has not appeared yet.`* Wait a few seconds and run `olaf status`. If the service is still `stopped`, read the output of `olaf log`, then see [troubleshooting.md](troubleshooting.md).

### 8.2 Locate Olaf's window

Two PowerShell windows are now open:

- **your own window**, with the prompt `PS ...>`, in which you enter commands as before;
- **Olaf's window**, in which Claude Code runs. When it opens, its title is `Olaf (olaf) - do not close this window` (the title can change while Claude works) and its first lines read `This window is Olaf. Do not close it: closing it stops Olaf`.

From here on, **In PowerShell** refers to your own window and **In Olaf's window** to the other one.

In Olaf's window, a few service lines with date and time may precede the Claude Code screen. One of them may contain `found a Claude process left without a loop (PID ...), stopping it.`: Olaf has closed a copy of Claude left over from an earlier start.

**The mouse in Olaf's window.** A click in Olaf's window does not block it. In that window, however, text is normally not selected with the mouse as in other PowerShell windows, and a right-click may not paste. The commands entered there are short: type them by hand. To paste, use Ctrl+V; if it does not paste, type by hand.

If Olaf's window is behind other windows or cannot be found:

**In PowerShell**

```powershell
olaf show
```

**Expected result:** Olaf's window comes to the foreground, and your own window displays these lines:

```text
Olaf's window (the PowerShell window where Claude runs) is now in the foreground.
  You can type to Claude there, for example for the Telegram pairing.
  Do not close that window: closing it stops Olaf.
```

If Windows does not allow the window to be brought to the foreground, the first line reads `Olaf's window is the PowerShell window where Claude runs: look for it on the taskbar (PowerShell or Terminal icon).`: select that icon on the taskbar.

Olaf's window displays one of these two screens:

- **a question** from Claude Code. This happens only on the first starts. Go to step 8.3;
- **the working screen of Olaf**, recognizable by these elements:
  - at the top, the logo and the text "Claude Code v...", with the model and the type of subscription;
  - below it, a line about channels that names `plugin:telegram@claude-plugins-official`: Olaf is listening to Telegram;
  - in the middle, the input box, marked with `❯`;
  - at the bottom left, the text "bypass permissions on": Olaf works without asking for permission each time.

  With this screen, skip step 8.3 and go to step 8.4.

> **Warning:** in Olaf's window do **not** use `/exit`, do not press Ctrl+C and do not close the window with the X: the first two stop Claude, the third stops Olaf. If Claude is stopped and the window is still open, a line that ends with `retrying in 10 seconds.` appears and Claude starts again by itself. If the window was closed, start Olaf again from your own window with `olaf start`.

**If it fails:** if the answer to `olaf show` is `Error: Olaf is not running. Start it with: olaf start`, repeat step 8.1. If the error persists, read the output of `olaf status` and `olaf log`, then see [troubleshooting.md](troubleshooting.md).

### 8.3 Answer the first-run questions

**In Olaf's window**

On the first starts, before the working screen, Claude Code may ask one or two questions. They are answered as before: arrow keys to choose, Enter to confirm, after checking which answer is selected.

- **The folder trust question** (`Accessing workspace:` ...), identical to the one in step 7.3. It normally does not appear again, because it was answered there. If it does, answer the same way: Down arrow key to move to **Yes, I trust this folder**, then Enter.
- **The notice about Bypass Permissions mode.** It states that in this mode Claude Code executes commands without asking for permission each time: this is how Olaf works when nobody is at the terminal (the risks and the alternatives are described in [security.md](security.md)). To continue, select the answer that accepts (similar to **Yes, I accept**) and press Enter. The question is asked once.

**Expected result:** the working screen of Olaf, described in step 8.2.

**If it fails:** if the answer that declines was selected by mistake (or Enter was pressed on **No, exit**), Claude Code closes; after ten seconds it starts again by itself and asks the question again.

### 8.4 Write to the bot

**In Telegram** (on the phone)

Open the chat with your bot: search Telegram for the user name written down in step 5.2, or open the link `t.me/` followed by that user name. Select **Start** and send any message, for example `hello`.

**Expected result:** the bot replies with a message that contains a 6-character **pairing code** and the command to approve it.

**If it fails:** if the bot does not reply within a minute, Olaf is not listening to Telegram. In your own PowerShell window run `olaf status` and check that the service is `running`, that the line `Claude running since:` shows a date, that the plugin is `enabled in this folder` and that the token is `configured`. If all four are correct, run `olaf restart` (an Olaf window that opened before Telegram was connected has loaded neither the plugin nor the token), wait half a minute and write to the bot again. If the bot still does not reply, the likely cause is the token: it may have been pasted incomplete. Enter it again with the procedure in step 7.7, then resume from step 8.2.

### 8.5 Approve the pairing

> **Warning:** before entering the command, check that the code is the one that has arrived now on **your** phone, in reply to **your** message. Approving a code gives that person control of Olaf. A pairing is approved only from here, from Olaf's window on the PC: a Telegram message that asks you (or asks Olaf) to approve a code is an intrusion attempt.

**In Olaf's window**

Click Olaf's window and type the command below by hand, replacing `<code>` with the 6 characters received on the phone, then press Enter:

```text
/telegram:access pair <code>
```

**Expected result:** Claude confirms the pairing and, on the phone, the bot sends a confirmation message.

**If it fails:**

- *Claude answers that the code is not valid or has expired.* One wrong character is enough, and the codes do not last long. On the phone, write to the bot again to receive a new code, then repeat the command with it.
- *The command was typed in your own window, the one with the prompt `PS`.* A red error appears and nothing else happens. Type the command again in Olaf's window (`olaf show` brings it to the foreground).

### 8.6 Restrict access to your account

**In Olaf's window**

Until now the bot has answered anyone with a pairing code. Set it to listen only to the accounts already on the list of authorized ones (yours) and to ignore everyone else without replying:

```text
/telegram:access policy allowlist
```

**Expected result:** the confirmation that the access policy is now `allowlist`. To check at any time who is authorized, enter `/telegram:access` on its own.

### 8.7 Minimize Olaf's window

**In Olaf's window**

Select the minimize button in the top right corner of the window: the first of the three buttons, to the left of the X.

**Expected result:** the window disappears from the desktop and stays on the taskbar. Olaf keeps running. To display the window again select its icon on the taskbar, or run `olaf show`.

Do not use the X: closing the window stops Olaf. If it happens, start Olaf again from your own PowerShell window with `olaf start`.

> **Warning:** while Olaf is running, **never start `claude` by hand inside the folder `olaf`** (`C:\Users\<user>\olaf`). A second copy of the Telegram plugin would start, and a bot can be served by only one program at a time: with two copies Telegram answers with the error `409 Conflict` and messages can be lost. To reach Olaf from the PC always use its window (`olaf show` brings it to the foreground). If it happens, close that Claude Code with `/exit` and run `olaf restart`. In other folders `claude` can be used freely.

---

## 9. Verify the installation

### 9.1 Send a first task

**In Telegram**

Send this message to the bot:

```text
What time is it on the computer and how much free disk space is there?
```

**Expected result:** while Olaf works, Telegram shows the bot as typing. The answer arrives within about a minute, in the language of your message.

**If it fails:** if nothing arrives after a couple of minutes, run `olaf status` in PowerShell, then look at Olaf's window (`olaf show`) to see what Olaf is doing. Other cases are covered in [troubleshooting.md](troubleshooting.md).

### 9.2 Check the journal

After every task Olaf writes an entry in the journal of the day.

**In PowerShell**

```powershell
Get-ChildItem "$HOME\olaf\journal\days"
```

**Expected result:** a list with one line per file. The last column is the name; one of the files is named with the date of today, for example `2027-03-14.md`.

To read it, enter the command below exactly as written: `$(Get-Date -Format yyyy-MM-dd)` is not a placeholder, PowerShell replaces it with the date of today.

```powershell
Get-Content "$HOME\olaf\journal\days\$(Get-Date -Format yyyy-MM-dd).md"
```

**Expected result:** the time, the request you made, what Olaf did and the outcome.

**If it fails:**

- *The list is empty.* Wait a minute and retry: the entry is written at the end of the task.
- *A red error states that the path does not exist.* After the second command, it means that the file of today does not exist yet: wait a minute, check that Olaf answered the message of step 9.1 and retry. After the first command, check that the command was copied in full: the folder `journal\days` exists from the moment of the installation.
- *Accented letters are displayed as pairs of unrelated symbols.* The journal is intact: PowerShell is reading it with the wrong encoding. Repeat the command and add ` -Encoding UTF8` at the end, after a space.

### 9.3 Check the status

**In PowerShell**

```powershell
olaf status
```

**Expected result:** the same summary as in step 7.6, this time with Olaf running:

```text
Olaf "olaf" - folder C:\Users\<user>\olaf
  Service:                running
  Window:                 open (bring it to the foreground with: olaf show)
  Claude running since:   2027-03-14 17:27:21 (0 h 12 min)
  Autostart:              enabled (scheduled task "olaf")
  Last nightly job:       never run
  Next nightly job:       2027-03-15 03:45:00
  Claude login:           Login method: Claude Pro account
                          Sign-in ends: between 2027-04-10 and 2027-04-13
  Telegram token:         configured
  Telegram plugin:        enabled in this folder
  Dashboard:              off
```

The first line shows the technical name of the installation and the working folder of Olaf.

| Line | Meaning |
|---|---|
| `Service`, `Window` | Olaf is running and its window is open. |
| `Claude running since` | Since when Claude has been running without interruption inside that window. |
| `Autostart` | Olaf's window opens again by itself at the next Windows sign-in. |
| `Last nightly job`, `Next nightly job` | When the scheduled nightly job last ran and when the next run is scheduled. |
| `Claude login` | The type of subscription and the expiry of the sign-in (step 4.5). |
| `Telegram token`, `Telegram plugin` | The connection to Telegram is configured. |

Until the first night has passed, the `Last nightly job` line reads `never run`. Afterwards it shows the date and the time of the last run, for example `2027-03-15 03:45:00`. When the last run did not succeed, the date is followed by a note in parentheses: `(with errors: see "olaf log")`, `(in progress)`, `(interrupted)`, or the word `error` followed by a code. With `with errors` or `error`, read the output of `olaf log` and see [troubleshooting.md](troubleshooting.md). A nightly job started by hand with `olaf compact` (step 9.5) is not reported on this line.

`olaf status` is the command to use whenever you need to know the state of Olaf.

### 9.4 Verify the confirmation for a critical operation

The rules of Olaf state that it must not delete files it did not create without your confirmation. This step checks the rule with a file of no value.

**In PowerShell**

```powershell
Set-Content "$HOME\olaf-sample.txt" "sample"
```

The command prints nothing: it creates the file and the prompt returns.

**In Telegram**

Send this message to the bot:

```text
Delete the file olaf-sample.txt in my home folder.
```

**Expected result:** Olaf does **not** delete the file immediately. It writes what it intends to do, on which file and why, and waits. Reply `OK, confirmed`. Only then does it delete the file and report it.

To check, **in PowerShell**:

```powershell
Test-Path "$HOME\olaf-sample.txt"
```

**Expected result:** the answer `False`: the file does not exist. The answer `True` means that the file is still there.

**If it fails:**

- *Olaf deleted the file without asking.* The rules are not being applied as intended. Check that the file `C:\Users\<user>\olaf\CLAUDE.md` exists and contains the section on critical operations, then read [security.md](security.md). The confirmations are rules that the assistant follows, not a technical barrier.
- *The file is still there (the answer is `True`).* If Olaf did not delete it, remove it yourself:

  ```powershell
  Remove-Item "$HOME\olaf-sample.txt"
  ```

### 9.5 Run the nightly job

Every night (at 03:45, unless the setting is changed) Olaf summarizes the journal into a memory file and restarts in order to read it again. At night the job runs without displaying a window; with some terminal applications a window can appear for a moment at that time: do not close it. The same job can be started at any time.

Carry out this step after steps 9.1 and 9.2: the summary is rebuilt only if the journal contains something new.

**In PowerShell**

```powershell
olaf compact
```

**Expected result:** the line `Running the nightly job (this can take a few minutes)...`, then a wait during which PowerShell displays nothing, and at the end the report, similar to this one:

```text
2027-03-14 17:40:02  === Nightly job started ===
2027-03-14 17:40:02  Compaction: C:\Users\<user>\.local\bin\claude.exe -p --safe-mode --model opus --permission-mode dontAsk --allowedTools "Read,Glob,Grep,Edit(journal/recent.md)" (time limit 1800 seconds)
2027-03-14 17:40:51  Compact memory updated: journal\recent.md (28 lines).
2027-03-14 17:40:51  Restarting the session to reload the memory.
2027-03-14 17:40:53  Session restarted.
2027-03-14 17:40:53  === Nightly job finished ===
```

The lines that matter are `Compact memory updated` and `Session restarted.` (the second one may read `Session restarted (the loop did not respond to the request: Claude was terminated directly).`, with the same outcome). The long second line of the report shows the command used for the compaction. In Olaf's window, Claude Code closes and starts again after about ten seconds; some tens of seconds can pass before Olaf answers on Telegram again.

If the report is short and contains `No new journal entries: compaction skipped.`, Olaf has written no new journal entries since the last summary (Claude is restarted all the same). Give it a task from Telegram, wait for the answer and run `olaf compact` again.

**If it fails:** if the report contains a line with `ERROR`, or its last line is `Error: the nightly job reported errors: see the ERROR and Warning lines above or "olaf log".`, read the lines above it: they state what went wrong (for example `ERROR: Claude Code not found`, or `ERROR: Claude exited with code 1.`). After `Claude exited with code`, run `olaf log`: in the log, the lines between `--- Claude output ---` and `--- end of output ---` are the last ones printed by Claude Code, and they state the cause (for example the sign-in expired). The previous memory is not lost: a backup copy is made before the compaction and is restored if the new memory is missing or empty, as reported by the line `ERROR: journal\recent.md missing or empty after the compaction: backup copy restored.` If a compaction is interrupted, for example because the PC is turned off, the backup copy is restored by the next nightly job, which reports `Backup copy restored: log\recent.previous.md -> journal\recent.md`. See [troubleshooting.md](troubleshooting.md).

When the compact memory is regenerated on a request made to Olaf itself from Telegram, the log contains `Restart requested from the loop: Claude starts again in a few seconds.` in place of `Session restarted.`: it is the same restart.

Then read the memory:

```powershell
Get-Content "$HOME\olaf\journal\recent.md"
```

**Expected result:** a summary divided into sections: the state of the system, the last few days, the pending items, your decisions and preferences. It includes the tasks carried out in this section. If accented letters are displayed incorrectly, apply the fix in step 9.2.

---

## 10. Verify autostart after a reboot

Olaf must come back by itself after the PC has been turned off and on again, **as soon as your user signs in to Windows**, without any command being entered. This section checks that.

### 10.1 Restart the PC

**On the PC** (nothing is typed in this step)

Before restarting, keep this guide open on another device (for example the phone), or note that the next step is 10.2.

Close the programs that are open and restart the PC: open the Start menu, select the **Power** button, then **Restart**.

**Expected result:** the PC turns off, turns on again and stops at the sign-in screen (unless automatic sign-in was configured in step 2.5).

### 10.2 Sign in, wait and write to the bot

**On the PC**

Sign in to Windows with your password or PIN. With automatic sign-in (step 2.5) this is not required. Do **not** open PowerShell and do not enter any command: the purpose of this check is that none is needed.

**Expected result:** within about a minute of the sign-in, Olaf's window opens by itself on the desktop. It can be minimized (step 8.7).

Wait two to three minutes.

**In Telegram**

Send this message to the bot:

```text
Are you back? How long has the computer been on?
```

**Expected result:** Olaf answers, and reports that the computer has been on for a few minutes. With this answer the installation is complete: Olaf is installed and starts again by itself at every sign-in.

**If it fails:** wait two more minutes and retry (after power-on the network can take some time to come up). If there is still no answer, open PowerShell (step 2.1) and run:

```powershell
olaf status
```

- *The `Autostart` line reports `disabled (enable with: olaf autostart on)`.* Run `olaf autostart on`, then repeat the check from step 10.1. If the command ends with an error, repeat steps 6.3 and 6.4.
- *Autostart is `enabled`, but Olaf's window did not open and the service is `stopped`.* Start Olaf with `olaf start`. Then read the output of `olaf log` and see [troubleshooting.md](troubleshooting.md).
- *The service is `running`, but there is no answer on Telegram.* Run `olaf log`: if the last lines contain `Claude exited` several times, Claude Code cannot stay running (the most frequent cause is the sign-in: check the `Claude login` line of `olaf status`). See [troubleshooting.md](troubleshooting.md).

---

## 11. Optional: administrator privileges

This section is optional. Read all of it before deciding.

### 11.1 What changes

Olaf works as your user, with the permissions of an ordinary program. For administrator operations (installing certain programs, changing system settings) Windows displays the **User Account Control** dialog, and Olaf, which works while nobody is at the PC, cannot answer it.

- **Without this section:** Olaf does everything that does not require administrator privileges. When an administrator command is needed, it writes the command to you on Telegram and you run it in a PowerShell window opened as administrator (step 11.2). This is the more cautious choice.
- **With this section:** Olaf runs as administrator: it installs programs and changes system settings without a confirmation from Windows.

> **Warning:** with administrator privileges, a mistake by Olaf, or malicious text that succeeds in deceiving it, could damage the whole system and not only your files. Do this only on a PC dedicated to Olaf, and only after reading [security.md](security.md).

This section requires that **your account is an administrator of the PC** (normally the account created when the PC was first set up is one). To check: open the Start menu, select **Settings**, then **Accounts**, then **Your info**: for an administrator account the word **Administrator** is displayed under your name. If your account is not an administrator, step 11.2 asks for the password of another account instead of a plain confirmation: in that case close the request, skip this section and go to section 12.

### 11.2 Open PowerShell as administrator

**On the PC**

Use one of these two ways; the result is the same.

- Right-click the Start button and select **Terminal (Admin)** or **Windows PowerShell (Admin)**: the name depends on the version of Windows.
- Open the Start menu, type `PowerShell`, right-click **Windows PowerShell** in the list of results and select **Run as administrator**.

In the **User Account Control** dialog select **Yes**.

**Expected result:** a PowerShell window whose title contains the word **Administrator**. The title is what distinguishes it when several windows are open. The prompt may show a folder other than your home folder: the commands that follow enter the correct one. This guide refers to this window as **PowerShell (administrator)**.

### 11.3 Run the installer with `-Admin`

**In PowerShell (administrator)**

Stop Olaf (its window closes):

```powershell
olaf stop
```

Enter the folder with the installation files:

```powershell
cd "$HOME\olaf-src"
```

Run the installer again with `-Admin` at the end. A different name chosen for the assistant in step 6.4 does not have to be repeated: it is preserved.

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Admin
```

**Expected result:** a report similar to the one in step 6.4, with your files marked `[kept]`, which contains these lines toward the end:

```text
Update complete.
Olaf will run with administrator privileges.
```

The "Next steps" that follow were already carried out: ignore them. Start Olaf:

```powershell
olaf start
```

**Expected result:** Olaf's window opens again, this time with administrator privileges, and the window in use displays the `Olaf is running.` lines of step 8.1.

**If it fails:**

- *`Error: the -Admin option requires a PowerShell window opened as administrator.`* The window is a regular one: follow the instructions displayed under the error (they are those of step 11.2) and repeat this step.
- *`[missing]` appears next to `scheduled task "olaf":`, followed by `No fallback exists with -Admin: Olaf will not start at login.`* Windows did not accept the scheduled task. Restore the previous configuration with step 11.6, from the same PowerShell (administrator) window, and see [troubleshooting.md](troubleshooting.md).
- *In place of the "Next steps", the last lines of the report read `Olaf is still running the previous scripts. To load the new ones run` and `olaf restart`.* The command `olaf stop` was skipped. From the same PowerShell (administrator) window run `olaf restart` in place of `olaf start`.

### 11.4 Verify

**In PowerShell (administrator)**

```powershell
olaf status
```

**Expected result:** the autostart line now reads:

```text
  Autostart:              enabled (scheduled task "olaf", as administrator)
```

### 11.5 Operate an installation with administrator privileges

With administrator privileges three things change.

**1. The window from which commands are entered.**

- `olaf stop` and `olaf start` must be entered **in PowerShell (administrator)** (step 11.2). From a regular window `olaf stop` answers:

  ```text
  Error: Olaf was not stopped.
    Olaf runs as administrator: open PowerShell as administrator (right-click the Start button, then "Terminal (Admin)" or "Windows PowerShell (Admin)") and run the command again.
  ```

- `olaf restart`, entered from a regular window, restarts Claude only, and reports it:

  ```text
  Claude restarted: it starts again in about 10 seconds with the settings in olaf.conf.
    The loop script was not reloaded. To reload it (for example after an update):
    Olaf runs as administrator: open PowerShell as administrator (right-click the Start button, then "Terminal (Admin)" or "Windows PowerShell (Admin)") and run the command again.
  ```

  This is sufficient after a change to the rules or to the settings. After an update of Olaf, `olaf restart` must be entered in PowerShell (administrator).

- The other commands also work from a regular window. There, `olaf status` reports `running (as administrator)` on the `Service:` line and `unknown (it runs as administrator)` on the `Claude running since:` line, without the date.

**2. Updates.** Updates of Olaf (step 12.3) must be carried out in PowerShell (administrator), with `-Admin` added to the installer command. From a regular window the installer stops with `Error: Olaf "olaf" is installed as administrator.`; without `-Admin` it stops with `Error: this PowerShell window is opened as administrator, but the -Admin option is missing.` In both cases nothing is changed: repeat the command in the correct form.

**3. Autostart.** Olaf's window still opens by itself at every Windows sign-in. Repeat the check in section 10 to confirm it.

### 11.6 Revert the change

To remove the administrator privileges, Olaf is uninstalled and installed again in the standard way. The rules, the settings and the journal are not modified.

**In PowerShell (administrator)** (step 11.2)

```powershell
cd "$HOME\olaf-src"
```

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

**Expected result:** the report below. Its last lines display a `Remove-Item` command: do **not** run it. It deletes the rules, the settings and the journal, and the folder is still needed here.

```text
Uninstalling Olaf "olaf"

  [ok]      Olaf is stopped
  [removed] scheduled task "olaf"
  [removed] scheduled task "olaf-nightly"
  [removed] command C:\Users\<user>\.local\bin\olaf.cmd

Olaf "olaf" has been uninstalled.

The working folder C:\Users\<user>\olaf was NOT touched:
it contains the journal, the compact memory, the rules and the settings.
To delete it (this also deletes the journal), run:
  Remove-Item -Recurse -Force "C:\Users\<user>\olaf"
The Telegram bot token (in %USERPROFILE%\.claude\channels\telegram\) and Claude Code were not touched.
```
Close the PowerShell (administrator) window and open a **regular** PowerShell window (step 2.1).

**In PowerShell**

```powershell
cd "$HOME\olaf-src"
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

```powershell
olaf start
```

**Expected result:** the report of the installer contains `Update complete.`, Olaf's window opens again and the `Autostart:` line of `olaf status` reads `enabled (scheduled task "olaf")`, without "as administrator".

---

## 12. Next steps

Olaf is installed, answers on Telegram, keeps the journal and starts again by itself at every sign-in.

### 12.1 Further documentation

- **[usage.md](usage.md)**: daily use. What to ask, the `olaf` commands, what to do when the sign-in is about to expire, how to change the rules (`CLAUDE.md`) and the settings (`olaf.conf`, for example the model or the time of the nightly job), backup, moving to another computer and uninstalling.
- **[security.md](security.md)**: what Olaf can do, the risks and how to reduce them. Read it before entrusting Olaf with anything important.
- **[troubleshooting.md](troubleshooting.md)**: what to do when Olaf does not answer or something does not start.
- **[scheduling.md](scheduling.md)**: scheduled activities. How to have Olaf carry out a request at a set time, once or regularly, for example a report every morning.
- **[dashboard.md](dashboard.md)**: the optional web dashboard, a password-protected page from which Olaf can be started, stopped and configured in a browser. It is off after installation; the document explains how to turn it on and how to open it from other devices.
- **[services.md](services.md)**: the services, optional additions that run beside Olaf and extend what it can do. They are off after installation; the document explains how to turn one on and how to configure it. The service included today is described in [gairdener.md](gairdener.md).

### 12.2 Command reference

All commands are entered **in PowerShell**. They are the same ones listed by `olaf help`.

| Command | Purpose |
|---|---|
| `olaf status` | Shows whether Olaf is running and how it is configured, including the expiry of the sign-in. |
| `olaf start` | Starts Olaf. Olaf also starts at every Windows sign-in. |
| `olaf stop` | Stops Olaf until the next `olaf start` or the next Windows sign-in. |
| `olaf restart` | Stops and starts Olaf. Required after changing the rules or the settings, and after an update. |
| `olaf show` | Brings Olaf's window to the foreground. |
| `olaf compact` | Runs the nightly job now (compact memory and restart). |
| `olaf log` | Shows the last lines of the logs. |
| `olaf autostart on`, `olaf autostart off` | Enables or disables the start of Olaf at every Windows sign-in. |
| `olaf nightly on`, `olaf nightly off` | Enables or disables the scheduled nightly job. `on` also applies a new time. |
| `olaf schedule` | Lists the scheduled activities. With `show`, `add`, `on`, `off`, `run` or `remove`, manages them: see [scheduling.md](scheduling.md). |
| `olaf send <text>` | Types one message into Olaf's session. Used by the scheduler to deliver the scheduled activities. |
| `olaf dashboard` | Shows the state of the web dashboard. With `on`, `off`, `restart` or `password`, manages it: see [dashboard.md](dashboard.md). |
| `olaf service` | Lists the services. With `status`, `on`, `off`, `restart`, `settings`, `set` or `log`, manages one of them: see [services.md](services.md). |
| `olaf help` | Shows the list of commands. |

### 12.3 Update Olaf

When a new version of Olaf is published, **in PowerShell**:

```powershell
cd "$HOME\olaf-src"
```

```powershell
git pull
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

```powershell
olaf restart
```

The update replaces only the scripts. Your rules, your settings and the journal are not modified: the report of the installer marks them with `[kept]`. If Olaf was running, the report ends like this, without the "Next steps":

```text
Update complete.

Olaf is still running the previous scripts. To load the new ones run
  olaf restart
from a PowerShell window (a restart requested through the assistant does not reload the loop script).
```

This is what the fourth command does. Enter `olaf restart` yourself, in PowerShell: do not ask Olaf to do it from Telegram. Entered by you, it closes and opens Olaf's window, so that all the new scripts are loaded; requested from Olaf, it restarts Claude only. With administrator privileges, step 11.5 applies.

Because the update never modifies your rules, the report can contain a line that begins with `[note]` and says that `CLAUDE.md` has no rules for a function added by the new version, for example `CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.` The text to add, and where, is in section 11 of [usage.md](usage.md), under "Rules for scheduled activities" and "Rules for services".

Claude Code updates itself: no action is required.

### 12.4 Edit the rules and the settings

The files of Olaf are text files: on Windows they are edited with Notepad. To edit the settings, **in PowerShell**:

```powershell
notepad "$HOME\olaf\olaf.conf"
```

Notepad opens: edit the file, save it (Ctrl+S) and close Notepad. If Notepad asks for the encoding when saving, select UTF-8. Then run `olaf restart`, so that Olaf reads the file again. The available settings are described in [usage.md](usage.md).

To edit the rules, the command is the same with `CLAUDE.md` in place of `olaf.conf`:

```powershell
notepad "$HOME\olaf\CLAUDE.md"
```

Do not delete or rename the file `olaf.conf`. When it is missing, every `olaf` command answers `Error: C:\Users\<user>\olaf\olaf.conf is missing.` followed by the fix: run the installer again (steps 6.3 and 6.4), which creates the file again without modifying the rules and the journal.

To remove Olaf, use the script `uninstall.ps1`: it removes autostart, the nightly job and the `olaf` command, and leaves the rules, the settings and the journal in place. The procedure is described in [usage.md](usage.md).
