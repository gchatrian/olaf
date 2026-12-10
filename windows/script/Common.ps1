# Common.ps1 - functions shared by the Olaf scripts for Windows.
#
# Dot-sourced by start.ps1, nightly.ps1, dashboard.ps1, run-service.ps1, olaf.ps1,
# install.ps1 and uninstall.ps1.
#
# Part 1: platform-independent logic (olaf.conf, claude arguments, placeholders, logs,
#         pid files, memory backup, restart request, web dashboard, scheduled
#         activities, messages for the session, services).
# Part 2: Windows-specific functions (scheduled tasks, shortcuts, user PATH, privileges,
#         process termination, console, key input for the session window).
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
    REMOTE_CONTROL = 'no'
    MEMORY_DAYS    = '7'
    NIGHT_TIME     = '03:45'
    ID             = 'olaf'
    CLAUDE_COMMAND = 'claude'
    DASHBOARD_ADDRESS = '127.0.0.1'
    DASHBOARD_PORT    = '8484'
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

# Address the dashboard listens on: an IPv4 or IPv6 address (digits, hexadecimal letters,
# dots and colons).
function Test-OlafAddress {
    param([string]$Address)
    return ($Address -match '^[0-9A-Fa-f:.]+$')
}

# Port of the dashboard: an integer between 1024 and 65535.
function Test-OlafPort {
    param([string]$Port)
    if ($Port -notmatch '^[0-9]{4,5}$') { return $false }
    $n = [int]$Port
    return ($n -ge 1024 -and $n -le 65535)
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
    if ($Conf['REMOTE_CONTROL'] -eq 'yes') {
        # Session name in Remote Control: "<ID>-<computer name>".
        $a += @('--remote-control', ($Conf['ID'] + '-' + $env:COMPUTERNAME.ToLower()))
    }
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
            # Inside quotes a backslash is doubled when it comes before a quote or at the
            # end; the other backslashes (those of a path) stay as they are.
            $escaped = [regex]::Replace($a, '(\\*)"', '$1$1\"')
            $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
            $pieces += '"' + $escaped + '"'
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

# Start time (local) recorded in a pid file, or $null if the file is missing or not
# valid. Unlike the start time of the process itself, it can also be read when the
# process runs as administrator and this window does not.
function Get-OlafPidStart {
    param([string]$File)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $null }
    $lines = @((Read-OlafText $File) -split "`n")
    $ticks = [long]0
    if ($lines.Count -lt 2 -or -not [long]::TryParse($lines[1].Trim(), [ref]$ticks)) { return $null }
    try {
        $utc = New-Object DateTime -ArgumentList $ticks, ([DateTimeKind]::Utc)
        return $utc.ToLocalTime()
    } catch {
        return $null
    }
}

# Seconds since 1970-01-01 00:00:00 UTC.
function ConvertTo-OlafEpoch {
    param([DateTime]$Date)
    $origin = New-Object DateTime -ArgumentList 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)
    return [long][Math]::Floor(($Date.ToUniversalTime() - $origin).TotalSeconds)
}

# Stops Olaf: the loop (start.ps1) and Claude. Returns $true if nothing is left running,
# $false if a process could not be stopped (usually for lack of privileges).
function Stop-OlafService {
    param([string]$Dir, [string]$Id)
    Stop-OlafTask $Id
    return (Stop-OlafPidProcesses $Dir @('start', 'claude'))
}

# Stops the processes recorded in the given pid files of log\ (children included), in
# the order given, and removes the pid files. Returns $true if nothing is left running.
function Stop-OlafPidProcesses {
    param([string]$Dir, [string[]]$Names)
    $allStopped = $true
    foreach ($name in $Names) {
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

# ----- Nightly log ----------------------------------------------------------------

# Last run of the nightly job according to log\nightly.log: Last is the start time of
# the last run ('' if it never ran), Errors the number of ERROR lines written since.
function Get-OlafNightlyLogInfo {
    param([string]$File)
    $r = New-Object psobject -Property @{ Last = ''; Errors = 0 }
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return $r }
    foreach ($line in (Read-OlafLines $File)) {
        if ($line.Contains('Nightly job started')) {
            $r.Errors = 0
            if ($line.Length -ge 19) { $r.Last = $line.Substring(0, 19) }
        } elseif ($line -match '^[0-9-]+ [0-9:]+  ERROR') {
            $r.Errors++
        }
    }
    return $r
}

# ----- Web dashboard ----------------------------------------------------------------
# The dashboard is a web server (script\dashboard\server.js, run with Bun) started by
# the launcher script\dashboard.ps1. It is on when the scheduled task "<ID>-dashboard"
# exists. The launcher writes its own process id to log\dashboard.pid and the one of
# the server to log\dashboard-server.pid.

# Problems found in the dashboard settings of olaf.conf (empty list if everything is
# fine), one sentence each. The default replaces a value that is not valid.
function Get-OlafDashboardProblems {
    param($Conf)
    $problems = @()
    if (-not (Test-OlafAddress $Conf['DASHBOARD_ADDRESS'])) {
        $problems += "DASHBOARD_ADDRESS=$($Conf['DASHBOARD_ADDRESS']) in olaf.conf is not a valid address: using $($script:OlafDefaults['DASHBOARD_ADDRESS'])."
    }
    if (-not (Test-OlafPort $Conf['DASHBOARD_PORT'])) {
        $problems += "DASHBOARD_PORT=$($Conf['DASHBOARD_PORT']) in olaf.conf is not a port between 1024 and 65535: using $($script:OlafDefaults['DASHBOARD_PORT'])."
    }
    return $problems
}

# Address and port of the dashboard, with the defaults in place of values that are not
# valid.
function Get-OlafDashboardSettings {
    param($Conf)
    $address = [string]$Conf['DASHBOARD_ADDRESS']
    $port = [string]$Conf['DASHBOARD_PORT']
    if (-not (Test-OlafAddress $address)) { $address = $script:OlafDefaults['DASHBOARD_ADDRESS'] }
    if (-not (Test-OlafPort $port)) { $port = $script:OlafDefaults['DASHBOARD_PORT'] }
    return New-Object psobject -Property @{ Address = $address; Port = $port }
}

# True if the address means "every network interface".
function Test-OlafAnyAddress {
    param([string]$Address)
    return ($Address -eq '0.0.0.0' -or $Address -eq '::')
}

# Web address of the dashboard. An IPv6 address goes in square brackets; when the
# dashboard listens on every interface the address of the computer is not known here.
function Get-OlafDashboardUrl {
    param([string]$Address, [string]$Port)
    if (Test-OlafAnyAddress $Address) { return "http://<address of this computer>:$Port" }
    if ($Address.Contains(':')) { return "http://[$Address]:$Port" }
    return "http://${Address}:$Port"
}

# Web address to use on the computer itself when the dashboard listens on every
# interface; $null otherwise (Get-OlafDashboardUrl already is that address).
function Get-OlafDashboardLocalUrl {
    param([string]$Address, [string]$Port)
    if ($Address -eq '0.0.0.0') { return "http://127.0.0.1:$Port" }
    if ($Address -eq '::') { return "http://[::1]:$Port" }
    return $null
}

# Who can reach the dashboard, in words.
function Get-OlafDashboardReach {
    param([string]$Address)
    if (Test-OlafAnyAddress $Address) { return 'every network this computer is connected to' }
    if ($Address -match '^127\.' -or $Address -eq '::1') { return 'this computer only' }
    return "the address $Address only"
}

function Get-OlafDashboardLog {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'log' 'dashboard.log')
}

