# dashboard.ps1 - launcher of Olaf's web dashboard.
#
# Runs hidden, started by the scheduled task "<ID>-dashboard" at login or by
# "olaf dashboard on". Runs the dashboard server (script\dashboard\server.js) with Bun
# and waits for it:
#  - if the server ends without an error (it was stopped, or it found a configuration
#    problem and wrote it to the log), the launcher exits too;
#  - if the server ends with an error, it is relaunched after 15 seconds (60 after
#    5 consecutive runs shorter than 30 seconds).
# The launcher writes its own process id to log\dashboard.pid and the one of the server
# to log\dashboard-server.pid. Everything is recorded in log\dashboard.log.

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

. (Join-Path $PSScriptRoot 'Common.ps1')

$dir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $dir 'log'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$log = Get-OlafDashboardLog $dir
$launcherPidFile = Get-OlafPidFile $dir 'dashboard'
$serverPidFile = Get-OlafPidFile $dir 'dashboard-server'
$outTmp = Join-Path $logDir 'dashboard.out.tmp'
$errTmp = Join-Path $logDir 'dashboard.err.tmp'

# The commands the server runs ("olaf restart", "olaf compact"...) are not given by the
# assistant, even when the dashboard was turned on by a command of the assistant.
Clear-OlafClaudeVariables
Repair-OlafEnvironment
Invoke-OlafLogRotation $log | Out-Null

if (-not (Test-OlafConfExists $dir)) {
    Write-OlafLog $log 'dashboard: olaf.conf missing, not starting.'
    exit 0
}

# One launcher at a time: if another one is running, this copy exits.
$existing = Get-OlafProcessFromPid $launcherPidFile
if ($existing.State -ne 'absent' -and $existing.Pid -ne $PID) { exit 0 }
Write-OlafPid $launcherPidFile ([System.Diagnostics.Process]::GetCurrentProcess())

Add-OlafProcessPath
Set-Location -LiteralPath $dir

# A server left running without its launcher keeps the port busy: stop it.
$orphan = Get-OlafProcessFromPid $serverPidFile
if ($orphan.State -eq 'active') {
    Write-OlafLog $log "dashboard: found a server left without its launcher (PID $($orphan.Pid)), stopping it."
    Stop-OlafTree $orphan.Pid
    Start-Sleep -Seconds 1
}
Remove-Item -LiteralPath $serverPidFile -Force -ErrorAction SilentlyContinue

$server = Get-OlafDashboardServer $dir
$shortRuns = 0
while ($true) {
    Invoke-OlafLogRotation $log | Out-Null
    $bun = Find-OlafExecutable 'bun'
    if ($null -eq $bun) {
        Write-OlafLog $log 'dashboard: Bun not found, not starting.'
        break
    }
    if (-not (Test-Path -LiteralPath $server -PathType Leaf)) {
        Write-OlafLog $log "dashboard: $server not found (run install.ps1 again), not starting."
        break
    }

    $startTime = Get-Date
    try {
        # The server writes its own log; what it prints is kept only to explain a crash.
        $p = Start-Process -FilePath $bun -ArgumentList (Join-OlafArguments @($server)) -WorkingDirectory $dir `
            -RedirectStandardOutput $outTmp -RedirectStandardError $errTmp -NoNewWindow -PassThru -ErrorAction Stop
        # Reading Handle now makes ExitCode available at the end.
        $null = $p.Handle
        # A server that has already ended has nothing to record.
        try { Write-OlafPid $serverPidFile $p } catch { $null = $_ }
        $p.WaitForExit()
        $code = $p.ExitCode
    } catch {
        Write-OlafLog $log "dashboard: cannot run the server ($($_.Exception.Message)), not starting."
        break
    }
    Remove-Item -LiteralPath $serverPidFile -Force -ErrorAction SilentlyContinue
    if ($code -eq 0) { break }

    # The server ended with an error: record its last words, then relaunch it.
    foreach ($r in (Get-OlafLastLines $errTmp 5)) {
        if ($r.Trim() -ne '') { Write-OlafLog $log "dashboard: server output: $($r.Trim())" }
    }
    $duration = ((Get-Date) - $startTime).TotalSeconds
    if ($duration -lt 30) { $shortRuns++ } else { $shortRuns = 0 }
    $wait = 15
    if ($shortRuns -ge 5) { $wait = 60 }
    Write-OlafLog $log "dashboard: the server ended with code $code; relaunching it in $wait seconds."
    Start-Sleep -Seconds $wait
}

Remove-Item -LiteralPath $outTmp, $errTmp -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $launcherPidFile -Force -ErrorAction SilentlyContinue
exit 0
