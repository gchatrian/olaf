# install.ps1 - installs (or updates) Olaf on Windows 10/11.
#
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 [-Dir DIR] [-Name NAME] [-Id ID] [-Admin]
#
# Steps:
#   1. checks the required programs (claude, bun);
#   2. creates the working folder (default %USERPROFILE%\olaf), copies the scripts, the
#      scheduler, the web dashboard and the services, and creates from the templates
#      ONLY the files that are missing (CLAUDE.md, olaf.conf, journal\recent.md...):
#      existing files, journal included, are never overwritten;
#   3. registers autostart and the nightly job (scheduled tasks);
#   4. creates the command %USERPROFILE%\.local\bin\<ID>.cmd (normally "olaf").
# It does NOT start Olaf: run "olaf start" after connecting Telegram.
# The web dashboard is copied but stays off until "olaf dashboard on"; if it is already
# on, it is restarted with the new files. The same holds for each service: off until
# "olaf service on NAME", restarted with the new files if it is on. The data of the
# services (the folder services\ of the working folder) is never touched.
# Safe to run again at any time, for example to update the scripts.

param(
    [string]$Dir = '',
    [string]$Name = 'Olaf',
    [string]$Id = '',
    [switch]$Admin,
    [switch]$Help
)

Set-StrictMode -Version 1
$ErrorActionPreference = 'Stop'

$repo = $PSScriptRoot
# An incomplete copy of the repository is refused before any change is made.
$requiredFiles = @(
    (Join-Path (Join-Path 'windows' 'script') 'Common.ps1'),
    (Join-Path 'scheduler' 'scheduler.js'),
    (Join-Path 'dashboard' 'server.js'),
    (Join-Path (Join-Path 'dashboard' 'public') 'index.html'),
    (Join-Path (Join-Path 'services' 'lib') 'services.js')
)
foreach ($required in $requiredFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) {
        Write-Host "Error: $(Join-Path $repo $required) not found. Run install.ps1 from the repository folder."
        exit 1
    }
}
. (Join-Path (Join-Path (Join-Path $repo 'windows') 'script') 'Common.ps1')

function Stop-Install {
    param([string[]]$Lines)
    foreach ($r in $Lines) { Write-Host $r }
    exit 1
}

if ($Help) {
    Write-Host 'Usage: powershell -ExecutionPolicy Bypass -File .\install.ps1 [options]'
    Write-Host ''
    Write-Host "  -Dir DIR     Olaf's working folder (default: %USERPROFILE%\olaf)"
    Write-Host '  -Name NAME   name of the assistant (default: Olaf)'
    Write-Host '  -Id ID       technical name of the scheduled tasks and of the command (default: olaf).'
    Write-Host '               Advanced option: for running more than one installation.'
    Write-Host '  -Admin       run the assistant with administrator privileges'
    Write-Host '               (requires a PowerShell window opened as administrator)'
    Write-Host '  -Help        show this help'
    Write-Host ''
    Write-Host 'Can be run again to update: your files (rules, settings, journal) are never'
    Write-Host 'overwritten.'
    exit 0
}