function Get-OlafDashboardServer {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'script' 'dashboard' 'server.js')
}

# True if a dashboard password has been set (the file holds only its hash and is never
# read here).
function Test-OlafDashboardPassword {
    param([string]$Dir)
    $file = Join-Path $Dir 'dashboard.auth'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    return ((Get-Item -LiteralPath $file).Length -gt 0)
}

# Number of lines of a text file (0 if it is missing).
function Get-OlafLineCount {
    param([string]$File)
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { return 0 }
    return (Read-OlafLines $File).Length
}

# True if log\dashboard.log holds a "listening on" line written at or after Since
# (to the second). The first SkipLines lines are ignored: they were there before the
# start being checked.
function Test-OlafDashboardListening {
    param([string]$Dir, [DateTime]$Since, [int]$SkipLines = 0)
    $file = Get-OlafDashboardLog $Dir
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    $lines = Read-OlafLines $file
    # Fewer lines than before: the log was trimmed in the meantime.
    if ($SkipLines -gt $lines.Length) { $SkipLines = 0 }
    $floor = $Since.AddTicks(-($Since.Ticks % 10000000))
    for ($i = $SkipLines; $i -lt $lines.Length; $i++) {
        $m = [regex]::Match($lines[$i], '^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)  dashboard: listening on ')
        if (-not $m.Success) { continue }
        $stamp = [DateTime]::MinValue
        $parsed = [DateTime]::TryParseExact($m.Groups[1].Value, 'yyyy-MM-dd HH:mm:ss',
            [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$stamp)
        if ($parsed -and $stamp -ge $floor) { return $true }
    }
    return $false
}

# True if the dashboard is serving: the launcher and the server are running, and the
# server has written its "listening on" line since the launcher started.
function Test-OlafDashboardRunning {
    param([string]$Dir, [int]$SkipLines = 0)
    $launcherFile = Get-OlafPidFile $Dir 'dashboard'
    if ((Get-OlafProcessFromPid $launcherFile).State -eq 'absent') { return $false }
    if ((Get-OlafProcessFromPid (Get-OlafPidFile $Dir 'dashboard-server')).State -eq 'absent') { return $false }
    $since = Get-OlafPidStart $launcherFile
    if ($null -eq $since) { return $false }
    return (Test-OlafDashboardListening -Dir $Dir -Since $since -SkipLines $SkipLines)
}

# State of the dashboard: 'off' (no scheduled task), 'running' or 'stopped' (on, but
# not serving).
function Get-OlafDashboardState {
    param([string]$Dir, [string]$Id)
    if ($null -eq (Get-OlafTask "$Id-dashboard")) { return 'off' }
    if (Test-OlafDashboardRunning $Dir) { return 'running' }
    return 'stopped'
}

# Stops the dashboard: the launcher (dashboard.ps1) and the server. Returns $true if
# nothing is left running, $false if a process could not be stopped (usually for lack
# of privileges).
function Stop-OlafDashboard {
    param([string]$Dir, [string]$Id)
    Stop-OlafTask "$Id-dashboard"
    return (Stop-OlafPidProcesses $Dir @('dashboard', 'dashboard-server'))
}

# Starts the dashboard through its scheduled task, after stopping a copy that may still
# be running. If the task cannot be started the launcher is started directly, unless
# -NoFallback is given (an installation that runs as administrator, from a window that
# does not). Returns $null if the start was requested, otherwise the error message.
function Start-OlafDashboard {
    param([string]$Dir, [string]$Id, [switch]$NoFallback)
    if (-not (Stop-OlafDashboard $Dir $Id)) { return 'the copy that is running could not be stopped' }
    $startError = Start-OlafTask "$Id-dashboard"
    if ($null -eq $startError) { return $null }
    if ($NoFallback) { return "cannot start the scheduled task `"$Id-dashboard`": $startError" }
    try {
        Start-OlafDashboardDirect $Dir
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# $true if, after the first SkipLines lines, log\dashboard.log says that the
# dashboard is not starting (no password, port in use, Bun missing...).
function Test-OlafDashboardGaveUp {
    param([string]$Dir, [int]$SkipLines = 0)
    $file = Get-OlafDashboardLog $Dir
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    $lines = Read-OlafLines $file
    if ($SkipLines -gt $lines.Length) { $SkipLines = 0 }
    for ($i = $SkipLines; $i -lt $lines.Length; $i++) {
        if ($lines[$i] -match '  dashboard: .*not starting') { return $true }
    }
    return $false
}
# Waits until the dashboard is serving (at most Seconds seconds: the server retries a
# busy port for 10 seconds before giving up). SkipLines is the number of lines
# log\dashboard.log had before the start. Returns $true if it is serving; stops
# waiting as soon as the log says "not starting" or the launcher has come and gone.
function Wait-OlafDashboard {
    param([string]$Dir, [int]$SkipLines = 0, [int]$Seconds = 12)
    $launcherFile = Get-OlafPidFile $Dir 'dashboard'
    $seen = $false
    for ($i = 0; $i -lt ($Seconds * 2); $i++) {
        if (Test-OlafDashboardRunning $Dir $SkipLines) { return $true }
        if (Test-OlafDashboardGaveUp $Dir $SkipLines) { return $false }
        $alive = ((Get-OlafProcessFromPid $launcherFile).State -ne 'absent')
        if ($alive) { $seen = $true } elseif ($seen) { break }
        Start-Sleep -Milliseconds 500
    }
    return (Test-OlafDashboardRunning $Dir $SkipLines)
}

# Writes lines to standard output as UTF-8, whatever the code page of the console:
# for the output that another program reads (the machine-readable status).
function Write-OlafUtf8Lines {
    param([string[]]$Lines)
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    $bytes = $encoding.GetBytes(($Lines -join "`n") + "`n")
    $stream = [Console]::OpenStandardOutput()
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
}

# Sets the dashboard password: runs "bun server.js --set-password" and writes the
# password on its standard input as UTF-8 (a pipeline would use the console code page).
# Returns an object with Code (exit code, -1 if the server could not be run) and Lines
# (what the server printed, or the error message).
function Invoke-OlafSetPassword {
    param([string]$Bun, [string]$Dir, [string]$Password)
    $r = New-Object psobject -Property @{ Code = -1; Lines = @() }
    try {
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = $Bun
        $info.Arguments = Join-OlafArguments @((Get-OlafDashboardServer $Dir), '--set-password')
        $info.WorkingDirectory = $Dir
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardInput = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $p = [System.Diagnostics.Process]::Start($info)
        $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
        $bytes = $encoding.GetBytes($Password + "`n")
        $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $p.StandardInput.BaseStream.Flush()
        $p.StandardInput.Close()
        # The server prints one or two short lines: reading the two streams one after
        # the other cannot block.
        $out = $p.StandardOutput.ReadToEnd()
        $err = $p.StandardError.ReadToEnd()
        $p.WaitForExit()
        $lines = @()
        foreach ($line in (($out + "`n" + $err) -split "`r?`n")) {
            if ($line.Trim() -ne '') { $lines += $line.TrimEnd() }
        }
        $r.Code = $p.ExitCode
        $r.Lines = $lines
    } catch {
        $r.Lines = @("Error: cannot run the dashboard server: $($_.Exception.Message)")
    }
    return $r
}

# ----- Scheduled activities and messages for the session -----------------------------
#
# The scheduler (script\scheduler\scheduler.js, run with Bun) is started by the loop
# together with the session and delivers each scheduled activity with "olaf send -".
# "olaf send" types one line of text into the session window and presses Enter.

# Seconds Claude must have been running before a message is typed into its session.
$script:OlafSendReady = 20
# Seconds the loop waits before it starts again a scheduler that has stopped.
$script:OlafSchedulerRetry = 60

function Get-OlafSchedulerFile {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'script' 'scheduler' 'scheduler.js')
}

