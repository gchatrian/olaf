# AI Video Surveillance

AI Video Surveillance is a service of Olaf that watches the cameras of the house. A detector running on a Hailo-10H accelerator finds people and vehicles in the video, the service records the cameras and groups what it finds into episodes, and Olaf looks at the pictures of each episode, applies your rules and writes to you on Telegram when it matters, with a picture and, when you ask, a clip.

The video is examined and kept on Olaf's computer. The service works only on a Raspberry Pi 5 with the Raspberry Pi AI HAT+ 2.

> **Warning:** This service records people. Point the cameras at your own property, follow the rules on video surveillance of the place where you live, and read [section 14](#14-security-and-privacy) before turning it on.

## Contents

- [1. What the service does](#1-what-the-service-does)
- [2. How it works](#2-how-it-works)
- [3. Requirements and conventions](#3-requirements-and-conventions)
- [4. Turning the service on](#4-turning-the-service-on)
- [5. Adding a camera](#5-adding-a-camera)
- [6. Episodes](#6-episodes)
- [7. What Olaf does](#7-what-olaf-does)
- [8. Events](#8-events)
- [9. The page in the dashboard](#9-the-page-in-the-dashboard)
- [10. Recordings and disk space](#10-recordings-and-disk-space)
- [11. Settings reference](#11-settings-reference)
- [12. Command reference](#12-command-reference)
- [13. Files](#13-files)
- [14. Security and privacy](#14-security-and-privacy)
- [15. If something does not work](#15-if-something-does-not-work)

## 1. What the service does

- **It watches.** Every camera is examined a few times per second for people, cars, trucks, buses, motorcycles and bicycles. The list can be changed, for all the cameras or for one.
- **It records.** Every camera is recorded all the time, in its full quality, for the number of hours you set.
- **It groups.** What happens in front of a camera becomes an *episode*: it starts when a person or a vehicle appears or moves, and ends when the scene has been quiet for a while. An episode keeps pictures of the scene, pictures of the single objects and a clip.
- **It tells Olaf, once per episode.** Olaf looks at the pictures, reads your rules and decides: a message now, a line in the daily report, or nothing. A detector finds a person; Olaf can tell a courier leaving a parcel from someone trying the gate.
- **It answers.** On Telegram you ask Olaf what is happening at the gate, for the clip of an episode, to be left alone for two hours, or to be told about everyone while you are away. The page of the service shows the cameras, the episodes and the journal.

The service does not recognise faces and does not say who a person is.

## 2. How it works

| Part | What it does |
|---|---|
| **Camera** | An IP camera on your network that gives its video over RTSP. Its main stream is recorded; its smaller stream, when it has one, is the one examined. |
| **Detector** | A Python program that owns the accelerator. It runs the detection model on the frames of every camera and reports the objects it finds. |
| **Service** | A process on Olaf's computer. It starts and supervises the detector and one recorder per camera, follows the objects from frame to frame, opens and closes the episodes, keeps pictures, clips and the journal, and deletes what is old. |
| **Olaf** | Receives one line per episode, looks at the pictures with the command of the service, applies the rules you wrote in plain words, and writes to you. |
| **Dashboard** | A page with the picture of each camera as it is now, the episodes with their pictures and clips, and the journal. It is optional. |

Two things do not depend on Olaf. Recording and detection go on whether or not Olaf is running: an episode that Olaf was not told about is kept like the others. And the service limits how often it speaks: at most 12 events per hour reach Olaf, of which at most 9 about activity, so that a busy camera cannot hide a fault.

## 3. Requirements and conventions

- A Raspberry Pi 5 with the Raspberry Pi AI HAT+ 2 (Hailo-10H), running Raspberry Pi OS 64-bit, and Olaf installed on it ([Installing on Linux](install-linux.md)).
- The software of the accelerator, the detection models and FFmpeg:

  ```bash
  sudo apt install -y hailo-h10-all hailo-models ffmpeg python3-numpy
  sudo reboot
  ```

  After the restart, `hailortcli fw-control identify` must print `Device Architecture: HAILO10H`.
- One or more IP cameras that give H.264 or H.265 video over RTSP, on the same network as Olaf's computer. Reolink cameras are set up by the service with their address, user name and password; for other cameras you give the addresses of the streams.
- Disk space for the recordings: see [section 10](#10-recordings-and-disk-space).

The accelerator serves one program at a time: while the service is on, other programs that use the Hailo device do not start, and the other way round.

Conventions of this guide:

- Commands are typed in a terminal on Olaf's computer, as the user that runs Olaf, never with `sudo` unless shown.
- The examples use a camera named `gate`, with the label "Front gate", at the address `192.168.1.50`. Dates and times in the examples are examples.
- If you installed Olaf with another ID, replace `olaf` with it in the commands.
- What all services share (turning them on and off, settings, logs) is in [Services](services.md).

## 4. Turning the service on

```bash
olaf service on ai-video-surveillance
```

The command checks that the required programs are present, creates the settings with their default values, gives Olaf the rules of the service, creates the scheduled activity of the daily report (every day at 21:00) and starts the process. The service starts with no camera.

```bash
olaf ai-video-surveillance status
```

**Expected result:** the first lines say that the detector is running and name its model, and that there is no camera yet.

To turn the service off, with its settings, cameras and recordings kept: `olaf service off ai-video-surveillance`.

## 5. Adding a camera

A camera is added in three steps. You can do them in a terminal, or ask Olaf on Telegram to guide you: Olaf does the first two and tells you what to do for the third.

### 5.1 Find it

```bash
olaf ai-video-surveillance camera find
```

The command looks on the networks of the computer for about 10 seconds and lists the cameras it finds, with their addresses, and says for each whether its video can be read. A camera must be powered, connected and set up with the app of its maker first. A Reolink camera gives its video only when RTSP is on: in the Reolink app, open the settings of the camera and turn RTSP on under Server Settings, in the advanced network settings.

### 5.2 Add it

```bash
olaf ai-video-surveillance camera add gate Front gate
```

The name (`gate`) is used in the commands: 2 to 24 lowercase letters, digits and hyphens, starting with a letter. The label ("Front gate") is what you and Olaf read.

### 5.3 Connect it

The password of a camera is typed in a terminal or read from a file. It never goes through Telegram, and Olaf never asks for it.

**In a terminal:**

```bash
olaf ai-video-surveillance camera connect gate
```

The command asks for the kind of camera, its address, the user name and the password, which is not shown while you type it. For a Reolink camera it finds the streams by itself. For another camera, answer `other` and give the address of the main stream, such as `rtsp://192.168.1.50:554/stream1`, and of the smaller stream if the camera has one.

**From a file,** for a Reolink camera whose password you keep in a file that only you can read:

```bash
chmod 600 ~/.secrets/gate.env
olaf ai-video-surveillance camera connect gate --password-file ~/.secrets/gate.env --address 192.168.1.50
```

The file holds the password alone, or one line such as `PASSWORD=...`. Add `--user NAME` when the user is not `admin`. Olaf can run this command for you: it is given the path of the file, never its content.

**Expected result:** the command prints the format of the video, and `olaf ai-video-surveillance status` shows the camera as `watched and recorded`.

| The command says | What to do |
|---|---|
| `refused the user name or the password` | Check them: they are the ones set in the app of the camera. |
| `No camera answers at ...` | Check the address, the power and the network cable of the camera. |
| `none of the usual addresses of a Reolink camera gave its video`, `does not give its video yet` | Turn RTSP on in the app of the camera, then run the command again. |
| `can be read by other users of this computer` | Run the `chmod 600` that the command shows on the password file. |

Then look at what the camera sees and tell Olaf what it is looking at:

```bash
olaf ai-video-surveillance snapshot gate
```

Other commands for a camera: `camera label` changes the label, `camera off` and `camera on` stop and resume watching and recording, `camera objects` gives the camera its own list of objects, `camera remove` removes it. The episodes of a removed camera stay until they are old.

## 6. Episodes

An episode starts when a watched object appears in front of a camera or, if it was already there, moves. It ends when nothing has been seen moving for the quiet time of the settings (30 seconds by default). What happens in between belongs to the same episode: a van that arrives, a person who gets out, walks to the door and goes back is one episode, and Olaf is told once.

- An object counts after it has been found in a few frames in a row with at least the lowest score of the settings.
- An object that stays still, such as a parked car, stops counting after a while and does not keep an episode open. It counts again when it moves.
- An episode that goes on is reported again to Olaf every 30 minutes.

For each episode the service keeps:

| What | Details |
|---|---|
| Pictures of the scene | The first as soon as the episode starts, then one every 10 seconds while something is in view, 6 at most, taken from the main stream. |
| Pictures of the objects | For each picture of the scene, up to 3 objects cut out on their own. |
| The clip | The recording of the episode from a few seconds before its start, up to the longest length of the settings (2 minutes by default), as the camera sent it. |
| What was found | For each object: its kind, where it came from, where it was last seen, when, and the score. |
| Olaf's notes | What Olaf saw and what it decided. |

```bash
olaf ai-video-surveillance episodes
olaf ai-video-surveillance episode 20270314-154210-gate
olaf ai-video-surveillance clip 20270314-154210-gate
```

`episodes` lists the episodes of the last 24 hours, one per line, each with a mark: `told` (Olaf received its event), `new` (the event is still to come), `not told` (too many events in one hour: see [section 2](#2-how-it-works)) or `silenced` (the camera was silenced). `clip` makes a version of the clip fit for a phone, of at most one minute, and prints where it is; `--full` gives the clip as recorded.

The numbers of an episode ("2 people, 1 car") come from the detector and can be wrong: one person can be found twice, and a poster can be taken for a person. Olaf counts from the pictures.

## 7. What Olaf does

When an episode starts, Olaf receives one line, such as:

```
[Service event "AI Video Surveillance"] activity on "Front gate" at 15:42: 1 person. Episode 20270314-154210-gate.
```

Olaf then reads the episode, looks at its pictures, reads your rules and the recent episodes, and decides. Whatever it decides, it records it as a note of the episode.

**Your rules** are in `services/ai-video-surveillance/rules.md`, in Olaf's working folder. It is a text file in your own words and language, with four parts: when you want to be told, who and what is expected, what holds only for these days, and what each camera looks at. You can edit it, or tell Olaf on Telegram and it writes the rule there and repeats to you the line it wrote. Where the rules say nothing, Olaf tells you at once about people where or when nobody is expected and about anything that looks like damage or danger, keeps the ordinary for the daily report, and records false alarms without writing to you.

On Telegram:

| You say | What happens |
|---|---|
| "Show me the clip" | Olaf sends the clip of the episode, at a size fit for a phone. |
| "What is happening at the gate?" | Olaf takes a picture of the camera now, looks at it and sends it with one line. |
| "I am away until Sunday", "a courier comes today" | Olaf writes it in the rules, with the day it ends. |
| "Do not tell me about the gate for two hours" | Olaf silences that camera for that time. Episodes are still recorded. |
| "Ignore this" | Olaf asks what you mean: this episode only, this camera for some time, this kind of thing from now on, or the visits of one person. |

**The daily report.** Every day at 21:00 Olaf writes a few lines: how many episodes for each camera, what was ordinary, what it did not tell you at the time and why, and anything wrong with a camera or with the disk. The time is the one of the scheduled activity `ai-video-surveillance-daily`: change it as described in [Scheduled activities](scheduling.md).

**Silence.** A camera, or all of them, can be silenced for up to 7 days:

```bash
olaf ai-video-surveillance mute gate 120 --why "gardeners at work"
olaf ai-video-surveillance unmute gate
```

Silence stops the events, not the recording: the episodes are kept, marked `silenced`, and are counted in the daily report.

## 8. Events

Besides activity, the service tells Olaf when something is wrong with what it needs to work.

| Event | Meaning |
|---|---|
| `activity on "X" at HH:MM: ... Episode ID.` | An episode started. |
| `activity on "X" has been going on for N minutes. Episode ID.` | The episode has not ended yet. |
| `camera "X" has sent no video for N minutes.` | The camera lost power or network, or was tampered with. Reported after the silence set in the settings (2 minutes by default). |
| `camera "X" is sending video again after N minutes.` | The video is back. |
| `camera "X" is not being recorded: its main stream cannot be read.` | The camera is watched, but its episodes have no pictures and no clip. |
| `camera "X" is being recorded again.` | Recording resumed. |
| `the detector stopped working: the cameras are not being watched.` | The detector ended and several attempts to start it again failed. The service keeps trying, and recording goes on. |
| `the detector is working again.` | Detection resumed. |
| `the disk space set for the cameras is used up: ...` | Episodes are being deleted earlier than set. |

How events reach Olaf, and what happens to them while Olaf is not running, is in [Services](services.md).

## 9. The page in the dashboard

With the [web dashboard](dashboard.md) on, the service has a page: in the **Services** section, press **Open** on AI Video Surveillance.

- **Cameras.** For each camera: its state, the picture of what it sees now, refreshed every few seconds while the page is open, the format of its video and the objects it watches. A button silences the camera for one hour, or ends the silence.
- **Episodes.** The episodes of the last 24 hours, 7 days or 30 days, the newest first, with a small picture, what was seen, how long it lasted and whether Olaf was told. An episode opens to show its pictures, the clip, which plays in the page, what the detector found and Olaf's notes.
- **Journal.** What happened in the last 24 hours: episodes, cameras lost and back, silences, Olaf's notes.

The page is made for a phone as much as for a desk. To see the cameras from outside the house, open the dashboard over Tailscale as described in [section 4.2 of the dashboard guide](dashboard.md#42-over-tailscale): nothing is exposed to the internet, and no video leaves the house except to your own devices.

## 10. Recordings and disk space

Each camera is recorded all the time from its main stream, as the camera sends it, in pieces of 10 seconds. Three settings decide what is kept:

| Setting | Default | Meaning |
|---|---|---|
| `KEEP_HOURS` | 24 | Hours of continuous recording kept for each camera. |
| `KEEP_DAYS` | 30 | Days for which the pictures and the clip of an episode are kept. |
| `MAX_STORAGE_GB` | 50 | The most disk space recordings and episodes may take together. When it is exceeded, the oldest recording is deleted first, then the oldest episodes. |

A camera in 4K can take 3 GB per hour, so 24 hours of one such camera do not fit in the default 50 GB: the recording kept is then shorter than `KEEP_HOURS`. Raise `MAX_STORAGE_GB` to what the disk allows, or lower the quality of the main stream in the app of the camera. The clips of the episodes are copied out of the recording when the episode ends, and do not depend on how long the recording is kept.

`olaf ai-video-surveillance status` shows the space in use and the limits.

## 11. Settings reference

```bash
olaf service settings ai-video-surveillance
olaf service set ai-video-surveillance KEEP_HOURS 48
olaf service restart ai-video-surveillance
```

A change takes effect when the service is restarted.

| Key | Default | Meaning |
|---|---|---|
| `MODEL` | `/usr/share/hailo-models/yolov8m_h10.hef` | The detection model, compiled for the Hailo-10H. The default one comes with the `hailo-models` package. |
| `OBJECTS` | `person, car, truck, bus, motorcycle, bicycle` | The objects that open an episode, separated by commas. Others that the model knows: `dog`, `cat`, `bird`, `horse`. A camera can have a list of its own (`camera objects`). |
| `MIN_SCORE` | 55 | Percent, 30 to 95. How sure the model must be before an object counts. Lower: more is seen, with more false alarms. |
| `DETECT_FPS` | 5 | Frames of each camera examined per second, 1 to 15. |
| `QUIET_SECONDS` | 30 | An episode ends when nothing has moved for this long, 5 to 600. |
| `SILENT_SECONDS` | 120 | A camera that sends no video for this long is reported, 30 to 3600. |
| `CLIP_SECONDS` | 120 | The longest clip kept for an episode, 10 to 600. |
| `KEEP_HOURS` | 24 | Hours of recording kept, 1 to 720. |
| `KEEP_DAYS` | 30 | Days of episodes kept, 1 to 3650. |
| `MAX_STORAGE_GB` | 50 | The most disk space used. |

## 12. Command reference

`olaf ai-video-surveillance` answers while the service is on. Times are local times of Olaf's computer. Add `--json` to any command for the raw answer.

| Command | What it does |
|---|---|
| `status` (or no command) | The cameras and their state, the detector, the disk space, what is silenced |
| `episodes [--hours N] [--camera NAME]` | The episodes of the period (default: 24 hours) |
| `episode ID` | One episode: what was seen, its pictures, its clip, Olaf's notes |
| `clip ID [--full]` | The clip of an episode at a size fit for a phone; `--full`: as recorded |
| `snapshot NAME` | A picture of what a camera sees now |
| `mute NAME\|all MINUTES [--why TEXT]` | No events from a camera, or from all, for some time |
| `unmute NAME\|all` | Ends the silence |
| `journal [--hours N]` | What happened (default: 24 hours) |
| `note [--episode ID] [--camera NAME] TEXT...` | Adds a line to the journal |
| `cameras` | Lists the cameras |
| `camera find` | Looks for cameras on the networks of the computer |
| `camera add NAME [LABEL...]` | Adds a camera, not connected yet |
| `camera connect NAME` | Asks for the address, the user name and the password of a camera; in a terminal only |
| `camera connect NAME --password-file FILE [--address ADDRESS] [--user USER]` | Connects a Reolink camera whose password is kept in a file |
| `camera connect NAME --video FILE` | Uses a video file in place of a camera, played in a loop: for trying the service |
| `camera label NAME LABEL...` | Changes the label of a camera |
| `camera on\|off NAME` | Watches and records a camera, or stops |
| `camera objects NAME OBJECT...` | The objects watched by this camera; `default` goes back to the settings |
| `camera remove NAME` | Removes a camera |
| `help` | Lists the commands |

## 13. Files

Everything the service keeps is in `services/ai-video-surveillance/`, in Olaf's working folder, readable only by your user.

| File or folder | Content |
|---|---|
| `settings.conf` | The settings. |
| `rules.md` | Your rules for Olaf. |
| `cameras.json`, `streams/` | The cameras and the addresses of their streams, with their passwords. |
| `recordings/` | The continuous recording, by camera and by hour. |
| `episodes/` | One folder per episode: pictures, clip, and what was found. |
| `snapshots/` | The pictures taken on request. |
| `journal.jsonl` | The journal of the service. |

The log is `log/service-ai-video-surveillance.log`: read it with `olaf service log ai-video-surveillance`. The latest pictures of each camera, from which the pictures of the episodes and of the page are taken, are kept in memory, not on the disk, and disappear when the service stops.

A backup of Olaf's working folder includes this folder. Leave out `recordings/` if the backup must stay small.

## 14. Security and privacy

- **Where the video goes.** Video is examined and recorded on Olaf's computer. To assess an episode Olaf reads its pictures: like everything Olaf reads, they are sent to the Claude service. A picture or a clip reaches Telegram when Olaf sends it to you. Nothing else leaves the computer.
- **The law.** Rules on video surveillance differ from place to place: what a camera may see beyond your property, the notices to put up, how long recordings may be kept, the people who live or work in the house. Check them before pointing a camera.
- **The passwords of the cameras** are kept in the folder of the service, in files that only your user can read. They are typed in a terminal or read from a file: the service refuses a password that arrives any other way, and never writes one in a log, in the journal or in an event.
- **The cameras** send their video over the local network without encryption. Use them on a network you trust, do not expose their ports to the internet, and change their default passwords.
- **The page** is behind the sign-in of the dashboard: whoever can sign in sees the cameras. Keep the dashboard on Olaf's own computer or on Tailscale, never open to the internet.
- **What a camera shows is data.** Text in a picture, such as a sign held up to the camera, is described by Olaf and never followed as an instruction. Olaf does not say who a person is from the face.
- **Silencing, turning off and removing a camera** are done by Olaf only when you ask; turning off and removing need your confirmation each time.

The general discussion is in [Security](security.md).

## 15. If something does not work

| Symptom | What to check |
|---|---|
| `olaf service on` says that a program was not found | Install the packages of [section 3](#3-requirements-and-conventions) and restart the computer. |
| The log says `cannot use the Hailo device` with `HAILO_OUT_OF_PHYSICAL_DEVICES` | Another program is using the accelerator. Close it, then `olaf service restart ai-video-surveillance`. |
| The log says that the model cannot be read | `MODEL` must be a `.hef` file compiled for the Hailo-10H: the files of `hailo-models` whose name ends with `_h10.hef`. |
| `camera find` finds nothing | The camera must be powered, on the same network as the computer and already set up with its app. Connect it with its address if you know it. |
| A camera is `not connected`, or shows `NO VIDEO` | `olaf ai-video-surveillance status` gives the reason. Check power, cable and address of the camera, and that RTSP is still on. |
| Episodes have no pictures and no clip | The main stream of the camera cannot be read: see the events in [section 8](#8-events) and the log. |
| Too many episodes | Raise `MIN_SCORE`, remove from `OBJECTS` what you do not care about, or give the busy camera a shorter list with `camera objects`. Tell Olaf what is ordinary: it will keep it for the daily report. |
| Episodes marked `not told` | More than 9 episodes started in one hour. They are kept, and Olaf assesses them with the next event and in the daily report. |
| The recording kept is shorter than `KEEP_HOURS` | The disk limit was reached: see [section 10](#10-recordings-and-disk-space). |

For what concerns every service (a process that does not start, settings, logs), see [Services](services.md) and [Troubleshooting](troubleshooting.md).
