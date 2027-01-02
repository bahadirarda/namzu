# The update smoke of the versioned layout.
# The installer under test is installed (Namzu.exe is the launcher, the app is app-<version>\Namzu-app.exe),
# a feed on 127.0.0.1 serves the NEXT version (a second build of the same app under a higher number, made
# by desktop-install-smoke.yml), and the app finds, downloads, unpacks and checks it by itself while it runs.
# Nothing here ever shows or runs an installer for an update: a process watcher fails the scenario when a
# Namzu-Setup or an NSIS uninstaller appears while the app updates itself.
#
#   fresh              install; shortcuts and the uninstall entry name the launcher; the app starts
#   background         the app downloads and stages the next version while it runs and stays up; then
#                      Restart to update (the launcher waits for the app, then starts the new version)
#   next-launch        staged, the app quits, the next start of the launcher opens the new version
#   shortcut-cwd       as next-launch, with the install folder as the start's working folder (the way the
#                      old swap failed with MoveAsideFailed)
#   lingering          as background, with a file of the old version held open by a scanner
#   tampered           an archive whose file was changed (hash fixed up): the unpack check refuses it,
#                      nothing is switched, the running version stays
#   corrupt            an archive with a flipped byte: the download check refuses it
#   rollback-crash     the new version is ended before it is marked good: the next start goes back to the
#                      old version, records the failure and does not try it again
#   cleanup            old versions and legacy leftovers are removed after a good start, current and
#                      previous stay
#   uninstall          the uninstaller leaves no app folder and no entry
#   holder-service     the hidden background schedule service is running when the app is asked to Restart to
#                      update (the app's own button path, not a script's quit): the app ends the service, the
#                      launcher switches, no installer shows, and the old service is gone
#   holder-job         a process the app did not start, running from the app executable, holds the install:
#                      the app names it and does not end it, the switch is not made and the old version stays
#                      whole; once the process ends, Try again switches
#   holder-service-published
#                      the same service case, started from the newest PUBLISHED installer (-OldInstaller); it
#                      records whether that release refuses the switch and never fails on the refusal. The app
#                      has a project (Seed-Data), or it never reports engine_ready
#   manual-installer-over-stuck
#                      the one-time path for a machine that is stuck: the newest PUBLISHED versioned release
#                      (-OldInstaller) runs with its background service on, the app is quit (the service stays,
#                      so the install is stuck), then the NEW installer is run by hand; the new version runs,
#                      the background service is back, and no process of the old version is left
#   manual-installer-over
#                      the newest PUBLISHED versioned release (-OldInstaller) is open when the NEW installer is
#                      run by hand: both versions are there and the published one is the previous one; then the
#                      app updates itself to the next version, and after a good start the published one is removed
#   migrate-swap       from a published installer of the FLAT layout (Desktop 0.8.50 or older; the feed's newest
#                      one is a layout install now, so pass a flat one as -OldInstaller or the scenario says it
#                      cannot run and exits 3): the new installer stages its copy
#                      (a folder that is already the new layout), the staged copy's helper swaps it in the
#                      way the old app asks, the old copy becomes the previous version
#   migrate-installer  the same, but the swap is made to fail (a held file) and the installer converts
#   migrate-unfinished the same, with an unfinished staging folder from an earlier run
#
# Run it only in a throwaway Windows user or Sandbox, never on a person's own desktop: it installs,
# starts and kills Namzu. The file is ASCII on purpose: Windows PowerShell 5.1 reads a file without a
# byte order mark in the system code page.
[CmdletBinding()]
param(
	[Parameter(Mandatory = $true)][string]$NewInstaller,
	[Parameter(Mandatory = $true)][string]$Out,
	[ValidateSet('fresh', 'background', 'next-launch', 'shortcut-cwd', 'lingering', 'tampered', 'corrupt', 'rollback-crash', 'cleanup', 'uninstall', 'holder-service', 'holder-job', 'holder-service-published', 'older-stuck-then-plain-start', 'manual-installer-over-stuck', 'manual-installer-over', 'migrate-swap', 'migrate-installer', 'migrate-unfinished')][string]$Scenario = 'fresh',
	# The previous release's installer: a flat layout one for the migrate scenarios, a versioned one for the holder and manual ones.
	[string]$OldInstaller = '',
	# latest.json and Namzu-app-<next>.zip of the next version.
	[string]$NextDir = '',
	[string]$Work = '',
	[int]$InstallTimeoutSec = 600,
	[int]$ReadyTimeoutSec = 240,
	[int]$StageTimeoutSec = 600,
	[int]$SwitchBudgetSec = 15,
	# update-gc.ts sweepDelayMs of the flat copies the migrate scenarios start from, and room for the sweep to finish.
	[int]$SweepDelaySec = 60,
	[int]$SweepMarginSec = 10
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$LogFile = Join-Path $Out 'smoke.log'
$NewInstaller = (Resolve-Path -LiteralPath $NewInstaller).Path
if (-not $Work) { $Work = Join-Path $env:TEMP 'namzu-update-smoke' }
New-Item -ItemType Directory -Force -Path $Work | Out-Null
$failures = New-Object System.Collections.ArrayList
# A dead feed unless a scenario starts one: the app's check must never reach the internet.
$env:NAMZU_UPDATE_FEED_URL = 'http://127.0.0.1:9/'

function Log([string]$Message) {
	$line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message
	Write-Host $line
	[IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
}
function Fail([string]$Message) { [void]$failures.Add($Message); Log ('CHECK FAILED: ' + $Message) }
function Check([bool]$Condition, [string]$Message) { if (-not $Condition) { Fail $Message } }

$localAppData = [Environment]::GetFolderPath('LocalApplicationData')
$appData = [Environment]::GetFolderPath('ApplicationData')
$installDir = Join-Path $localAppData 'Programs\Namzu'
$launcherExe = Join-Path $installDir 'Namzu.exe'
$pointerFile = Join-Path $installDir 'current.json'
$userData = Join-Path $appData 'Namzu'
$appLog = Join-Path $userData 'logs\desktop.ndjson'
$installerLog = Join-Path $localAppData 'namzu-updater\installer.log'
$namzuHome = Join-Path $Work 'namzu-home'
$project = Join-Path $Work 'project'
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'

function Version-Of([string]$Path) {
	if ((Split-Path -Leaf $Path) -match '(\d+\.\d+\.\d+)') { return $Matches[1] }
	return ''
}
$newVersion = Version-Of $NewInstaller
$oldVersion = if ($OldInstaller) { Version-Of $OldInstaller } else { '' }
$nextVersion = ''
$nextArchive = ''
if ($NextDir) {
	$feedFile = Join-Path $NextDir 'latest.json'
	if (Test-Path -LiteralPath $feedFile) {
		$nextFeed = Get-Content -Raw -LiteralPath $feedFile | ConvertFrom-Json
		$nextVersion = [string]$nextFeed.version
		$nextArchive = [string]$nextFeed.archive.name
	}
}

# ---- small helpers ------------------------------------------------------------------------------
function Wait-Until([scriptblock]$Condition, [int]$Seconds, [int]$PollMs = 300) {
	$until = [DateTime]::UtcNow.AddSeconds($Seconds)
	while ([DateTime]::UtcNow -lt $until) {
		if (& $Condition) { return $true }
		Start-Sleep -Milliseconds $PollMs
	}
	return [bool](& $Condition)
}
function Read-Shared([string]$Path) {
	if (-not (Test-Path -LiteralPath $Path)) { return '' }
	$stream = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
	try { return (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Dispose() }
}
function Read-EventNames() {
	$names = @()
	foreach ($raw in ((Read-Shared $appLog) -split "`n")) {
		if ($raw -match '"eventName":"namzu\.desktop\.([a-z_]+)"') { $names += $Matches[1] }
	}
	return @($names)
}
function Count-Event([string]$Name) { @(Read-EventNames | Where-Object { $_ -eq $Name }).Count }
function Wait-Event([string]$Name, [int]$Before, [int]$Seconds) { Wait-Until { (Count-Event $Name) -gt $Before } $Seconds 500 }

function Read-Pointer() {
	if (-not (Test-Path -LiteralPath $pointerFile)) { return $null }
	try { return (Get-Content -Raw -LiteralPath $pointerFile | ConvertFrom-Json) } catch { return $null }
}
function App-Dir([string]$Version) { Join-Path $installDir ('app-' + $Version) }
function App-Exe([string]$Version) { Join-Path (App-Dir $Version) 'Namzu-app.exe' }
function Get-DisplayVersion() {
	$entry = @(Get-ChildItem $uninstallRoot -ErrorAction SilentlyContinue |
		Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).DisplayName -eq 'Namzu' }) | Select-Object -First 1
	if (-not $entry) { return '' }
	return [string](Get-ItemProperty -LiteralPath $entry.PSPath).DisplayVersion
}
# The main process of a version: its program path, no --type=.
# The window's own process: not a helper, not the hidden schedule service, not a node-mode job started beside it.
function Get-Main([string]$Version) {
	@(Get-CimInstance Win32_Process -Filter "Name = 'Namzu-app.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.ExecutablePath -eq (App-Exe $Version) -and $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and $_.CommandLine -notmatch 'schedule' -and $_.CommandLine -notmatch '(^|\s)-e\s' }) | Select-Object -First 1
}
function Get-InstallProcesses() {
	@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installDir + '\', [StringComparison]::OrdinalIgnoreCase) })
}
function Stop-InstallProcesses() {
	foreach ($p in @(Get-InstallProcesses)) {
		$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
		try { & taskkill.exe /PID $p.ProcessId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previous }
	}
	[void](Wait-Until { @(Get-InstallProcesses).Count -eq 0 } 30)
}
function Kill-Main([string]$Version) {
	$main = Get-Main $Version
	if (-not $main) { return }
	$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
	try { & taskkill.exe /PID $main.ProcessId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previous }
	[void](Wait-Until { -not (Get-Main $Version) } 30)
}

# Anything of an installer that shows up while the app updates itself fails the scenario.
$installerSeen = New-Object System.Collections.ArrayList
function Watch-Installers() {
	foreach ($p in @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
		if ($p.Name -like 'Namzu-Setup*' -or $p.Name -like 'Uninstall Namzu*') { [void]$installerSeen.Add($p.Name) }
	}
}
function Wait-Watching([scriptblock]$Condition, [int]$Seconds) {
	$until = [DateTime]::UtcNow.AddSeconds($Seconds)
	while ([DateTime]::UtcNow -lt $until) {
		Watch-Installers
		if (& $Condition) { return $true }
		Start-Sleep -Milliseconds 300
	}
	return [bool](& $Condition)
}
function Check-NoInstaller([string]$When) {
	Check ($installerSeen.Count -eq 0) ('an installer process appeared ' + $When + ': ' + (($installerSeen | Select-Object -Unique) -join ', '))
}

# The seeded data: a conversation and a state file, byte-identical after every update.
$seeded = @()
function Seed-Data() {
	$session = Join-Path $namzuHome 'projects\smoke\session-1'
	New-Item -ItemType Directory -Force -Path $session, $project, $userData | Out-Null
	[IO.File]::WriteAllText((Join-Path $session 'messages.jsonl'), ('{"role":"user","text":"update smoke"}' + "`n"), (New-Object Text.UTF8Encoding($false)))
	# terminal-tabs.json is written by the app itself at its first start (its own format), so it is
	# seeded for the app to find but is not one of the files that must stay byte-identical.
	[IO.File]::WriteAllText((Join-Path $userData 'terminal-tabs.json'), '[]', (New-Object Text.UTF8Encoding($false)))
	[IO.File]::WriteAllText((Join-Path $userData 'projects.json'), (ConvertTo-Json -InputObject @($project) -Compress), (New-Object Text.UTF8Encoding($false)))
	$script:seeded = @((Join-Path $session 'messages.jsonl'))
}
function Get-DataHashes() {
	$map = @{}
	foreach ($file in $seeded) { $map[$file] = if (Test-Path -LiteralPath $file) { (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash } else { 'missing' } }
	return $map
}
function Check-Data($Before, [string]$When) {
	$after = Get-DataHashes
	foreach ($file in $seeded) { Check ($after[$file] -eq $Before[$file]) ('data changed ' + $When + ': ' + $file) }
}

function Install-With([string]$Installer, [string[]]$InstallerArgs, [string]$What) {
	$proc = Start-Process -FilePath $Installer -ArgumentList $InstallerArgs -PassThru
	if (-not $proc.WaitForExit($InstallTimeoutSec * 1000)) { try { $proc.Kill() } catch { }; throw ($What + ': the installer did not finish') }
	if ($proc.ExitCode -ne 0) { throw ($What + ': the installer exited with ' + $proc.ExitCode) }
}
function Check-Layout([string]$Version, [string]$When) {
	Check (Test-Path -LiteralPath $launcherExe) ('no launcher ' + $When)
	if (Test-Path -LiteralPath $launcherExe) { Check ((Get-Item -LiteralPath $launcherExe).Length -lt 5MB) ('Namzu.exe is not the launcher ' + $When) }
	$pointer = Read-Pointer
	Check ($null -ne $pointer) ('current.json is missing or unreadable ' + $When)
	if ($pointer) { Check ($pointer.current -eq $Version) ('current.json names ' + $pointer.current + ', expected ' + $Version + ' ' + $When) }
	Check (Test-Path -LiteralPath (App-Exe $Version)) ('app-' + $Version + '\Namzu-app.exe is missing ' + $When)
	Check (Test-Path -LiteralPath (Join-Path (App-Dir $Version) '.ready')) ('app-' + $Version + '\.ready is missing ' + $When)
}

# The launcher as a shortcut starts it. The app it starts is found by its program path.
function Start-Launcher([string]$Cwd, [string[]]$LauncherArgs = @()) {
	$env:NAMZU_HOME = $namzuHome
	$env:NAMZU_NETWORK = 'off'
	if ($Scenario -like 'holder-*') { $env:NAMZU_SMOKE_UPDATE_RESTART = $restartFile }
	Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
	if ($LauncherArgs.Count -gt 0) { return Start-Process -FilePath $launcherExe -ArgumentList $LauncherArgs -WorkingDirectory $Cwd -PassThru }
	return Start-Process -FilePath $launcherExe -WorkingDirectory $Cwd -PassThru
}
function Start-And-Wait([string]$Version, [string]$Cwd, [string]$What) {
	$before = Count-Event 'engine_ready'
	$launcher = Start-Launcher $Cwd
	Check (Wait-Until { [bool](Get-Main $Version) } 60) ($What + ': the launcher started no Namzu-app.exe of ' + $Version)
	Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) ($What + ': the app did not log engine_ready')
	return $launcher
}

# A feed on this machine for the update scenarios.
$feedProc = $null
$feedPort = 18766
function Start-Feed([string]$Dir) {
	$python = Get-Command python -ErrorAction SilentlyContinue
	if (-not $python) { $python = Get-Command python3 -ErrorAction SilentlyContinue }
	if (-not $python) { throw 'the update scenarios need python on the machine to serve the feed' }
	$script:feedProc = Start-Process -FilePath $python.Source -ArgumentList @('-m', 'http.server', [string]$feedPort, '--bind', '127.0.0.1', '--directory', $Dir) -PassThru -WindowStyle Hidden -RedirectStandardError (Join-Path $Out 'feed-requests.log') -RedirectStandardOutput (Join-Path $Out 'feed-stdout.log')
	$up = Wait-Until { try { (Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $feedPort + '/latest.json')).StatusCode -eq 200 } catch { $false } } 30
	if (-not $up) { throw 'the local feed did not answer' }
	$env:NAMZU_UPDATE_FEED_URL = 'http://127.0.0.1:' + $feedPort + '/'
	Log ('feed on ' + $env:NAMZU_UPDATE_FEED_URL + ' offers ' + $nextVersion)
}
function Prepare-Feed([string]$Mode) {
	$dir = Join-Path $Work ('feed-' + $Mode)
	if (Test-Path -LiteralPath $dir) { Get-ChildItem -LiteralPath $dir -Force | Remove-Item -Force -Recurse }
	New-Item -ItemType Directory -Force -Path $dir | Out-Null
	Copy-Item -LiteralPath (Join-Path $NextDir $nextArchive) -Destination $dir
	Copy-Item -LiteralPath (Join-Path $NextDir 'latest.json') -Destination $dir
	$zip = Join-Path $dir $nextArchive
	$feedPath = Join-Path $dir 'latest.json'
	if ($Mode -eq 'corrupt') {
		# One byte flipped in the middle: the SHA-512 of the feed no longer matches.
		$bytes = [IO.File]::ReadAllBytes($zip)
		$bytes[[int]($bytes.Length / 2)] = $bytes[[int]($bytes.Length / 2)] -bxor 0xFF
		[IO.File]::WriteAllBytes($zip, $bytes)
	}
	if ($Mode -eq 'tampered') {
		# A file of the package is changed and the feed's hash and size are made to agree with the new
		# archive: the download check passes, the per-file manifest must not.
		Add-Type -AssemblyName System.IO.Compression.FileSystem
		$archive = [IO.Compression.ZipFile]::Open($zip, 'Update')
		try {
			$entry = $archive.Entries | Where-Object { $_.FullName -match '^LICENSE' } | Select-Object -First 1
			if (-not $entry) { $entry = $archive.Entries | Where-Object { $_.Length -gt 0 -and $_.FullName -ne 'manifest.json' -and $_.Length -lt 1MB } | Select-Object -First 1 }
			$name = $entry.FullName
			$entry.Delete()
			$fresh = $archive.CreateEntry($name)
			$writer = New-Object IO.StreamWriter($fresh.Open())
			$writer.Write('tampered')
			$writer.Dispose()
		} finally { $archive.Dispose() }
		$feed = Get-Content -Raw -LiteralPath $feedPath | ConvertFrom-Json
		$feed.archive.size = (Get-Item -LiteralPath $zip).Length
		$stream = [IO.File]::OpenRead($zip)
		try { $feed.archive.sha512 = (-join ([Security.Cryptography.SHA512]::Create().ComputeHash($stream) | ForEach-Object { $_.ToString('x2') })) } finally { $stream.Dispose() }
		[IO.File]::WriteAllText($feedPath, (ConvertTo-Json -InputObject $feed -Depth 5), (New-Object Text.UTF8Encoding($false)))
	}
	return $dir
}

# What "Restart to update" does: the launcher waits for the app, then starts the staged version, and the
# app quits. The gap is the time from the old app's end to the new app's window.
function Restart-To-Update([string]$FromVersion, [string]$ToVersion, [switch]$EndAtStart) {
	$main = Get-Main $FromVersion
	Check ($null -ne $main) ('no running app of ' + $FromVersion + ' to restart')
	if (-not $main) { return }
	$began = [DateTime]::UtcNow
	$before = Count-Event 'engine_ready'
	[void](Start-Launcher $installDir @(('--launcher-wait-pid=' + $main.ProcessId)))
	$process = Get-Process -Id $main.ProcessId -ErrorAction SilentlyContinue
	if ($process) {
		# The app quits itself right after it hands over; the script plays that quit. The launcher waits for
		# the old app at most 10 s, so a window that stays after a close is ended after 3 s.
		[void]$process.CloseMainWindow()
		if (-not $process.WaitForExit(3000)) { Log 'the app did not quit by itself; ending it'; Kill-Main $FromVersion }
	}
	$gone = [DateTime]::UtcNow
	if ($EndAtStart) {
		# The new version is ended the moment its process exists, before it can mark itself good (the app does that
		# once its window and engine are up, about two seconds in). Waiting for engine_ready here would end it after.
		$until = [DateTime]::UtcNow.AddSeconds(60)
		while ([DateTime]::UtcNow -lt $until -and -not (Get-Main $ToVersion)) { Start-Sleep -Milliseconds 50 }
		Check ([bool](Get-Main $ToVersion)) ('the new version ' + $ToVersion + ' did not start')
		$trial = (Read-Pointer).state
		Check ($trial -eq 'trial') ('the new version was already past its trial (state "' + $trial + '") when the smoke could end it')
		Kill-Main $ToVersion
		return
	}
	Check (Wait-Watching { [bool](Get-Main $ToVersion) } 60) ('the new version ' + $ToVersion + ' did not start')
	$started = [DateTime]::UtcNow
	$gap = [int]($started - $gone).TotalSeconds
	Log ('the old app ended after ' + [int]($gone - $began).TotalSeconds + ' s; the new one was running ' + $gap + ' s later')
	Check ($gap -le $SwitchBudgetSec) ('the switch took ' + $gap + ' s, the budget is ' + $SwitchBudgetSec + ' s')
	Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) 'the new version did not log engine_ready'
}