function Get-OlafScheduleCli {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'script' 'scheduler' 'cli.js')
}

# Starts the scheduler as a child of this process, without a window: what it prints is
# discarded (it writes its own log\schedule.log). Returns the process.
function Start-OlafScheduler {
    param([string]$Bun, [string]$Dir)
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $Bun
    $info.Arguments = Join-OlafArguments @((Get-OlafSchedulerFile $Dir))
    $info.WorkingDirectory = $Dir
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    return [System.Diagnostics.Process]::Start($info)
}

# Stops a scheduler left running by a loop that is gone. The scheduler writes its
# process id to log\scheduler.pid at every check: a file older than one minute belongs
# to a scheduler that has ended, and its number may now be the one of another program.
# Returns the process id that was stopped, or 0.
function Stop-OlafSchedulerLeftover {
    param([string]$Dir)
    $file = Join-OlafPath $Dir 'log' 'scheduler.pid'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return 0 }
    if (((Get-Date) - (Get-Item -LiteralPath $file).LastWriteTime).TotalSeconds -gt 60) { return 0 }
    $number = 0
    if (-not [int]::TryParse((Read-OlafText $file).Trim(), [ref]$number) -or $number -le 0) { return 0 }
    $p = Get-Process -Id $number -ErrorAction SilentlyContinue
    if ($null -eq $p -or $p.ProcessName -ne 'bun') { return 0 }
    Stop-OlafTree $number
    return $number
}

# Runs a program in this window with the given arguments, waits for it and returns its
# exit code. The arguments reach the program exactly as given (the call operator of
# Windows PowerShell 5.1 loses the quotes inside an argument).
function Invoke-OlafProgram {
    param([string]$File, [string[]]$Arguments)
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.Arguments = Join-OlafArguments $Arguments
    $info.UseShellExecute = $false
    $p = [System.Diagnostics.Process]::Start($info)
    $p.WaitForExit()
    return $p.ExitCode
}

# Reads standard input to its end as UTF-8, whatever the code page of the console,
# without a byte order mark and without one line break at the end.
function Read-OlafStandardInput {
    $buffer = New-Object System.IO.MemoryStream
    $stream = [Console]::OpenStandardInput()
    $stream.CopyTo($buffer)
    $bytes = $buffer.ToArray()
    $start = 0
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { $start = 3 }
    $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    $text = $encoding.GetString($bytes, $start, $bytes.Length - $start)
    if ($text.EndsWith("`r`n")) { return $text.Substring(0, $text.Length - 2) }
    if ($text.EndsWith("`n") -or $text.EndsWith("`r")) { return $text.Substring(0, $text.Length - 1) }
    return $text
}

# What is wrong with a message for "olaf send" (without the "Error: " prefix), or $null.
# One line of 1-5000 characters without control characters: the escape character is
# one of them, so the text cannot contain key sequences.
function Get-OlafMessageProblem {
    param([string]$Text, [string]$Id)
    if ($null -eq $Text -or $Text -eq '') { return "no message given. Use: $Id send TEXT" }
    $count = 0
    foreach ($c in $Text.ToCharArray()) {
        if ([char]::IsControl($c)) { return 'the message must be a single line without control characters.' }
        # The second half of a character outside the basic plane is not counted.
        if (-not [char]::IsLowSurrogate($c)) { $count++ }
    }
    if ($count -gt 5000) { return "the message is $count characters long: the limit is 5000." }
    return $null
}

