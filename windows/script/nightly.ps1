# nightly.ps1 - Olaf's nightly job.
#
# 1. If the journal has new entries, regenerates the compact memory
#    (journal\recent.md) with Claude Code in non-interactive mode, after saving a
#    backup copy in log\recent.previous.md. If recent.md ends up missing or empty
#    (also after an interruption), the backup copy is restored.
# 2. Restarts Claude (only Claude: the loop in start.ps1 relaunches it), so that it
#    reloads the memory and starts with a clean context. Claude is not killed from
#    here: a request is left for the loop (see Restart-OlafClaude in Common.ps1).
#    A stopped Olaf stays stopped.
# Everything is logged with a timestamp in log\nightly.log. Exits with 1 if the
# compaction or the restart failed.
#
# Launched by the scheduled task "<ID>-nightly" or by "olaf compact" (which passes
# -FromClaude when the command comes from the assistant).

param([switch]$FromClaude)

Set-StrictMode -Version 1
$ErrorActionPreference = 'Continue'

. (Join-Path $PSScriptRoot 'Common.ps1')

$dir = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $dir 'log'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$log = Join-Path $logDir 'nightly.log'
$nightlyPidFile = Get-OlafPidFile $dir 'nightly'
$limit = 1800   # time limit of the compaction: 30 minutes

# Started by the assistant? (Claude sets CLAUDECODE in the commands it runs.) The
# variable is then removed: with it, the compaction with "claude -p" would refuse to start.
$insideClaude = ($FromClaude -or [bool]$env:CLAUDECODE)
Clear-OlafClaudeVariables
Repair-OlafEnvironment

Invoke-OlafLogRotation $log | Out-Null
Add-OlafProcessPath
Set-Location -LiteralPath $dir

if (-not (Test-OlafConfExists $dir)) {
    foreach ($r in (Get-OlafMissingConfMessage $dir)) { Write-Host $r }
    Write-OlafLog $log 'olaf.conf missing: nightly job canceled.'
    exit 1
}

# One nightly job at a time (for example "olaf compact" while the scheduled one runs).
# The pid file holds process id, start time and process name: a stale file does not
# block later runs.
$existing = Get-OlafProcessFromPid $nightlyPidFile
if ($existing.State -ne 'absent' -and $existing.Pid -ne $PID) {
    Write-OlafLog $log "Another nightly job is already running (PID $($existing.Pid)): exiting." -Screen
    exit 0
}
Write-OlafPid $nightlyPidFile ([System.Diagnostics.Process]::GetCurrentProcess())

Write-OlafLog $log '=== Nightly job started ===' -Screen
$conf = Read-OlafConf $dir
$result = 0

# ----- 0. Recovery from an interrupted compaction ------------------------------
if ((Restore-OlafRecentIfNeeded $dir) -eq 'restored') {
    Write-OlafLog $log 'Backup copy restored: log\recent.previous.md -> journal\recent.md' -Screen
}

