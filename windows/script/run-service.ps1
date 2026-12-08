# run-service.ps1 - launcher of one Olaf service.
#
#   run-service.ps1 -Name NAME
#
# Runs hidden, started by the scheduled task "<ID>-service-<NAME>" at login or by
# "olaf service on NAME". Runs the process of the service
# (script\services\lib\run.js NAME) with Bun and waits for it:
#  - if the process ends without an error (it was asked to stop, or it found a problem
#    in its settings or its files and wrote it to the log), the launcher exits too;
#  - if the process ends with an error, it is relaunched after 15 seconds (60 after
#    5 consecutive runs shorter than 30 seconds).
# The launcher writes its own process id to log\service-<NAME>.pid and the one of the
# process to log\service-<NAME>.process.pid. Everything is recorded in
# log\service-<NAME>.log, where the service writes its own lines too.

param([string]$Name = '')

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

. (Join-Path $PSScriptRoot 'Common.ps1')

$dir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $dir 'log'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

# A name that is not valid has no log of its own: the reason goes to the log of Olaf.
if (-not (Test-OlafServiceName $Name)) {
    Write-OlafLog (Join-Path $logDir 'service.log') 'service: run-service.ps1 was given a name that is not valid, not starting.'
    exit 0
}

$log = Get-OlafServiceLog $dir $Name
$pidNames = @(Get-OlafServicePidNames $Name)
$launcherPidFile = Get-OlafPidFile $dir $pidNames[0]
$processPidFile = Get-OlafPidFile $dir $pidNames[1]
$outTmp = Join-Path $logDir "service-$Name.out.tmp"
$errTmp = Join-Path $logDir "service-$Name.err.tmp"

# The commands the service runs ("olaf send -") are not given by the assistant, even
# when the service was turned on by a command of the assistant.
Clear-OlafClaudeVariables
Repair-OlafEnvironment
Invoke-OlafLogRotation $log | Out-Null

if (-not (Test-OlafConfExists $dir)) {
    Write-OlafLog $log "${Name}: olaf.conf missing, not starting."
    exit 0
}

# One launcher at a time: if another one is running, this copy exits.
$existing = Get-OlafProcessFromPid $launcherPidFile
if ($existing.State -ne 'absent' -and $existing.Pid -ne $PID) { exit 0 }
Write-OlafPid $launcherPidFile ([System.Diagnostics.Process]::GetCurrentProcess())

Add-OlafProcessPath
Set-Location -LiteralPath $dir

# A process left running without its launcher would make the new one give up: it is
# asked to end and, if it is still there, ended at once.
$orphan = Get-OlafProcessFromPid $processPidFile
if ($orphan.State -eq 'active') {
    Write-OlafLog $log "${Name}: found a process left without its launcher (PID $($orphan.Pid)), stopping it."
    $null = Request-OlafServiceStop $dir $Name
    if ((Get-OlafProcessFromPid $processPidFile).State -ne 'absent') {
        Stop-OlafTree $orphan.Pid
        Start-Sleep -Seconds 1
    }
}
Remove-Item -LiteralPath $processPidFile -Force -ErrorAction SilentlyContinue

$runner = Get-OlafServiceRunner $dir
$shortRuns = 0
while ($true) {
    Invoke-OlafLogRotation $log | Out-Null
    $bun = Find-OlafExecutable 'bun'
    if ($null -eq $bun) {
        Write-OlafLog $log "${Name}: Bun not found, not starting."
        break
    }
    if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
        Write-OlafLog $log "${Name}: $runner not found (run install.ps1 again), not starting."
        break
    }

    $startTime = Get-Date
    try {
        # The service writes its own log; what it prints is kept only to explain a crash.
        $p = Start-Process -FilePath $bun -ArgumentList (Join-OlafArguments @($runner, $Name)) -WorkingDirectory $dir `
            -RedirectStandardOutput $outTmp -RedirectStandardError $errTmp -NoNewWindow -PassThru -ErrorAction Stop
        # Reading Handle now makes ExitCode available at the end.
        $null = $p.Handle
        # A process that has already ended has nothing to record.
        try { Write-OlafPid $processPidFile $p } catch { $null = $_ }
        $p.WaitForExit()
        $code = $p.ExitCode
    } catch {
        Write-OlafLog $log "${Name}: cannot run the process ($($_.Exception.Message)), not starting."
        break
    }
    Remove-Item -LiteralPath $processPidFile -Force -ErrorAction SilentlyContinue
    if ($code -eq 0) { break }

    # The process ended with an error: record its last words, then relaunch it.
    foreach ($r in (Get-OlafLastLines $errTmp 5)) {
        if ($r.Trim() -ne '') { Write-OlafLog $log "${Name}: process output: $($r.Trim())" }
    }
    $duration = ((Get-Date) - $startTime).TotalSeconds
    if ($duration -lt 30) { $shortRuns++ } else { $shortRuns = 0 }
    $wait = 15
    if ($shortRuns -ge 5) { $wait = 60 }
    Write-OlafLog $log "${Name}: the process ended with code $code; relaunching it in $wait seconds."
    Start-Sleep -Seconds $wait
}

Remove-Item -LiteralPath $outTmp, $errTmp -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $launcherPidFile -Force -ErrorAction SilentlyContinue
exit 0