# $true if a message can be typed into the session: the loop is running, Claude is
# running and it was started at least OlafSendReady seconds ago.
function Test-OlafSessionReady {
    param([string]$Dir)
    if ((Get-OlafProcessFromPid (Get-OlafPidFile $Dir 'start')).State -eq 'absent') { return $false }
    $claudeFile = Get-OlafPidFile $Dir 'claude'
    if ((Get-OlafProcessFromPid $claudeFile).State -eq 'absent') { return $false }
    $started = Get-OlafPidStart $claudeFile
    if ($null -eq $started) { return $false }
    return (((Get-Date) - $started).TotalSeconds -ge $script:OlafSendReady)
}

# Only one message at a time is typed into the session. The lock is the file
# log\send.lock, created only if it does not exist; one left behind by a process that
# was killed is removed after a minute. Waits up to Seconds seconds; $false if the
# lock was not obtained.
function Enter-OlafSendLock {
    param([string]$Dir, [int]$Seconds = 20)
    $file = Join-OlafPath $Dir 'log' 'send.lock'
    for ($i = 0; $i -le $Seconds; $i++) {
        # Two attempts: the second one after an old lock has been removed.
        for ($attempt = 0; $attempt -lt 2; $attempt++) {
            try {
                $stream = [System.IO.File]::Open($file, [System.IO.FileMode]::CreateNew)
                $stream.Close()
                return $true
            } catch {
                $null = $_
            }
            $old = $false
            try {
                $item = Get-Item -LiteralPath $file -ErrorAction Stop
                if (((Get-Date) - $item.LastWriteTime).TotalSeconds -gt 60) {
                    Remove-Item -LiteralPath $file -Force -ErrorAction Stop
                    $old = $true
                }
            } catch {
                $old = $false
            }
            if (-not $old) { break }
        }
        if ($i -lt $Seconds) { Start-Sleep -Seconds 1 }
    }
    return $false
}

function Exit-OlafSendLock {
    param([string]$Dir)
    Remove-Item -LiteralPath (Join-OlafPath $Dir 'log' 'send.lock') -Force -ErrorAction SilentlyContinue
}

# The sentence for a result of Send-OlafConsoleText other than 0 (without "Error: ").
function Get-OlafConsoleInputError {
    param([int]$Code)
    switch ($Code) {
        21 { return 'the message could not be typed: access to the session window was denied.' }
        22 { return 'the message could not be typed: the session window was not found.' }
        23 { return 'the message could not be typed: the key input of the session window could not be opened.' }
        24 { return 'the message could not be typed into the session window.' }
        25 { return 'the message was typed but could not be submitted.' }
        29 { return 'the message could not be typed: the helper process did not finish in time.' }
    }
    return "the message could not be typed: the helper process failed (code $Code)."
}

# ----- Services ---------------------------------------------------------------------
#
# A service is an optional addition to Olaf with a process of its own. Its files are in
# script\services\<NAME>\, its data in services\<NAME>\. The process is run by the
# launcher script\run-service.ps1, which the scheduled task "<ID>-service-<NAME>" starts
# at login: a service is on when that task exists and is enabled. The launcher writes
# its own process id to log\service-<NAME>.pid and the one of the process to
# log\service-<NAME>.process.pid. Everything that does not touch Windows is done by
# script\services\lib\cli.js, the request to a running process to end included.

# Words that cannot be the name of a service: the commands of "olaf" and two folders.
$script:OlafServiceReserved = @('status', 'start', 'stop', 'restart', 'show', 'compact', 'log', 'autostart',
    'nightly', 'schedule', 'send', 'dashboard', 'help', 'service', 'services', 'lib')
# Seconds the commands wait for a service to say that it is ready.
$script:OlafServiceWait = 30

# True if the text can be the name of a service.
function Test-OlafServiceName {
    param([string]$Name)
    if ($Name -cnotmatch '^[a-z][a-z0-9-]{1,23}\z') { return $false }
    return ($script:OlafServiceReserved -cnotcontains $Name)
}

function Get-OlafServiceTaskName {
    param([string]$Id, [string]$Name)
    return "$Id-service-$Name"
}

function Get-OlafServiceLog {
    param([string]$Dir, [string]$Name)
    return (Join-OlafPath $Dir 'log' "service-$Name.log")
}

function Get-OlafServiceCli {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'script' 'services' 'lib' 'cli.js')
}

function Get-OlafServiceRunner {
    param([string]$Dir)
    return (Join-OlafPath $Dir 'script' 'services' 'lib' 'run.js')
}

# Names of the two pid files of a service (see Get-OlafPidFile): the launcher, then the
# process. A name cannot contain a dot: the files of two services never collide.
function Get-OlafServicePidNames {
    param([string]$Name)
    return @("service-$Name", "service-$Name.process")
}

# powershell.exe arguments to run the launcher of a service, hidden.
function Get-OlafServiceArguments {
    param([string]$Dir, [string]$Name)
    return ((Get-OlafScriptArguments (Join-OlafPath $Dir 'script' 'run-service.ps1') -Hidden) + ' -Name ' + $Name)
}

# Relative paths of what is under a folder, at any depth: the files or, with -Folders,
# the folders (each one after the folders it contains).
function Get-OlafTreeItems {
    param([string]$Folder, [switch]$Folders, [string]$Prefix = '')
    $found = @()
    if (-not (Test-Path -LiteralPath $Folder -PathType Container)) { return $found }
    foreach ($item in @(Get-ChildItem -LiteralPath $Folder -Force | Sort-Object Name)) {
        $relative = $item.Name
        if ($Prefix -ne '') { $relative = Join-Path $Prefix $item.Name }
        if ($item.PSIsContainer) {
            $found += @(Get-OlafTreeItems -Folder (Join-Path $Folder $item.Name) -Folders:$Folders -Prefix $relative)
            if ($Folders) { $found += $relative }
        } elseif (-not $Folders) {
            $found += $relative
        }
    }
    return $found
}