# ----- 1. Memory compaction --------------------------------------------------
if (-not (Test-OlafCompactionNeeded $dir)) {
    Write-OlafLog $log 'No new journal entries: compaction skipped.' -Screen
} else {
    $recent = Get-OlafRecentFile $dir
    $promptTmp = Join-Path $logDir 'nightly-prompt.tmp'
    $outTmp = Join-Path $logDir 'nightly-claude.out.tmp'
    $errTmp = Join-Path $logDir 'nightly-claude.err.tmp'
    $executable = Find-OlafExecutable $conf['CLAUDE_COMMAND']
    if (-not (Test-OlafSimpleValue $conf['MODEL'])) { $conf['MODEL'] = $script:OlafDefaults['MODEL'] }

    if ($null -eq $executable) {
        Write-OlafLog $log "ERROR: Claude Code not found (command `"$($conf['CLAUDE_COMMAND'])`")." -Screen
        $result = 1
    } else {
        $oldDate = $null
        try {
            # If the backup fails the compaction is skipped (the error goes to the catch).
            if (Backup-OlafRecent $dir) {
                Write-OlafLog $log 'Backup copy: journal\recent.md -> log\recent.previous.md'
            } else {
                Write-OlafLog $log 'No backup copy: journal\recent.md is missing or empty.'
            }
            if (Test-Path -LiteralPath $recent) { $oldDate = (Get-Item -LiteralPath $recent).LastWriteTimeUtc }

            Write-OlafText $promptTmp (Get-OlafNightlyPrompt -Dir $dir -Conf $conf -Today (Get-OlafToday))
            $arguments = Join-OlafArguments (Get-OlafNightlyArguments $conf)
            Write-OlafLog $log "Compaction: $executable $arguments (time limit $limit seconds)" -Screen
            # The prompt comes from a file on standard input; stdout and stderr go to two
            # separate files (Start-Process does not allow the same file for both).
            $p = Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $dir `
                -RedirectStandardInput $promptTmp -RedirectStandardOutput $outTmp -RedirectStandardError $errTmp `
                -NoNewWindow -PassThru -ErrorAction Stop
            $null = $p.Handle
            $timedOut = -not $p.WaitForExit($limit * 1000)
            if ($timedOut) { Stop-OlafTree $p.Id }
            # Last lines of the Claude output, for diagnosis (written without a timestamp).
            $output = @('--- Claude output ---')
            foreach ($f in @($outTmp, $errTmp)) {
                foreach ($r in (Get-OlafLastLines $f 20)) {
                    if ($r.Trim() -ne '') { $output += $r }
                }
            }
            $output += '--- end of output ---'
            try {
                Add-OlafText $log (($output -join [Environment]::NewLine) + [Environment]::NewLine)
            } catch {
                $null = $_
            }
            if ($timedOut) {
                Write-OlafLog $log 'ERROR: the compaction exceeded the time limit and was terminated.' -Screen
                $result = 1
            } elseif ($p.ExitCode -ne 0) {
                Write-OlafLog $log "ERROR: Claude exited with code $($p.ExitCode)." -Screen
                $result = 1
            }
        } catch {
            Write-OlafLog $log "ERROR: the compaction failed: $($_.Exception.Message)" -Screen
            $result = 1
        }
        Remove-Item -LiteralPath $promptTmp, $outTmp, $errTmp -Force -ErrorAction SilentlyContinue

        switch (Restore-OlafRecentIfNeeded $dir) {
            'ok' {
                $newDate = (Get-Item -LiteralPath $recent).LastWriteTimeUtc
                if ($null -ne $oldDate -and $newDate -le $oldDate) {
                    Write-OlafLog $log 'Warning: journal\recent.md is unchanged (Claude did not rewrite it).' -Screen
                    $result = 1
                } else {
                    $count = 0
                    try { $count = (Read-OlafLines $recent).Count } catch { $null = $_ }
                    Write-OlafLog $log "Compact memory updated: journal\recent.md ($count lines)." -Screen
                }
            }
            'restored' {
                Write-OlafLog $log 'ERROR: journal\recent.md missing or empty after the compaction: backup copy restored.' -Screen
                $result = 1
            }
            default {
                Write-OlafLog $log 'ERROR: journal\recent.md missing or empty after the compaction, and no backup copy to restore.' -Screen
                $result = 1
            }
        }
    }
}

# ----- 2. Session restart ------------------------------------------------------
# Only Claude is restarted: the loop in start.ps1 stops it on request and relaunches it.
$loop = Get-OlafProcessFromPid (Get-OlafPidFile $dir 'start')
$claude = Get-OlafProcessFromPid (Get-OlafPidFile $dir 'claude')
$requestAtEnd = $false
$stoppedMessage = 'The session was not running: not starting it.'
$notRunningMessage = 'Claude is not running at the moment: the loop will relaunch it.'
$restartingMessage = 'Restarting the session to reload the memory.'
if ($loop.State -eq 'absent') {
    Write-OlafLog $log $stoppedMessage -Screen
} elseif ($claude.State -eq 'absent') {
    Write-OlafLog $log $notRunningMessage -Screen
} elseif ($insideClaude) {
    # Command given by the assistant: this process is a child of Claude. The request is
    # left last, when everything here is done: the loop will stop Claude (and this
    # command with it) within a couple of seconds.
    Write-OlafLog $log $restartingMessage -Screen
    Write-OlafLog $log 'Restart requested from the loop: Claude starts again in a few seconds.' -Screen
    $requestAtEnd = $true
} else {
    Write-OlafLog $log $restartingMessage -Screen
    switch (Restart-OlafClaude $dir) {
        'restarted' { Write-OlafLog $log 'Session restarted.' -Screen }
        'terminated' { Write-OlafLog $log 'Session restarted (the loop did not respond to the request: Claude was terminated directly).' -Screen }
        'stopped' { Write-OlafLog $log $stoppedMessage -Screen }
        'no-claude' { Write-OlafLog $log $notRunningMessage -Screen }
        default {
            Write-OlafLog $log "ERROR: session restart failed (if Olaf runs as administrator, run `"$($conf['ID']) compact`" from PowerShell opened as administrator)." -Screen
            $result = 1
        }
    }
}

Write-OlafLog $log '=== Nightly job finished ===' -Screen
Remove-Item -LiteralPath $nightlyPidFile -Force -ErrorAction SilentlyContinue
if ($requestAtEnd) { Request-OlafRestart $dir }
exit $result
