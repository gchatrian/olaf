# olaf.ps1 - the "olaf" command for Windows.
#
#   olaf status | start | stop | restart | show | compact | log | help
#   olaf autostart on|off
#   olaf nightly on|off
#   olaf schedule [list|show|add|on|off|run|remove|help]
#   olaf send TEXT... | olaf send -
#   olaf dashboard [status|on|off|restart|password]
#   olaf service [list|status|on|off|restart|settings|set|log|help]
#   olaf NAME ARGS...        the command of the service NAME, when it has one
#
# One more command, "console-input", is not for people: it is the helper process that
# "olaf send" starts to type into the session window (see Common.ps1).
#
# Normally invoked through the <ID>.cmd file that the installer puts in
# %USERPROFILE%\.local\bin (for example: olaf status).
#
# Control is process-based: start.ps1 writes its own process id to log\start.pid and
# the Claude one to log\claude.pid. This works the same whether Olaf was started by the
# scheduled task, by the shortcut in the Startup folder or by "olaf start".

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

. (Join-Path $PSScriptRoot 'Common.ps1')

# A program that reads the output of this command (the web dashboard, the scheduler)
# sets OLAF_OUTPUT_UTF8=1: everything is then written as UTF-8 without a byte order
# mark instead of the code page of the console. Without the variable nothing changes.
# The variable is removed at once: the processes started from here do not inherit it.
if ($env:OLAF_OUTPUT_UTF8 -eq '1') {
    try {
        [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding -ArgumentList $false
    } catch {
        $null = $_
    }
    Remove-Item -LiteralPath 'Env:OLAF_OUTPUT_UTF8' -ErrorAction SilentlyContinue
}

$dir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $dir 'log'

# Command given by the assistant? (Claude sets CLAUDECODE in the commands it runs.)
# The value is recorded here and then removed: "claude auth status" and the nightly job
# are not a nested Claude session.
$insideClaude = [bool]$env:CLAUDECODE
Clear-OlafClaudeVariables
Repair-OlafEnvironment

if (-not (Test-OlafConfExists $dir)) {
    foreach ($r in (Get-OlafMissingConfMessage $dir)) { Write-Host $r }
    exit 1
}
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$conf = Read-OlafConf $dir
$id = $conf['ID']
$loopPidFile = Get-OlafPidFile $dir 'start'
$claudePidFile = Get-OlafPidFile $dir 'claude'
$nightlyTask = "$id-nightly"
$dashboardTask = "$id-dashboard"
$dashboard = Get-OlafDashboardSettings $conf
Add-OlafProcessPath

$AdminMessage = '  Olaf runs as administrator: open PowerShell as administrator (right-click the Start button, then "Terminal (Admin)" or "Windows PowerShell (Admin)") and run the command again.'

function Write-Row {
    param([string]$Label, [string]$Value)
    Write-Host ('  {0,-23} {1}' -f $Label, $Value)
}

function Show-Help {
    Write-Host "Usage: $id COMMAND"
    Write-Host ''
    Write-Host '  status              show whether Olaf is running, and its configuration state'
    Write-Host '  start               start Olaf and enable autostart'
    Write-Host "  stop                stop Olaf until `"$id start`" or the next login"
    Write-Host '  restart             stop and start Olaf (required after editing olaf.conf)'
    Write-Host "  show                bring Olaf's window to the foreground"
    Write-Host '  compact             run the nightly job now (compact memory and restart)'
    Write-Host '  log                 show the last lines of the logs'
    Write-Host '  autostart on|off    enable or disable the start of Olaf at login'
    Write-Host '  nightly on|off      enable or disable the scheduled nightly job'
    Write-Host '                      ("on" also applies a new NIGHT_TIME)'
    Write-Host "  schedule            list the scheduled activities (`"$id schedule help`" for the other commands)"
    Write-Host "  send TEXT           type a message into Olaf's session"
    Write-Host '  dashboard           show the state of the web dashboard'
    Write-Host '  dashboard on|off    start and enable the web dashboard, or stop and disable it'
    Write-Host '  dashboard restart   restart the web dashboard'
    Write-Host '  dashboard password  set the password of the web dashboard'
    Write-Host "  service             list the services (`"$id service help`" for the other commands)"
    Write-Host '  help                show this list'
    Write-Host ''
    Write-Host "Working folder: $dir"
}

function Show-Status {
    Write-Host "Olaf `"$id`" - folder $dir"

    $loop = Get-OlafProcessFromPid $loopPidFile
    if ($loop.State -eq 'active') {
        Write-Row 'Service:' 'running'
    } elseif ($loop.State -eq 'inaccessible') {
        Write-Row 'Service:' 'running (as administrator)'
    } else {
        Write-Row 'Service:' 'stopped'
    }

    # The window of the loop is the Claude session.
    if ($loop.State -ne 'absent') {
        Write-Row 'Window:' "open (bring it to the foreground with: $id show)"
    } else {
        Write-Row 'Window:' 'absent'
    }

    $claude = Get-OlafProcessFromPid $claudePidFile
    if ($claude.State -eq 'active') {
        $minutes = [int][Math]::Floor(((Get-Date) - $claude.Started).TotalMinutes)
        if ($minutes -lt 0) { $minutes = 0 }
        $hours = [int][Math]::Floor($minutes / 60)
        Write-Row 'Claude running since:' ('{0} ({1} h {2} min)' -f (Format-OlafDate $claude.Started), $hours, ($minutes % 60))
    } elseif ($claude.State -eq 'inaccessible') {
        Write-Row 'Claude running since:' 'unknown (it runs as administrator)'
    } elseif ($loop.State -ne 'absent') {
        Write-Row 'Claude running since:' "waiting to be relaunched (see `"$id log`")"
    }

    $task = Get-OlafTask $id
    if ($null -ne $task -and $task.Enabled) {
        $text = "enabled (scheduled task `"$id`""
        if ($task.Elevated) { $text += ', as administrator' }
        Write-Row 'Autostart:' ($text + ')')
    } elseif (Test-OlafStartupShortcut $id) {
        Write-Row 'Autostart:' 'enabled (shortcut in the Startup folder)'
    } else {
        Write-Row 'Autostart:' "disabled (enable with: $id autostart on)"
    }

    $nightly = Get-OlafTask $nightlyTask
    if ($null -eq $nightly) {
        Write-Row 'Next nightly job:' "disabled (enable with: $id nightly on)"
    } else {
        $last = 'never run'
        if ($null -ne $nightly.LastRun) {
            $last = Format-OlafDate $nightly.LastRun
            $outcome = Format-OlafTaskResult $nightly.Result
            if ($outcome -eq 'with errors') {
                $last += " (with errors: see `"$id log`")"
            } elseif ($outcome -ne 'succeeded') {
                $last += " ($outcome)"
            }
        }
        Write-Row 'Last nightly job:' $last
        $next = 'not scheduled'
        if (-not $nightly.Enabled) {
            $next = "disabled (enable with: $id nightly on)"
        } elseif ($null -ne $nightly.NextRun) {
            $next = Format-OlafDate $nightly.NextRun
        }
        Write-Row 'Next nightly job:' $next
    }

    $executable = Find-OlafExecutable $conf['CLAUDE_COMMAND']
    if ($null -eq $executable) {
        Write-Row 'Claude login:' "Claude Code not found (command `"$($conf['CLAUDE_COMMAND'])`")"
    } else {
        $first = $true
        foreach ($r in (Get-OlafClaudeLogin -Executable $executable -LogDir $logDir)) {
            if ($first) { Write-Row 'Claude login:' $r } else { Write-Row '' $r }
            $first = $false
        }
    }

    if (Test-OlafTelegramToken) {
        Write-Row 'Telegram token:' 'configured'
    } else {
        Write-Row 'Telegram token:' 'missing (in claude: /telegram:configure <token>)'
    }
    if (Test-OlafPluginEnabled $dir) {
        Write-Row 'Telegram plugin:' 'enabled in this folder'
    } else {
        Write-Row 'Telegram plugin:' "not enabled (cd `"$dir`"; claude plugin install $script:OlafPlugin --scope project)"
    }

    switch (Get-OlafDashboardState $dir $id) {
        'running' { Write-Row 'Dashboard:' "on - $(Get-OlafDashboardUrl $dashboard.Address $dashboard.Port)" }
        'stopped' { Write-Row 'Dashboard:' 'on, but not running (see log\dashboard.log)' }
        default { Write-Row 'Dashboard:' 'off' }
    }

    # One row for each service that is on.
    foreach ($name in @(Get-OlafServiceCandidates $dir)) {
        switch (Get-OlafServiceState $dir $id $name) {
            'running' { Write-Row "Service ${name}:" 'on, running' }
            'stopped' { Write-Row "Service ${name}:" "on, but not running (see log\service-$name.log)" }
        }
    }
}

# The same information for programs (the web dashboard): one key=value line each,
# nothing else. Claude is run (for the login state) only with -Login.
function Show-MachineStatus {
    param([switch]$Login)
    $loop = Get-OlafProcessFromPid $loopPidFile
    $claude = Get-OlafProcessFromPid $claudePidFile
    $service = 'stopped'
    $session = 'absent'
    if ($loop.State -ne 'absent') {
        $service = 'running'
        $session = 'present'
    }
    $started = ''
    if ($claude.State -eq 'active') {
        $started = [string](ConvertTo-OlafEpoch $claude.Started)
    } elseif ($claude.State -eq 'inaccessible') {
        # Claude runs as administrator: the start time comes from the pid file.
        $when = Get-OlafPidStart $claudePidFile
        if ($null -ne $when) { $started = [string](ConvertTo-OlafEpoch $when) }
    }

    $nightly = Get-OlafTask $nightlyTask
    $nightlyState = 'off'
    $next = ''
    if ($null -ne $nightly -and $nightly.Enabled) {
        $nightlyState = 'on'
        if ($null -ne $nightly.NextRun) { $next = Format-OlafDate $nightly.NextRun }
    }
    $lastRun = Get-OlafNightlyLogInfo (Join-Path $logDir 'nightly.log')

    $token = 'missing'
    if (Test-OlafTelegramToken) { $token = 'configured' }
    $plugin = 'missing'
    if (Test-OlafPluginEnabled $dir) { $plugin = 'enabled' }
    $dashboardState = 'on'
    if ($null -eq (Get-OlafTask $dashboardTask)) { $dashboardState = 'off' }

    $lines = @('version=1')
    $lines += "id=$id"
    $lines += "dir=$dir"
    $lines += 'platform=windows'
    $lines += "service=$service"
    $lines += "session=$session"
    $lines += "claude_started=$started"
    $lines += "autostart=$(Get-AutostartState)"
    $lines += "nightly=$nightlyState"
    $lines += "nightly_last=$($lastRun.Last)"
    $lines += "nightly_errors=$($lastRun.Errors)"
    $lines += "nightly_next=$next"
    $lines += "telegram_token=$token"
    $lines += "telegram_plugin=$plugin"
    $lines += "dashboard=$dashboardState"
    if ($Login) {
        $method = ''
        $ends = ''
        $executable = Find-OlafExecutable $conf['CLAUDE_COMMAND']
        if ($null -ne $executable) {
            foreach ($r in (Get-OlafClaudeLogin -Executable $executable -LogDir $logDir)) {
                if ($r -match '^Login method:\s*(.*)$') { $method = $Matches[1].Trim() }
                if ($r -match '^Sign-in ends:\s*(.*)$') { $ends = $Matches[1].Trim() }
            }
        }
        $lines += "claude_login=$method"
        $lines += "claude_login_ends=$ends"
    }
    Write-OlafUtf8Lines $lines
}

# 'on' if Olaf starts at login: enabled scheduled task, or shortcut in the Startup folder.
function Get-AutostartState {
    $task = Get-OlafTask $id
    if ($null -ne $task -and $task.Enabled) { return 'on' }
    if (Test-OlafStartupShortcut $id) { return 'on' }
    return 'off'
}

# Enables autostart: enables the scheduled task; if there is none, registers it (or, if
# that fails, creates the shortcut in the Startup folder, as the installer does).
# Returns $null on success, otherwise the error message.
function Enable-Autostart {
    $task = Get-OlafTask $id
    if ($null -ne $task) {
        if ($task.Enabled) { return $null }
        $taskError = Set-OlafTaskEnabled $id $true
        if ($null -eq $taskError) { return $null }
        return "cannot enable the scheduled task `"$id`": $taskError"
    }
    if (Test-OlafStartupShortcut $id) { return $null }
    $taskError = Register-OlafSessionTask -Id $id -Dir $dir
    if ($null -eq $taskError) { return $null }
    $shortcutError = New-OlafStartupShortcut -Id $id -Dir $dir
    if ($null -eq $shortcutError) { return $null }
    return "cannot register the scheduled task `"$id`" ($taskError) nor create the shortcut in the Startup folder ($shortcutError)"
}

# True if the installation runs as administrator and this window does not: the
# scheduled tasks cannot be changed from here.
function Test-NeedsAdmin {
    $task = Get-OlafTask $id
    return ($null -ne $task -and $task.Elevated -and -not (Test-OlafAdmin))
}

# Starts the loop. Returns the exit code of the command.
# "olaf start" also enables autostart, as on Linux and macOS; with -KeepAutostart
# ("olaf restart") autostart is left as it is.
function Invoke-Start {
    param([switch]$KeepAutostart)
    # Missing programs are errors; missing Telegram setup is only a warning.
    $executable = Find-OlafExecutable $conf['CLAUDE_COMMAND']
    if ($null -eq $executable) {
        Write-Host "Error: Claude Code not found (command `"$($conf['CLAUDE_COMMAND'])`"). Install it (see the installation guide) and retry."
        return 1
    }
    if ($null -eq (Find-OlafExecutable 'bun')) {
        Write-Host 'Error: Bun not found (required by the Telegram plugin). Install it (see the installation guide) and retry.'
        return 1
    }
    foreach ($p in @(Get-OlafConfProblems $conf)) { Write-Host "Warning: $p" }
    if (-not (Test-OlafPluginEnabled $dir)) {
        Write-Host "Warning: the Telegram plugin is not enabled in $dir."
        Write-Host '  Olaf will start but receive no messages until you run:'
        Write-Host "    cd `"$dir`"; claude plugin install $script:OlafPlugin --scope project"
    }
    if (-not (Test-OlafTelegramToken)) {
        Write-Host 'Warning: the Telegram bot token is not configured.'
        Write-Host '  Olaf will start but receive no messages until you run claude and enter /telegram:configure <token>.'
    }

    $loop = Get-OlafProcessFromPid $loopPidFile
    if ($loop.State -ne 'absent') {
        # Make sure autostart is enabled anyway.
        if (-not $KeepAutostart) { $null = Enable-Autostart }
        if ($loop.State -eq 'active') {
            Write-Host "Olaf is already running. To restart it: $id restart"
        } else {
            Write-Host "Olaf is already running (as administrator). To restart it: $id restart"
        }
        return 0
    }

    $task = Get-OlafTask $id
    # A disabled task (autostart off) cannot be started: it is enabled first, and
    # disabled again at the end when autostart must stay as it was.
    $disableAgain = $false
    if ($null -ne $task -and -not $task.Enabled) {
        if ($null -eq (Set-OlafTaskEnabled $id $true)) { $disableAgain = [bool]$KeepAutostart }
    } elseif ($null -eq $task -and -not $KeepAutostart) {
        $autostartError = Enable-Autostart
        if ($null -ne $autostartError) { Write-Host "Warning: $autostartError." }
        $task = Get-OlafTask $id
    }
    $started = $false
    if ($null -ne $task) {
        # With "IgnoreNew", a task still reported as running (but without a loop) would
        # silently ignore the start request: stop it first.
        if ($task.State -eq 'Running') {
            Stop-OlafTask $id
            Start-Sleep -Seconds 1
        }
        $startError = Start-OlafTask $id
        if ($null -eq $startError) {
            $started = $true
        } elseif ($task.Elevated -and -not (Test-OlafAdmin)) {
            Write-Host "Error: cannot start the scheduled task `"$id`": $startError"
            Write-Host $AdminMessage
            return 1
        } else {
            Write-Host "Warning: cannot start the scheduled task `"$id`" ($startError): starting Olaf directly."
        }
    }
    if ($disableAgain) { $null = Set-OlafTaskEnabled $id $false }
    if (-not $started) {
        try {
            Start-OlafLoopDirect $dir
        } catch {
            Write-Host "Error: start failed: $($_.Exception.Message)"
            return 1
        }
    }

    # Wait for the loop to write its pid file (at most 20 seconds).
    for ($i = 0; $i -lt 40; $i++) {
        if ((Get-OlafProcessFromPid $loopPidFile).State -ne 'absent') { break }
        Start-Sleep -Milliseconds 500
    }
    if ((Get-OlafProcessFromPid $loopPidFile).State -eq 'absent') {
        Write-Host 'Warning: the start was requested but the loop has not appeared yet.'
        Write-Host "  Check with `"$id status`" and `"$id log`"."
        return 1
    }
    Write-Host 'Olaf is running. Its window is on the desktop: do not close it.'
    Write-Host "  Show the window:        $id show"
    Write-Host "  Check its state:        $id status"
    return 0
}