# Makes Destination a copy of the folder Source: the files and folders that are no
# longer in Source are removed first, then every file is copied.
function Copy-OlafTree {
    param([string]$Source, [string]$Destination)
    $files = @(Get-OlafTreeItems $Source)
    $folders = @(Get-OlafTreeItems $Source -Folders)
    foreach ($relative in @(Get-OlafTreeItems $Destination)) {
        if ($files -notcontains $relative) { Remove-Item -LiteralPath (Join-Path $Destination $relative) -Force }
    }
    foreach ($relative in @(Get-OlafTreeItems $Destination -Folders)) {
        if ($folders -notcontains $relative) { Remove-Item -LiteralPath (Join-Path $Destination $relative) -Recurse -Force }
    }
    foreach ($relative in @('') + $folders) {
        $folder = $Destination
        if ($relative -ne '') { $folder = Join-Path $Destination $relative }
        if (-not (Test-Path -LiteralPath $folder -PathType Container)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }
    }
    foreach ($relative in $files) {
        $target = Join-Path $Destination $relative
        Copy-Item -LiteralPath (Join-Path $Source $relative) -Destination $target -Force
        # Removes the "downloaded from the Internet" mark, if present.
        try { Unblock-File -LiteralPath $target -ErrorAction Stop } catch { $null = $_ }
    }
}

# Names of the folders of Folder that are services: a valid name and, with
# -WithManifest, a service.json file inside.
function Get-OlafServiceFolders {
    param([string]$Folder, [switch]$WithManifest)
    $names = @()
    if (-not (Test-Path -LiteralPath $Folder -PathType Container)) { return $names }
    foreach ($d in @(Get-ChildItem -LiteralPath $Folder -Directory -Force)) {
        if (-not (Test-OlafServiceName $d.Name)) { continue }
        if ($WithManifest -and -not (Test-Path -LiteralPath (Join-OlafPath $Folder $d.Name 'service.json') -PathType Leaf)) { continue }
        $names += $d.Name
    }
    return $names
}

# The names sorted character by character, each one once.
function Get-OlafSortedNames {
    param([string[]]$Names)
    $unique = @()
    foreach ($n in $Names) { if ($unique -cnotcontains $n) { $unique += $n } }
    $sorted = [string[]]$unique
    [Array]::Sort($sorted, [StringComparer]::Ordinal)
    return $sorted
}

# True if the files of the service are in script\services\.
function Test-OlafServiceInstalled {
    param([string]$Dir, [string]$Name)
    if (-not (Test-OlafServiceName $Name)) { return $false }
    return (Test-Path -LiteralPath (Join-OlafPath $Dir 'script' 'services' $Name 'service.json') -PathType Leaf)
}

# Names of the installed services, sorted.
function Get-OlafServiceNames {
    param([string]$Dir)
    return (Get-OlafSortedNames @(Get-OlafServiceFolders (Join-OlafPath $Dir 'script' 'services') -WithManifest))
}

# Names of the services that may be on, sorted: the installed ones, and those whose
# files are gone while their data folder is still there.
function Get-OlafServiceCandidates {
    param([string]$Dir)
    $names = @(Get-OlafServiceFolders (Join-OlafPath $Dir 'script' 'services') -WithManifest)
    $names += @(Get-OlafServiceFolders (Join-Path $Dir 'services'))
    return (Get-OlafSortedNames $names)
}

# True if the service is on: its scheduled task exists and is enabled.
function Test-OlafServiceOn {
    param([string]$Id, [string]$Name)
    if (-not (Test-OlafServiceName $Name)) { return $false }
    $task = Get-OlafTask (Get-OlafServiceTaskName $Id $Name)
    return ($null -ne $task -and $task.Enabled)
}

# True if log\service-<NAME>.log holds a line whose text (what follows the date) matches
# Pattern and that was written at or after Since (to the second). The first SkipLines
# lines are ignored: they were there before the start being checked.
function Test-OlafServiceLogLine {
    param([string]$Dir, [string]$Name, [string]$Pattern, [DateTime]$Since, [int]$SkipLines = 0)
    $file = Get-OlafServiceLog $Dir $Name
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $false }
    $lines = Read-OlafLines $file
    # Fewer lines than before: the log was trimmed in the meantime.
    if ($SkipLines -gt $lines.Length) { $SkipLines = 0 }
    $floor = $Since.AddTicks(-($Since.Ticks % 10000000))
    for ($i = $SkipLines; $i -lt $lines.Length; $i++) {
        $m = [regex]::Match($lines[$i], '^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)  (.*)$')
        if (-not $m.Success -or $m.Groups[2].Value -cnotmatch $Pattern) { continue }
        $stamp = [DateTime]::MinValue
        $parsed = [DateTime]::TryParseExact($m.Groups[1].Value, 'yyyy-MM-dd HH:mm:ss',
            [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$stamp)
        if ($parsed -and $stamp -ge $floor) { return $true }
    }
    return $false
}

# True if the service has written its "<NAME>: ready." line at or after Since.
function Test-OlafServiceReady {
    param([string]$Dir, [string]$Name, [DateTime]$Since, [int]$SkipLines = 0)
    $pattern = '^' + [regex]::Escape($Name) + ': ready\.\s*$'
    return (Test-OlafServiceLogLine -Dir $Dir -Name $Name -Pattern $pattern -Since $Since -SkipLines $SkipLines)
}

# True if, at or after Since, the log says that the service is not starting (a setting
# that is not valid, a missing program, Bun missing...).
function Test-OlafServiceGaveUp {
    param([string]$Dir, [string]$Name, [DateTime]$Since, [int]$SkipLines = 0)
    return (Test-OlafServiceLogLine -Dir $Dir -Name $Name -Pattern 'not starting' -Since $Since -SkipLines $SkipLines)
}

# True if the service is running: the launcher and the process are running, and the
# process has written its "ready." line since the launcher started.
function Test-OlafServiceRunning {
    param([string]$Dir, [string]$Name, [int]$SkipLines = 0)
    if (-not (Test-OlafServiceName $Name)) { return $false }
    $pidNames = @(Get-OlafServicePidNames $Name)
    $launcherFile = Get-OlafPidFile $Dir $pidNames[0]
    if ((Get-OlafProcessFromPid $launcherFile).State -eq 'absent') { return $false }
    if ((Get-OlafProcessFromPid (Get-OlafPidFile $Dir $pidNames[1])).State -eq 'absent') { return $false }
    $since = Get-OlafPidStart $launcherFile
    if ($null -eq $since) { return $false }
    return (Test-OlafServiceReady -Dir $Dir -Name $Name -Since $since -SkipLines $SkipLines)
}

