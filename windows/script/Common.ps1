# Common.ps1 - functions shared by the Olaf scripts for Windows.
#
# Dot-sourced by start.ps1, nightly.ps1, olaf.ps1, install.ps1 and uninstall.ps1.
#
# Part 1: platform-independent logic (olaf.conf, claude arguments, placeholders, logs,
#         pid files, memory backup, restart request).
# Part 2: Windows-specific functions (scheduled tasks, shortcuts, user PATH, privileges,
#         process termination, console).
#
# Development hook: if the environment variable OLAF_TEST_HOOK holds the path of a .ps1
# file, that file is dot-sourced at the end of this one and may redefine the functions of
# part 2. Ignored when the process runs as administrator.
#
# Compatible with Windows PowerShell 5.1 and PowerShell 7. ASCII only: PowerShell 5.1
# reads files without a BOM using the local code page.

Set-StrictMode -Version 1

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

$script:OlafPlugin = 'telegram@claude-plugins-official'

# Default values of olaf.conf.
$script:OlafDefaults = [ordered]@{
    MODEL          = 'opus'
    EFFORT         = 'medium'
    PERMISSIONS    = 'bypassPermissions'
    BROWSER        = 'no'
    MEMORY_DAYS    = '7'
    NIGHT_TIME     = '03:45'
    ID             = 'olaf'
    CLAUDE_COMMAND = 'claude'
}

# ---------------------------------------------------------------------------
# Part 1 - platform-independent logic
# ---------------------------------------------------------------------------

# The user's home folder: %USERPROFILE% on Windows.
function Get-OlafHome {
    if ($env:USERPROFILE) { return $env:USERPROFILE }
    return $HOME
}

# Joins several path pieces (Join-Path in PowerShell 5.1 takes only two).
function Join-OlafPath {
    param([string]$Base)
    $result = $Base
    foreach ($piece in $args) { $result = Join-Path $result $piece }
    return $result
}

# Reads a UTF-8 text file (with or without a BOM).
function Read-OlafText {
    param([string]$Path)
    return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
}

# Writes a UTF-8 text file WITHOUT a BOM (overwrites).
function Write-OlafText {
    param([string]$Path, [string]$Text)
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

# Appends text to a UTF-8 file without a BOM (creates it if it is missing).
function Add-OlafText {
    param([string]$Path, [string]$Text)
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::AppendAllText($Path, $Text, $encoding)
}

# Reads all the lines of a UTF-8 text file with shared access, so it also works while
# another process is appending to it (ReadAllLines would fail with "file in use").
function Read-OlafLines {
    param([string]$File)
    $stream = New-Object System.IO.FileStream -ArgumentList $File, ([System.IO.FileMode]::Open), ([System.IO.FileAccess]::Read), ([System.IO.FileShare]::ReadWrite)
    try {
        $reader = New-Object System.IO.StreamReader -ArgumentList $stream, ([System.Text.Encoding]::UTF8)
        $text = $reader.ReadToEnd()
    } finally {
        $stream.Dispose()
    }
    $lines = @($text -split "`r?`n")
    # Like ReadAllLines: the final newline does not produce one more empty line.
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') {
        if ($lines.Count -eq 1) { return , @() }
        $lines = $lines[0..($lines.Count - 2)]
    }
    return , ([string[]]$lines)
}

# Extracts the value of a key from a text in KEY=value format.
# The last line that starts with "KEY=" wins; trailing spaces and "\r" are removed.
# Returns $null if the key is not there.
function Get-OlafValue {
    param([string]$Text, [string]$Key)
    $value = $null
    $pattern = '^' + [regex]::Escape($Key) + '=(.*)$'
    foreach ($line in ($Text -split "`n")) {
        $m = [regex]::Match($line, $pattern)
        if ($m.Success) { $value = $m.Groups[1].Value.TrimEnd() }
    }
    return $value
}

# Reads olaf.conf and returns a table with all the keys, defaults applied.
# If the file is missing, only the defaults are returned (start, nightly and olaf call
# Test-OlafConfExists first).
# EFFORT: an empty line stays empty (no --effort); the default applies only if the line
# is missing.
function Read-OlafConf {
    param([string]$Dir)
    $conf = @{}
    $file = Join-Path $Dir 'olaf.conf'
    $text = ''
    if (Test-Path -LiteralPath $file -PathType Leaf) { $text = Read-OlafText $file }
    foreach ($key in $script:OlafDefaults.Keys) {
        $value = Get-OlafValue -Text $text -Key $key
        if ($key -eq 'EFFORT' -and $null -ne $value) {
            $conf[$key] = $value
        } elseif ([string]::IsNullOrEmpty($value)) {
            $conf[$key] = $script:OlafDefaults[$key]
        } else {
            $conf[$key] = $value
        }
    }
    return $conf
}

# Without olaf.conf the ID would fall back to the default ("olaf") and the scripts would
# act on another installation: start, nightly and olaf stop with this message instead.
function Test-OlafConfExists {
    param([string]$Dir)
    return (Test-Path -LiteralPath (Join-Path $Dir 'olaf.conf') -PathType Leaf)
}