function Invoke-Stop {
    $loop = Get-OlafProcessFromPid $loopPidFile
    $claude = Get-OlafProcessFromPid $claudePidFile
    if ($loop.State -eq 'absent' -and $claude.State -eq 'absent') {
        # Stop the task anyway and remove any stale pid files.
        Stop-OlafService $dir $id | Out-Null
        Write-Host 'Olaf is not running.'
        return 0
    }
    Write-OlafLog (Join-Path $logDir 'service.log') 'service: stop command received, stopping the loop.'
    if (Stop-OlafService $dir $id) {
        if ((Get-AutostartState) -eq 'off') {
            Write-Host "Olaf is stopped. It starts again with `"$id start`" (autostart is off)."
        } else {
            Write-Host "Olaf is stopped. It starts again with `"$id start`" or at the next login."
        }
        return 0
    }
    Write-Host 'Error: Olaf was not stopped.'
    if (-not (Test-OlafAdmin)) { Write-Host $AdminMessage }
    return 1
}

# Restart requested from inside Claude (for example through Telegram): this command is
# a child of Claude and must not kill it directly. It leaves a request for the loop,
# which within a couple of seconds stops Claude and relaunches it after 10 seconds,
# reading olaf.conf again. (The loop script itself is not reloaded.)
function Invoke-RestartFromClaude {
    $claude = Get-OlafProcessFromPid $claudePidFile
    if ($claude.State -eq 'absent') { return $false }
    Write-OlafLog (Join-Path $logDir 'service.log') 'service: restart requested from inside Claude, request left for the loop.'
    Write-Host 'Restarting Claude: the loop relaunches it in about 10 seconds with the settings in olaf.conf.'
    Request-OlafRestart $dir
    return $true
}