# State of a service: 'off' (no enabled scheduled task), 'running' or 'stopped' (on,
# but not running).
function Get-OlafServiceState {
    param([string]$Dir, [string]$Id, [string]$Name)
    if (-not (Test-OlafServiceOn $Id $Name)) { return 'off' }
    if (Test-OlafServiceRunning $Dir $Name) { return 'running' }
    return 'stopped'
}

# Asks the running process of a service to end, as a stop signal does on Linux and
# macOS: the service closes what it has open and removes services\<NAME>\run.json.
# Waits for it (a few seconds). Returns $true if the process is gone or was not
# running, $false if it is still there or could not be asked (Bun or the services
# command missing).
function Request-OlafServiceStop {
    param([string]$Dir, [string]$Name)
    $bun = Find-OlafExecutable 'bun'
    if ($null -eq $bun -or -not (Test-Path -LiteralPath (Get-OlafServiceCli $Dir) -PathType Leaf)) { return $false }
    return ((Invoke-OlafServiceCli -Bun $bun -Dir $Dir -Arguments @('stop', $Name)).Code -eq 0)
}

# True if the process described by a result of Get-OlafProcessFromPid is still running.
function Test-OlafProcessRunning {
    param($Info)
    if ($null -eq $Info -or $Info.State -eq 'absent') { return $false }
    $p = Get-Process -Id $Info.Pid -ErrorAction SilentlyContinue
    if ($null -eq $p) { return $false }
    # A process that cannot be inspected (it runs as administrator) counts as the same.
    if ($null -eq $Info.Started) { return $true }
    try {
        return ([Math]::Abs(($p.StartTime - $Info.Started).TotalSeconds) -le 1)
    } catch {
        return $true
    }
}

# Stops a service: its process and its launcher (run-service.ps1). The process is asked
# to end first: the launcher, which does not relaunch a process that ended without an
# error, then ends on its own. What is still running after that (the process did not
# end, Bun is missing, the launcher was waiting to relaunch a process that had failed)
# is ended at once. Returns $true if nothing is left running, $false if a process could
# not be stopped (usually for lack of privileges).
function Stop-OlafServiceLauncher {
    param([string]$Dir, [string]$Id, [string]$Name)
    $pidNames = @(Get-OlafServicePidNames $Name)
    $launcherFile = Get-OlafPidFile $Dir $pidNames[0]
    $launcher = Get-OlafProcessFromPid $launcherFile
    if ((Get-OlafProcessFromPid (Get-OlafPidFile $Dir $pidNames[1])).State -ne 'absent') {
        if (Request-OlafServiceStop $Dir $Name) {
            # The launcher removes its pid file, then ends: both are waited for, so
            # that a start that follows does not find the old launcher still there.
            for ($i = 0; $i -lt 25; $i++) {
                if ((Get-OlafProcessFromPid $launcherFile).State -eq 'absent' -and -not (Test-OlafProcessRunning $launcher)) { break }
                Start-Sleep -Milliseconds 200
            }
        }
    }
    Stop-OlafTask (Get-OlafServiceTaskName $Id $Name)
    if (-not (Stop-OlafPidProcesses $Dir $pidNames)) { return $false }
    # A launcher that has removed its pid file and is still there has nothing left to do.
    if (Test-OlafProcessRunning $launcher) {
        Stop-OlafTree $launcher.Pid
        Start-Sleep -Milliseconds 500
        if ($launcher.State -eq 'active' -and (Test-OlafProcessRunning $launcher)) { return $false }
    }
    # A process that was ended at once leaves its run file behind.
    Remove-Item -LiteralPath (Join-OlafPath $Dir 'services' $Name 'run.json') -Force -ErrorAction SilentlyContinue
    return $true
}