function Get-OlafMissingConfMessage {
    param([string]$Dir)
    return @(
        "Error: $([System.IO.Path]::Combine($Dir, 'olaf.conf')) is missing.",
        "  Run the installer again from the repository folder:",
        "    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Dir `"$Dir`"",
        "  (add -Id <ID> if it was installed with an ID other than olaf)."
    )
}

# Value validation.
function Test-OlafId {
    param([string]$Id)
    return ($Id -cmatch '^[a-z0-9-]+$')
}

function Test-OlafTime {
    param([string]$Time)
    return ($Time -match '^([01][0-9]|2[0-3]):[0-5][0-9]$')
}

function Test-OlafDays {
    param([string]$Days)
    if ($Days -notmatch '^[0-9]{1,4}$') { return $false }
    return ([int]$Days -gt 0)
}

# Values passed on the claude command line: no spaces, quotes or special characters,
# so that a value cannot inject extra arguments.
function Test-OlafSimpleValue {
    param([string]$Value)
    return ($Value -match '^[A-Za-z0-9._:\[\]-]+$')
}

# Returns a list of the problems found in olaf.conf (empty if everything is fine), one
# sentence each. Where a default replaces the value at run time, the sentence says so.
function Get-OlafConfProblems {
    param($Conf)
    $problems = @()
    if (-not (Test-OlafId $Conf['ID'])) {
        $problems += "ID=$($Conf['ID']) in olaf.conf is not valid (lowercase letters, digits and hyphens only)."
    }
    if (-not (Test-OlafTime $Conf['NIGHT_TIME'])) {
        $problems += "NIGHT_TIME=$($Conf['NIGHT_TIME']) in olaf.conf is not a valid HH:MM time."
    }
    if (-not (Test-OlafDays $Conf['MEMORY_DAYS'])) {
        $problems += "MEMORY_DAYS=$($Conf['MEMORY_DAYS']) in olaf.conf is not a positive integer: using $($script:OlafDefaults['MEMORY_DAYS'])."
    }
    foreach ($key in @('MODEL', 'PERMISSIONS')) {
        if (-not (Test-OlafSimpleValue $Conf[$key])) {
            $problems += "$key=$($Conf[$key]) in olaf.conf is not valid: using $($script:OlafDefaults[$key])."
        }
    }
    if ($Conf['EFFORT'] -ne '' -and -not (Test-OlafSimpleValue $Conf['EFFORT'])) {
        $problems += "EFFORT=$($Conf['EFFORT']) in olaf.conf is not valid: using $($script:OlafDefaults['EFFORT'])."
    }
    return $problems
}

# Arguments for the always-on session.
function Get-OlafSessionArguments {
    param($Conf)
    $a = @('--model', $Conf['MODEL'])
    if ($Conf['EFFORT'] -ne '') { $a += @('--effort', $Conf['EFFORT']) }
    if ($Conf['PERMISSIONS'] -eq 'bypassPermissions') {
        $a += '--dangerously-skip-permissions'
    } else {
        $a += @('--permission-mode', $Conf['PERMISSIONS'])
    }
    if ($Conf['BROWSER'] -eq 'yes') { $a += '--chrome' }
    $a += @('--channels', "plugin:$script:OlafPlugin")
    return $a
}

# Seconds to wait before relaunching Claude: 10, or 60 after 5 consecutive runs shorter
# than 30 seconds (for example when the login is missing).
function Get-OlafWait {
    param([int]$ShortRuns)
    if ($ShortRuns -ge 5) { return 60 }
    return 10
}

# Arguments for the nightly compaction.
# --safe-mode disables plugins and CLAUDE.md, so no second copy of the Telegram plugin
# starts and takes the bot away from the main session.
# --permission-mode dontAsk with --allowedTools: Claude can only read files and edit
# journal/recent.md; everything else (other files, olaf.conf, commands) is denied.
# The rule uses the forward slash "/" on Windows too.
function Get-OlafNightlyArguments {
    param($Conf)
    return @('-p', '--safe-mode', '--model', $Conf['MODEL'], '--permission-mode', 'dontAsk',
        '--allowedTools', 'Read,Glob,Grep,Edit(journal/recent.md)')
}

# Joins the arguments into a single string for Start-Process, quoting those that are
# empty or contain spaces or characters that cmd.exe interprets (claude may be a .cmd
# file). Start-Process does not quote on its own.
function Join-OlafArguments {
    param([string[]]$Arguments)
    $pieces = @()
    foreach ($a in $Arguments) {
        if ($a -eq '' -or $a -match '[\s"&|<>^(),;!%]') {
            $pieces += '"' + ($a -replace '"', '\"') + '"'
        } else {
            $pieces += $a
        }
    }
    return ($pieces -join ' ')
}

# Replaces the {{KEY}} placeholders with the values in the table (literal replacement,
# no regular expressions).
function Set-OlafPlaceholders {
    param([string]$Text, $Values)
    foreach ($key in $Values.Keys) {
        $Text = $Text.Replace('{{' + $key + '}}', [string]$Values[$key])
    }
    return $Text
}

# Date and time in the log format, independent of the regional settings.
function Get-OlafTimestamp {
    return [DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture)
}

function Get-OlafToday {
    return [DateTime]::Now.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
}

function Format-OlafDate {
    param([DateTime]$Date)
    return $Date.ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture)
}

# Start boundary of the nightly task: today at the given time, without a time zone
# offset (for example 2026-12-06T03:45:00). With an offset ("+01:00") Task Scheduler
# pins the task to that zone and the time shifts by one hour when DST changes.
function Format-OlafTaskStart {
    param([string]$Time, [DateTime]$Day = [DateTime]::Today)
    $parts = $Time.Split(':')
    $when = $Day.Date.AddHours([int]$parts[0]).AddMinutes([int]$parts[1])
    return $when.ToString("yyyy-MM-dd'T'HH:mm:ss", [Globalization.CultureInfo]::InvariantCulture)
}

# Result of a scheduled task (LastTaskResult) in words.
function Format-OlafTaskResult {
    param($Code)
    if ($null -eq $Code) { return 'unknown' }
    $n = [long]$Code
    if ($n -lt 0) { $n = $n + 4294967296 }
    if ($n -eq 0) { return 'succeeded' }
    if ($n -eq 1) { return 'with errors' }
    if ($n -eq 267009) { return 'in progress' }
    if ($n -eq 267011) { return 'never run' }
    if ($n -eq 267014) { return 'interrupted' }
    return ('error 0x{0:X8}' -f $n)
}

# Appends a timestamped line to a log file (and to the screen with -Screen).
function Write-OlafLog {
    param([string]$File, [string]$Text, [switch]$Screen)
    $line = (Get-OlafTimestamp) + '  ' + $Text
    try {
        Add-OlafText $File ($line + [Environment]::NewLine)
    } catch {
        Write-Host "Warning: cannot write to the log $File ($($_.Exception.Message))."
    }
    if ($Screen) { Write-Host $line }
}

# If the log is larger than MaxBytes, keeps only the last Lines lines.
function Invoke-OlafLogRotation {
    param([string]$File, [long]$MaxBytes = 1048576, [int]$Lines = 2000)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $File).Length -le $MaxBytes) { return $false }
    $all = Read-OlafLines $File
    if ($all.Length -gt $Lines) {
        $all = $all[($all.Length - $Lines)..($all.Length - 1)]
    }
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllLines($File, [string[]]$all, $encoding)
    return $true
}

# Last N lines of a file (empty list if the file is missing).
function Get-OlafLastLines {
    param([string]$File, [int]$Count = 40)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return @() }
    $all = Read-OlafLines $File
    if ($all.Length -le $Count) { return $all }
    return $all[($all.Length - $Count)..($all.Length - 1)]
}

# ----- Compact memory and backup copy -----------------------------------------
# Invariant: the compact memory (journal\recent.md) is never lost, even if the
# compaction is interrupted halfway (power loss, process killed).
#  - the backup copy is made only from a recent.md that exists and is not empty;
#  - it is written atomically (temporary file, then rename);
#  - if recent.md is missing or empty and the backup copy is valid, it is restored.

# True if the file exists and contains non-whitespace text.
function Test-OlafGoodFile {
    param([string]$File)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $false }
    return ((Read-OlafText $File).Trim().Length -gt 0)
}

# Copies From -> To atomically, keeping the modification date of the original.
function Copy-OlafAtomic {
    param([string]$From, [string]$To)
    $tmp = $To + '.tmp'
    [System.IO.File]::Copy($From, $tmp, $true)
    $date = (Get-Item -LiteralPath $From).LastWriteTimeUtc
    if (Test-Path -LiteralPath $To -PathType Leaf) {
        try {
            [System.IO.File]::Replace($tmp, $To, $null)
        } catch {
            # Rare (for example an antivirus keeping the file open): non-atomic fallback.
            Copy-Item -LiteralPath $tmp -Destination $To -Force
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
    } else {
        [System.IO.File]::Move($tmp, $To)
    }
    (Get-Item -LiteralPath $To).LastWriteTimeUtc = $date
}

function Get-OlafRecentFile {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'journal' 'recent.md')
}

function Get-OlafRecentBackupFile {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'log' 'recent.previous.md')
}

# The compaction is needed if recent.md is missing or empty, or if journal\days holds
# a file modified after recent.md.
function Test-OlafCompactionNeeded {
    param([string]$Dir)
    $recent = Get-OlafRecentFile $Dir
    if (-not (Test-OlafGoodFile $recent)) { return $true }
    $limit = (Get-Item -LiteralPath $recent).LastWriteTimeUtc
    $days = Join-OlafPath $Dir 'journal' 'days'
    if (-not (Test-Path -LiteralPath $days -PathType Container)) { return $false }
    foreach ($f in (Get-ChildItem -LiteralPath $days -File -Force -ErrorAction SilentlyContinue)) {
        if ($f.LastWriteTimeUtc -gt $limit) { return $true }
    }
    return $false
}

# Backs up journal\recent.md to log\recent.previous.md, only if recent.md is valid
# (a valid backup is never replaced by an empty file). Returns $true if the copy was made.
function Backup-OlafRecent {
    param([string]$Dir)
    $recent = Get-OlafRecentFile $Dir
    if (-not (Test-OlafGoodFile $recent)) { return $false }
    Copy-OlafAtomic $recent (Get-OlafRecentBackupFile $Dir)
    return $true
}

# Restores the backup copy if recent.md is missing or empty and the backup is valid.
# Returns 'ok', 'restored' or 'lost' (no valid backup).
# Called at the end of the compaction and at the start of the next job (to recover from
# an interrupted compaction).
function Restore-OlafRecentIfNeeded {
    param([string]$Dir)
    $recent = Get-OlafRecentFile $Dir
    $backup = Get-OlafRecentBackupFile $Dir
    if (Test-OlafGoodFile $recent) { return 'ok' }
    if (Test-OlafGoodFile $backup) {
        Copy-OlafAtomic $backup $recent
        return 'restored'
    }
    return 'lost'
}

# Returns the nightly prompt with the placeholders replaced.
function Get-OlafNightlyPrompt {
    param([string]$Dir, $Conf, [string]$Today)
    $file = Join-OlafPath $Dir 'script' 'compaction-prompt.md'
    $days = $Conf['MEMORY_DAYS']
    if (-not (Test-OlafDays $days)) { $days = $script:OlafDefaults['MEMORY_DAYS'] }
    $text = Read-OlafText $file
    return Set-OlafPlaceholders -Text $text -Values @{ TODAY = $Today; DAYS = $days }
}

# Prepends the install folders of claude and bun to the process PATH: scheduled tasks
# do not always see the updated user PATH.
function Add-OlafProcessPath {
    $homeDir = Get-OlafHome
    $sep = [System.IO.Path]::PathSeparator
    $entries = @((Join-OlafPath $homeDir '.local' 'bin'), (Join-OlafPath $homeDir '.bun' 'bin'))
    [array]::Reverse($entries)
    foreach ($entry in $entries) {
        $current = @($env:PATH -split [regex]::Escape([string]$sep))
        if ($current -notcontains $entry) { $env:PATH = $entry + $sep + $env:PATH }
    }
}

# Claude Code refuses to start inside another Claude Code session, which it detects from
# CLAUDECODE (set in the commands Claude runs). The always-on session and the compaction
# are independent sessions: CLAUDECODE is removed, together with the other variables that
# tie a command to the session that launched it. User settings (for example
# CLAUDE_CODE_GIT_BASH_PATH) are kept.
function Clear-OlafClaudeVariables {
    $names = @('CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_PID',
        'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_BRIDGE_SESSION_ID',
        'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH',
        'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_SESSION_ATTENDED')
    foreach ($v in $names) {
        Remove-Item -LiteralPath "Env:\$v" -ErrorAction SilentlyContinue
    }
}

# Finds environment variables that differ only in case (for example TMP and tmp, which
# appear when a command is started from Git Bash). Takes a name -> value table and returns
# objects with Name (to keep), Value and All (the names to remove). No side effects.
function Get-OlafDuplicateVariables {
    param($Table)
    $groups = @{}
    foreach ($k in @($Table.Keys)) {
        $u = ([string]$k).ToUpperInvariant()
        if (-not $groups.ContainsKey($u)) { $groups[$u] = @() }
        $groups[$u] += [string]$k
    }
    $duplicates = @()
    foreach ($u in @($groups.Keys | Sort-Object)) {
        $names = [string[]]@($groups[$u])
        if ($names.Count -lt 2) { continue }
        [Array]::Sort($names, [StringComparer]::Ordinal)
        # The value of the all-uppercase variant is kept, if there is one (if not, the first).
        $chosen = $names[0]
        foreach ($n in $names) { if ($n -ceq $u) { $chosen = $n } }
        $duplicates += New-Object psobject -Property @{ Name = $u; Value = [string]$Table[$chosen]; All = $names }
    }
    return $duplicates
}

# Resolves an executable name or full path (for example "claude" -> ...\claude.exe).
# Prefers .exe over .cmd and ignores .ps1 scripts. Returns $null if not found.
function Find-OlafExecutable {
    param([string]$Name)
    if ([string]::IsNullOrEmpty($Name)) { return $null }
    if ($Name.Contains('\') -or $Name.Contains('/')) {
        if (Test-Path -LiteralPath $Name -PathType Leaf) { return (Resolve-Path -LiteralPath $Name).ProviderPath }
        return $null
    }
    $found = @(Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue)
    if ($found.Count -eq 0) { return $null }
    foreach ($c in $found) {
        if ($c.Path -like '*.exe') { return $c.Path }
    }
    return $found[0].Path
}

# Prerequisites: display name -> resolved path ($null if missing).
function Get-OlafPrerequisites {
    param([string]$ClaudeCommand)
    return [ordered]@{
        claude = (Find-OlafExecutable $ClaudeCommand)
        bun    = (Find-OlafExecutable 'bun')
    }
}

# True if .claude\settings.json in the folder references the Telegram plugin.
function Test-OlafPluginEnabled {
    param([string]$Dir)
    $file = Join-OlafPath $Dir '.claude' 'settings.json'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    return (Read-OlafText $file).Contains($script:OlafPlugin)
}

# True if the bot token file exists. The file is never read.
function Test-OlafTelegramToken {
    $file = Join-OlafPath (Get-OlafHome) '.claude' 'channels' 'telegram' '.env'
    return (Test-Path -LiteralPath $file -PathType Leaf)
}

# Keeps only the login method and expiry lines of "claude auth status --text"
# (never email or organization).
function Select-OlafLoginLines {
    param([string]$Text)
    $lines = @()
    foreach ($r in ($Text -split "`n")) {
        $r = $r.Trim()
        if ($r -match '^(Login method|Sign-in ends):') { $lines += $r }
    }
    return $lines
}

