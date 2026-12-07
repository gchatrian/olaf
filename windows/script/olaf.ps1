# olaf.ps1 - the "olaf" command for Windows.
#
#   olaf status | start | stop | restart | show | compact | log | help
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
Add-OlafProcessPath

$AdminMessage = '  Olaf runs as administrator: open PowerShell as administrator (right-click the Start button, then "Terminal (Admin)" or "Windows PowerShell (Admin)") and run the command again.'

function Write-Row {
    param([string]$Label, [string]$Value)
    Write-Host ('  {0,-23} {1}' -f $Label, $Value)
}

function Show-Help {
    Write-Host "Usage: $id COMMAND"
    Write-Host ''
    Write-Host '  status     show whether Olaf is running, and its configuration state'
    Write-Host '  start      start Olaf'
    Write-Host "  stop       stop Olaf until `"$id start`" or the next login"
    Write-Host '  restart    stop and start Olaf (required after editing olaf.conf)'
    Write-Host "  show       bring Olaf's window to the foreground"
    Write-Host '  compact    run the nightly job now (compact memory and restart)'
    Write-Host '  log        show the last lines of the logs'
    Write-Host '  help       show this list'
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
    if ($null -ne $task) {
        $text = "enabled (scheduled task `"$id`""
        if ($task.Elevated) { $text += ', as administrator' }
        Write-Row 'Autostart:' ($text + ')')
    } elseif (Test-OlafStartupShortcut $id) {
        Write-Row 'Autostart:' 'enabled (shortcut in the Startup folder)'
    } else {
        Write-Row 'Autostart:' 'disabled (run install.ps1 again)'
    }

    $nightly = Get-OlafTask "$id-nightly"
    if ($null -eq $nightly) {
        Write-Row 'Next nightly job:' 'not scheduled (run install.ps1 again)'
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
        $next = 'not scheduled (task disabled)'
        if ($null -ne $nightly.NextRun) { $next = Format-OlafDate $nightly.NextRun }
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
}

# Starts the loop. Returns the exit code of the command.
function Invoke-Start {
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
    if ($loop.State -eq 'active') {
        Write-Host "Olaf is already running. To restart it: $id restart"
        return 0
    }
    if ($loop.State -eq 'inaccessible') {
        Write-Host "Olaf is already running (as administrator). To restart it: $id restart"
        return 0
    }

    $task = Get-OlafTask $id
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
        Write-Host "Olaf is stopped. It starts again with `"$id start`" or at the next login."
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
    foreach ($name in @('service.log', 'nightly.log')) {
        $file = Join-Path $logDir $name
        Write-Host "=== log\$name (last 40 lines) ==="
        $lines = @(Get-OlafLastLines $file 40)
        if ($lines.Count -eq 0) { Write-Host '(empty)' }
        foreach ($r in $lines) { Write-Host $r }
        Write-Host ''
    }
    return 0
}

$arguments = @($args)
$code = 0
switch (Get-OlafCommand $arguments) {
    'status' { Show-Status }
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
            $code = Invoke-Start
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
    'help' { Show-Help }
    default {
        Write-Host "Unknown command: $($arguments[0])"
        Write-Host ''
        Show-Help
        $code = 1
    }
}
exit $code