# Starts a service through its scheduled task, after stopping a copy that may still be
# running. If the task cannot be started the launcher is started directly, unless
# -NoFallback is given (an installation that runs as administrator, from a window that
# does not). Returns $null if the start was requested, otherwise the error message.
function Start-OlafServiceLauncher {
    param([string]$Dir, [string]$Id, [string]$Name, [switch]$NoFallback)
    if (-not (Stop-OlafServiceLauncher $Dir $Id $Name)) { return 'the copy that is running could not be stopped' }
    $task = Get-OlafServiceTaskName $Id $Name
    $startError = Start-OlafTask $task
    if ($null -eq $startError) { return $null }
    if ($NoFallback) { return "cannot start the scheduled task `"$task`": $startError" }
    try {
        Start-OlafServiceDirect $Dir $Name
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Waits until the service is running (at most Seconds seconds). Since is the time the
# start was requested and SkipLines the number of lines its log had then. Returns $true
# if it is running; stops waiting as soon as the log says "not starting" or the launcher
# has come and gone.
function Wait-OlafService {
    param([string]$Dir, [string]$Name, [DateTime]$Since, [int]$SkipLines = 0, [int]$Seconds = $script:OlafServiceWait)
    $launcherFile = Get-OlafPidFile $Dir (@(Get-OlafServicePidNames $Name)[0])
    $seen = $false
    for ($i = 0; $i -lt ($Seconds * 2); $i++) {
        if (Test-OlafServiceRunning $Dir $Name $SkipLines) { return $true }
        if (Test-OlafServiceGaveUp -Dir $Dir -Name $Name -Since $Since -SkipLines $SkipLines) { return $false }
        $alive = ((Get-OlafProcessFromPid $launcherFile).State -ne 'absent')
        if ($alive) { $seen = $true } elseif ($seen) { break }
        Start-Sleep -Milliseconds 500
    }
    return (Test-OlafServiceRunning $Dir $Name $SkipLines)
}

# Runs script\services\lib\cli.js and collects what it prints, for the scripts that
# show it among their own lines (the installer) or not at all. Returns an object with
# Code (exit code, -1 if the command could not be run), Lines (what it printed) and
# Errors (its error messages).
function Invoke-OlafServiceCli {
    param([string]$Bun, [string]$Dir, [string[]]$Arguments)
    $r = New-Object psobject -Property @{ Code = -1; Lines = @(); Errors = @() }
    try {
        $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = $Bun
        $info.Arguments = Join-OlafArguments (@((Get-OlafServiceCli $Dir)) + $Arguments)
        $info.WorkingDirectory = $Dir
        $info.UseShellExecute = $false
        $info.CreateNoWindow = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $info.StandardOutputEncoding = $encoding
        $info.StandardErrorEncoding = $encoding
        $p = [System.Diagnostics.Process]::Start($info)
        # The two streams are read at the same time: neither can fill up and block.
        $pending = $p.StandardError.ReadToEndAsync()
        $out = $p.StandardOutput.ReadToEnd()
        $p.WaitForExit()
        $r.Code = $p.ExitCode
        $r.Lines = @(($out -split "`r?`n") | Where-Object { $_.Trim() -ne '' } | ForEach-Object { $_.TrimEnd() })
        $r.Errors = @(($pending.Result -split "`r?`n") | Where-Object { $_.Trim() -ne '' } | ForEach-Object { $_.TrimEnd() })
    } catch {
        $r.Errors = @("Error: cannot run the services command: $($_.Exception.Message)")
    }
    return $r
}

# Parses the command given to "olaf". Returns the command name, 'help' if there is no
# argument, or 'unknown'.
function Get-OlafCommand {
    param([object[]]$Arguments)
    # "console-input" is not for people: it is the helper process of "send".
    $valid = @('status', 'start', 'stop', 'restart', 'show', 'compact', 'log', 'autostart', 'nightly',
        'schedule', 'send', 'dashboard', 'service', 'help', 'console-input')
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

# Registers (or updates) the scheduled task that starts the web dashboard at login:
# hidden window, no time limit, restarted if the launcher fails.
function Register-OlafDashboardTask {
    param([string]$Id, [string]$Dir, [switch]$Elevated)
    try {
        $scriptFile = Join-OlafPath $Dir 'script' 'dashboard.ps1'
        $user = Get-OlafWindowsUser
        $level = 'Limited'
        if ($Elevated) { $level = 'Highest' }
        $action = New-ScheduledTaskAction -Execute (Get-OlafPowerShell) -Argument (Get-OlafScriptArguments $scriptFile -Hidden) -WorkingDirectory $Dir
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel $level
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -StartWhenAvailable -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
        # The default limit is 72 hours: PT0S = no limit.
        $settings.ExecutionTimeLimit = 'PT0S'
        Register-ScheduledTask -TaskName "$Id-dashboard" -TaskPath '\' -Action $action -Trigger $trigger -Principal $principal `
            -Settings $settings -Description "Olaf: web dashboard (folder $Dir)" -Force -ErrorAction Stop | Out-Null
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Registers (or updates) the scheduled task that starts one service at login: hidden
# window, no time limit, restarted if the launcher fails.
function Register-OlafServiceTask {
    param([string]$Id, [string]$Dir, [string]$Name, [switch]$Elevated)
    try {
        $user = Get-OlafWindowsUser
        $level = 'Limited'
        if ($Elevated) { $level = 'Highest' }
        $action = New-ScheduledTaskAction -Execute (Get-OlafPowerShell) -Argument (Get-OlafServiceArguments $Dir $Name) -WorkingDirectory $Dir
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel $level
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -StartWhenAvailable -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
        # The default limit is 72 hours: PT0S = no limit.
        $settings.ExecutionTimeLimit = 'PT0S'
        Register-ScheduledTask -TaskName (Get-OlafServiceTaskName $Id $Name) -TaskPath '\' -Action $action -Trigger $trigger `
            -Principal $principal -Settings $settings -Description "Olaf: service $Name (folder $Dir)" -Force -ErrorAction Stop | Out-Null
        return $null
    } catch {
        return $_.Exception.Message
    }
}

# Enables or disables a scheduled task. Returns $null on success, otherwise the error
# message.
function Set-OlafTaskEnabled {
    param([string]$Name, [bool]$Enabled)
    try {
        if ($Enabled) {
            Enable-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction Stop | Out-Null
        } else {
            Disable-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction Stop | Out-Null
        }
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
    # A disabled task keeps its definition but is not started by its trigger.
    $enabled = $true
    try {
        if ($null -ne $t.Settings -and $null -ne $t.Settings.Enabled) { $enabled = [bool]$t.Settings.Enabled }
    } catch {
        $enabled = $true
    }
    if ([string]$t.State -eq 'Disabled') { $enabled = $false }
    $r = New-Object psobject -Property @{
        Name = $Name; Elevated = ($level -eq 'Highest' -or $level -eq '1'); State = [string]$t.State
        Enabled = $enabled; LastRun = $null; Result = $null; NextRun = $null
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

# Starts the dashboard launcher directly, hidden (used when its task cannot be started).
function Start-OlafDashboardDirect {
    param([string]$Dir)
    $scriptFile = Join-OlafPath $Dir 'script' 'dashboard.ps1'
    Start-Process -FilePath (Get-OlafPowerShell) -ArgumentList (Get-OlafScriptArguments $scriptFile -Hidden) `
        -WorkingDirectory $Dir -WindowStyle Hidden | Out-Null
}

# Starts the launcher of a service directly, hidden (used when its task cannot be
# started).
function Start-OlafServiceDirect {
    param([string]$Dir, [string]$Name)
    Start-Process -FilePath (Get-OlafPowerShell) -ArgumentList (Get-OlafServiceArguments $Dir $Name) `
        -WorkingDirectory $Dir -WindowStyle Hidden | Out-Null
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

# ----- Key input for the session window ----------------------------------------------
#
# "olaf send" types its message into the console of the session window with the
# console functions of Windows: a process detaches from its own console (FreeConsole),
# attaches to the one of the session (AttachConsole), opens its input (CONIN$) and
# writes the text there as key events (WriteConsoleInput), each character as a Unicode
# key press, so the keyboard layout does not matter. The text is written first; the
# Enter key follows after a pause, when the program has taken the text in.
# Claude Code shows a block of more than 800 characters that arrives at once as a
# "[Pasted text]" placeholder and hands it to the model as pasted material, not as
# words typed by the user. A longer message is therefore written in pieces of at most
# 600 characters, a short pause apart: Claude Code shows them as one typed line.
# No bracketed-paste markers are written around the text: the console cannot tell
# whether the program has asked for them, and a program that has not would read the
# first one as the Escape key.
# The process that does it is a helper started for this only (the command
# "console-input" of olaf.ps1), because a process can be attached to one console at a
# time and the caller must keep its own.

# The helper type, in C# (kept to what Windows PowerShell 5.1 compiles).
# Type returns 0, or the step that failed: 21 access denied on the console, 22 console
# not found, 23 input not opened, 24 text not written, 25 Enter not written.
function Get-OlafConsoleInputSource {
    return @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class OlafConsoleInput
{
    // INPUT_RECORD holding a KEY_EVENT_RECORD.
    [StructLayout(LayoutKind.Explicit, Size = 20)]
    public struct KeyRecord
    {
        [FieldOffset(0)] public ushort EventType;
        [FieldOffset(4)] public int KeyDown;
        [FieldOffset(8)] public ushort RepeatCount;
        [FieldOffset(10)] public ushort VirtualKeyCode;
        [FieldOffset(12)] public ushort VirtualScanCode;
        [FieldOffset(14)] public ushort UnicodeChar;
        [FieldOffset(16)] public uint ControlKeyState;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FreeConsole();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(uint processId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool WriteConsoleInputW(IntPtr input, KeyRecord[] records, uint count, out uint written);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    // One key press (down, then up) for each character.
    public static KeyRecord[] Keys(string text, ushort key, ushort scan)
    {
        KeyRecord[] records = new KeyRecord[text.Length * 2];
        for (int i = 0; i < records.Length; i++)
        {
            records[i].EventType = 1;
            records[i].KeyDown = (i % 2 == 0) ? 1 : 0;
            records[i].RepeatCount = 1;
            records[i].VirtualKeyCode = key;
            records[i].VirtualScanCode = scan;
            records[i].UnicodeChar = (ushort)text[i / 2];
        }
        return records;
    }

    private static bool Write(IntPtr input, string text, ushort key, ushort scan)
    {
        KeyRecord[] records = Keys(text, key, scan);
        uint written;
        return WriteConsoleInputW(input, records, (uint)records.Length, out written) && written == (uint)records.Length;
    }

    // Length of the next piece of text from position: at most piece characters. The
    // cut is moved back (by 100 characters at most) while a space is next to it, so
    // that a program that trims each piece does not join two words, and never falls
    // between the two halves of a character outside the basic plane.
    public static int Cut(string text, int position, int piece)
    {
        int length = text.Length - position;
        if (length <= piece)
        {
            return length;
        }
        length = piece;
        while (length > piece - 100 && length > 1
            && (text[position + length - 1] == ' ' || text[position + length] == ' '))
        {
            length--;
        }
        if (length > 1 && char.IsLowSurrogate(text[position + length]))
        {
            length--;
        }
        return length;
    }

    public static int Type(uint processId, string text, int piece, int piecePause, int pause)
    {
        FreeConsole();
        if (!AttachConsole(processId))
        {
            return Marshal.GetLastWin32Error() == 5 ? 21 : 22;
        }
        int result = 0;
        // Read and write access, shared, existing object.
        IntPtr input = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (input == new IntPtr(-1))
        {
            result = 23;
        }
        else
        {
            int position = 0;
            while (position < text.Length && result == 0)
            {
                int length = Cut(text, position, piece);
                if (!Write(input, text.Substring(position, length), 0, 0))
                {
                    result = 24;
                }
                position += length;
                if (position < text.Length)
                {
                    Thread.Sleep(piecePause);
                }
            }
            if (result == 0)
            {
                Thread.Sleep(pause);
                // The Enter key: virtual key 13, scan code 28, character 13.
                if (!Write(input, "\r", 13, 28))
                {
                    result = 25;
                }
            }
            CloseHandle(input);
        }
        FreeConsole();
        return result;
    }
}
'@
}

# The helper process of "olaf send" (command "console-input"): reads the text from
# standard input, types it into the console of the given process and ends with the
# result as exit code (see Get-OlafConsoleInputSource; 26: the helper could not run).
# It ends the process directly: after the change of console the usual exit of
# PowerShell would work on a console that is no longer there.
function Invoke-OlafConsoleInput {
    param([string]$ProcessId)
    $code = 26
    try {
        $number = [uint32]0
        if ([uint32]::TryParse($ProcessId, [ref]$number) -and $number -gt 0) {
            $text = Read-OlafStandardInput
            if ($text -ne '') {
                Add-Type -TypeDefinition (Get-OlafConsoleInputSource) -ErrorAction Stop
                # A message that ends with a word starting with "@" can leave the program's
                # list of file suggestions open, and Enter would then choose a suggestion
                # instead of submitting the message: a typed space closes the list first.
                if (($text -split ' ')[-1].StartsWith('@')) { $text += ' ' }
                # Pieces of 600 characters, 200 milliseconds apart; Enter after one second.
                $code = [OlafConsoleInput]::Type($number, $text, 600, 200, 1000)
            }
        }
    } catch {
        $code = 26
    }
    [Environment]::Exit($code)
}

# Types Text and Enter into the console of the process ProcessId, through the helper
# process (Script is the path of olaf.ps1). Returns 0, or a code explained by
# Get-OlafConsoleInputError.
function Send-OlafConsoleText {
    param([string]$Script, [int]$ProcessId, [string]$Text)
    try {
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = Get-OlafPowerShell
        $info.Arguments = (Get-OlafScriptArguments $Script) + " console-input $ProcessId"
        $info.UseShellExecute = $false
        # A console of its own, without a window: the one of the caller is not touched.
        $info.CreateNoWindow = $true
        $info.RedirectStandardInput = $true
        $info.RedirectStandardOutput = $true
        $info.RedirectStandardError = $true
        $p = [System.Diagnostics.Process]::Start($info)
        $discardedOutput = $p.StandardOutput.ReadToEndAsync()
        $discardedError = $p.StandardError.ReadToEndAsync()
        $encoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
        $bytes = $encoding.GetBytes($Text)
        $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $p.StandardInput.BaseStream.Flush()
        $p.StandardInput.Close()
        if (-not $p.WaitForExit(40000)) {
            Stop-OlafTree $p.Id
            return 29
        }
        $null = $discardedOutput, $discardedError
        return $p.ExitCode
    } catch {
        return 26
    }
}

# ---------------------------------------------------------------------------
# Development hook (see the top of the file). Never loaded in an elevated process:
# a user environment variable must not get code executed with administrator privileges.
# ---------------------------------------------------------------------------
if ($env:OLAF_TEST_HOOK -and -not (Test-OlafAdmin)) {
    . $env:OLAF_TEST_HOOK
}