# Runs "claude auth status --text" with a time limit and returns the useful lines.
function Get-OlafClaudeLogin {
    param([string]$Executable, [string]$LogDir, [int]$Seconds = 15)
    $out = Join-Path $LogDir 'auth.out.tmp'
    $err = Join-Path $LogDir 'auth.err.tmp'
    try {
        $p = Start-Process -FilePath $Executable -ArgumentList 'auth status --text' -NoNewWindow -PassThru `
            -RedirectStandardOutput $out -RedirectStandardError $err -ErrorAction Stop
        if (-not $p.WaitForExit($Seconds * 1000)) {
            Stop-OlafTree $p.Id
            return @("not detected (no answer from `"claude auth status`" within $Seconds seconds)")
        }
        $text = ''
        if (Test-Path -LiteralPath $out) { $text = Read-OlafText $out }
        $lines = @(Select-OlafLoginLines $text)
        if ($lines.Count -eq 0) { return @('not detected (run: claude auth login)') }
        return $lines
    } catch {
        return @("not detected (cannot run claude: $($_.Exception.Message))")
    } finally {
        Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
    }
}

# ----- Pid files ------------------------------------------------------------
# A pid file holds three lines: process id, start time (UTC ticks) and process name
# (for example "powershell" or "claude").
# Start time and name guard against a recycled process id after a reboot. The name is
# readable for other users' processes too; the start time is not (Windows PowerShell 5.1).