# Olaf runs as administrator and this window does not: the loop cannot be stopped, but
# it can be asked to restart Claude (which reads olaf.conf again). The loop script
# itself is not reloaded.
function Invoke-RestartClaudeOnly {
    Write-OlafLog (Join-Path $logDir 'service.log') 'service: restart requested from a non-elevated window, request left for the loop.'
    $result = Restart-OlafClaude $dir
    if (@('restarted', 'terminated', 'no-claude') -contains $result) {
        Write-Host 'Claude restarted: it starts again in about 10 seconds with the settings in olaf.conf.'
        Write-Host '  The loop script was not reloaded. To reload it (for example after an update):'
        Write-Host $AdminMessage
        return 0
    }
    Write-Host 'Error: restart failed.'
    Write-Host $AdminMessage
    return 1
}

function Invoke-Show {
    $loop = Get-OlafProcessFromPid $loopPidFile
    if ($loop.State -eq 'absent') {
        Write-Host "Error: Olaf is not running. Start it with: $id start"
        return 1
    }
    $claude = Get-OlafProcessFromPid $claudePidFile
    if (Show-OlafWindow @($loop.Pid, $claude.Pid)) {
        Write-Host "Olaf's window (the PowerShell window where Claude runs) is now in the foreground."
    } else {
        Write-Host "Olaf's window is the PowerShell window where Claude runs: look for it on the taskbar (PowerShell or Terminal icon)."
    }
    Write-Host '  You can type to Claude there, for example for the Telegram pairing.'
    Write-Host '  Do not close that window: closing it stops Olaf.'
    return 0
}

