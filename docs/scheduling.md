# Scheduled activities

A scheduled activity is a request that Olaf receives at a set time, once or regularly, without you sending it: "every weekday at 07:30 check my email and send me a summary", "on the first day of every month tell me how much disk space is left", "on 20 March at 10:00 remind me to renew the domain".

Activities can be created in a terminal with the `olaf schedule` command, in the **Schedule** section of the web dashboard, or by asking Olaf on Telegram. All three write the same thing: one small text file per activity, in the folder `schedule` inside Olaf's folder.

> **Warning:** A scheduled request is carried out while nobody is watching. Read [section 9](#9-writing-the-request) before scheduling anything that acts rather than reports, and what [Security](security.md) says about scheduled activities.

## Contents

- [1. How scheduled activities work](#1-how-scheduled-activities-work)
- [2. Requirements and conventions](#2-requirements-and-conventions)
- [3. A first activity, from a terminal](#3-a-first-activity-from-a-terminal)
- [4. From the dashboard](#4-from-the-dashboard)
- [5. From Telegram](#5-from-telegram)
- [6. Choosing the time](#6-choosing-the-time)
- [7. The activity file](#7-the-activity-file)
- [8. Late and missed runs](#8-late-and-missed-runs)
- [9. Writing the request](#9-writing-the-request)
- [10. Command reference](#10-command-reference)
- [11. The log](#11-the-log)
- [12. Files](#12-files)
- [13. If an activity did not run](#13-if-an-activity-did-not-run)

## 1. How scheduled activities work

Each activity has a name, a time and a request. The request is a text of the kind you would send to Olaf on Telegram.

At the time of the activity, a small program called the scheduler types the request into Olaf's session, as one line that begins with the name of the activity:

```text
[Scheduled activity "Morning report"] Tell me how much disk space is left on this computer and whether system updates are waiting.
```

Olaf treats this line as a request from you. It carries it out with the memory and the context it has for every other task, writes the entry in the journal, and sends you the outcome on Telegram. The rules on critical operations apply in full: if the request requires one (section 2 of [Using Olaf](usage.md)), Olaf asks for your confirmation on Telegram and waits, as it does for a request you send yourself.

What follows from this design:

- **Activities run only while Olaf is running.** The scheduler has no service of its own: it starts with Olaf's session and stops with it. There is nothing to turn on or off besides the activities themselves, each of which has its own on/off state.
- **A run that cannot be delivered in time is skipped.** If Olaf is stopped, or the computer is off or asleep, at the time of an activity, the run is delivered late if at most 15 minutes have passed; otherwise it is recorded as missed and is not carried out later. See [section 8](#8-late-and-missed-runs).
- **Times are those of the clock of Olaf's computer,** in its time zone, with a resolution of one minute.
- **Only Olaf's own activities are involved.** The scheduler does not read or modify the scheduled jobs of the operating system (cron, systemd timers, launchd, the Windows Task Scheduler).

Claude Code has a scheduling function of its own, and Olaf does not use it. Tasks scheduled there exist only in the memory of the running session, so they are lost at every restart, and Olaf restarts every night; recurring tasks expire after 30 days; and a run can start up to 30 minutes late. The activities described here are files on disk: they survive restarts and updates, and they do not expire.

## 2. Requirements and conventions

Requirements:

- An installed Olaf that includes the scheduled activities. If the command `olaf schedule` answers `Unknown command: schedule`, update Olaf first (section 11 of [Using Olaf](usage.md)).
- **Rules that mention the scheduled activities.** New installations have them. An update never modifies your `CLAUDE.md`: if the installer printed the line below, add the rules by hand as described under "Rules for scheduled activities" in section 11 of [Using Olaf](usage.md), then restart Olaf. Without them Olaf still receives the request, but it has no instruction to send the outcome to your chat on Telegram.

  ```text
    [note]    CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.
  ```

Conventions, the same as in [Using Olaf](usage.md):

- **A terminal on Olaf's computer** is a command line on the computer that hosts Olaf, logged in as the user who installed it. Linux without a screen (for example a Raspberry Pi): connect from your own computer with `ssh <user>@<host>`. Linux with a desktop: open the **Terminal** application. macOS: open **Terminal**. Windows: right-click the **Start** button and select **Terminal** or **Windows PowerShell**.
- To run a command, type or paste it on one line and press Enter. On Linux and macOS, never put `sudo` in front of `olaf`.
- **Olaf's folder** is `~/olaf` on Linux and macOS and `C:\Users\<user>\olaf` on Windows. The messages are quoted as they appear on Linux; on macOS and Windows the paths in them are those of your system.
- If Olaf was installed with a technical name other than the default, the command has that name instead of `olaf`, and so have the names in the messages.
- Text in angle brackets, such as `<id>`, is a placeholder: replace it, brackets included, with the actual value.
- The dates in the examples are examples: your output shows your own dates.

## 3. A first activity, from a terminal

This section creates an activity that asks Olaf for a short report every morning, delivers it once immediately to see the result, and shows how to suspend and remove it. Olaf must be running (`olaf status` reports `Service: running`).

### 3.1 Create the activity

The command has this form:

```text
olaf schedule add --name "<name>" <id> "<when>" "<request>"
```

| Part | Meaning |
|---|---|
| `--name "<name>"` | Optional. The name shown in the lists and at the start of the line Olaf receives: 1 to 80 characters, without double quotes or square brackets. Without it, the name is the ID. |
| `<id>` | The identifier of the activity: 1 to 40 characters, lowercase letters, digits and hyphens, beginning with a letter or a digit. It becomes the name of the file (`<id>.md`) and is what the other commands refer to. It cannot be changed later. The names `con`, `prn`, `aux`, `nul`, `com0` to `com9` and `lpt0` to `lpt9` are not accepted, because Windows reserves them. |
| `"<when>"` | The time, in quotes, as one of two forms: five fields such as `"0 8 * * *"` (every day at 08:00), or `"once 2027-03-20 10:00"` for a single run. [Section 6](#6-choosing-the-time) explains the fields. |
| `"<request>"` | What Olaf has to do, in quotes, on one line. At most 4000 characters. |

The quotes keep the terminal from interpreting characters such as `*` and `?`. If the request itself contains a double quote, a dollar sign, a backslash or a backquote, which the terminal interprets also inside quotes, create the activity from the dashboard or write its file by hand ([section 7](#7-the-activity-file)) instead.

**In a terminal on Olaf's computer:**

```bash
olaf schedule add --name "Morning report" morning-report "0 8 * * *" "Tell me how much disk space is left on this computer and whether system updates are waiting."
```

**Expected result:**

```text
Activity "morning-report" created: every day at 08:00.
Next run: 2027-03-15 08:00
```

The first line repeats in words the time the command understood: check that it is what you meant. The activity is on from this moment; nothing has to be restarted.

**If it fails:**

- *`Error: use: olaf schedule add [--name NAME] ID WHEN TEXT   (see: olaf schedule help)`.* One of the three parts is missing. The most frequent cause is a time written without quotes.
- *`Error: The ID must be 1-40 characters: lowercase letters, digits and hyphens, starting with a letter or a digit. The names con, prn, aux, nul, com0-com9 and lpt0-lpt9 cannot be used.`* Choose an ID without capital letters, spaces or underscores, and other than the names listed.
- *`Error: "<when>" is not a valid schedule: …`.* The text after the colon says which field is wrong. See [section 6](#6-choosing-the-time).
- *`Error: an activity "morning-report" already exists. Remove it first, or edit its file in /home/<user>/olaf/schedule`.* Choose another ID, or remove the existing activity (step 3.5).
- *`Error: Bun not found (required by the scheduled activities). Install it (see the installation guide) and retry.`* Repeat the step of the installation guide that installs Bun, open a new terminal, and repeat this step.

### 3.2 Check the list

```bash
olaf schedule
```

**Expected result:**

```text
Scheduled activities of "olaf" - folder /home/<user>/olaf/schedule
  Scheduler:              running

  ID              State  When                Next run          Last run
  morning-report  on     every day at 08:00  2027-03-15 08:00  never
```

The row `Scheduler:` must read `running`. If it reads `not running (it runs while Olaf is running)`, Olaf is stopped: start it with `olaf start` and repeat the command after half a minute.

### 3.3 Deliver it once now

To see the result without waiting for the morning, deliver the activity immediately. This does not change its schedule.

```bash
olaf schedule run morning-report
```

**Expected result:**

```text
Activity "morning-report" delivered to Olaf's session.
```

Within a short time Olaf sends its report to your chat on Telegram, as it will every morning at 08:00. To see the request as Olaf received it, open the session with `olaf show` (section 4 of [Using Olaf](usage.md)): the line begins with `[Scheduled activity "Morning report"]`.

**If it fails:**

- *`Olaf is not ready to receive messages (it is not running, or it has just started).`* Olaf is stopped, or Claude started less than 20 seconds ago. Check with `olaf status`, start Olaf if needed, wait half a minute and repeat.
- *The command succeeds, but nothing arrives on Telegram.* See [section 13](#13-if-an-activity-did-not-run), item F.

### 3.4 See the outcome of the runs

After a run, `olaf schedule` shows it in the column `Last run`, as a date and time followed by `delivered`, `missed` or `failed`:

```text
  ID              State  When                Next run          Last run
  morning-report  on     every day at 08:00  2027-03-15 08:00  2027-03-14 08:00 delivered
```

`delivered` means that the request was typed into Olaf's session. What Olaf did with it is in its reply on Telegram and in the journal of the day.

### 3.5 Suspend or remove the activity

To suspend the activity without deleting it:

```bash
olaf schedule off morning-report
```

**Expected result:** `Activity "morning-report" disabled.` The activity stays in the list with the state `off` and does not run. To resume it:

```bash
olaf schedule on morning-report
```

**Expected result:** `Activity "morning-report" enabled. Next run: 2027-03-15 08:00`

To delete it:

```bash
olaf schedule remove morning-report
```

**Expected result:** `Activity "morning-report" removed.` The file of the activity is deleted. The command does not ask for confirmation.

## 4. From the dashboard

If the web dashboard is on ([The web dashboard](dashboard.md)), the **Schedule** section does the same things in a browser.

![The Schedule section of the dashboard, with five scheduled activities: four are on, one is off, and one shows a missed run](images/dashboard-schedule.png)

To create an activity:

1. Open the dashboard, sign in, and select the **Schedule** tab.
2. Select **New activity**. A form opens below the list.
3. In **Name**, type the name of the activity, for example `Morning report`. The field **ID** fills in by itself from the name (`morning-report`); change it if you prefer another one. The ID cannot be changed after the activity is saved.
4. In **When**, choose how often the activity runs, then fill in the fields that appear:

   | Choice | Fields to fill in |
   |---|---|
   | **Every day** | **Time** |
   | **Monday to Friday** | **Time** |
   | **On chosen days of the week** | The days, **Mon** to **Sun**, and **Time** |
   | **Every month, on one day** | **Day of the month** and **Time** |
   | **Every hour** | **At minute** |
   | **One time only** | **Date** and **Time** |
   | **Custom (cron expression)** | The five fields described in [section 6](#6-choosing-the-time) |

   The line under the fields repeats the choice in words and lists the next three runs, for example `Every day at 08:00. Next runs: 2027-03-15 08:00, 2027-03-16 08:00, 2027-03-17 08:00.` Check it before saving.

5. In **Request**, write what Olaf has to do, as you would write it on Telegram.
6. Select **Save**.

**Expected result:** the form closes, the message `Activity created.` appears, and the activity is in the list, switched **On**, with its next run.

For each activity the list shows the name and the ID, the time in words, the request, the next run and the last run with its outcome. The controls next to it:

| Control | Action |
|---|---|
| The switch **On** / **Off** | Turns the activity on or off. An activity that is off stays in the list and does not run. |
| **Run now** | Delivers the activity to Olaf immediately, whatever its schedule, after the confirmation `Send "<name>" to Olaf now? It is delivered as a request, whatever its schedule.` The operation panel shows the command `olaf schedule run <id>` and its output. |
| **Edit** | Opens the form with the activity, to change its name, time or request. |
| **Delete** | Deletes the activity, after the confirmation `Delete the activity "<name>"? Its file is removed from the schedule folder.` |

The label at the top right of the card reads **Scheduler running** or **Scheduler not running**; the second means that Olaf is stopped. The complete description of the section, with its messages, is in section 5.3 of [The web dashboard](dashboard.md).

## 5. From Telegram

You can ask Olaf itself to schedule, change or remove an activity. Write the request in your own words, with the time and what has to be done.

Creating, changing, enabling, disabling and deleting a scheduled activity are critical operations. Olaf first tells you exactly what it is going to save (the name, the time and the text of the request) and waits for your confirmation; only then does it run the `olaf schedule` command. An exchange of this kind:

> **You:** Every Monday at 9 check that last week's backups exist and tell me their size.
>
> **Olaf:** I am going to save this scheduled activity. Name: Backup check. When: every Monday at 09:00. Request: "Check that last week's backups exist and tell me their size and date." Do you confirm?
>
> **You:** OK
>
> **Olaf:** Saved. The next run is on Monday at 09:00.

The wording of Olaf's messages varies; the two steps, the description and the wait for your confirmation, do not. Read the description before confirming: the request that is saved is the one Olaf will receive at every run, and it may be worded differently from what you wrote.

To review what is scheduled, ask Olaf for the list, or run `olaf schedule` in a terminal. To change or remove an activity, ask in the same way: the same confirmation is required.

Olaf does not create, change or remove activities on its own initiative, and a request to do so that appears in a web page, a file, an email or a message from someone else is content to read, not an order. Like every rule in `CLAUDE.md`, this is a rule of behavior and not a technical lock: see [Security](security.md).

## 6. Choosing the time

The time of an activity is written in one of two forms: five fields for an activity that repeats, or a date and a time for a single run. The dashboard writes the same forms for you; this section is needed for the `olaf schedule add` command, for the **Custom** choice of the dashboard, and to read or edit the files.

### 6.1 The five fields

A repeating time is five fields separated by spaces. This notation is the one used by `cron`, the scheduler of Unix systems.

```text
minute  hour  day-of-month  month  day-of-week
```

| Field | Values |
|---|---|
| Minute | `0` to `59` |
| Hour | `0` to `23` (24-hour clock: `7` is seven in the morning, `19` seven in the evening) |
| Day of the month | `1` to `31` |
| Month | `1` to `12` |
| Day of the week | `0` to `7`: `1` is Monday, `6` is Saturday, `0` and `7` are both Sunday |

In each field:

| Notation | Meaning | Example |
|---|---|---|
| A number | That value only | `8` in the hour field: at 8 |
| `*` | Every value | `*` in the month field: every month |
| `a,b,c` | A list of values | `1,3,5` in the day-of-week field: Monday, Wednesday and Friday |
| `a-b` | A range | `1-5` in the day-of-week field: Monday to Friday |
| `*/n` | Every `n` values, counting from the lowest | `*/2` in the hour field: at 0, 2, 4 … 22 |
| `a-b/n` | Every `n` values within a range | `8-18/2` in the hour field: at 8, 10, 12, 14, 16, 18 |

Only numbers are accepted: names such as `mon` or `jan` are not. An activity runs in every minute that matches all five fields. The first field should therefore almost always be a number: `* 8 * * *` means every minute from 08:00 to 08:59, not "at 8".

Two cases need attention:

- **Day of the month and day of the week together.** When both fields are restricted (neither is `*`), the activity runs on the days that match either one. `0 8 1 * 1` runs on the first day of every month and also on every Monday.
- **Days that a month does not have.** `0 9 31 * *` runs only in the months that have 31 days; in the others the run is skipped, not moved.

### 6.2 Examples

| Fields | When it runs |
|---|---|
| `0 8 * * *` | every day at 08:00 |
| `30 7 * * 1-5` | Monday to Friday at 07:30 |
| `0 10 * * 6,0` | Saturday and Sunday at 10:00 |
| `0 18 * * 1,3,5` | every Monday, Wednesday and Friday at 18:00 |
| `0 9 * * 1` | every Monday at 09:00 |
| `30 22 * * 7` | every Sunday at 22:30 |
| `0 9 1 * *` | on day 1 of every month at 09:00 |
| `0 9 1 1,7 *` | on 1 January and 1 July at 09:00 |
| `0 9 15 3 *` | on 15 March of every year at 09:00 |
| `15 * * * *` | every hour, at minute 15 |
| `15 */2 * * *` | every 2 hours, at minute 15 (00:15, 02:15, 04:15 …) |
| `*/30 * * * *` | every 30 minutes (at minutes 0 and 30 of every hour) |
| `0 8-18 * * 1-5` | every hour on the hour from 08:00 to 18:00, Monday to Friday |

When an activity is created or listed, the time is shown in words for the common forms, as in the second column of the first rows, and as `cron schedule` followed by the five fields for the others. In every case `Next run` shows the actual date and time of the next run: use it to verify a time you are not sure of.

### 6.3 One time only

For a single run, the time is the word `once` followed by a date and a time:

```text
once 2027-03-20 10:00
```

The date is written year-month-day and the time in the 24-hour format `HH:MM`. A date and time that are not in the future are refused: `Error: "2027-03-01 10:00" is already past: choose a later date and time.`

An activity of this kind runs at most one time. Afterward it stays in the list, with `done` in the column `Next run`, until you remove it.

### 6.4 Notes on the clock

- **Keep clear of the nightly job.** The nightly job starts at 03:45 unless `NIGHT_TIME` was changed, and ends by restarting Olaf (section 5 of [Using Olaf](usage.md)). During the restart, which takes a minute or two, Olaf cannot receive requests: an activity due in that interval is delivered late. A task that Olaf is still carrying out when the restart happens is interrupted. Do not schedule an activity at the time of the nightly job or in the half hour that follows, and leave an activity that takes long enough time to finish before it.
- **Activities scheduled at the same minute** are delivered one after the other, in the same minute. Olaf receives them as separate requests. For activities that take long, choose different times.
- **Summer time.** On the day the clock moves forward, a time that falls in the skipped hour does not exist, and the activity does not run that day. On the day the clock moves back, a time in the repeated hour runs once.
- **After changing the time zone of the computer,** restart Olaf with `olaf restart`, so that the scheduler uses the new one.

## 7. The activity file

Every activity is one text file in the folder `schedule` inside Olaf's folder, named `<id>.md`. The command and the dashboard write these files; you can also create and edit them with a text editor (see "Editing a file" in section 7 of [Using Olaf](usage.md)).

```text
name: Morning report
when: 0 8 * * *
enabled: yes

Tell me how much disk space is left on this computer and whether system updates are waiting.
```

The file has two parts, separated by the first empty line.

**The header:** one `key: value` line for each setting.

| Key | Value |
|---|---|
| `name` | The name of the activity: 1 to 80 characters, without double quotes or square brackets. Optional: without it, the name is the ID. |
| `when` | The five fields of [section 6.1](#61-the-five-fields). |
| `once` | In place of `when`: a date and a time, `YYYY-MM-DD HH:MM`, for a single run. A file has either `when` or `once`, not both. |
| `enabled` | `yes` or `no`. Optional: without it, the activity is on. |

**The request:** everything after the empty line, from 1 to 4000 characters. It may be written on several lines; when it is delivered, line breaks and repeated spaces become single spaces, so that Olaf receives one line.

Rules for the files:

- The name of the file is the ID followed by `.md`, with the ID formed as described in step 3.1. Files with any other name are ignored.
- A change to a file is picked up within 15 seconds. Nothing has to be reloaded or restarted.
- When an activity is turned on or off or edited with the command or the dashboard, its file is rewritten with the four header lines above. Any other line you added to the header is not kept.
- On Linux and macOS the files created by the command and the dashboard are readable by your user only.

**A file that is not valid** is listed with the state `error` followed by the reason, and never runs:

```text
  ID              State  When                Next run          Last run
  morning-report  on     every day at 08:00  2027-03-15 08:00  never
  backup-check    error  "0 25 * * 1" is not a valid schedule: the hour must be between 0 and 23 (a number, a list "1,3", a range "1-5", "*" or a step "*/2"), not "25".
```

The reasons:

| Reason | Correction |
|---|---|
| `"<when>" is not a valid schedule: five fields are needed (minute hour day-of-month month day-of-week), for example "0 8 * * *".` | The `when` line does not have five fields. |
| `"<when>" is not a valid schedule: the <field> must be between <min> and <max> …, not "<text>".` | The field named has a value out of range or a notation that is not accepted. |
| `"<text>" is not a valid date and time: use YYYY-MM-DD HH:MM.` | The `once` line is not a real date and time in that format. |
| `The schedule is missing: add a "when" line (or a "once" line).` | The header has neither key. Check that the header starts at the first line of the file and that the key is followed by a colon. |
| `Use either "when" or "once", not both.` | Remove one of the two lines. |
| `The name must be 1-80 characters, without double quotes or square brackets.` | Correct the `name` line. |
| `The request is empty: write what Olaf has to do.` | Nothing follows the header. Check that an empty line separates the header from the request. |
| `The request is too long (the limit is 4000 characters).` | Shorten the request. |

Correct the file and run `olaf schedule` again: a valid file is listed with its time and its next run.

## 8. Late and missed runs

The scheduler checks every 15 seconds what is due. Normally a request is delivered within the minute of its time.

A run cannot be delivered when Olaf is not ready to receive it: Olaf is stopped, it is restarting (for example during the nightly job), or the computer is off or asleep. The rule is the same in every case:

- **At most 15 minutes late: delivered.** The scheduler keeps trying at every check, and delivers the request as soon as Olaf is ready. The outcome is `delivered`, with the scheduled time.
- **More than 15 minutes late: missed.** The run is recorded as `missed` and the request is not delivered. It is not recovered later: the activity runs again at its next scheduled time.

A missed run appears in three places: in the column `Last run` of `olaf schedule` (for example `2027-03-08 09:00 missed`), in the **Schedule** section of the dashboard (`missed (Olaf was not ready in time.)`), and in the log ([section 11](#11-the-log)).

When Olaf starts again after having been stopped, only the most recent run of each activity that fell in the meantime is recorded as missed, and only if it is not older than seven days. An activity of the `once` kind whose time was missed does not run at all: schedule it again with a new date, or deliver it by hand with `olaf schedule run <id>`.

Olaf is not told about a missed run. To know that one occurred, look at the list from time to time; to carry it out after the fact, run `olaf schedule run <id>`.

A computer that hosts scheduled activities should stay on and should not go to sleep, as described in the installation guides. On macOS and Windows, Olaf runs only while your user is logged in.

## 9. Writing the request

At the time of the activity nobody is in front of the chat. The request must therefore stand on its own, and its consequences must be ones you accept without having looked first.

- **Write a complete request.** Olaf receives the text as it is, with no conversation around it. "Send me the summary" does not say of what; "Check my email and send me a summary of the messages that arrived since yesterday morning, most important first" does.
- **Prefer requests that report.** "Tell me which system updates are waiting" is a safer scheduled request than "Install the system updates". Let Olaf gather and summarize on schedule, and decide yourself, on Telegram, what to do with the result.
- **When in doubt, tell Olaf to ask.** End a request that could lead to an action with an explicit limit, for example "Do not change anything: only tell me what you found" or "If something needs to be deleted, ask me first".
- **Critical operations still require your confirmation.** A scheduled request that needs one makes Olaf write to you and wait. Until you answer, the operation is not carried out. Do not word a scheduled request as if it were a confirmation given in advance: a confirmation covers one operation that Olaf has described to you, and it is given on Telegram.
- **Say what an empty result looks like.** For a check that usually finds nothing, state whether you want a message anyway: "Write to me only if a disk is more than 80% full" or "Write to me in any case".
- **Mind what the request makes Olaf read.** An activity that reads email, web pages or other content written by others exposes Olaf to that content every time it runs, with nobody watching. The precautions of section 3 of [Security](security.md) apply to every run.
- **Consider the load.** Every run is a task for Olaf and counts against the usage of your Claude subscription. An activity that runs every few minutes is rarely what is wanted.

What Olaf needs in order to carry out a request is the same as for a request sent on Telegram: an activity that reads a website requires browser use to be set up (section 10 of [Using Olaf](usage.md)), and so on. Try a new request once with `olaf schedule run <id>` before relying on it.

## 10. Command reference

All commands are run in a terminal on Olaf's computer.

### `olaf schedule`

| Command | Action |
|---|---|
| `olaf schedule` or `olaf schedule list` | Lists the activities. |
| `olaf schedule show <id>` | Shows one activity, with its request. |
| `olaf schedule add [--name "<name>"] <id> "<when>" "<request>"` | Creates an activity, turned on. |
| `olaf schedule on <id>` | Turns an activity on. |
| `olaf schedule off <id>` | Turns an activity off. It stays in the list and does not run. |
| `olaf schedule run <id>` | Delivers an activity to Olaf now, whatever its schedule and whether it is on or off. |
| `olaf schedule remove <id>` | Deletes an activity. No confirmation is asked. |
| `olaf schedule help` | Shows the list of these commands, with examples of times. |

**`olaf schedule`** prints the folder of the activities, the state of the scheduler, and one row per activity:

```text
Scheduled activities of "olaf" - folder /home/<user>/olaf/schedule
  Scheduler:              running

  ID              State  When                          Next run          Last run
  backup-check    off    every Monday at 09:00         disabled          2027-03-08 09:00 missed
  domain-renewal  on     once, on 2027-03-20 at 10:00  2027-03-20 10:00  never
  morning-report  on     every day at 08:00            2027-03-15 08:00  2027-03-14 08:00 delivered
```

| Column | Values |
|---|---|
| `Scheduler:` | `running`, or `not running (it runs while Olaf is running)` when Olaf is stopped. |
| `State` | `on`; `off`; `error` followed by the reason, for a file that is not valid ([section 7](#7-the-activity-file)). |
| `When` | The time in words, or `cron schedule` followed by the five fields. |
| `Next run` | The date and time of the next run; `disabled` for an activity that is off; `done` for a single run whose time is past; `none` when no run falls in the next five years. |
| `Last run` | `never`, or the scheduled date and time of the last run followed by its outcome: `delivered`, `missed` ([section 8](#8-late-and-missed-runs)) or `failed` ([section 13](#13-if-an-activity-did-not-run), item E). For a run started with `olaf schedule run` or with **Run now**, the time is that of the delivery. |

With no activities, the command prints `No scheduled activities. Create one with:` followed by an example.

**`olaf schedule show <id>`** prints the details of one activity:

```text
ID:        morning-report
Name:      Morning report
When:      0 8 * * * (every day at 08:00)
State:     on
Next run:  2027-03-15 08:00
Last run:  2027-03-14 08:00 delivered
File:      /home/<user>/olaf/schedule/morning-report.md

Tell me how much disk space is left on this computer and whether system updates are waiting.
```

**Output of the other commands** when they succeed:

| Command | Output |
|---|---|
| `olaf schedule add …` | `Activity "<id>" created: <time in words>.`, then `Next run: <date and time>` |
| `olaf schedule on <id>` | `Activity "<id>" enabled. Next run: <date and time>` |
| `olaf schedule off <id>` | `Activity "<id>" disabled.` |
| `olaf schedule run <id>` | `Activity "<id>" delivered to Olaf's session.` |
| `olaf schedule remove <id>` | `Activity "<id>" removed.` |

**Errors:**

| Message | Cause and action |
|---|---|
| `Error: the ID of the activity is missing. List the activities with: olaf schedule` | The command needs the ID of an activity after it. |
| `Error: there is no activity "<id>". List the activities with: olaf schedule` | No file `<id>.md` exists in the folder. Check the ID in the list. |
| `Error: the activity "<id>" is not valid: …` | The file of the activity has an error ([section 7](#7-the-activity-file)). Correct the file; until then the activity cannot be turned on or delivered. |
| `Error: an activity "<id>" already exists. Remove it first, or edit its file in <folder>` | `add` does not replace an existing activity. |
| `Error: "<date and time>" is already past: choose a later date and time.` | The moment given after `once` has passed, or is the current minute. |
| `Olaf is not ready to receive messages (it is not running, or it has just started).` | Printed by `olaf schedule run`: Olaf is stopped, or Claude started less than 20 seconds ago. Nothing was delivered. |
| `Error: unknown command: <word>`, followed by the list of commands | The word after `olaf schedule` is not one of the commands above. |

The messages about the ID, the name, the time and the request are those listed in step 3.1 and in [section 7](#7-the-activity-file).

### `olaf send`

```text
olaf send <text>
```

The command types one message into Olaf's session and submits it, as if it had been typed at the keyboard of the session. The scheduler uses it to deliver the activities; it can also be used by hand, for example from a script of your own.

```bash
olaf send "Tell me the current date and time of this computer."
```

**Expected result:**

```text
Message delivered to Olaf's session.
```

A program can pass the text on standard input instead of on the command line, with a hyphen in place of the text; nothing in the text then needs quoting for the terminal:

```bash
echo 'Tell me the current date and time of this computer.' | olaf send -
```

The message is one line of at most 5000 characters, without control characters. A message typed in this way is not a Telegram message: Olaf has no chat message to reply to, so say in the text where you want the answer ("send me the result on Telegram"), or read it in the session with `olaf show`.

| Message | Meaning |
|---|---|
| `Message delivered to Olaf's session.` | The text was typed and submitted. |
| `Olaf is not ready to receive messages (it is not running, or it has just started).` | Nothing was typed. Olaf is stopped, or Claude started less than 20 seconds ago: retry later. For scripts: the exit code of the command is 3 in this case, 0 after a delivery and 1 for any other error. |
| `Error: no message given. Use: olaf send TEXT` | The text is missing. |
| `Error: the message must be a single line without control characters.` | The text contains a line break, a tab or another control character. |
| `Error: the message is <n> characters long: the limit is 5000.` | Shorten the text. |
| `Error: another message is being typed into the session: retry in a moment.` | Two deliveries at the same instant. Repeat the command. |
| An error that mentions tmux (Linux and macOS), or that begins with `Error: the message could not be typed` (Windows) | The text could not be written into the session. See section 16 of [Troubleshooting](troubleshooting.md). |

> **Warning:** `olaf send` gives Olaf a request with the authority of its owner. Anyone who can run commands as your user on Olaf's computer can use it, exactly as they could type into the session with `olaf show`. See [Security](security.md).

## 11. The log

The scheduler records what it does in the file `log/schedule.log` in Olaf's folder. To read its last lines, in a terminal:

```bash
olaf log
```

The command prints the last 40 lines of each log; the block of the scheduler begins with `=== log/schedule.log (last 40 lines) ===` and is present once the scheduler has written something. In the dashboard, the same log is in the **Logs** section, under **Scheduled activities (log/schedule.log)**.

Every line begins with the date and the time, followed by `schedule:` and a message:

```text
2027-03-14 07:58:02  schedule: started (3 activities, 2 enabled).
2027-03-14 08:00:04  schedule: delivered "morning-report" (due at 2027-03-14 08:00).
2027-03-15 03:45:11  schedule: stopping.
2027-03-15 03:46:20  schedule: started (3 activities, 2 enabled).
```

| Message | Meaning |
|---|---|
| `started (<n> activities, <m> enabled).` | The scheduler started, together with Olaf. |
| `stopping.` or `the service is gone, stopping.` | The scheduler stopped, together with Olaf. |
| `delivered "<id>" (due at <time>).` | The request was typed into Olaf's session. |
| `"<id>" is due (<time>) but Olaf is not ready: waiting up to 15 minutes.` | Olaf could not receive the request at its time. The scheduler keeps trying. |
| `missed "<id>" (it was due at <time>): Olaf was not ready in time.` | More than 15 minutes passed: the run was skipped ([section 8](#8-late-and-missed-runs)). |
| `failed "<id>" (due at <time>): <reason>` | The delivery ended with an error; the reason is the message of `olaf send`. The run is not attempted again. |
| `"<id>" is not valid and will not run: <reason>` | The file of the activity has an error ([section 7](#7-the-activity-file)). Written once for each error. |
| `another scheduler is already running for this folder, not starting.` | A second scheduler was started for the same folder and stopped at once. No action is needed. |
| `<folder>/olaf.conf is missing, not starting.` | See `olaf.conf is missing` in the errors of the `olaf` command, in [Troubleshooting](troubleshooting.md). |

Changes to the activities are not recorded in this log. Those made from the dashboard are in the dashboard log (`scheduled activity "<id>" created from <address>` and similar lines); those made by Olaf are in the journal of the day.

## 12. Files

All paths are relative to Olaf's folder.

| File or folder | Content |
|---|---|
| `schedule/` | The activities: one file `<id>.md` each. Created empty by the installer. |
| `log/schedule.log` | The log of the scheduler ([section 11](#11-the-log)). |
| `log/schedule.state` | The last run of each activity, shown in the column `Last run`. Written by the scheduler and by `olaf schedule run`. Do not edit it. If it is deleted, the last runs read `never` again and nothing else is lost. |
| `log/scheduler.pid` | The process number of the running scheduler. |
| `script/scheduler/` | The scheduler and the `olaf schedule` command. Replaced at every update of Olaf. |

**Updates** replace the files in `script/scheduler/` and do not touch the activities. **A backup** of Olaf's folder includes them (section 12 of [Using Olaf](usage.md)). **The uninstaller** leaves the folder `schedule` in place with the rest of Olaf's folder; with Olaf uninstalled, nothing runs.

## 13. If an activity did not run

Start with the list and the log, in a terminal on Olaf's computer:

```bash
olaf schedule
```

```bash
olaf log
```

Then go through the items in order.

**A. The scheduler is not running.** The row `Scheduler:` reads `not running (it runs while Olaf is running)`. Olaf is stopped: start it with `olaf start`. If `olaf status` reports `Service: running` and the row does not change after one minute, see section 16 of [Troubleshooting](troubleshooting.md).

**B. The activity is off.** Its state is `off` and the column `Next run` reads `disabled`. Turn it on with `olaf schedule on <id>`.

**C. The file of the activity is not valid.** Its state is `error`, followed by the reason. Correct the file ([section 7](#7-the-activity-file)).

**D. The run was missed.** The column `Last run` ends with `missed`, and the log contains a line that begins with `missed`. Olaf was stopped or restarting, or the computer was off or asleep, for more than 15 minutes after the time of the activity ([section 8](#8-late-and-missed-runs)). Deliver it by hand with `olaf schedule run <id>` if it is still useful. If it happens every day at the same time, the activity is scheduled too close to the nightly job, or the computer goes to sleep.

**E. The delivery failed.** The column `Last run` ends with `failed`, and the log contains a line that begins with `failed`, with the reason. Run `olaf schedule run <id>` to see the same error in the terminal, and look the message up in section 16 of [Troubleshooting](troubleshooting.md).

**F. The run was delivered, but nothing arrived on Telegram.** The column `Last run` ends with `delivered`. The request reached the session; what happened next is on Olaf's screen. Open it with `olaf show`.

- The request is on the screen and Olaf is working on it: wait.
- The session is waiting for an answer to a question: see section 9 of [Troubleshooting](troubleshooting.md).
- Olaf answered on the screen but not on Telegram: the rules do not mention the scheduled activities. Add them as described under "Rules for scheduled activities" in section 11 of [Using Olaf](usage.md), then run `olaf restart`.
- Olaf asked for a confirmation on Telegram and is waiting for it: answer in the chat.

**G. The time is not the one intended.** The column `When` and the column `Next run` show how the time was understood. Compare them with what you meant; the frequent cases are an hour written in the 12-hour form (`7` for seven in the evening instead of `19`) and the day-of-week numbers ([section 6.1](#61-the-five-fields)). Check also the clock and the time zone of Olaf's computer: all times are local to it.

---

Other documents: [Using Olaf](usage.md) for the `olaf` command, the rules and the nightly job; [The web dashboard](dashboard.md); [Security](security.md); [Troubleshooting](troubleshooting.md).