function Write-OlafPid {
    param([string]$File, [System.Diagnostics.Process]$Process)
    $started = $Process.StartTime.ToUniversalTime().Ticks
    Write-OlafText $File ("$($Process.Id)`n$started`n$($Process.ProcessName)`n")
}

# Returns an object with:
#   State = 'absent' (no such process), 'active' (same process) or
#           'inaccessible' (a process with that id and name exists but cannot be
#           inspected: usually it runs as administrator and this window does not)
#   Pid, Started (local DateTime or $null)
function Get-OlafProcessFromPid {
    param([string]$File)
    $r = New-Object psobject -Property @{ State = 'absent'; Pid = 0; Started = $null }
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $r }
    $lines = @((Read-OlafText $File) -split "`n")
    $number = 0
    $ticks = [long]0
    if (-not [int]::TryParse($lines[0].Trim(), [ref]$number)) { return $r }
    if ($lines.Count -lt 2 -or -not [long]::TryParse($lines[1].Trim(), [ref]$ticks)) { return $r }
    $name = ''
    if ($lines.Count -ge 3) { $name = $lines[2].Trim() }
    $r.Pid = $number
    $p = Get-Process -Id $number -ErrorAction SilentlyContinue
    if ($null -eq $p) { return $r }
    # Different name: the process id has been recycled by another program.
    # (Pid files without the name line skip this check.)
    if ($name -ne '' -and $p.ProcessName -ne $name) { return $r }
    try {
        $started = $p.StartTime
    } catch {
        $started = $null
    }
    if ($null -eq $started) {
        $r.State = 'inaccessible'
        return $r
    }
    # One second of tolerance for rounding.
    if ([Math]::Abs($started.ToUniversalTime().Ticks - $ticks) -gt 10000000) { return $r }
    $r.State = 'active'
    $r.Started = $started
    return $r
}