# ----- Parameters ---------------------------------------------------------------
$homeDir = Get-OlafHome
if ($Dir -eq '') { $Dir = Join-Path $homeDir 'olaf' }
# Absolute path, even if given as relative or with ~.
$Dir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Dir)
$Dir = $Dir.TrimEnd('\', '/')
# " and % would break the olaf.cmd file; Windows PowerShell 5.1 treats [ and ] as
# wildcards in script paths.
if ($Dir -match '["%\[\]]') {
    Stop-Install @(
        'Error: the working folder path cannot contain the characters " % [ ].',
        '  Choose another folder with the -Dir option.'
    )
}
$Name = $Name.Trim()
if ($Name -eq '' -or $Name -match '[\r\n{}]' -or $Name.Length -gt 40) {
    Stop-Install @('Error: the assistant name cannot be empty, longer than 40 characters, or contain line breaks or curly braces.')
}

# Existing installation: ID and NIGHT_TIME come from its olaf.conf.
$confFile = Join-Path $Dir 'olaf.conf'
$isUpdate = Test-Path -LiteralPath $confFile -PathType Leaf
$conf = Read-OlafConf $Dir
if ($isUpdate) {
    if ($Id -ne '' -and $Id -ne $conf['ID']) {
        Stop-Install @(
            "Error: this folder is already installed with ID=$($conf['ID']) (see $confFile), not $Id.",
            '  Drop the -Id option, or choose another folder.'
        )
    }
    $Id = $conf['ID']
} elseif ($Id -eq '') {
    $Id = $script:OlafDefaults['ID']
}
if (-not (Test-OlafId $Id)) {
    if ($isUpdate) {
        Stop-Install @("Error: ID=$Id in $confFile is not valid: use only lowercase letters, digits and hyphens.")
    }
    Stop-Install @("Error: invalid ID `"$Id`": use only lowercase letters, digits and hyphens.")
}
if (-not (Test-OlafTime $conf['NIGHT_TIME'])) {
    Stop-Install @("Error: NIGHT_TIME=$($conf['NIGHT_TIME']) in $confFile is not a valid time (HH:MM format, for example 03:45).")
}

# ----- Administrator ----------------------------------------------------------
if ($Admin -and -not (Test-OlafAdmin)) {
    Stop-Install @(
        'Error: the -Admin option requires a PowerShell window opened as administrator.',
        '  1. Close this window.',
        '  2. Right-click the Start button and choose "Terminal (Admin)"',
        '     or "Windows PowerShell (Admin)".',
        "  3. Go back to the repository folder:  cd `"$repo`"",
        '  4. Run again:  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Admin'
    )
}

# Elevated window without -Admin: the installation would be made by the administrator
# account (and, if that is a different account, in its home folder).
if (-not $Admin -and (Test-OlafAdmin)) {
    Stop-Install @(
        'Error: this PowerShell window is opened as administrator, but the -Admin option is missing.',
        '  1. Close this window.',
        '  2. Open PowerShell normally (from the Start menu, without "Run as administrator").',
        "  3. Go back to the repository folder:  cd `"$repo`"",
        '  4. Run again:  powershell -ExecutionPolicy Bypass -File .\install.ps1',
        '  To run Olaf as administrator instead, run again from this window with -Admin.'
    )
}

# If Olaf is installed as administrator, an update without -Admin would drop the
# privileges (and a non-elevated window cannot modify the task anyway).
$previousTask = Get-OlafTask $Id
$previousNightlyTask = Get-OlafTask "$Id-nightly"
# An update keeps the choices made with "olaf autostart off" and "olaf nightly off":
# the task is there, but disabled.
$keepAutostartOff = ($isUpdate -and $null -ne $previousTask -and -not $previousTask.Enabled)
$keepNightlyOff = ($isUpdate -and $null -ne $previousNightlyTask -and -not $previousNightlyTask.Enabled)
if ($null -ne $previousTask -and $previousTask.Elevated -and -not $Admin) {
    Stop-Install @(
        "Error: Olaf `"$Id`" is installed as administrator.",
        '  To update it, open PowerShell as administrator and run again with -Admin:',
        '    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Admin',
        '  To remove the privileges, uninstall it first (from PowerShell as administrator),',
        '  then install it again without -Admin.'
    )
}

Write-Host 'Installing Olaf (Windows)'
Write-Host ''

# ----- 1. Required programs ---------------------------------------------------
$initialPath = $env:PATH
Add-OlafProcessPath
Write-Host 'Required programs:'
$version = $PSVersionTable.PSVersion
Write-Host ('  [ok]      PowerShell {0}.{1}' -f $version.Major, $version.Minor)
$prerequisites = Get-OlafPrerequisites $conf['CLAUDE_COMMAND']
$missing = @()
foreach ($programName in $prerequisites.Keys) {
    $path = $prerequisites[$programName]
    if ($null -eq $path) {
        Write-Host ('  [missing] {0}' -f $programName)
        $missing += $programName
    } else {
        Write-Host ('  [ok]      {0,-7} {1}' -f $programName, $path)
    }
}
if ($missing.Count -gt 0) {
    # A new window is needed: the PATH of this one was read when it was opened.
    $again = 'then run install.ps1 again from a new PowerShell window.'
    $lines = @()
    if ($missing -contains 'claude') { $lines += "Error: Claude Code is missing. Install it (see the installation guide), $again" }
    if ($missing -contains 'bun') { $lines += "Error: Bun is missing (required by the Telegram plugin). Install it (see the installation guide), $again" }
    $lines += 'No changes were made.'
    Write-Host ''
    Stop-Install $lines
}
# Git for Windows is optional: without Git Bash, Claude Code runs commands with PowerShell.
if ($null -eq (Find-OlafGitBash)) {
    Write-Host '  [note]    Git for Windows not found: Claude Code will run commands with PowerShell.'
}
Write-Host ''

# ----- 2. Working folder ------------------------------------------------------
Write-Host "Working folder: $Dir"
$newSchedule = -not (Test-Path -LiteralPath (Join-Path $Dir 'schedule') -PathType Container)
# .claude\skills holds the rules a service gives to Olaf: it is there before the session
# starts, so that the session notices the rules of a service turned on later.
foreach ($sub in @('', 'journal', (Join-Path 'journal' 'days'), 'schedule', 'script', 'log', (Join-Path '.claude' 'skills'))) {
    $d = $Dir
    if ($sub -ne '') { $d = Join-Path $Dir $sub }
    if (-not (Test-Path -LiteralPath $d -PathType Container)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
}

# The scripts are always replaced with the repository version.
$scriptSource = Join-Path (Join-Path $repo 'windows') 'script'
$scripts = @('Common.ps1', 'start.ps1', 'nightly.ps1', 'olaf.ps1', 'dashboard.ps1', 'run-service.ps1')
foreach ($f in $scripts) {
    $destination = Join-OlafPath $Dir 'script' $f
    Copy-Item -LiteralPath (Join-Path $scriptSource $f) -Destination $destination -Force
    # Removes the "downloaded from the Internet" mark, if present.
    try { Unblock-File -LiteralPath $destination -ErrorAction Stop } catch { $null = $_ }
}
Write-Host "  [copied]  script\ ($($scripts -join ' '))"

# The scheduler of the scheduled activities. The dashboard loads one of its files
# (..\scheduler\schedule.js): the two folders sit side by side under script\.
$schedulerSource = Join-Path $repo 'scheduler'
$schedulerFolder = Join-OlafPath $Dir 'script' 'scheduler'
if (-not (Test-Path -LiteralPath $schedulerFolder -PathType Container)) { New-Item -ItemType Directory -Path $schedulerFolder -Force | Out-Null }
$schedulerFiles = @()
foreach ($f in (Get-ChildItem -LiteralPath $schedulerSource -Filter '*.js' -File | Sort-Object Name)) {
    $destination = Join-Path $schedulerFolder $f.Name
    Copy-Item -LiteralPath $f.FullName -Destination $destination -Force
    try { Unblock-File -LiteralPath $destination -ErrorAction Stop } catch { $null = $_ }
    $schedulerFiles += $f.Name
}
Write-Host "  [copied]  script\scheduler\ ($($schedulerFiles -join ' '))"

# The web dashboard: the server and its pages (same for every platform).
$dashboardSource = Join-Path $repo 'dashboard'
$dashboardFiles = @('server.js')
$publicSource = Join-Path $dashboardSource 'public'
foreach ($f in (Get-ChildItem -LiteralPath $publicSource -File -Recurse | Sort-Object FullName)) {
    $dashboardFiles += $f.FullName.Substring($dashboardSource.Length).TrimStart('\', '/')
}
foreach ($f in $dashboardFiles) {
    $destination = Join-OlafPath $Dir 'script' 'dashboard' $f
    $folder = Split-Path -Parent $destination
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }
    Copy-Item -LiteralPath (Join-Path $dashboardSource $f) -Destination $destination -Force
    try { Unblock-File -LiteralPath $destination -ErrorAction Stop } catch { $null = $_ }
}
Write-Host "  [copied]  script\dashboard\ ($(($dashboardFiles | ForEach-Object { $_.Replace('/', '\') }) -join ' '))"

# A service that is on but is no longer part of Olaf is turned off first, while its
# files are still there: the rules it gave to Olaf and its scheduled activities go
# with it. Its data stays.
$servicesSource = Join-Path $repo 'services'
$servicesFolder = Join-OlafPath $Dir 'script' 'services'
$repoServices = @(Get-OlafServiceFolders $servicesSource -WithManifest)
$serviceProblems = $false
foreach ($serviceName in @(Get-OlafServiceCandidates $Dir)) {
    if ($repoServices -ccontains $serviceName) { continue }
    $taskName = Get-OlafServiceTaskName $Id $serviceName
    if ($null -eq (Get-OlafTask $taskName)) { continue }
    $removed = Stop-OlafServiceLauncher $Dir $Id $serviceName
    if ($removed) {
        try { $null = Unregister-OlafTask $taskName } catch { $removed = $false }
    }
    if (-not $removed) {
        $serviceProblems = $true
        Write-Host "  [missing] the service `"$serviceName`" is no longer part of Olaf, but it could not be turned off"
        continue
    }
    if (Test-Path -LiteralPath (Get-OlafServiceCli $Dir) -PathType Leaf) {
        $null = Invoke-OlafServiceCli -Bun $prerequisites['bun'] -Dir $Dir -Arguments @('release', $serviceName)
    }
    Write-Host "  [removed] service `"$serviceName`": it is no longer part of Olaf and was turned off"
}

# The services: the shared library and one folder for each service (same for every
# platform). The copy mirrors the repository: what is no longer there is removed. The
# data of the services is elsewhere (the folder services\ of the working folder) and
# is never touched. The library loads ..\..\scheduler\schedule.js: the folders sit
# side by side under script\.
Copy-OlafTree -Source $servicesSource -Destination $servicesFolder
$serviceNames = @(Get-OlafServiceNames $Dir)
if ($serviceNames.Count -eq 0) { $serviceNames = @('none') }
Write-Host "  [copied]  script\services\ ($($serviceNames -join ' '))"

# The user files are created only if missing.
$template = Join-Path $repo 'template'
$toCreate = @(
    @{ Source = 'compaction-prompt.md'; Destination = (Join-Path 'script' 'compaction-prompt.md') },
    @{ Source = 'olaf.conf'; Destination = 'olaf.conf' },
    @{ Source = 'CLAUDE.md'; Destination = 'CLAUDE.md' },
    @{ Source = 'recent.md'; Destination = (Join-Path 'journal' 'recent.md') }
)
foreach ($item in $toCreate) {
    $destination = Join-Path $Dir $item.Destination
    $shown = $item.Destination.Replace('/', '\')
    if (Test-Path -LiteralPath $destination) {
        Write-Host "  [kept]    $shown (already exists, not modified)"
        continue
    }
    $text = Read-OlafText (Join-Path $template $item.Source)
    if ($item.Source -eq 'CLAUDE.md') {
        $text = Set-OlafPlaceholders -Text $text -Values @{ NAME = $Name; SYSTEM = (Get-OlafSystem); DIR = $Dir }
    } elseif ($item.Source -eq 'olaf.conf') {
        $text = [regex]::Replace($text, '(?m)^ID=[^\r\n]*', "ID=$Id")
    }
    Write-OlafText $destination $text
    Write-Host "  [created] $shown"
}
if ($newSchedule) { Write-Host '  [created] schedule\' }
# Rules written before the scheduled activities existed do not mention them.
# CLAUDE.md belongs to the user and is never modified: only a note.
$rules = ''
try { $rules = Read-OlafText (Join-Path $Dir 'CLAUDE.md') } catch { $rules = '' }
if ($rules -notmatch '(?m)^# Scheduled activities') {
    Write-Host '  [note]    CLAUDE.md has no rules for scheduled activities: see the usage guide to add them.'
}
# The same for rules written before the services existed.
if ($rules -notmatch '(?m)^# Services') {
    Write-Host '  [note]    CLAUDE.md has no rules for services: see the usage guide to add them.'
}
$conf = Read-OlafConf $Dir
Write-Host ''

# ----- 3. Autostart and nightly job -------------------------------------------
$running = ((Get-OlafProcessFromPid (Get-OlafPidFile $Dir 'start')).State -ne 'absent')
$autostartProblems = $false
Write-Host "Autostart and nightly job (every day at $($conf['NIGHT_TIME'])):"
$taskError = Register-OlafSessionTask -Id $Id -Dir $Dir -Elevated:$Admin
# Registering a task again also enables it: a task that was off is disabled again.
if ($null -eq $taskError -and $keepAutostartOff) { $taskError = Set-OlafTaskEnabled $Id $false }
if ($null -eq $taskError -and $keepAutostartOff) {
    Write-Host "  [ok]      scheduled task `"$Id`" (updated)"
    Write-Host "  [kept]    autostart is off (enable it with: $Id autostart on)"
} elseif ($null -eq $taskError) {
    Write-Host "  [ok]      scheduled task `"$Id`" (starts Olaf at login)"
    # A shortcut left by an earlier fallback is no longer needed.
    if (Remove-OlafStartupShortcut $Id) { Write-Host '  [removed] old shortcut in the Startup folder' }
} else {
    Write-Host "  [missing] scheduled task `"$Id`": $taskError"
    if ($Admin) {
        $autostartProblems = $true
        Write-Host '            No fallback exists with -Admin: Olaf will not start at login.'
    } else {
        $shortcutError = New-OlafStartupShortcut -Id $Id -Dir $Dir
        if ($null -eq $shortcutError) {
            Write-Host '  [ok]      fallback: shortcut in the Startup folder'
        } else {
            $autostartProblems = $true
            Write-Host "  [missing] shortcut in the Startup folder: $shortcutError"
            Write-Host "            Olaf will not start at login: start it with `"$Id start`"."
        }
    }
}
$taskError = Register-OlafNightlyTask -Id $Id -Dir $Dir -Time $conf['NIGHT_TIME'] -Elevated:$Admin
if ($null -eq $taskError -and $keepNightlyOff) { $taskError = Set-OlafTaskEnabled "$Id-nightly" $false }
if ($null -eq $taskError -and $keepNightlyOff) {
    Write-Host "  [ok]      scheduled task `"$Id-nightly`" (updated)"
    Write-Host "  [kept]    the nightly job is off (enable it with: $Id nightly on)"
} elseif ($null -eq $taskError) {
    Write-Host "  [ok]      scheduled task `"$Id-nightly`" (nightly job)"
} else {
    $autostartProblems = $true
    Write-Host "  [missing] scheduled task `"$Id-nightly`": $taskError"
    Write-Host "            The compact memory will not be regenerated automatically: run `"$Id compact`" by hand."
}
# The dashboard is registered only by "olaf dashboard on". If it is on, its task is
# registered again and the dashboard restarted, so that it runs the new files.
if ($null -ne (Get-OlafTask "$Id-dashboard")) {
    $restarted = $false
    $taskError = Register-OlafDashboardTask -Id $Id -Dir $Dir -Elevated:$Admin
    if ($null -eq $taskError) {
        $linesBefore = Get-OlafLineCount (Get-OlafDashboardLog $Dir)
        $taskError = Start-OlafDashboard -Dir $Dir -Id $Id
        if ($null -eq $taskError) { $restarted = Wait-OlafDashboard -Dir $Dir -SkipLines $linesBefore }
    }
    if ($restarted) {
        Write-Host '  [ok]      dashboard restarted with the new files'
    } else {
        $autostartProblems = $true
        if ($null -ne $taskError) { Write-Host "  [missing] scheduled task `"$Id-dashboard`": $taskError" }
        Write-Host '  [missing] the dashboard did not restart: run'
        Write-Host "              $Id dashboard restart"
    }
}
# A service is registered only by "olaf service on". Each one that is on is prepared
# again (a new version may bring new settings, rules for Olaf or scheduled
# activities), its task is registered again and it is restarted, so that it runs the
# new files.
foreach ($serviceName in @(Get-OlafServiceNames $Dir)) {
    if (-not (Test-OlafServiceOn $Id $serviceName)) { continue }
    $restarted = $false
    $taskError = $null
    $prepared = Invoke-OlafServiceCli -Bun $prerequisites['bun'] -Dir $Dir -Arguments @('prepare', $serviceName)
    foreach ($r in $prepared.Errors) { Write-Host "  $r" }
    if ($prepared.Code -eq 0) {
        $taskError = Register-OlafServiceTask -Id $Id -Dir $Dir -Name $serviceName -Elevated:$Admin
        if ($null -eq $taskError) {
            $linesBefore = Get-OlafLineCount (Get-OlafServiceLog $Dir $serviceName)
            $since = Get-Date
            $taskError = Start-OlafServiceLauncher -Dir $Dir -Id $Id -Name $serviceName
            if ($null -eq $taskError) { $restarted = Wait-OlafService -Dir $Dir -Name $serviceName -Since $since -SkipLines $linesBefore }
        }
    }
    if ($restarted) {
        Write-Host "  [ok]      service `"$serviceName`" restarted with the new files"
    } else {
        $autostartProblems = $true
        if ($null -ne $taskError) { Write-Host "  [missing] scheduled task `"$(Get-OlafServiceTaskName $Id $serviceName)`": $taskError" }
        Write-Host "  [missing] the service `"$serviceName`" did not restart: run"
        Write-Host "              $Id service restart $serviceName"
    }
    foreach ($r in $prepared.Lines) { Write-Host "  [note]    $r" }
}
Write-Host ''

# ----- 4. The olaf command ----------------------------------------------------
$binDir = Join-OlafPath $homeDir '.local' 'bin'
if (-not (Test-Path -LiteralPath $binDir -PathType Container)) { New-Item -ItemType Directory -Path $binDir -Force | Out-Null }
$cmdFile = Join-Path $binDir ($Id + '.cmd')
Write-OlafCmdFile $cmdFile (Get-OlafCmdText -OlafScript (Join-OlafPath $Dir 'script' 'olaf.ps1') -HomeDir $homeDir)
Write-Host "Command: $Id  ($cmdFile)"
$newTerminal = $false
# In the user PATH the folder is written as %USERPROFILE%\.local\bin (if it is inside
# the home folder); the other entries are left untouched.
$newPath = Add-OlafPathEntry -PathText (Get-OlafUserPath) -Dir $binDir -Entry (Get-OlafPathEntry $binDir $homeDir)
if ($null -ne $newPath) {
    try {
        Set-OlafUserPath $newPath
        Write-Host "  [ok]      $binDir added to the user PATH"
        $newTerminal = $true
    } catch {
        Write-Host "  [missing] $binDir in the user PATH: $($_.Exception.Message)"
        Write-Host '            Add it manually (Settings > System > About > Advanced system settings > Environment Variables).'
    }
}
# The PATH of this window was read when it was opened: if the folder was missing
# (Add-OlafProcessPath added it only for this script), a new terminal is needed.
if ($null -ne (Add-OlafPathEntry $initialPath $binDir ([System.IO.Path]::PathSeparator))) { $newTerminal = $true }
Write-Host ''

# ----- 5. Summary -------------------------------------------------------------
if ($isUpdate) {
    Write-Host 'Update complete.'
} else {
    Write-Host 'Installation complete. Olaf is NOT running yet.'
}
if ($Admin) { Write-Host 'Olaf will run with administrator privileges.' }
if ($autostartProblems -or $serviceProblems) { Write-Host 'Warning: some steps failed: see the lines marked [missing] above.' }
if ($running) {
    $window = 'a PowerShell window'
    if ($newTerminal) { $window = 'a new PowerShell window' }
    if ($Admin) { $window += ' opened as administrator' }
    Write-Host ''
    Write-Host 'Olaf is still running the previous scripts. To load the new ones run'
    Write-Host "  $Id restart"
    Write-Host "from $window (a restart requested through the assistant does not reload the loop script)."
    exit 0
}
Write-Host ''
if ($newTerminal) {
    Write-Host "Next steps (in a new PowerShell window, where the `"$Id`" command is available):"
} else {
    Write-Host 'Next steps:'
}
Write-Host '  1. Enable the Telegram plugin in the working folder:'
Write-Host "       cd `"$Dir`""
Write-Host "       claude plugin install $script:OlafPlugin --scope project"
Write-Host '  2. Connect the bot: run "claude" in that folder, enter'
Write-Host '       /telegram:configure <token>'
Write-Host '     then /exit'
Write-Host '  3. Start Olaf and pair it with your Telegram account:'
Write-Host "       $Id start"
Write-Host "       $Id show"
exit 0