# The app's own "Restart to update": a file the smoke build watches (NAMZU_SMOKE_UPDATE_RESTART) makes it run
# the same hand-over as the button, quiet step included. Restart-To-Update above plays the quit itself, which
# skips the very code the holder scenarios test.
$restartFile = Join-Path $Work 'restart-now'
function Request-Update-Restart() { New-Item -ItemType File -Force -Path $restartFile | Out-Null }
# The app takes the file once it has answered the request (it keeps it while no update is ready yet); a file still
# there after 30 s means the request was not heard, and nothing below would test what it says it tests.
function Request-Update-Restart-Heard() {
	Request-Update-Restart
	if (-not (Wait-Until { -not (Test-Path -LiteralPath $restartFile) } 30)) { throw 'the app did not take the restart request within 30 s (no smoke hook in this build, or no update ready); nothing was tested' }
}
function Get-AppsOf([string]$Version) {
	@(Get-CimInstance Win32_Process -Filter "Name = 'Namzu-app.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -eq (App-Exe $Version) })
}
# Closing a window of a process that may be gone already (a launcher exits right after it starts the app).
function Close-If-Running($Process) {
	if ($null -eq $Process) { return $false }
	try { if ($Process.HasExited) { return $false } } catch { return $false }
	try { [void]$Process.CloseMainWindow() } catch { return $false }
	return $true
}
# The hidden schedule service, the way its Windows task starts it: the launcher with --schedule-daemon.
function Start-Schedule-Service([string]$Version, [string]$ServiceHome = '') {
	$schedHome = if ($ServiceHome) { $ServiceHome } else { Join-Path $Work 'schedhome' }
	New-Item -ItemType Directory -Force -Path $schedHome | Out-Null
	$env:NAMZU_NETWORK = 'off'
	$script:serviceLauncher = Start-Process -FilePath $launcherExe -ArgumentList @('--schedule-daemon', '--home', $schedHome) -WorkingDirectory $Work -PassThru -WindowStyle Hidden
	return (Wait-Until { @(Get-AppsOf $Version | Where-Object { $_.CommandLine -match 'schedule' }).Count -gt 0 } 60)
}
function Read-LauncherEvents() {
	$file = Join-Path $installDir 'logs\launcher.ndjson'
	if (-not (Test-Path -LiteralPath $file)) { return @() }
	@((Read-Shared $file) -split "`n" | Where-Object { $_.Trim() } | ForEach-Object { try { $_ | ConvertFrom-Json } catch { } })
}

# The update an app finds by itself: staged, health-checked, the old app still running.
function Wait-Staged([string]$Version) {
	return (Wait-Watching { Test-Path -LiteralPath (Join-Path (App-Dir $Version) '.ready') } $StageTimeoutSec)
}

# Every flat copy up to the layout sweeps leftovers 60 s after it starts: "namzu-updater --gc" removes
# "<folder>.staging" and cannot tell an unpacking in progress from a cut-short one. A stage run by hand
# beside such a copy waits until that one sweep has come and gone.
$oldApp = $null
function Wait-OldSweep() {
	$old = $script:oldApp
	if ($null -eq $old) { return }
	try {
		if ($old.HasExited) { return }
		$due = $old.StartTime.AddSeconds($SweepDelaySec + $SweepMarginSec)
	} catch { return }
	$left = [int][Math]::Ceiling(($due - [DateTime]::Now).TotalSeconds)
	if ($left -gt 0) {
		Log ('waiting ' + $left + ' s for the old copy''s leftover sweep before staging')
		Start-Sleep -Seconds $left
	}
	[void](Wait-Until { @(Get-CimInstance Win32_Process -Filter "Name = 'namzu-updater.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '--gc' }).Count -eq 0 } 60 500)
}
# Stages the new copy beside the running old one, as the old app does after its download.
function Do-Stage() {
	Wait-OldSweep
	$watch = [Diagnostics.Stopwatch]::StartNew()
	$stage = Start-Process -FilePath $NewInstaller -ArgumentList @('--stage', '/S') -PassThru
	if (-not $stage.WaitForExit(660000)) { try { $stage.Kill() } catch { }; Fail 'the stage run did not finish'; return $null }
	$watch.Stop()
	Log ('stage exited with ' + $stage.ExitCode + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s')
	return $stage.ExitCode
}

function Summary([string]$Text) {
	Log $Text
	if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value ('- ' + $Text) }
}

$held = $null
$installed = $false
$skipReason = ''
try {
	if (@(Get-Process -Name 'Namzu', 'Namzu-app' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'a Namzu process is already running on this machine; the smoke needs a clean one' }
	Log ('scenario {0}: new {1}, next {2}, old {3}' -f $Scenario, $newVersion, $nextVersion, $oldVersion)
	$migrate = $Scenario -like 'migrate-*'
	$needsNext = $Scenario -in @('background', 'next-launch', 'shortcut-cwd', 'lingering', 'tampered', 'corrupt', 'rollback-crash', 'holder-service', 'holder-job', 'holder-service-published', 'older-stuck-then-plain-start', 'manual-installer-over')
	if ($Scenario -in @('holder-service-published', 'older-stuck-then-plain-start', 'manual-installer-over') -and -not $OldInstaller) { throw 'this scenario needs -OldInstaller' }
	if ($needsNext -and -not $nextVersion) { throw 'this scenario needs -NextDir with latest.json and the next archive' }
	if ($migrate -and -not $OldInstaller) { throw 'this scenario needs -OldInstaller' }

	if ($migrate) {
		# --- the previous release (flat layout), installed and running ---------------------------------
		Install-With (Resolve-Path -LiteralPath $OldInstaller).Path @('/S') 'the old installer'
		$installed = $true
		# The migration is from the FLAT layout. A layout install (Desktop 0.8.51 and later) has a launcher for Namzu.exe
		# and nothing to convert: the installer installs beside its versions and moves nothing aside. The scenario cannot
		# say anything about the migration then, so it says so (exit 3) and the workflow shows a warning; it does not
		# pass, and it does not run its checks against a layout that cannot satisfy them.
		if (Test-Path -LiteralPath $pointerFile) { throw ('SKIP: the old installer ' + $oldVersion + ' is already a layout install (current.json exists), the ' + $Scenario + ' scenario needs a flat one (Desktop 0.8.50 or older); pass it as the old installer') }
		Check ((Get-DisplayVersion) -eq $oldVersion) ('the old installer registered "' + (Get-DisplayVersion) + '", expected ' + $oldVersion)
		Seed-Data
		$env:NAMZU_HOME = $namzuHome; $env:NAMZU_NETWORK = 'off'
		$before = Count-Event 'engine_ready'
		$script:oldApp = Start-Process -FilePath $launcherExe -WorkingDirectory $installDir -PassThru
		$oldApp = $script:oldApp
		Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) 'the old app did not log engine_ready'
		$data = Get-DataHashes
		Log ('the old copy ' + $oldVersion + ' runs from the flat layout (no current.json after its install)')
		# The staged run the old app starts after its download: the new installer as --stage /S.
		$stagedDir = $installDir + '.update-' + $newVersion
		$stageExit = Do-Stage
		if ($Scenario -eq 'migrate-unfinished') {
			# An unfinished staging folder from an earlier run, and no finished staged copy: the installer converts by itself.
			if (Test-Path -LiteralPath $stagedDir) { Remove-Item -LiteralPath $stagedDir -Recurse -Force }
			New-Item -ItemType Directory -Force -Path ($installDir + '.staging') | Out-Null
			Set-Content -LiteralPath (Join-Path ($installDir + '.staging') 'half.bin') -Value 'half'
		} else {
			Check ($stageExit -eq 0) ('the stage run exited with ' + $stageExit)
			Check (Test-Path -LiteralPath (Join-Path $stagedDir 'current.json')) 'the staged copy is not the new layout (no current.json)'
			Check (Test-Path -LiteralPath (Join-Path $stagedDir ('app-' + $newVersion + '\Namzu-app.exe'))) 'the staged copy has no app-<version>\Namzu-app.exe'
			Check (Test-Path -LiteralPath (Join-Path $stagedDir 'resources\updater\namzu-updater.exe')) 'the staged copy carries no resources\updater\namzu-updater.exe for the old swap'
		}
		$swapped = $false
		if ($Scenario -eq 'migrate-swap' -or $Scenario -eq 'migrate-installer') {
			if ($Scenario -eq 'migrate-installer') {
				# A file of the staged copy is held: the helper cannot rename the folder and rolls back.
				$heldFile = Join-Path $stagedDir 'held-by-scanner.bin'
				[IO.File]::WriteAllBytes($heldFile, [byte[]](1, 2, 3))
				$held = [IO.File]::Open($heldFile, 'Open', 'Read', 'None')
			}
			# The old app's hand-over, played by the script: the staged copy's helper, copied to temp, the
			# old app's pid, the old command line. The working folder is the install folder on purpose.
			$helperDir = Join-Path $env:TEMP ('namzu-updater-' + [Guid]::NewGuid().ToString('N'))
			New-Item -ItemType Directory -Force -Path $helperDir | Out-Null
			$helper = Join-Path $helperDir 'namzu-updater.exe'
			Copy-Item -LiteralPath (Join-Path $stagedDir 'resources\updater\namzu-updater.exe') -Destination $helper
			$helperLog = Join-Path $Out 'helper.log'
			$list = @('--install', $installDir, '--staged', $stagedDir, '--version', $newVersion, '--pid', [string]$oldApp.Id, '--log', $helperLog, '--user-data', $userData, '--protocol', '1', '--via', 'staged-helper')
			$stdout = Join-Path $Out 'helper.stdout'
			$helperProc = Start-Process -FilePath $helper -ArgumentList (($list | ForEach-Object { '"' + $_ + '"' }) -join ' ') -WorkingDirectory $installDir -PassThru -RedirectStandardOutput $stdout
			$null = $helperProc.Handle
			Check (Wait-Until { (Read-Shared $stdout) -match 'ready' } 30) 'the helper did not say ready'
			# The old app quits itself right after it hands over; the script plays that quit. The helper never
			# ends the old app's own process (it may be saving), so a main process that stays would hold it
			# until its 30 s bound: the window is closed, and a main process that is still there after 5 s goes.
			[void](Close-If-Running $oldApp)
			if (-not $oldApp.WaitForExit(5000)) { try { Stop-Process -Id $oldApp.Id -Force } catch { }; [void]$oldApp.WaitForExit(10000) }
			if (-not $helperProc.WaitForExit(120000)) { try { $helperProc.Kill() } catch { }; Fail 'the helper did not finish within 120 s' }
			Log ('the helper exited with ' + $helperProc.ExitCode)
			if ($Scenario -eq 'migrate-swap') {
				Check ($helperProc.ExitCode -eq 0) 'the swap helper did not update'
				$swapped = $true
			} else {
				Check ($helperProc.ExitCode -ne 0) 'the helper updated although a file of the staged copy was held'
				if ($held) { $held.Dispose(); $held = $null }
				Check (Wait-Until { [bool](Get-Process -Name 'Namzu' -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $launcherExe) } 30) 'the old app is not back'
			}
		}
		if (-not $swapped) {
			# The installer as the old app falls back to it: --updated /S --force-run.
			Stop-InstallProcesses
			Install-With $NewInstaller @('--updated', '/S', '--force-run') 'the converting installer'
		}
		# --- after the conversion ---------------------------------------------------------------------
		Check-Layout $newVersion 'after the migration'
		$pointer = Read-Pointer
		if ($pointer) { Check ($pointer.previous -eq $oldVersion) ('previous is "' + $pointer.previous + '", expected ' + $oldVersion) }
		Check (Test-Path -LiteralPath (App-Exe $oldVersion)) ('the old version is not kept as app-' + $oldVersion + '\Namzu-app.exe')
		Check ((Get-DisplayVersion) -eq $newVersion) ('the uninstall entry says "' + (Get-DisplayVersion) + '", expected ' + $newVersion)
		Check (-not (Test-Path -LiteralPath ($installDir + '.old'))) ($installDir + '.old is still there')
		Check (-not (Test-Path -LiteralPath ($installDir + '.update-' + $newVersion))) 'the staged folder is still there'
		Check (Wait-Until { [bool](Get-Main $newVersion) } 60) 'the new version is not running after the migration'
		[void](Wait-Event 'engine_ready' 0 $ReadyTimeoutSec)
		Check-Data $data 'by the migration'
		Check-NoInstaller 'during the migration'
		# The old version is the way back: the pointer is turned round by hand and the launcher must start it.
		Kill-Main $newVersion
		# A rollback records the version it gave up on (the launcher would start the newer one again otherwise).
		$back = @{ current = $oldVersion; previous = $newVersion; state = 'ok'; failed = @(@{ version = $newVersion; reason = 'smoke'; at = 0 }); failures = 1 } | ConvertTo-Json -Depth 5
		[IO.File]::WriteAllText($pointerFile, $back, (New-Object Text.UTF8Encoding($false)))
		[void](Start-Launcher $installDir)
		Check (Wait-Until { [bool](Get-Main $oldVersion) } 60) ('the previous version ' + $oldVersion + ' does not start from the layout')
		Stop-InstallProcesses
		Summary ('{0}: {1} -> {2} through the layout, previous kept' -f $Scenario, $oldVersion, $newVersion)
	}
	elseif ($Scenario -eq 'manual-installer-over-stuck') {
		# The one-time path: quit Namzu from the tray, run the newest installer from the downloads page.
		Install-With (Resolve-Path -LiteralPath $OldInstaller).Path @('/S') 'the published installer'
		$installed = $true
		Check (Test-Path -LiteralPath $pointerFile) 'the published release is not a versioned install (no current.json); this scenario needs one'
		Seed-Data
		[void](Start-And-Wait $oldVersion $Work 'the published version')
		$mainId = (Get-Main $oldVersion).ProcessId
		Check (Start-Schedule-Service $oldVersion $namzuHome) 'the schedule service did not start from the published version'
		$oldServiceIds = @(Get-AppsOf $oldVersion | Where-Object { $_.ProcessId -ne $mainId } | ForEach-Object { $_.ProcessId })
		# Quit from the tray: the window and its engine go, the background service stays. That is the stuck state.
		$process = Get-Process -Id $mainId -ErrorAction SilentlyContinue
		if ($process) { [void]$process.CloseMainWindow(); if (-not $process.WaitForExit(15000)) { Kill-Main $oldVersion } }
		Check (Wait-Until { -not (Get-Main $oldVersion) } 30) 'the published app did not quit'
		Check (@($oldServiceIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count -gt 0) 'the service did not outlive the quit, so the install is not stuck'
		$data = Get-DataHashes
		# By hand: the new installer, with the app quit and the service still running.
		if ([Version]$oldVersion -gt [Version]$newVersion) { Log ('note: ' + $oldVersion + ' is newer than the installer under test ' + $newVersion + ', so this run is a downgrade by hand; pass an older -OldInstaller to test an upgrade') }
		Install-With $NewInstaller @('/S') 'the new installer, by hand'
		Check-Layout $newVersion 'after the manual install'
		Check ((Get-DisplayVersion) -eq $newVersion) ('the uninstall entry says "' + (Get-DisplayVersion) + '", expected ' + $newVersion)
		[void](Start-And-Wait $newVersion $Work 'the new version')
		Check (@(Get-AppsOf $oldVersion).Count -eq 0) 'an app of the old version is still running'
		Check (@($oldServiceIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count -eq 0) 'the old schedule service is still running'
		# The service is back on the new version: what the user's Windows task does (it starts the launcher with
		# --schedule-daemon, once at logon and then every five minutes). This machine has no such task (the app
		# registers none; "schedule service install" does), so the task's own start is played, and the check is that
		# the launcher starts the service of the CURRENT version, not the old one that was ended.
		Check (Start-Schedule-Service $newVersion $namzuHome) 'the launcher did not start the background service on the new version'
		Check (@(Get-AppsOf $oldVersion).Count -eq 0) 'an app of the old version came back with the service'
		$left = @(Get-InstallProcesses | Where-Object { $_.ExecutablePath -like ((App-Dir $oldVersion) + '\*') })
		Check ($left.Count -eq 0) ('processes of the old version are left: ' + (($left | ForEach-Object { $_.ProcessId }) -join ', '))
		Check-Data $data 'by the manual install'
		Summary ('manual-installer-over-stuck: ' + $oldVersion + ' with a stuck service -> ' + $newVersion + ' by the installer, service back, nothing left behind')
		Stop-InstallProcesses
	}
	elseif ($Scenario -eq 'manual-installer-over') {
		if ([Version]$oldVersion -ge [Version]$newVersion) { throw ('SKIP: ' + $oldVersion + ' is not older than the installer under test ' + $newVersion + ', so there is no previous version to keep') }
		Install-With (Resolve-Path -LiteralPath $OldInstaller).Path @('/S') 'the published installer'
		$installed = $true
		Check (Test-Path -LiteralPath $pointerFile) 'the published release is not a versioned install (no current.json); this scenario needs one'
		Seed-Data
		[void](Start-And-Wait $oldVersion $Work 'the published version')
		$data = Get-DataHashes
		# By hand, with the app open: the installer ends it and installs beside it.
		Install-With $NewInstaller @('/S') 'the new installer, by hand, with the app open'
		Check-Layout $newVersion 'after the manual install'
		Check ((Get-DisplayVersion) -eq $newVersion) ('the uninstall entry says "' + (Get-DisplayVersion) + '", expected ' + $newVersion)
		$pointer = Read-Pointer
		Check ($pointer.previous -eq $oldVersion) ('previous is "' + $pointer.previous + '", expected ' + $oldVersion)
		Check (Test-Path -LiteralPath (App-Exe $oldVersion)) 'the version that ran was removed by the installer'
		Check (@(Get-AppsOf $oldVersion).Count -eq 0) 'an app of the old version is still running'
		Check (@(Get-ChildItem -LiteralPath (Split-Path -Parent $installDir) -Directory -Filter ((Split-Path -Leaf $installDir) + '.*')).Count -eq 0) 'the install left a folder beside the install folder'
		Check-Data $data 'by the manual install'
		# The app's own update from there leaves two versions, as it always does.
		Start-Feed (Prepare-Feed 'good')
		[void](Start-And-Wait $newVersion $Work 'the version installed by hand')
		Check (Wait-Until { (Read-Pointer).state -eq 'ok' } 120) 'the version installed by hand was not marked good'
		Check (Wait-Staged $nextVersion) ('the next version ' + $nextVersion + ' was not staged within ' + $StageTimeoutSec + ' s')
		Restart-To-Update $newVersion $nextVersion
		Check-Layout $nextVersion 'after the update'
		Check ((Read-Pointer).previous -eq $newVersion) ('previous is "' + (Read-Pointer).previous + '", expected ' + $newVersion)
		Check (Wait-Until { (Read-Pointer).state -eq 'ok' } 120) 'the next version was not marked good'
		Stop-InstallProcesses
		[void](Start-And-Wait $nextVersion $Work 'the start after the update')
		Check (Wait-Until { -not (Test-Path -LiteralPath (App-Dir $oldVersion)) } 90) ('app-' + $oldVersion + ' was not removed after a good start')
		Check (Test-Path -LiteralPath (App-Exe $newVersion)) 'the previous version was removed'
		Check-Data $data 'by the update'
		Summary ('manual-installer-over: ' + $oldVersion + ' -> ' + $newVersion + ' by the installer, kept; -> ' + $nextVersion + ' by the app, two versions left')
		Stop-InstallProcesses
	}
	elseif ($Scenario -eq 'holder-service-published') {
		# The newest published release with the schedule service running: does its launcher switch?
		Install-With (Resolve-Path -LiteralPath $OldInstaller).Path @('/S') 'the published installer'
		$installed = $true
		# A project to restore: without one the app never reports engine_ready.
		Seed-Data
		Start-Feed (Prepare-Feed 'good')
		[void](Start-And-Wait $oldVersion $Work 'the published version')
		$mainId = (Get-Main $oldVersion).ProcessId
		Check (Start-Schedule-Service $oldVersion) 'the schedule service did not start from the published version'
		$serviceIds = @(Get-AppsOf $oldVersion | Where-Object { $_.ProcessId -ne $mainId -and $_.CommandLine -match 'schedule' } | ForEach-Object { $_.ProcessId })
		Check (Wait-Staged $nextVersion) ('the next version ' + $nextVersion + ' was not staged')
		# A service that died at once (the launcher logs its exit code) makes the case below a plain switch.
		Start-Sleep -Seconds 5
		Check (@($serviceIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count -gt 0) ('the schedule service ended before the switch was asked for; launcher events: ' + ((Read-LauncherEvents | Where-Object { $_.event -match 'daemon' } | ForEach-Object { $_.event + ' ' + $_.code }) -join '; '))
		[void](Start-Launcher $installDir @(('--launcher-wait-pid=' + $mainId)))
		$process = Get-Process -Id $mainId -ErrorAction SilentlyContinue
		if ($process) { [void]$process.CloseMainWindow(); if (-not $process.WaitForExit(3000)) { Kill-Main $oldVersion } }
		# The service has to be alive when the switch is asked for, or the scenario says nothing about a service.
		Start-Sleep -Seconds 20
		Log ('schedule service pids ' + ($serviceIds -join ', ') + ' alive at the switch: ' + (@($serviceIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }) -join ', '))
		$idle = @(Read-LauncherEvents | Where-Object { $_.event -eq 'idle' }) | Select-Object -Last 1
		$switched = (Read-Pointer).current -eq $nextVersion
		if ($switched) { Summary ('holder-service-published: ' + $oldVersion + ' switched to ' + $nextVersion + ' with the service running') }
		else { Summary ('holder-service-published: REFUSED by ' + $oldVersion + ' (idle=' + $idle.idle + '); the installed version stays. This is the failure from the field.') }
		Stop-InstallProcesses
	}
	elseif ($Scenario -eq 'older-stuck-then-plain-start') {
		# The field case: an older published version that cannot end its own background service stages the
		# next version, asks for the switch, and the launcher refuses it again and again. The way out that
		# needs no installer: end every Namzu process of the install, then start Namzu the plain way (no
		# waiting for a process). The launcher then finds the staged version whole and no app running, so it
		# switches by itself.
		Install-With (Resolve-Path -LiteralPath $OldInstaller).Path @('/S') 'the published installer'
		$installed = $true
		Seed-Data
		Start-Feed (Prepare-Feed 'good')
		[void](Start-And-Wait $oldVersion $Work 'the published version')
		$mainId = (Get-Main $oldVersion).ProcessId
		Check (Start-Schedule-Service $oldVersion) 'the schedule service did not start from the published version'
		Check (Wait-Staged $nextVersion) ('the next version ' + $nextVersion + ' was not staged')
		[void](Start-Launcher $installDir @(('--launcher-wait-pid=' + $mainId)))
		$process = Get-Process -Id $mainId -ErrorAction SilentlyContinue
		if ($process) { [void]$process.CloseMainWindow(); if (-not $process.WaitForExit(3000)) { Kill-Main $oldVersion } }
		Start-Sleep -Seconds 20
		$data = Get-DataHashes
		# Whatever the first switch did, the service must still be there for the next step to mean anything.
		Log ('pointer after the refused switch: ' + (Read-Pointer).current)
		Stop-InstallProcesses
		Check (Wait-Until { @(Get-InstallProcesses).Count -eq 0 } 30) 'processes of the install are still running after they were ended'
		[void](Start-Launcher $installDir @())
		Check (Wait-Until { (Read-Pointer).current -eq $nextVersion } 60) ('a plain start with nothing running did not switch to ' + $nextVersion + ' (pointer: ' + (Read-Pointer).current + ')')
		Check-Data $data 'by the plain start'
		Summary ('older-stuck-then-plain-start: ' + $oldVersion + ' stuck -> every process ended -> plain start -> ' + $nextVersion)
		Stop-InstallProcesses
	}
	else {
		Install-With $NewInstaller @('/S') 'the installer'
		$installed = $true
		Check-Layout $newVersion 'after the install'
		Check ((Get-DisplayVersion) -eq $newVersion) ('the uninstall entry says "' + (Get-DisplayVersion) + '", expected ' + $newVersion)
		$lnk = Join-Path $appData 'Microsoft\Windows\Start Menu\Programs\Namzu.lnk'
		if (Test-Path -LiteralPath $lnk) {
			$shell = New-Object -ComObject WScript.Shell
			Check ($shell.CreateShortcut($lnk).TargetPath -eq $launcherExe) 'the Start menu shortcut does not name the launcher'
		}
		Seed-Data
		$data = Get-DataHashes

		if ($Scenario -eq 'fresh') {
			[void](Start-And-Wait $newVersion $installDir 'the fresh install')
			Check (Wait-Until { (Read-Pointer).state -eq 'ok' } 5) 'a fresh install is not in state ok'
			Stop-InstallProcesses
			Summary 'fresh: the launcher starts the app; shortcut and uninstall entry name the launcher'
		}
		elseif ($Scenario -eq 'uninstall') {
			[void](Start-And-Wait $newVersion $installDir 'before the uninstall')
			Stop-InstallProcesses
			$un = Start-Process -FilePath (Join-Path $installDir 'Uninstall Namzu.exe') -ArgumentList ('/S _?=' + $installDir) -PassThru
			Check ($un.WaitForExit(300000)) 'the uninstaller did not finish'
			Check (-not (Test-Path -LiteralPath $launcherExe)) 'Namzu.exe is still there after the uninstall'
			Check (@(Get-ChildItem -LiteralPath $installDir -Filter 'app-*' -Directory -ErrorAction SilentlyContinue).Count -eq 0) 'an app folder is still there after the uninstall'
			Check ((Get-DisplayVersion) -eq '') 'the uninstall entry is still there'
			Check-Data $data 'by the uninstall'
			Summary 'uninstall: no launcher, no app folder, no entry; data intact'
		}
		elseif ($Scenario -eq 'cleanup') {
			# Leftovers of every kind, then a good start: they go, current stays.
			foreach ($leftover in @('app-0.0.1', 'staging\junk', 'failed\junk')) {
				New-Item -ItemType Directory -Force -Path (Join-Path $installDir $leftover) | Out-Null
				Set-Content -LiteralPath (Join-Path $installDir ($leftover + '\x.txt')) -Value 'x'
			}
			$legacy = $installDir + '.old-0.0.1'
			New-Item -ItemType Directory -Force -Path $legacy | Out-Null
			[void](Start-And-Wait $newVersion $installDir 'the cleanup start')
			$gone = Wait-Until { -not (Test-Path -LiteralPath (Join-Path $installDir 'app-0.0.1')) -and -not (Test-Path -LiteralPath (Join-Path $installDir 'failed\junk')) -and -not (Test-Path -LiteralPath $legacy) } 90
			Check $gone 'old versions and legacy leftovers were not removed after a good start'
			Check (Test-Path -LiteralPath (App-Exe $newVersion)) 'the current version was removed'
			Stop-InstallProcesses
			Summary 'cleanup: leftovers removed after a good start, current kept'
		}
		else {
			# --- the app updates itself from a local feed ---------------------------------------------
			$mode = if ($Scenario -eq 'tampered') { 'tampered' } elseif ($Scenario -eq 'corrupt') { 'corrupt' } else { 'good' }
			Start-Feed (Prepare-Feed $mode)
			$cwd = if ($Scenario -eq 'shortcut-cwd') { $installDir } else { $Work }
			[void](Start-And-Wait $newVersion $cwd 'the running version')
			$main = Get-Main $newVersion
			$mainId = $main.ProcessId
			if ($Scenario -eq 'lingering') {
				$heldFile = Join-Path (App-Dir $newVersion) 'resources\held-by-scanner.bin'
				[IO.File]::WriteAllBytes($heldFile, [byte[]](1, 2, 3))
				$held = [IO.File]::Open($heldFile, 'Open', 'Read', 'None')
			}
			if ($Scenario -eq 'tampered' -or $Scenario -eq 'corrupt') {
				# Refused: the check runs 30 s after the start, so there is time for a download and an unpack.
				$failedBefore = Count-Event 'update_failed'
				Check (Wait-Event 'update_failed' $failedBefore 300) 'the app did not report the refused update'
				Start-Sleep -Seconds 5
				Check (-not (Test-Path -LiteralPath (App-Dir $nextVersion))) ('app-' + $nextVersion + ' exists although the package was refused')
				Check ($null -ne (Get-Process -Id $mainId -ErrorAction SilentlyContinue)) 'the running app ended'
				Check ((Read-Pointer).current -eq $newVersion) 'current.json changed'
				Check-NoInstaller ('while a ' + $mode + ' package was refused')
				Summary ($Scenario + ': the package was refused, the running version stayed')
			} else {
				Check (Wait-Staged $nextVersion) ('the next version ' + $nextVersion + ' was not staged within ' + $StageTimeoutSec + ' s')
				Check ($null -ne (Get-Process -Id $mainId -ErrorAction SilentlyContinue)) 'the running app ended while the update was staged'
				Check ((Read-Pointer).current -eq $newVersion) 'current.json changed while the update was only staged'
				Check (Test-Path -LiteralPath (App-Exe $newVersion)) 'the running version was touched'
				Check-NoInstaller 'while the update was staged'
				Check-Data $data 'while the update was staged'
				if ($Scenario -eq 'next-launch' -or $Scenario -eq 'shortcut-cwd') {
					# No click: the app quits, and the next start of the launcher opens the new version.
					$process = Get-Process -Id $mainId -ErrorAction SilentlyContinue
					[void]$process.CloseMainWindow()
					if (-not $process.WaitForExit(60000)) { Kill-Main $newVersion }
					$gone = [DateTime]::UtcNow
					$before = Count-Event 'engine_ready'
					[void](Start-Launcher $cwd)
					Check (Wait-Watching { [bool](Get-Main $nextVersion) } 60) 'the next start did not open the new version'
					$gap = [int]([DateTime]::UtcNow - $gone).TotalSeconds
					Log ('the next start opened the new version after ' + $gap + ' s')
					Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) 'the new version did not log engine_ready'
				} elseif ($Scenario -eq 'holder-service') {
					Check (Start-Schedule-Service $newVersion) 'the schedule service did not start'
					$serviceIds = @(Get-AppsOf $newVersion | Where-Object { $_.ProcessId -ne $mainId } | ForEach-Object { $_.ProcessId })
					$before = Count-Event 'engine_ready'
					Request-Update-Restart
					# A build without the smoke hook would fail every check below for a reason that is not the one under test.
					if (-not (Wait-Until { -not (Test-Path -LiteralPath $restartFile) } 20)) { throw 'the app did not pick up the restart request (no smoke hook in this build); nothing was tested' }
					Check (Wait-Watching { [bool](Get-Main $nextVersion) } 90) 'the new version did not start with the service running'
					$idleEvent = @(Read-LauncherEvents | Where-Object { $_.event -eq 'idle' }) | Select-Object -Last 1
					Check ($idleEvent -and $idleEvent.idle -eq $true) 'the launcher still saw an app of the old version after the wait (the service was not ended before the switch)'
					Check (@($serviceIds | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count -eq 0) 'the old schedule service is still running'
					Check (@(Get-AppsOf $newVersion).Count -eq 0) 'an app of the old version is still running'
					Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) 'the new version did not log engine_ready'
				} elseif ($Scenario -eq 'holder-job') {
					# Not the app's own: started by this script, from the app executable in node mode.
					$env:ELECTRON_RUN_AS_NODE = '1'
					$job = Start-Process -FilePath (App-Exe $newVersion) -ArgumentList @('-e', 'setTimeout(()=>{},600000)') -PassThru -WindowStyle Hidden
					Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
					# The app has staged the update when this runs (Wait-Staged above); its own event says it knows.
					Check (Wait-Until { (Count-Event 'update_staged') -gt 0 } 30) 'the app did not log update_staged'
					$failedBefore = Count-Event 'update_failed'
					Request-Update-Restart-Heard
					Check (Wait-Event 'update_failed' $failedBefore 120) 'the app did not report the holder'
					Check ($null -ne (Get-Process -Id $job.Id -ErrorAction SilentlyContinue)) 'the app ended a process it did not start'
					Check (-not (Get-Main $nextVersion)) 'the new version started while another process held the install'
					Check ((Read-Pointer).current -eq $newVersion) 'current.json changed although the switch was refused'
					Check (Wait-Until { [bool](Get-Main $newVersion) } 90) 'the old version did not start again after the refusal'
					$attemptFile = Join-Path $userData 'update-attempt.json'
					$attempt = if (Test-Path -LiteralPath $attemptFile) { (Read-Shared $attemptFile) | ConvertFrom-Json } else { $null }
					Check ($attempt -and @($attempt.holders | Where-Object { $_.pid -eq $job.Id }).Count -eq 1) 'the attempt record does not name the holder by its number'
					# Try again, with the holder gone.
					Stop-Process -Id $job.Id -Force -ErrorAction SilentlyContinue
					Check (Wait-Until { [bool](Get-Main $newVersion) } 60) 'the old version is not running before Try again'
					$before = Count-Event 'engine_ready'
					Request-Update-Restart-Heard
					Check (Wait-Watching { [bool](Get-Main $nextVersion) } 90) 'Try again did not switch once the holder was gone'
					Check (Wait-Event 'engine_ready' $before $ReadyTimeoutSec) 'the new version did not log engine_ready'
				} elseif ($Scenario -eq 'rollback-crash') {
					# Ended before it is marked good: Restart-To-Update ends it at its start and checks the trial.
					Restart-To-Update $newVersion $nextVersion -EndAtStart
					$pointer = Read-Pointer
					Check ($pointer.current -eq $nextVersion) 'the pointer did not switch to the new version'
					[void](Start-Launcher $Work)
					Check (Wait-Until { [bool](Get-Main $newVersion) } 90) 'the launcher did not go back to the previous version'
					$pointer = Read-Pointer
					Check ($pointer.current -eq $newVersion) ('current.json is on ' + $pointer.current + ' after the rollback')
					Check (@($pointer.failed | Where-Object { $_.version -eq $nextVersion }).Count -eq 1) 'the failed version is not recorded once'
					# Not tried again: the app's check runs again 30 s after the start and must not stage it.
					Start-Sleep -Seconds 60
					Check (-not (Test-Path -LiteralPath (Join-Path (App-Dir $nextVersion) '.ready'))) 'the failed version was staged again'
				} else {
					Restart-To-Update $newVersion $nextVersion
				}
				if ($Scenario -ne 'rollback-crash') {
					Check-Layout $nextVersion 'after the switch'
					$pointer = Read-Pointer
					Check ($pointer.previous -eq $newVersion) ('previous is "' + $pointer.previous + '", expected ' + $newVersion)
					Check (Wait-Until { (Read-Pointer).state -eq 'ok' } 120) 'the new version was not marked good (state stayed on trial)'
					# The entry is rewritten right after the version is marked good, by the helper.
					[void](Wait-Until { (Get-DisplayVersion) -eq $nextVersion } 30)
					Check ((Get-DisplayVersion) -eq $nextVersion) ('the uninstall entry says "' + (Get-DisplayVersion) + '", expected ' + $nextVersion)
					Check (Test-Path -LiteralPath (App-Exe $newVersion)) 'the old version is not kept as previous'
					Check-Data $data 'by the update'
				}
				Check-NoInstaller 'during the update'
				Summary ('{0}: {1} -> {2} with no installer' -f $Scenario, $newVersion, $nextVersion)
			}
			if ($held) { $held.Dispose(); $held = $null }
			Stop-InstallProcesses
		}
	}
}
catch {
	if ($_.Exception.Message.StartsWith('SKIP: ')) {
		$skipReason = $_.Exception.Message.Substring(6)
		Log ('the scenario cannot run: ' + $skipReason)
	} else {
		Log ('the scenario stopped: ' + $_.Exception.Message)
		[void]$failures.Add('stopped: ' + $_.Exception.Message)
	}
}
finally {
	if ($held) { try { $held.Dispose() } catch { } }
	if ($feedProc -and -not $feedProc.HasExited) { try { $feedProc.Kill() } catch { } }
	try { Stop-InstallProcesses } catch { }
	foreach ($file in @($installerLog, $appLog, (Join-Path $userData 'logs\desktop.ndjson.previous'), $pointerFile, (Join-Path $installDir 'logs\launcher.ndjson'), (Join-Path $installDir 'logs\update-blocked.json'))) {
		if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination (Join-Path $Out (Split-Path -Leaf $file)) -Force -ErrorAction SilentlyContinue }
	}
	$result = @{ scenario = $Scenario; failures = @($failures); ok = ($failures.Count -eq 0 -and -not $skipReason); skipped = [bool]$skipReason; skipReason = $skipReason }
	[IO.File]::WriteAllText((Join-Path $Out 'result.json'), (ConvertTo-Json -InputObject $result -Depth 4), (New-Object Text.UTF8Encoding($false)))
}
if ($failures.Count -gt 0) {
	Log ('FAILED: ' + ($failures -join ' | '))
	exit 1
}
if ($skipReason) {
	# Neither a pass nor a failure: nothing was tested. The workflow turns this into a warning.
	Log ('SKIPPED: ' + $skipReason)
	exit 3
}
Log 'ok'
exit 0