function Invoke-Log {
    $names = @('service.log', 'nightly.log')
    # The schedule and dashboard logs are shown only once they have content.
    foreach ($name in @('schedule.log', 'dashboard.log')) {
        $file = Join-Path $logDir $name
        if ((Test-Path -LiteralPath $file -PathType Leaf) -and (Get-Item -LiteralPath $file).Length -gt 0) {
            $names += $name
        }
    }
    foreach ($name in $names) {
        $file = Join-Path $logDir $name
        Write-Host "=== log\$name (last 40 lines) ==="
        $lines = @(Get-OlafLastLines $file 40)
        if ($lines.Count -eq 0) { Write-Host '(empty)' }
        foreach ($r in $lines) { Write-Host $r }
        Write-Host ''
    }
    return 0
}

# The error for an on/off command given without "on" or "off".
function Write-OnOffError {
    param([string]$Command)
    Write-Host "Error: use: $id $Command on  or  $id $Command off"
}

function Invoke-Autostart {
    param([string]$Action)
    if ($Action -eq 'on') {
        $autostartError = Enable-Autostart
        if ($null -ne $autostartError) {
            Write-Host "Error: $autostartError"
            if (Test-NeedsAdmin) { Write-Host $AdminMessage }
            return 1
        }
        Write-Host 'Autostart enabled: Olaf starts at the next login.'
        return 0
    }
    if ($Action -eq 'off') {
        $task = Get-OlafTask $id
        if ($null -ne $task -and $task.Enabled) {
            $taskError = Set-OlafTaskEnabled $id $false
            if ($null -ne $taskError) {
                Write-Host "Error: cannot disable the scheduled task `"$id`": $taskError"
                if (Test-NeedsAdmin) { Write-Host $AdminMessage }
                return 1
            }
        }
        try {
            $null = Remove-OlafStartupShortcut $id
        } catch {
            Write-Host "Error: cannot remove the shortcut in the Startup folder: $($_.Exception.Message)"
            return 1
        }
        Write-Host 'Autostart disabled: Olaf will not start at the next login.'
        return 0
    }
    Write-OnOffError 'autostart'
    return 1
}

function Invoke-Nightly {
    param([string]$Action)
    $existing = Get-OlafTask $nightlyTask
    if ($Action -eq 'on') {
        $time = $conf['NIGHT_TIME']
        if (-not (Test-OlafTime $time)) {
            Write-Host "Warning: NIGHT_TIME=$time in olaf.conf is not a valid HH:MM time: using $($script:OlafDefaults['NIGHT_TIME'])."
            $time = $script:OlafDefaults['NIGHT_TIME']
        }
        # Same privileges as before; a new task takes those of the session task.
        $level = $existing
        if ($null -eq $level) { $level = Get-OlafTask $id }
        $elevated = ($null -ne $level -and $level.Elevated)
        # Registering again applies the current time.
        $taskError = Register-OlafNightlyTask -Id $id -Dir $dir -Time $time -Elevated:$elevated
        if ($null -eq $taskError) { $taskError = Set-OlafTaskEnabled $nightlyTask $true }
        if ($null -ne $taskError) {
            Write-Host "Error: cannot register the scheduled task `"$nightlyTask`": $taskError"
            if (Test-NeedsAdmin) { Write-Host $AdminMessage }
            return 1
        }
        Write-Host "Nightly job enabled: every day at $time."
        return 0
    }
    if ($Action -eq 'off') {
        if ($null -ne $existing -and $existing.Enabled) {
            $taskError = Set-OlafTaskEnabled $nightlyTask $false
            if ($null -ne $taskError) {
                Write-Host "Error: cannot disable the scheduled task `"$nightlyTask`": $taskError"
                if (Test-NeedsAdmin) { Write-Host $AdminMessage }
                return 1
            }
        }
        Write-Host "Nightly job disabled. Run it by hand with: $id compact"
        return 0
    }
    Write-OnOffError 'nightly'
    return 1
}

# ----- Web dashboard ----------------------------------------------------------------

function Show-DashboardStatus {
    foreach ($p in @(Get-OlafDashboardProblems $conf)) { Write-Host "Warning: $p" }
    Write-Host "Dashboard `"$id`" - folder $dir"
    switch (Get-OlafDashboardState $dir $id) {
        'running' { Write-Row 'State:' 'on, running' }
        'stopped' { Write-Row 'State:' 'on, but not running (see log\dashboard.log)' }
        default { Write-Row 'State:' 'off' }
    }
    Write-Row 'Address:' (Get-OlafDashboardUrl $dashboard.Address $dashboard.Port)
    Write-Row 'Reachable from:' (Get-OlafDashboardReach $dashboard.Address)
    if (Test-OlafDashboardPassword $dir) {
        Write-Row 'Password:' 'set'
    } else {
        Write-Row 'Password:' "not set (run: $id dashboard password)"
    }
    return 0
}

function Write-DashboardRunning {
    Write-Host "The dashboard is running: $(Get-OlafDashboardUrl $dashboard.Address $dashboard.Port)"
    $local = Get-OlafDashboardLocalUrl $dashboard.Address $dashboard.Port
    if ($null -ne $local) { Write-Host "  This computer:  $local" }
}

# What the dashboard needs before it can start. Prints what is missing; returns $true
# if everything is there.
function Test-DashboardReady {
    foreach ($p in @(Get-OlafDashboardProblems $conf)) { Write-Host "Warning: $p" }
    if ($null -eq (Find-OlafExecutable 'bun')) {
        Write-Host 'Error: Bun not found (required by the dashboard). Install it (see the installation guide) and retry.'
        return $false
    }
    if (-not (Test-Path -LiteralPath (Get-OlafDashboardServer $dir) -PathType Leaf)) {
        Write-Host "Error: $(Get-OlafDashboardServer $dir) not found: run install.ps1 again."
        return $false
    }
    if (-not (Test-OlafDashboardPassword $dir)) {
        Write-Host "Error: no dashboard password is set. Run: $id dashboard password"
        return $false
    }
    return $true
}

# Registers the task (same privileges as the session task), starts the dashboard and
# waits until it is serving. Returns the exit code of the command.
function Start-Dashboard {
    $session = Get-OlafTask $id
    $elevated = ($null -ne $session -and $session.Elevated)
    $taskError = Register-OlafDashboardTask -Id $id -Dir $dir -Elevated:$elevated
    if ($null -ne $taskError) {
        Write-Host "Error: cannot register the scheduled task `"$dashboardTask`": $taskError"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    $linesBefore = Get-OlafLineCount (Get-OlafDashboardLog $dir)
    $startError = Start-OlafDashboard -Dir $dir -Id $id -NoFallback:(Test-NeedsAdmin)
    if ($null -ne $startError) {
        Write-Host "Error: $startError"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    if (Wait-OlafDashboard -Dir $dir -SkipLines $linesBefore) {
        Write-DashboardRunning
        return 0
    }
    Write-Host 'Error: the dashboard did not start. Last lines of log\dashboard.log:'
    foreach ($r in (Get-OlafLastLines (Get-OlafDashboardLog $dir) 10)) { Write-Host $r }
    return 1
}

function Invoke-DashboardOn {
    if (-not (Test-DashboardReady)) { return 1 }
    if ((Get-OlafDashboardState $dir $id) -eq 'running') {
        Write-DashboardRunning
        return 0
    }
    Write-Host 'Starting the dashboard...'
    return (Start-Dashboard)
}

function Invoke-DashboardOff {
    if (-not (Stop-OlafDashboard $dir $id)) {
        Write-Host 'Error: the dashboard was not stopped.'
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    try {
        $null = Unregister-OlafTask $dashboardTask
    } catch {
        Write-Host "Error: cannot remove the scheduled task `"$dashboardTask`": $($_.Exception.Message)"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    Write-Host 'The dashboard is off.'
    return 0
}

function Invoke-DashboardRestart {
    if ((Get-OlafDashboardState $dir $id) -eq 'off') {
        Write-Host "Error: the dashboard is off. Turn it on with: $id dashboard on"
        return 1
    }
    if (-not (Test-DashboardReady)) { return 1 }
    Write-Host 'Restarting the dashboard...'
    return (Start-Dashboard)
}

# Plain text of a password read with Read-Host -AsSecureString.
function ConvertFrom-SecurePassword {
    param([System.Security.SecureString]$Secure)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

function Invoke-DashboardPassword {
    $bun = Find-OlafExecutable 'bun'
    if ($null -eq $bun) {
        Write-Host 'Error: Bun not found (required by the dashboard). Install it (see the installation guide) and retry.'
        return 1
    }
    if (-not (Test-Path -LiteralPath (Get-OlafDashboardServer $dir) -PathType Leaf)) {
        Write-Host "Error: $(Get-OlafDashboardServer $dir) not found: run install.ps1 again."
        return 1
    }
    $redirected = $false
    try { $redirected = [Console]::IsInputRedirected } catch { $redirected = $false }
    if ($redirected) {
        # Not typed at the keyboard (for example from a script): one line, no confirmation.
        $password = [Console]::In.ReadLine()
    } else {
        $first = Read-Host -Prompt 'New dashboard password (at least 10 characters)' -AsSecureString
        $second = Read-Host -Prompt 'Repeat the password' -AsSecureString
        $password = ConvertFrom-SecurePassword $first
        if ($password -cne (ConvertFrom-SecurePassword $second)) {
            Write-Host 'Error: the two passwords are different. Nothing was changed.'
            return 1
        }
    }
    if ($null -eq $password) { $password = '' }
    # The server checks the password and stores only its hash.
    $result = Invoke-OlafSetPassword -Bun $bun -Dir $dir -Password $password
    foreach ($r in $result.Lines) { Write-Host $r }
    if ($result.Code -ne 0) { return 1 }
    # Open sessions are signed out: the dashboard is restarted if it is on.
    if ((Get-OlafDashboardState $dir $id) -ne 'off') {
        Write-Host 'Restarting the dashboard...'
        return (Start-Dashboard)
    }
    return 0
}

function Invoke-Dashboard {
    param([string]$Action)
    switch ($Action) {
        '' { return (Show-DashboardStatus) }
        'status' { return (Show-DashboardStatus) }
        'on' { return (Invoke-DashboardOn) }
        'off' { return (Invoke-DashboardOff) }
        'restart' { return (Invoke-DashboardRestart) }
        'password' { return (Invoke-DashboardPassword) }
    }
    Write-Host "Error: use: $id dashboard [status|on|off|restart|password]"
    return 1
}

# ----- Services ----------------------------------------------------------------------
#
# What touches Windows (the scheduled task of a service, its launcher) is done here; the
# rest is script\services\lib\cli.js.

# What the service commands need. Prints what is missing; returns $true if everything
# is there.
function Test-ServiceReady {
    if ($null -eq (Find-OlafExecutable 'bun')) {
        Write-Host 'Error: Bun not found (required by the services). Install it (see the installation guide) and retry.'
        return $false
    }
    $cli = Get-OlafServiceCli $dir
    if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
        Write-Host "Error: $cli not found: run install.ps1 again."
        return $false
    }
    return $true
}

# Runs script\services\lib\cli.js in this window. The arguments are passed on as they
# are; returns its exit code.
function Invoke-ServiceCli {
    param([string[]]$Arguments)
    if (-not (Test-ServiceReady)) { return 1 }
    try {
        return (Invoke-OlafProgram -File (Find-OlafExecutable 'bun') -Arguments (@((Get-OlafServiceCli $dir)) + $Arguments))
    } catch {
        Write-Host "Error: cannot run the services command: $($_.Exception.Message)"
        return 1
    }
}

function Write-NoService {
    param([string]$Name)
    Write-Host "Error: there is no service `"$Name`". List the services with: $id service"
}

# The state of a service in two words: on|off, running|stopped.
function Get-ServiceWords {
    param([string]$Name)
    switch (Get-OlafServiceState $dir $id $Name) {
        'running' { return @('on', 'running') }
        'stopped' { return @('on', 'stopped') }
    }
    return @('off', 'stopped')
}

function Show-ServiceList {
    $states = @()
    foreach ($name in @(Get-OlafServiceNames $dir)) {
        $state = @(Get-ServiceWords $name)
        $states += ($name + ':' + $state[0] + ':' + $state[1])
    }
    $arguments = @('list')
    if ($states.Count -gt 0) { $arguments += ($states -join ',') }
    return (Invoke-ServiceCli $arguments)
}

# The list for programs (the web dashboard): one line "NAME on|off running|stopped"
# for each installed service, nothing else.
function Show-ServiceMachineList {
    $lines = @()
    foreach ($name in @(Get-OlafServiceNames $dir)) {
        $state = @(Get-ServiceWords $name)
        $lines += ($name + ' ' + $state[0] + ' ' + $state[1])
    }
    if ($lines.Count -gt 0) { Write-OlafUtf8Lines $lines }
    return 0
}

function Show-ServiceStatus {
    param([string]$Name)
    if ($Name -eq '') { return (Invoke-ServiceCli @('status')) }
    $state = @(Get-ServiceWords $Name)
    return (Invoke-ServiceCli @('status', $Name, $state[0], $state[1]))
}

# Registers the task of a service (same privileges as the session task), starts its
# launcher and waits until the service says that it is ready. Returns $true if it is
# running.
function Start-ServiceTask {
    param([string]$Name)
    $taskName = Get-OlafServiceTaskName $id $Name
    $session = Get-OlafTask $id
    $elevated = ($null -ne $session -and $session.Elevated)
    $taskError = Register-OlafServiceTask -Id $id -Dir $dir -Name $Name -Elevated:$elevated
    if ($null -ne $taskError) {
        Write-Host "Error: cannot register the scheduled task `"$taskName`": $taskError"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        # No task: what "prepare" added for Olaf is taken away again, so that the
        # service is off in every respect.
        if ($null -eq (Get-OlafTask $taskName)) {
            $null = Invoke-OlafServiceCli -Bun (Find-OlafExecutable 'bun') -Dir $dir -Arguments @('release', $Name)
        }
        return $false
    }
    $log = Get-OlafServiceLog $dir $Name
    $linesBefore = Get-OlafLineCount $log
    $since = Get-Date
    $startError = Start-OlafServiceLauncher -Dir $dir -Id $id -Name $Name -NoFallback:(Test-NeedsAdmin)
    if ($null -ne $startError) {
        Write-Host "Error: $startError"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return $false
    }
    if (Wait-OlafService -Dir $dir -Name $Name -Since $since -SkipLines $linesBefore) { return $true }
    # The task stays: the cause is usually a setting to fix, then "service restart".
    Write-Host "Error: the service `"$Name`" did not start. Last lines of log\service-$Name.log:"
    foreach ($r in (Get-OlafLastLines $log 10)) { Write-Host $r }
    return $false
}

function Invoke-ServiceOn {
    param([string]$Name)
    if ($Name -eq '') {
        Write-Host "Error: use: $id service on NAME"
        return 1
    }
    if (-not (Test-ServiceReady)) { return 1 }
    if (-not (Test-OlafServiceInstalled $dir $Name)) {
        Write-NoService $Name
        return 1
    }
    if ((Get-OlafServiceState $dir $id $Name) -eq 'running') {
        Write-Host "The service `"$Name`" is already on."
        return 0
    }
    if ((Invoke-ServiceCli @('prepare', $Name)) -ne 0) { return 1 }
    if (-not (Start-ServiceTask $Name)) { return 1 }
    Write-Host "The service `"$Name`" is on."
    return 0
}

function Invoke-ServiceOff {
    param([string]$Name)
    if ($Name -eq '') {
        Write-Host "Error: use: $id service off NAME"
        return 1
    }
    $taskName = Get-OlafServiceTaskName $id $Name
    # A service whose files are gone can still be turned off, as long as its task is there.
    $registered = ((Test-OlafServiceName $Name) -and $null -ne (Get-OlafTask $taskName))
    if (-not $registered -and -not (Test-OlafServiceInstalled $dir $Name)) {
        Write-NoService $Name
        return 1
    }
    # A task that runs as administrator cannot be removed from this window: the
    # service is left as it is rather than stopped and still registered.
    if ($registered -and (Get-OlafTask $taskName).Elevated -and -not (Test-OlafAdmin)) {
        Write-Host "Error: the service `"$Name`" was not turned off."
        Write-Host $AdminMessage
        return 1
    }
    if (-not (Stop-OlafServiceLauncher $dir $id $Name)) {
        Write-Host "Error: the service `"$Name`" was not turned off."
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    try {
        $null = Unregister-OlafTask $taskName
    } catch {
        Write-Host "Error: cannot remove the scheduled task `"$taskName`": $($_.Exception.Message)"
        if (Test-NeedsAdmin) { Write-Host $AdminMessage }
        return 1
    }
    # What "on" added for Olaf is taken away: the skill, the scheduled activities.
    $code = 0
    if ((Invoke-ServiceCli @('release', $Name)) -ne 0) { $code = 1 }
    Write-Host "The service `"$Name`" is off."
    return $code
}

function Invoke-ServiceRestart {
    param([string]$Name)
    if ($Name -eq '') {
        Write-Host "Error: use: $id service restart NAME"
        return 1
    }
    if (-not (Test-ServiceReady)) { return 1 }
    if (-not (Test-OlafServiceInstalled $dir $Name)) {
        Write-NoService $Name
        return 1
    }
    if ((Get-OlafServiceState $dir $id $Name) -eq 'off') {
        Write-Host "Error: the service `"$Name`" is off. Turn it on with: $id service on $Name"
        return 1
    }
    if ((Invoke-ServiceCli @('prepare', $Name)) -ne 0) { return 1 }
    if (-not (Start-ServiceTask $Name)) { return 1 }
    Write-Host "The service `"$Name`" was restarted."
    return 0
}

# "olaf service ...". The name of the service is accepted in any case; the words after
# it ("service set NAME KEY VALUE...") are passed on as they were given.
function Invoke-Service {
    param([string[]]$Words)
    $action = ''
    if ($Words.Count -ge 1) { $action = $Words[0].Trim().ToLowerInvariant() }
    $name = ''
    # The name when one was given, and the words after it: what goes on to cli.js.
    $given = @()
    if ($Words.Count -ge 2) {
        $name = $Words[1].Trim().ToLowerInvariant()
        $given += $name
    }
    for ($i = 2; $i -lt $Words.Count; $i++) { $given += $Words[$i] }
    switch ($action) {
        '' { return (Show-ServiceList) }
        'list' {
            if ($name -eq '') { return (Show-ServiceList) }
            if ($name -eq '--machine') { return (Show-ServiceMachineList) }
            Write-Host "Error: unknown option for service list: $($Words[1])"
            return 1
        }
        'status' { return (Show-ServiceStatus $name) }
        'on' { return (Invoke-ServiceOn $name) }
        'off' { return (Invoke-ServiceOff $name) }
        'restart' { return (Invoke-ServiceRestart $name) }
        'settings' { return (Invoke-ServiceCli (@('settings') + $given)) }
        'set' { return (Invoke-ServiceCli (@('set') + $given)) }
        'log' { return (Invoke-ServiceCli (@('log') + $given)) }
        'help' { return (Invoke-ServiceCli @('help')) }
        '-h' { return (Invoke-ServiceCli @('help')) }
        '--help' { return (Invoke-ServiceCli @('help')) }
    }
    Write-Host "Error: use: $id service [list|status|on|off|restart|settings|set|log|help]"
    return 1
}

# ----- Scheduled activities and messages for the session ---------------------------

# "olaf schedule ...": the command itself is script\scheduler\cli.js. The arguments
# are passed on as they are and its exit code is kept.
function Invoke-Schedule {
    param([string[]]$Words)
    $bun = Find-OlafExecutable 'bun'
    if ($null -eq $bun) {
        Write-Host 'Error: Bun not found (required by the scheduled activities). Install it (see the installation guide) and retry.'
        return 1
    }
    $cli = Get-OlafScheduleCli $dir
    if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
        Write-Host "Error: $cli not found: run install.ps1 again."
        return 1
    }
    try {
        return (Invoke-OlafProgram -File $bun -Arguments (@($cli) + $Words))
    } catch {
        Write-Host "Error: cannot run the scheduled activities command: $($_.Exception.Message)"
        return 1
    }
}

# "olaf send TEXT..." / "olaf send -": types one message into the running session and
# submits it. Exit codes: 0 delivered; 3 the session is not ready (nothing is typed,
# the caller may retry later); 1 any other error.
function Invoke-Send {
    param([string[]]$Words)
    if ($Words.Count -eq 1 -and $Words[0] -eq '-') {
        # The text comes on standard input (the form used by the scheduler).
        $text = Read-OlafStandardInput
    } else {
        $text = $Words -join ' '
    }
    $problem = Get-OlafMessageProblem -Text $text -Id $id
    if ($null -ne $problem) {
        Write-Host "Error: $problem"
        return 1
    }
    if (-not (Test-OlafSessionReady $dir)) {
        [Console]::Error.WriteLine('Olaf is not ready to receive messages (it is not running, or it has just started).')
        return 3
    }
    if (-not (Enter-OlafSendLock $dir)) {
        Write-Host 'Error: another message is being typed into the session: retry in a moment.'
        return 1
    }
    try {
        # The window of the session belongs to the loop: Claude runs inside it.
        $loop = Get-OlafProcessFromPid $loopPidFile
        $result = Send-OlafConsoleText -Script (Join-Path $PSScriptRoot 'olaf.ps1') -ProcessId $loop.Pid -Text $text
    } finally {
        Exit-OlafSendLock $dir
    }
    if ($result -eq 0) {
        Write-Host "Message delivered to Olaf's session."
        return 0
    }
    Write-Host "Error: $(Get-OlafConsoleInputError $result)"
    # A session that runs as administrator accepts key input only from an elevated process.
    if (($result -eq 21 -or $result -eq 22) -and (Test-NeedsAdmin)) { Write-Host $AdminMessage }
    return 1
}

$arguments = @($args)
# Second word of the command ("on", "off", "--machine"...), lowercase; '' if absent.
$option = ''
if ($arguments.Count -ge 2) { $option = ([string]$arguments[1]).Trim().ToLowerInvariant() }
# The words after the command, as they were given.
$words = @()
for ($i = 1; $i -lt $arguments.Count; $i++) { $words += [string]$arguments[$i] }
$code = 0
switch (Get-OlafCommand $arguments) {
    'status' {
        if ($option -eq '') {
            Show-Status
        } elseif ($option -eq '--machine') {
            Show-MachineStatus
        } elseif ($option -eq '--machine-login') {
            Show-MachineStatus -Login
        } else {
            Write-Host "Error: unknown option for status: $($arguments[1])"
            $code = 1
        }
    }
    'start' { $code = Invoke-Start }
    'stop' { $code = Invoke-Stop }
    'restart' {
        if ($insideClaude -and (Invoke-RestartFromClaude)) { break }
        $loop = Get-OlafProcessFromPid $loopPidFile
        if ($loop.State -eq 'inaccessible' -and -not (Test-OlafAdmin)) {
            $code = Invoke-RestartClaudeOnly
            break
        }
        # From a normal window everything is stopped and restarted, loop included, so
        # that after an update the new loop script is loaded too.
        $code = Invoke-Stop
        if ($code -eq 0) {
            Start-Sleep -Seconds 2
            $code = Invoke-Start -KeepAutostart
        }
    }
    'show' { $code = Invoke-Show }
    'compact' {
        Write-Host 'Running the nightly job (this can take a few minutes)...'
        & (Join-Path $PSScriptRoot 'nightly.ps1') -FromClaude:$insideClaude
        $code = $LASTEXITCODE
        if ($code -ne 0) {
            Write-Host "Error: the nightly job reported errors: see the ERROR and Warning lines above or `"$id log`"."
        }
    }
    'log' { $code = Invoke-Log }
    'autostart' { $code = Invoke-Autostart $option }
    'nightly' { $code = Invoke-Nightly $option }
    'schedule' { $code = Invoke-Schedule $words }
    'send' { $code = Invoke-Send $words }
    'console-input' { Invoke-OlafConsoleInput $option }
    'dashboard' { $code = Invoke-Dashboard $option }
    'service' { $code = Invoke-Service $words }
    'help' { Show-Help }
    default {
        # The name of an installed service: its own command, with the words after it.
        $first = ([string]$arguments[0]).Trim().ToLowerInvariant()
        if (Test-OlafServiceInstalled $dir $first) {
            $code = Invoke-ServiceCli (@('run', $first) + $words)
            break
        }
        Write-Host "Unknown command: $($arguments[0])"
        Write-Host ''
        Show-Help
        $code = 1
    }
}
exit $code
