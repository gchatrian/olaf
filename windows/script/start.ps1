# start.ps1 - the loop that keeps Claude Code running.
#
# Runs in a visible window on the desktop: that window is the Claude session.
# Started by the scheduled task at login or by "olaf start".
# Launches Claude Code with the Telegram channel; when Claude exits, waits 10 seconds
# and relaunches it. After 5 consecutive runs shorter than 30 seconds (for example
# when the login is missing) the wait becomes 60 seconds.
# olaf.conf is read again at every iteration, so "olaf restart" applies its changes.
# While Claude runs, the loop checks every 2 seconds for a restart request
# (log\restart.request, created by the nightly job and by "olaf restart"): if present,
# it stops Claude, which is then relaunched as usual.
# Every start and every exit is recorded in log\service.log.

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

. (Join-Path $PSScriptRoot 'Common.ps1')

$dir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $dir 'log'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$log = Join-Path $logDir 'service.log'
$loopPidFile = Get-OlafPidFile $dir 'start'
$claudePidFile = Get-OlafPidFile $dir 'claude'

# This session is not nested in another Claude session, even when the loop is started
# by a command given by the assistant: without this Claude would refuse to start.
Clear-OlafClaudeVariables
Repair-OlafEnvironment

if (-not (Test-OlafConfExists $dir)) {
    foreach ($r in (Get-OlafMissingConfMessage $dir)) { Write-Host $r }
    Write-OlafLog $log 'loop: olaf.conf missing, not starting.'
    Write-Host ''
    Write-Host 'This window closes in 60 seconds.'
    Start-Sleep -Seconds 60
    exit 1
}

$conf = Read-OlafConf $dir
$id = $conf['ID']

try { $Host.UI.RawUI.WindowTitle = "Olaf ($id) - do not close this window" } catch { $null = $_ }
Disable-OlafQuickEdit

# One loop at a time: if another one is running, this copy exits.
$existing = Get-OlafProcessFromPid $loopPidFile
if ($existing.State -ne 'absent' -and $existing.Pid -ne $PID) {
    Write-Host "Olaf is already running (PID $($existing.Pid)). This window closes."
    Start-Sleep -Seconds 5
    exit 0
}
Write-OlafPid $loopPidFile ([System.Diagnostics.Process]::GetCurrentProcess())

Add-OlafProcessPath
Set-Location -LiteralPath $dir

Write-Host ''
Write-Host 'This window is Olaf. Do not close it: closing it stops Olaf'
Write-Host "(it starts again with `"$id start`" or at the next login)."
Write-Host ''
Write-OlafLog $log "loop: started (PID $PID)." -Screen

# A Claude left running without its loop (for example after the loop window was killed
# on its own) must be stopped: two copies of the Telegram plugin on the same bot take
# messages from each other.
$orphan = Get-OlafProcessFromPid $claudePidFile
if ($orphan.State -eq 'active') {
    Write-OlafLog $log "loop: found a Claude process left without a loop (PID $($orphan.Pid)), stopping it." -Screen
    Stop-OlafTree $orphan.Pid
    Start-Sleep -Seconds 1
} elseif ($orphan.State -eq 'absent') {
    Remove-Item -LiteralPath $claudePidFile -Force -ErrorAction SilentlyContinue
}

$shortRuns = 0
while ($true) {
    Invoke-OlafLogRotation $log | Out-Null
    $conf = Read-OlafConf $dir
    $problems = @(Get-OlafConfProblems $conf)
    if ($problems.Count -gt 0) {
        foreach ($p in $problems) { Write-OlafLog $log "loop: $p" -Screen }
        foreach ($key in @('MODEL', 'EFFORT', 'PERMISSIONS')) {
            if ($conf[$key] -ne '' -and -not (Test-OlafSimpleValue $conf[$key])) {
                $conf[$key] = $script:OlafDefaults[$key]
            }
        }
    }

    $executable = Find-OlafExecutable $conf['CLAUDE_COMMAND']
    $startTime = Get-Date
    $exited = $false
    if ($null -eq $executable) {
        $outcome = "Claude Code not found (command `"$($conf['CLAUDE_COMMAND'])`")"
    } else {
        $arguments = Join-OlafArguments (Get-OlafSessionArguments $conf)
        Write-OlafLog $log "loop: starting $executable $arguments" -Screen
        # Claude is about to start from scratch: a pending restart request is obsolete.
        Clear-OlafRestartRequest $dir
        try {
            $p = Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $dir `
                -NoNewWindow -PassThru -ErrorAction Stop
            # Reading Handle now makes ExitCode available at the end.
            $null = $p.Handle
            Write-OlafPid $claudePidFile $p
            # Wait for Claude to exit, checking every 2 seconds for a restart request.
            # The loop is the one that stops Claude because it is not a child of Claude.
            while (-not $p.WaitForExit(2000)) {
                if (Test-OlafRestartRequest $dir) {
                    Clear-OlafRestartRequest $dir
                    Write-OlafLog $log 'loop: restart requested: stopping Claude.'
                    Stop-OlafTree $p.Id
                }
            }
            $seconds = [int]((Get-Date) - $startTime).TotalSeconds
            $outcome = "Claude exited (code $($p.ExitCode)) after $seconds seconds"
            $exited = $true
        } catch {
            $outcome = "cannot start Claude ($($_.Exception.Message))"
        }
        Remove-Item -LiteralPath $claudePidFile -Force -ErrorAction SilentlyContinue
    }

    # Pause before relaunching: longer if Claude keeps exiting immediately.
    $duration = ((Get-Date) - $startTime).TotalSeconds
    if ($duration -lt 30) { $shortRuns++ } else { $shortRuns = 0 }
    $wait = Get-OlafWait $shortRuns
    if ($exited -and $wait -gt (Get-OlafWait 0)) {
        Write-OlafLog $log "loop: $outcome; $shortRuns fast exits in a row (login missing? check `"claude auth status`"): retrying in $wait seconds." -Screen
    } else {
        Write-OlafLog $log "loop: $outcome; retrying in $wait seconds." -Screen
    }
    Start-Sleep -Seconds $wait
}