# Path of a pid file in log\.
function Get-OlafPidFile {
    param([string]$Dir, [string]$Name)
    return (Join-OlafPath $Dir 'log' ($Name + '.pid'))
}

# Stops Olaf: the loop (start.ps1) and Claude. Returns $true if nothing is left running,
# $false if a process could not be stopped (usually for lack of privileges).
function Stop-OlafService {
    param([string]$Dir, [string]$Id)
    Stop-OlafTask $Id
    $allStopped = $true
    foreach ($name in @('start', 'claude')) {
        $file = Get-OlafPidFile $Dir $name
        $info = Get-OlafProcessFromPid $file
        if ($info.State -eq 'absent') {
            # Remove a stale pid file.
            Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
            continue
        }
        Stop-OlafTree $info.Pid
        Start-Sleep -Milliseconds 500
        if ((Get-OlafProcessFromPid $file).State -eq 'absent') {
            Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
        } else {
            $allStopped = $false
        }
    }
    return $allStopped
}

# ----- Restart request ----------------------------------------------------------
# The nightly job and "olaf restart" do not kill Claude directly: they create
# log\restart.request, and the loop (start.ps1), which polls every 2 seconds, stops
# Claude and relaunches it. Reasons:
#  - a command given by the assistant is a child of Claude: killing Claude directly
#    could kill the command itself before it has finished;
#  - if Olaf runs as administrator, a non-elevated window cannot kill it, but the loop
#    (also elevated) can.

function Get-OlafRequestFile {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'log' 'restart.request')
}

function Request-OlafRestart {
    param([string]$Dir)
    Write-OlafText (Get-OlafRequestFile $Dir) ((Get-OlafTimestamp) + "`n")
}

function Test-OlafRestartRequest {
    param([string]$Dir)
    return (Test-Path -LiteralPath (Get-OlafRequestFile $Dir) -PathType Leaf)
}

function Clear-OlafRestartRequest {
    param([string]$Dir)
    Remove-Item -LiteralPath (Get-OlafRequestFile $Dir) -Force -ErrorAction SilentlyContinue
}

# Restarts Claude through the loop. Returns:
#   'stopped'     the loop is not running (nothing is started)
#   'no-claude'   the loop is running but Claude is not: the loop will relaunch it
#   'requested'   (with -NoWait) request left for the loop, without waiting
#   'restarted'   the loop stopped Claude within the time limit
#   'terminated'  the loop did not respond: Claude killed directly (fallback)
#   'failed'      Claude could not be killed (usually for lack of privileges)
function Restart-OlafClaude {
    param([string]$Dir, [switch]$NoWait, [int]$Seconds = 15)
    $loop = Get-OlafProcessFromPid (Get-OlafPidFile $Dir 'start')
    if ($loop.State -eq 'absent') { return 'stopped' }
    $claudeFile = Get-OlafPidFile $Dir 'claude'
    $before = Get-OlafProcessFromPid $claudeFile
    if ($before.State -eq 'absent') { return 'no-claude' }
    Request-OlafRestart $Dir
    if ($NoWait) { return 'requested' }
    for ($i = 0; $i -lt ($Seconds * 2); $i++) {
        Start-Sleep -Milliseconds 500
        $now = Get-OlafProcessFromPid $claudeFile
        if ($now.State -eq 'absent' -or $now.Pid -ne $before.Pid) { return 'restarted' }
    }
    # The loop did not respond (for example it still runs a version from before an
    # update): kill Claude directly.
    Clear-OlafRestartRequest $Dir
    Stop-OlafTree $before.Pid
    Start-Sleep -Seconds 2
    $now = Get-OlafProcessFromPid $claudeFile
    if ($now.State -eq 'absent' -or $now.Pid -ne $before.Pid) { return 'terminated' }
    return 'failed'
}

