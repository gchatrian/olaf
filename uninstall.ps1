# uninstall.ps1 - removes Olaf from Windows.
#
#   powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 [-Dir DIR] [-Id ID]
#
# Stops Olaf and removes autostart (scheduled task or shortcut in the Startup folder),
# the nightly job, the web dashboard (if it is on) and the command
# %USERPROFILE%\.local\bin\<ID>.cmd.
# The working folder is kept: journal, memory, rules, settings and the data of the
# services stay in place. A service that was on is turned off as "olaf service off"
# does: the rules it gave to Olaf are removed and its scheduled activities are disabled.

param(
    [string]$Dir = '',
    [string]$Id = '',
    [switch]$Help
)

Set-StrictMode -Version 1
$ErrorActionPreference = 'Stop'

$repo = $PSScriptRoot
. (Join-Path (Join-Path (Join-Path $repo 'windows') 'script') 'Common.ps1')

if ($Help) {
    Write-Host 'Usage: powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 [options]'
    Write-Host ''
    Write-Host "  -Dir DIR   Olaf's working folder (default: %USERPROFILE%\olaf)"
    Write-Host '  -Id ID     technical name of the installation to remove'
    Write-Host '             (default: the ID in olaf.conf, otherwise olaf)'
    Write-Host '  -Help      show this help'
    Write-Host ''
    Write-Host 'The working folder (journal, memory, rules, settings, data of the services) is kept.'
    exit 0
}

$homeDir = Get-OlafHome
if ($Dir -eq '') { $Dir = Join-Path $homeDir 'olaf' }
$Dir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Dir).TrimEnd('\', '/')
$conf = Read-OlafConf $Dir
$hasConf = Test-Path -LiteralPath (Join-Path $Dir 'olaf.conf') -PathType Leaf
if ($Id -eq '') { $Id = $conf['ID'] }
if (-not (Test-OlafId $Id)) {
    Write-Host "Error: invalid ID `"$Id`": use only lowercase letters, digits and hyphens."
    exit 1
}

Write-Host "Uninstalling Olaf `"$Id`""
Write-Host ''
$failures = 0
$adminHint = '  If Olaf was installed with -Admin, run uninstall.ps1 again from PowerShell opened as administrator.'

# 1. Stop Olaf (only if the folder belongs to this ID).
if ($hasConf -and $conf['ID'] -ne $Id) {
    Write-Host "  [note]    $Dir belongs to the ID `"$($conf['ID'])`": its processes are not stopped."
} else {
    if (Stop-OlafService $Dir $Id) {
        Write-Host '  [ok]      Olaf is stopped'
    } else {
        $failures++
        Write-Host 'Error: Olaf was not stopped.'
        Write-Host $adminHint
    }
    if (-not (Stop-OlafDashboard $Dir $Id)) {
        $failures++
        Write-Host 'Error: the dashboard was not stopped.'
        Write-Host $adminHint
    }
}

# 2. The services that are on: each one is stopped and its scheduled task removed, then
#    what "olaf service on" added for Olaf is taken away (when the working folder
#    belongs to this ID and Bun is there).
$ownFolder = (-not $hasConf -or $conf['ID'] -eq $Id)
$serviceNames = @(Get-OlafServiceCandidates $Dir)
$serviceNames += @(Get-OlafServiceFolders (Join-Path $repo 'services') -WithManifest)
Add-OlafProcessPath
$bun = Find-OlafExecutable 'bun'
foreach ($serviceName in @(Get-OlafSortedNames $serviceNames)) {
    $taskName = Get-OlafServiceTaskName $Id $serviceName
    if ($null -eq (Get-OlafTask $taskName)) { continue }
    if ($ownFolder -and -not (Stop-OlafServiceLauncher $Dir $Id $serviceName)) {
        $failures++
        Write-Host "Error: the service `"$serviceName`" was not stopped."
        Write-Host $adminHint
    }
    try {
        if (Unregister-OlafTask $taskName) { Write-Host "  [removed] scheduled task `"$taskName`"" }
    } catch {
        $failures++
        Write-Host "Error: cannot remove the scheduled task `"$taskName`": $($_.Exception.Message)"
        Write-Host $adminHint
        continue
    }
    if (-not $ownFolder -or $null -eq $bun) { continue }
    if (-not (Test-Path -LiteralPath (Get-OlafServiceCli $Dir) -PathType Leaf)) { continue }
    $released = Invoke-OlafServiceCli -Bun $bun -Dir $Dir -Arguments @('release', $serviceName)
    foreach ($r in $released.Lines) { Write-Host "  [note]    $r" }
}

# 3. Scheduled tasks and shortcut.
foreach ($name in @($Id, "$Id-nightly")) {
    try {
        if (Unregister-OlafTask $name) {
            Write-Host "  [removed] scheduled task `"$name`""
        } else {
            Write-Host "  [ok]      scheduled task `"$name`" not present"
        }
    } catch {
        $failures++
        Write-Host "Error: cannot remove the scheduled task `"$name`": $($_.Exception.Message)"
        Write-Host $adminHint
    }
}
# The dashboard task exists only if the dashboard is on.
try {
    if (Unregister-OlafTask "$Id-dashboard") { Write-Host "  [removed] scheduled task `"$Id-dashboard`"" }
} catch {
    $failures++
    Write-Host "Error: cannot remove the scheduled task `"$Id-dashboard`": $($_.Exception.Message)"
    Write-Host $adminHint
}
try {
    if (Remove-OlafStartupShortcut $Id) { Write-Host '  [removed] shortcut in the Startup folder' }
} catch {
    $failures++
    Write-Host "Error: cannot remove the shortcut in the Startup folder: $($_.Exception.Message)"
}

# 4. The olaf command. The .local\bin folder stays in the PATH: Claude Code uses it too.
$cmdFile = Join-OlafPath $homeDir '.local' 'bin' ($Id + '.cmd')
try {
    if (Test-Path -LiteralPath $cmdFile -PathType Leaf) {
        Remove-Item -LiteralPath $cmdFile -Force
        Write-Host "  [removed] command $cmdFile"
    } else {
        Write-Host "  [ok]      command $Id not present"
    }
} catch {
    $failures++
    Write-Host "Error: cannot remove the command ${cmdFile}: $($_.Exception.Message)"
}

Write-Host ''
if ($failures -gt 0) {
    Write-Host "Warning: Olaf `"$Id`" was not removed completely (see the errors above)."
} else {
    Write-Host "Olaf `"$Id`" has been uninstalled."
}
Write-Host ''
Write-Host "The working folder $Dir was kept:"
Write-Host 'it contains the journal, the compact memory, the rules, the settings and the data of the services.'
Write-Host 'To delete it (this also deletes the journal), run:'
Write-Host "  Remove-Item -Recurse -Force `"$Dir`""
Write-Host 'The Telegram bot token (in %USERPROFILE%\.claude\channels\telegram\) and Claude Code were not touched.'
if ($failures -gt 0) { exit 1 }
exit 0