# Parses the command given to "olaf". Returns the command name, 'help' if there is no
# argument, or 'unknown'.
function Get-OlafCommand {
    param([object[]]$Arguments)
    $valid = @('status', 'start', 'stop', 'restart', 'show', 'compact', 'log', 'help')
    if ($null -eq $Arguments -or $Arguments.Count -eq 0) { return 'help' }
    $first = ([string]$Arguments[0]).Trim().ToLowerInvariant()
    if ($first -eq '') { return 'help' }
    if ($valid -contains $first) { return $first }
    if (@('-h', '--help', '/?', '-help') -contains $first) { return 'help' }
    return 'unknown'
}

# Text of the <ID>.cmd file that provides the "olaf" command (CRLF line endings).
# A script inside the home folder is referenced through %USERPROFILE%: cmd.exe reads
# .cmd files in the OEM code page, which would corrupt a user name with non-ASCII
# letters, while the variable expands correctly.
function Get-OlafCmdText {
    param([string]$OlafScript, [string]$HomeDir = '')
    $cleanHome = $HomeDir.TrimEnd('\')
    if ($cleanHome -ne '' -and $OlafScript.StartsWith($cleanHome + '\', [StringComparison]::OrdinalIgnoreCase)) {
        $OlafScript = '%USERPROFILE%' + $OlafScript.Substring($cleanHome.Length)
    }
    $launch = '"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "' + $OlafScript + '" %*'
    $lines = @(
        '@echo off',
        'rem Olaf command: calls olaf.ps1. Generated by the installer, do not edit.',
        $launch,
        'exit /b %ERRORLEVEL%'
    )
    return (($lines -join "`r`n") + "`r`n")
}

# Writes the .cmd file in the OEM code page used by cmd.exe; falls back to UTF-8 without
# a BOM (identical for ASCII characters).
function Write-OlafCmdFile {
    param([string]$Path, [string]$Text)
    $encoding = $null
    try {
        $encoding = [System.Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.OEMCodePage)
    } catch {
        $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    }
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

# User PATH entry for a folder: %USERPROFILE%-relative if it is inside the home folder,
# otherwise the path as is.
function Get-OlafPathEntry {
    param([string]$Dir, [string]$HomeDir)
    $cleanHome = $HomeDir.TrimEnd('\')
    if ($cleanHome -ne '' -and $Dir.StartsWith($cleanHome + '\', [StringComparison]::OrdinalIgnoreCase)) {
        return ('%USERPROFILE%' + $Dir.Substring($cleanHome.Length))
    }
    return $Dir
}

# Adds a folder to a PATH string (";"-separated). Returns the new string, or $null if
# the folder is already there. Existing entries are compared after expanding variables
# (%USERPROFILE%...). Entry = the text to add (default: the folder itself). No side effects.
function Add-OlafPathEntry {
    param([string]$PathText, [string]$Dir, [string]$Separator = ';', [string]$Entry = '')
    if ($null -eq $PathText) { $PathText = '' }
    if ($Entry -eq '') { $Entry = $Dir }
    $wanted = $Dir.TrimEnd('\').ToLowerInvariant()
    foreach ($v in $PathText.Split($Separator)) {
        $expanded = [Environment]::ExpandEnvironmentVariables($v.Trim())
        if ($expanded.TrimEnd('\').ToLowerInvariant() -eq $wanted) { return $null }
    }
    $base = $PathText.TrimEnd($Separator.ToCharArray())
    if ($base -eq '') { return $Entry }
    return ($base + $Separator + $Entry)
}

# Path of Windows PowerShell 5.1, used by the scheduled tasks and the olaf command.
function Get-OlafPowerShell {
    if ($env:SystemRoot) {
        $p = Join-OlafPath $env:SystemRoot 'System32' 'WindowsPowerShell' 'v1.0' 'powershell.exe'
        if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
    }
    return 'powershell.exe'
}

# powershell.exe arguments to run a script.
function Get-OlafScriptArguments {
    param([string]$Script, [switch]$Hidden)
    $a = '-NoProfile -ExecutionPolicy Bypass '
    if ($Hidden) { $a += '-WindowStyle Hidden ' }
    return ($a + '-File "' + $Script + '"')
}

# ---------------------------------------------------------------------------
# Part 2 - Windows-specific functions
# (replaceable through OLAF_TEST_HOOK: see the top of the file)
# ---------------------------------------------------------------------------

# True if the process runs elevated (as administrator).
function Test-OlafAdmin {
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $pr = New-Object Security.Principal.WindowsPrincipal -ArgumentList $identity
        return $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

# Operating system name, for example "Microsoft Windows 11 Home" (no computer or user
# name).
function Get-OlafSystem {
    $name = $null
    try {
        $name = (Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop).Caption
    } catch {
        $name = $null
    }
    if ([string]::IsNullOrEmpty($name)) { return 'Microsoft Windows' }
    return $name.Trim()
}

# Git for Windows (Git Bash) is optional: without it, Claude Code runs commands with
# PowerShell. Used only for an informational line of the installer.
function Find-OlafGitBash {
    if ($env:CLAUDE_CODE_GIT_BASH_PATH -and (Test-Path -LiteralPath $env:CLAUDE_CODE_GIT_BASH_PATH -PathType Leaf)) {
        return $env:CLAUDE_CODE_GIT_BASH_PATH
    }
    $bases = @($env:ProgramFiles, ${env:ProgramFiles(x86)})
    if ($env:LOCALAPPDATA) { $bases += (Join-Path $env:LOCALAPPDATA 'Programs') }
    foreach ($base in $bases) {
        if (-not $base) { continue }
        $p = Join-OlafPath $base 'Git' 'bin' 'bash.exe'
        if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
    }
    $git = Find-OlafExecutable 'git'
    if ($null -ne $git) {
        $p = Join-OlafPath (Split-Path -Parent (Split-Path -Parent $git)) 'bin' 'bash.exe'
        if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
    }
    return $null
}

# User for the scheduled tasks, in the DOMAIN\user form.
function Get-OlafWindowsUser {
    try {
        return [Security.Principal.WindowsIdentity]::GetCurrent().Name
    } catch {
        return "$env:USERDOMAIN\$env:USERNAME"
    }
}

# A command started from Git Bash (for example by the assistant) can inherit duplicate
# variables such as TMP and tmp, which make Start-Process fail in Windows PowerShell 5.1
# ("Item has already been added"). Keeps a single copy of each.
function Repair-OlafEnvironment {
    if ($env:OS -ne 'Windows_NT') { return }
    try {
        foreach ($d in @(Get-OlafDuplicateVariables ([Environment]::GetEnvironmentVariables()))) {
            # On Windows the removal is case-insensitive: each call removes one of them.
            foreach ($n in $d.All) { [Environment]::SetEnvironmentVariable($n, $null) }
            [Environment]::SetEnvironmentVariable($d.Name, $d.Value)
        }
    } catch {
        $null = $_
    }
}

# Disables Quick Edit Mode on the console window: with Quick Edit, a click in the window
# starts a selection and blocks all console output, and therefore Claude, until Esc or
# Enter is pressed.
function Disable-OlafQuickEdit {
    if ($env:OS -ne 'Windows_NT') { return }
    try {
        if (-not ('OlafConsole.Mode' -as [type])) {
            Add-Type -Namespace OlafConsole -Name Mode -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int n);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);
'@
        }
        $h = [OlafConsole.Mode]::GetStdHandle(-10)
        $mode = [uint32]0
        if ([OlafConsole.Mode]::GetConsoleMode($h, [ref]$mode)) {
            # 0x40 = Quick Edit (removed); 0x80 = "extended flags" (needed to change it).
            $newMode = [uint32]((([long]$mode) -band 0xFFFFFFBFL) -bor 0x80L)
            [void][OlafConsole.Mode]::SetConsoleMode($h, $newMode)
        }
    } catch {
        $null = $_
    }
}

# Kills a process and all its children (claude may be a .cmd wrapper; the Telegram
# plugin runs in a bun child process). Uses taskkill, or Stop-Process if it is missing.
function Stop-OlafTree {
    param([int]$ProcessId)
    $ErrorActionPreference = 'Continue'
    $tk = $null
    if ($env:SystemRoot) {
        $tk = Join-OlafPath $env:SystemRoot 'System32' 'taskkill.exe'
        if (-not (Test-Path -LiteralPath $tk -PathType Leaf)) { $tk = $null }
    }
    if ($tk) {
        & $tk /PID $ProcessId /T /F *> $null
    } else {
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    }
}

# Registers (or updates) the scheduled task that starts Olaf at login.
# Returns $null on success, otherwise the error message.
function Register-OlafSessionTask {
    param([string]$Id, [string]$Dir, [switch]$Elevated)
    try {
        $scriptFile = Join-OlafPath $Dir 'script' 'start.ps1'
        $user = Get-OlafWindowsUser
        $level = 'Limited'
        if ($Elevated) { $level = 'Highest' }
        $action = New-ScheduledTaskAction -Execute (Get-OlafPowerShell) -Argument (Get-OlafScriptArguments $scriptFile) -WorkingDirectory $Dir
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel $level
        # Priority 4 = normal; the task default (7) is below normal.
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -StartWhenAvailable -MultipleInstances IgnoreNew -Priority 4
        # The default limit is 72 hours: PT0S = no limit.
        $settings.ExecutionTimeLimit = 'PT0S'
        Register-ScheduledTask -TaskName $Id -TaskPath '\' -Action $action -Trigger $trigger -Principal $principal `
            -Settings $settings -Description "Olaf: always-on assistant (folder $Dir)" -Force -ErrorAction Stop | Out-Null
        $actual = (Get-ScheduledTask -TaskName $Id -TaskPath '\' -ErrorAction Stop).Settings.ExecutionTimeLimit
        if ($actual -ne 'PT0S') {
            return "task registered, but the execution time limit is `"$actual`" instead of no limit"
        }
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Registers (or updates) the scheduled task of the nightly job.
function Register-OlafNightlyTask {
    param([string]$Id, [string]$Dir, [string]$Time, [switch]$Elevated)
    try {
        $scriptFile = Join-OlafPath $Dir 'script' 'nightly.ps1'
        $user = Get-OlafWindowsUser
        $level = 'Limited'
        if ($Elevated) { $level = 'Highest' }
        $parts = $Time.Split(':')
        $when = [DateTime]::Today.AddHours([int]$parts[0]).AddMinutes([int]$parts[1])
        $action = New-ScheduledTaskAction -Execute (Get-OlafPowerShell) -Argument (Get-OlafScriptArguments $scriptFile -Hidden) -WorkingDirectory $Dir
        $trigger = New-ScheduledTaskTrigger -Daily -At $when
        # Local time without a time zone offset, so the time does not shift with DST.
        $trigger.StartBoundary = Format-OlafTaskStart $Time
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel $level
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4)
        Register-ScheduledTask -TaskName "$Id-nightly" -TaskPath '\' -Action $action -Trigger $trigger -Principal $principal `
            -Settings $settings -Description "Olaf: compact memory and nightly restart" -Force -ErrorAction Stop | Out-Null
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Returns information about a scheduled task, or $null if it does not exist.
function Get-OlafTask {
    param([string]$Name)
    $t = Get-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction SilentlyContinue
    if ($null -eq $t) { return $null }
    # RunLevel can come as a name ('Highest') or as a number (1): both are accepted.
    $level = [string]$t.Principal.RunLevel
    $r = New-Object psobject -Property @{
        Name = $Name; Elevated = ($level -eq 'Highest' -or $level -eq '1'); State = [string]$t.State
        LastRun = $null; Result = $null; NextRun = $null
    }
    try {
        $i = Get-ScheduledTaskInfo -TaskName $Name -TaskPath '\' -ErrorAction Stop
        # Tasks that have never run report a date in 1999.
        if ($i.LastRunTime -and $i.LastRunTime.Year -ge 2000) {
            $r.LastRun = $i.LastRunTime
            $r.Result = $i.LastTaskResult
        }
        if ($i.NextRunTime) { $r.NextRun = $i.NextRunTime }
    } catch {
        $r.LastRun = $null
    }
    return $r
}

function Unregister-OlafTask {
    param([string]$Name)
    if ($null -eq (Get-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction SilentlyContinue)) { return $false }
    Unregister-ScheduledTask -TaskName $Name -TaskPath '\' -Confirm:$false -ErrorAction Stop
    return $true
}

# Starts the session task. Returns $null on success, otherwise the error message.
function Start-OlafTask {
    param([string]$Name)
    try {
        Start-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction Stop
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Stops the task. Errors are ignored: the task may not exist or not be running.
function Stop-OlafTask {
    param([string]$Name)
    try {
        if (Get-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction SilentlyContinue) {
            Stop-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction SilentlyContinue
        }
    } catch {
        return
    }
}

# Starts the loop directly, in a new window (used when the task is not registered).
function Start-OlafLoopDirect {
    param([string]$Dir)
    $scriptFile = Join-OlafPath $Dir 'script' 'start.ps1'
    Start-Process -FilePath (Get-OlafPowerShell) -ArgumentList (Get-OlafScriptArguments $scriptFile) -WorkingDirectory $Dir | Out-Null
}

# Autostart fallback: a shortcut in the Startup folder.
function Get-OlafShortcutFile {
    param([string]$Id)
    return (Join-Path ([Environment]::GetFolderPath('Startup')) ($Id + '.lnk'))
}

function New-OlafStartupShortcut {
    param([string]$Id, [string]$Dir)
    try {
        $shell = New-Object -ComObject WScript.Shell
        $lnk = $shell.CreateShortcut((Get-OlafShortcutFile $Id))
        $lnk.TargetPath = Get-OlafPowerShell
        $lnk.Arguments = Get-OlafScriptArguments (Join-OlafPath $Dir 'script' 'start.ps1')
        $lnk.WorkingDirectory = $Dir
        $lnk.Description = 'Olaf: always-on assistant'
        $lnk.Save()
        return $null
    } catch {
        return $_.Exception.Message
    }
}

function Test-OlafStartupShortcut {
    param([string]$Id)
    return (Test-Path -LiteralPath (Get-OlafShortcutFile $Id) -PathType Leaf)
}

function Remove-OlafStartupShortcut {
    param([string]$Id)
    $f = Get-OlafShortcutFile $Id
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return $false }
    Remove-Item -LiteralPath $f -Force
    return $true
}

# The user PATH as stored in the registry, without expanding variables
# (%USERPROFILE%...): [Environment]::GetEnvironmentVariable would expand them, and the
# value written back would lose its REG_EXPAND_SZ type.
function Get-OlafUserPath {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    if ($null -eq $key) { return '' }
    try {
        return [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    } finally {
        $key.Close()
    }
}

function Set-OlafUserPath {
    param([string]$Value)
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try {
        # REG_EXPAND_SZ: entries with %VARIABLE% are still expanded by Windows.
        $key.SetValue('Path', $Value, [Microsoft.Win32.RegistryValueKind]::ExpandString)
    } finally {
        $key.Close()
    }
    # Broadcast WM_SETTINGCHANGE so that other windows pick up the change:
    # SetEnvironmentVariable does it, used here on a temporary variable.
    [Environment]::SetEnvironmentVariable('OLAF_REFRESH_ENVIRONMENT', '1', 'User')
    [Environment]::SetEnvironmentVariable('OLAF_REFRESH_ENVIRONMENT', $null, 'User')
}

# Tries to bring the Olaf window to the foreground. Returns $true on success.
function Show-OlafWindow {
    param([int[]]$ProcessIds)
    try {
        $shell = New-Object -ComObject WScript.Shell
        foreach ($n in $ProcessIds) {
            if ($n -gt 0 -and $shell.AppActivate($n)) { return $true }
        }
    } catch {
        return $false
    }
    return $false
}

# ---------------------------------------------------------------------------
# Development hook (see the top of the file). Never loaded in an elevated process:
# a user environment variable must not get code executed with administrator privileges.
# ---------------------------------------------------------------------------
if ($env:OLAF_TEST_HOOK -and -not (Test-OlafAdmin)) {
    . $env:OLAF_TEST_HOOK
}
