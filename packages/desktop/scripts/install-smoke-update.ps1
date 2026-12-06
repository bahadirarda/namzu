# An update over a running copy, the way the updater does it, and what happens when it goes wrong.
# The installer of the previous release is installed and started; then the new installer runs with
# the same flags electron-updater gives it (--updated /S --force-run). The update must never leave
# the person without a working Namzu and must never touch their data.
#
#   success  the update finishes: the new copy starts, no "<folder>.old" is left, the data is
#            byte-identical, a helper that ran from the old folder is gone.
#   locked   a file of the old copy is held open for the whole update: the installer must stop with
#            a non-zero exit code and a plain line in installer.log, the old copy must be whole and
#            running again, nothing may change; once the lock is released the same installer succeeds.
#   killed   the installer is killed after it moved the old folder aside: "<folder>.old" must hold the
#            whole old copy and the data must be intact; running the installer again must recover.
#
# The scenarios below run the same way but with the new copy staged first, which is what the app
# does in the background after the download (the new installer as "--stage /S" while the old copy
# keeps running):
#
#   stage-restart   stage while the old copy runs: exit 0 within the cap, "<folder>.update-<version>"
#                   exists, the install folder is unchanged (names, sizes, times), the old app still
#                   runs, the registry still names the old version. Then Restart now as the app does
#                   it (--updated --force-run, not silent): the new copy is in place, starts, no
#                   ".update-*" or ".old" is left, the data is identical. Elapsed times of the stage,
#                   the staged swap and (in "success") the full install are written to smoke.log.
#   later-quit      stage, quit the old app, then the install on quit as the library runs it
#                   (--updated /S, no --force-run): the new version is installed and nothing runs
#                   afterwards; the next start opens the new version.
#   swap-locked     staged, then a file of the old copy is held during the swap: non-zero exit, plain
#                   line in installer.log, the old copy whole and started again, the staged folder
#                   still there; once released the swap succeeds.
#   swap-missing    staged, then a required file is removed from the staged folder: the installer
#                   falls back to unpacking and still ends on the new version.
#   swap-killed     staged, the installer is killed after it moved the old folder aside: the next run
#                   recovers and ends on a whole new copy.
#   stage-failure   the staging target cannot be created: the stage run exits non-zero, nothing of
#                   the old copy changed and it keeps running; Restart then succeeds through the full
#                   install.
#
# The scenarios below run the swap helper, namzu-updater.exe, the way the new app runs it after the
# download: the new installer stages its copy ("--stage /S"), the helper is taken from the staged
# copy's own resources\updater folder (so packing it is part of what is proved), copied to the temp
# folder and started with the old app's process id. The old release has no hand-over code, so the
# script plays the part of the app that quits; everything after that is the helper's own work.
#
#   helper-update   the old app is stopped, a straggler under the install folder is left running: the
#                   helper waits, ends the straggler after its grace period, swaps by rename, updates
#                   the uninstall entry, starts the new copy, and the log holds a time per step. The
#                   replaced folder is then swept by "--gc". The same installer then runs as the
#                   installer fallback and the two times are written side by side (a ratio on this
#                   machine, never an absolute claim); the helper must finish within 30 s.
#   helper-reopen   while the helper waits, the new app is started again (a copy of the staged
#                   folder, which has the new start-up code): it must show its waiting window, log
#                   update_wait and start nothing else; once the update ends exactly one app is left.
#   helper-killed   the helper is killed between its two renames (a held file in the staged folder
#                   keeps it there): the next start's recovery ("--recover") puts the old copy back, the
#                   update lock is gone with the dead helper, and the one line is left for the app.
#   helper-locked   a file in the staged folder is held for the whole swap: the helper rolls back, the
#                   old copy is whole and started again, the line says the previous version was restored,
#                   and the update lock is released.
#   helper-changed  the staged copy carries a helper that reports a newer protocol (built with the
#                   protocol-next feature) than the installed release knows; the staged helper is chosen
#                   (a newer helper accepts the older protocol), the update succeeds through it, its log
#                   names protocol=1 via=staged-helper, and no staged folder is left.
#   helper-broken   the staged helper fails --selftest: the order falls past it to the installed copy's helper
#                   (checked, then broken too), and with neither answering to the installer, which updates;
#                   no lock is left behind.
#   helper-missing  the staged copy carries the helper (its self test answers) and then loses it: the
#                   installer fallback still updates, which is what the app does without a helper.
#
# The scenario below is the app's own update path, with nothing played by the script:
#
#   auto-stage      the NEW copy is installed and started, and its update feed (NAMZU_UPDATE_FEED_URL) is a
#                   local server on 127.0.0.1 that offers a higher version of the same installer (a copy of
#                   it under a higher name, with its sha512 in latest.yml). The app checks 30 s after it
#                   starts, downloads and stages on its own. The same app process must still be running 60 s
#                   after the staging finished (every pid and parent pid is sampled every 0.5 s into
#                   auto-stage-processes.log), "<folder>.update-*" must exist, the app must have logged
#                   update_staged, and the installer must have run in stage mode only (installer.log).
#                   The other scenarios keep the dead feed.
#
# Run it only in a throwaway Windows user or Sandbox, never on a person's own desktop: it installs,
# starts and kills Namzu and the installer. It never reaches a network on purpose (NAMZU_NETWORK=off
# for what it starts itself; the copy the installer starts with --force-run has the account's own
# environment). Everything it saw is written to -Out: smoke.log, result.json, installer.log, the
# app's logs.
#
# The file is ASCII on purpose: Windows PowerShell 5.1 reads a file without a byte order mark in the
# system code page.
[CmdletBinding()]
param(
	[Parameter(Mandatory = $true)][string]$OldInstaller,
	[Parameter(Mandatory = $true)][string]$NewInstaller,
	[Parameter(Mandatory = $true)][string]$Out,
	[ValidateSet('success', 'locked', 'killed', 'stage-restart', 'later-quit', 'swap-locked', 'swap-missing', 'swap-killed', 'stage-failure', 'helper-update', 'helper-reopen', 'helper-killed', 'helper-locked', 'helper-missing', 'helper-changed', 'helper-broken', 'auto-stage')][string]$Scenario = 'success',
	[string]$Work = '',
	# A helper built with the next protocol number (cargo feature protocol-next), for helper-changed.
	[string]$NextHelper = '',
	[int]$InstallTimeoutSec = 600,
	[int]$UpdateTimeoutSec = 300,
	[int]$ReadyTimeoutSec = 240,
	# update-gc.ts sweepDelayMs of the copies the update starts from, and room for the sweep to finish.
	[int]$SweepDelaySec = 60,
	[int]$SweepMarginSec = 10
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
# Every app this script starts, and every app the helper starts from it, inherits this: the update check
# the app runs 30 s after it starts would otherwise reach the real release feed on the internet, and what
# it finds there is not what this smoke is about. A dead loopback address makes that check fail quietly.
$env:NAMZU_UPDATE_FEED_URL = 'http://127.0.0.1:9/'
$LogFile = Join-Path $Out 'smoke.log'
$OldInstaller = (Resolve-Path -LiteralPath $OldInstaller).Path
$NewInstaller = (Resolve-Path -LiteralPath $NewInstaller).Path
if (-not $Work) { $Work = Join-Path $env:TEMP 'namzu-update-smoke' }
$failures = New-Object System.Collections.ArrayList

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
$oldDir = $installDir + '.old'
$stagingDir = $installDir + '.staging'
$exe = Join-Path $installDir 'Namzu.exe'
$userData = Join-Path $appData 'Namzu'
$updaterDir = Join-Path $localAppData 'namzu-updater'
$installerLog = Join-Path $updaterDir 'installer.log'
$appLog = Join-Path $userData 'logs\desktop.ndjson'
$namzuHome = Join-Path $Work 'namzu-home'
$project = Join-Path $Work 'project'
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'

function Version-Of([string]$Installer) {
	if ((Split-Path -Leaf $Installer) -match '(\d+\.\d+\.\d+)') { return $Matches[1] }
	return ''
}
$oldVersion = Version-Of $OldInstaller
$newVersion = Version-Of $NewInstaller

function Get-DisplayVersion() {
	$entry = @(Get-ChildItem $uninstallRoot -ErrorAction SilentlyContinue |
		Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).DisplayName -eq 'Namzu' }) | Select-Object -First 1
	if (-not $entry) { return '' }
	return [string](Get-ItemProperty -LiteralPath $entry.PSPath).DisplayVersion
}
function Get-ExeVersion() {
	if (-not (Test-Path -LiteralPath $exe)) { return '' }
	return [string](Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
}

# Every process that runs from the install folder (the app, its engine, a helper), by executable path.
function Get-InstallProcesses() {
	@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installDir + '\', [StringComparison]::OrdinalIgnoreCase) })
}
# Every process this script ends on purpose, with its pid, so that an app that vanishes for another
# reason can be told apart from one this script ended.
function Trace-Kill([string]$How, $Id, [string]$Name = '') {
	Add-Content -LiteralPath (Join-Path $Out 'kills.log') -Value ((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff') + ' ' + $How + ' pid=' + $Id + ' ' + $Name)
}
function Stop-InstallProcesses() {
	foreach ($p in @(Get-InstallProcesses)) {
		Trace-Kill 'taskkill /T /F' $p.ProcessId $p.Name
		$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
		try { & taskkill.exe /PID $p.ProcessId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previous }
	}
	$until = [DateTime]::UtcNow.AddSeconds(30)
	while (@(Get-InstallProcesses).Count -gt 0 -and [DateTime]::UtcNow -lt $until) { Start-Sleep -Milliseconds 300 }
}

# What the app has written to its own log so far, as event names.
function Read-EventNames() {
	if (-not (Test-Path -LiteralPath $appLog)) { return @() }
	$stream = [IO.File]::Open($appLog, 'Open', 'Read', 'ReadWrite')
	try { $text = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Dispose() }
	$names = @()
	foreach ($raw in ($text -split "`n")) {
		if ($raw -match '"eventName":"namzu\.desktop\.([a-z_]+)"') { $names += $Matches[1] }
	}
	return @($names)
}
function Count-Event([string]$Name) { @(Read-EventNames | Where-Object { $_ -eq $Name }).Count }

# Waits (bounded, on the log, never a fixed sleep) until an event was logged more often than before.
function Wait-Event([string]$Name, [int]$Before, [int]$Seconds) {
	$until = [DateTime]::UtcNow.AddSeconds($Seconds)
	while ([DateTime]::UtcNow -lt $until) {
		if ((Count-Event $Name) -gt $Before) { return $true }
		Start-Sleep -Milliseconds 500
	}
	return $false
}

# The seeded data: a conversation folder under the Namzu home and a state file under the user data.
$seeded = @()
function Seed-Data() {
	$session = Join-Path $namzuHome 'projects\smoke\session-1'
	New-Item -ItemType Directory -Force -Path $session, $project, $userData | Out-Null
	[IO.File]::WriteAllText((Join-Path $session 'messages.jsonl'), ('{"role":"user","text":"update smoke"}' + "`n"), (New-Object Text.UTF8Encoding($false)))
	[IO.File]::WriteAllText((Join-Path $userData 'terminal-tabs.json'), '[]', (New-Object Text.UTF8Encoding($false)))
	[IO.File]::WriteAllText((Join-Path $userData 'projects.json'), (ConvertTo-Json -InputObject @($project) -Compress), (New-Object Text.UTF8Encoding($false)))
	$script:seeded = @((Join-Path $session 'messages.jsonl'), (Join-Path $userData 'terminal-tabs.json'))
}
function Get-DataHashes() {
	$map = @{}
	foreach ($file in $seeded) {
		$map[$file] = if (Test-Path -LiteralPath $file) { (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash } else { 'missing' }
	}
	return $map
}
function Check-Data($Before, [string]$When) {
	$after = Get-DataHashes
	foreach ($file in $seeded) { Check ($after[$file] -eq $Before[$file]) ('data changed ' + $When + ': ' + $file) }
}

# The installer, started the way electron-updater starts it.
function Start-Update() {
	return Start-Process -FilePath $NewInstaller -ArgumentList @('--updated', '/S', '--force-run') -PassThru
}
# The staging run the app starts after a download: the new installer as --stage /S.
function Start-Stage() {
	return Start-Process -FilePath $NewInstaller -ArgumentList @('--stage', '/S') -PassThru
}
# Restart now as the app does it: not silent (the installer shows its window), force-run opens the new copy.
function Start-Restart() {
	return Start-Process -FilePath $NewInstaller -ArgumentList @('--updated', '--force-run') -PassThru
}
# The install on quit as the library runs it: silent, nothing started afterwards.
function Start-QuitInstall() {
	return Start-Process -FilePath $NewInstaller -ArgumentList @('--updated', '/S') -PassThru
}
# A file of the old copy that something else holds open with no sharing (a scanner, an indexer). It is
# not one the app needs to start, so "the old app runs again" is a fair thing to expect while it is held.
function Hold-OldFile() {
	$path = Join-Path $installDir 'resources\held-by-scanner.bin'
	[IO.File]::WriteAllBytes($path, [byte[]](1, 2, 3))
	return [IO.File]::Open($path, 'Open', 'Read', 'None')
}
function Installer-Log-Tail([int]$Lines) {
	if (Test-Path -LiteralPath $installerLog) { return (Get-Content -LiteralPath $installerLog -Tail $Lines | Out-String) }
	return ''
}
function Staged-Dir() { return $installDir + '.update-' + $newVersion }
# Names, sizes and times of everything under the install folder: what "unchanged" means here.
function Get-TreeManifest() {
	$base = $installDir.Length
	return (@(Get-ChildItem -LiteralPath $installDir -Recurse -Force -File -ErrorAction SilentlyContinue |
		Sort-Object FullName | ForEach-Object { '{0}|{1}|{2}' -f $_.FullName.Substring($base), $_.Length, $_.LastWriteTimeUtc.Ticks }) -join "`n")
}
# Every copy up to 0.8.45 sweeps leftovers 60 s after it starts: it runs "namzu-updater --gc", which removes
# "<folder>.staging" and cannot tell an unpacking in progress from a cut-short one (only the app's own stage
# holds the sweep off, and this script stages by hand). The unpacked document runtime made a stage take
# 45-70 s, so a stage that began early in the old copy's life lost its folder mid-unpack ("the staged
# Namzu.exe is missing", exit 2). The stage waits until that one sweep has come and gone.
function Wait-OldSweep() {
	$old = $script:app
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
	$until = [DateTime]::UtcNow.AddSeconds(60)
	while ([DateTime]::UtcNow -lt $until) {
		$gc = @(Get-CimInstance Win32_Process -Filter "Name = 'namzu-updater.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '--gc' })
		if ($gc.Count -eq 0) { break }
		Start-Sleep -Milliseconds 500
	}
}
# Stages and checks the outcome; the elapsed time is the measurement the UI wording rests on.
function Do-Stage() {
	Wait-OldSweep
	$watch = [Diagnostics.Stopwatch]::StartNew()
	$stage = Start-Stage
	$code = Wait-Installer $stage 660
	$watch.Stop()
	Log ('stage exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s')
	return $code
}
function Check-Staged([string]$When) {
	$dir = Staged-Dir
	Check (Test-Path -LiteralPath (Join-Path $dir 'Namzu.exe')) ('the staged copy is missing ' + $When)
	Check (-not (Test-Path -LiteralPath $stagingDir)) ($stagingDir + ' is still there ' + $When)
}
function Wait-Installer($Process, [int]$Seconds) {
	if (-not $Process.WaitForExit($Seconds * 1000)) { try { $Process.Kill() } catch { }; Fail ('the installer did not finish within ' + $Seconds + ' seconds'); return $null }
	return $Process.ExitCode
}

function Start-OldApp() {
	$env:NAMZU_HOME = $namzuHome
	$env:NAMZU_NETWORK = 'off'
	$before = Count-Event 'engine_ready'
	$script:app = Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru
	if (-not (Wait-Event 'engine_ready' $before $ReadyTimeoutSec)) { throw 'the app did not log engine_ready' }
}

# A feed on this machine for the auto-stage scenario: latest.yml names a higher version than the one
# installed, and the file it names is the installer under test (electron-updater checks the sha512 and
# the size, not the version inside the file). No blockmap is served, so the download is a whole one.
function Start-Feed() {
	$python = Get-Command python -ErrorAction SilentlyContinue
	if (-not $python) { $python = Get-Command python3 -ErrorAction SilentlyContinue }
	if (-not $python) { throw 'auto-stage needs python on the machine to serve the feed' }
	$parts = $newVersion.Split('.')
	$script:servedVersion = $parts[0] + '.' + $parts[1] + '.' + ([int]$parts[2] + 100)
	$feedDir = Join-Path $Work 'feed'
	New-Item -ItemType Directory -Force -Path $feedDir | Out-Null
	$name = 'Namzu-Setup-' + $script:servedVersion + '.exe'
	Copy-Item -LiteralPath $NewInstaller -Destination (Join-Path $feedDir $name) -Force
	$file = Get-Item -LiteralPath (Join-Path $feedDir $name)
	$stream = [IO.File]::OpenRead($file.FullName)
	try { $sha = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($stream)) } finally { $stream.Dispose() }
	# Each element is parenthesised: the comma binds tighter than +, so an unparenthesised list collapses to one line.
	$ymlLines = @(
		('version: ' + $script:servedVersion),
		'files:',
		('  - url: ' + $name),
		('    sha512: ' + $sha),
		('    size: ' + $file.Length),
		('path: ' + $name),
		('sha512: ' + $sha),
		"releaseDate: '2026-12-06T00:00:00.000Z'"
	)
	$yml = [string]::Join("`n", $ymlLines)
	[IO.File]::WriteAllText((Join-Path $feedDir 'latest.yml'), $yml + "`n", (New-Object Text.UTF8Encoding($false)))
	$script:feedProc = Start-Process -FilePath $python.Source -ArgumentList @('-m', 'http.server', [string]$feedPort, '--bind', '127.0.0.1', '--directory', $feedDir) -PassThru -WindowStyle Hidden -RedirectStandardError (Join-Path $Out 'feed-requests.log') -RedirectStandardOutput (Join-Path $Out 'feed-stdout.log')
	$until = [DateTime]::UtcNow.AddSeconds(30)
	$up = $false
	while ([DateTime]::UtcNow -lt $until -and -not $up) {
		try { $up = ((Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $feedPort + '/latest.yml')).StatusCode -eq 200) } catch { Start-Sleep -Milliseconds 300 }
	}
	if (-not $up) { throw 'the local feed did not answer' }
	$env:NAMZU_UPDATE_FEED_URL = 'http://127.0.0.1:' + $feedPort + '/'
	# The served file must be real multi-line YAML, or electron-updater answers ERR_UPDATER_INVALID_UPDATE_INFO.
	$served = (Invoke-WebRequest -UseBasicParsing -Uri ('http://127.0.0.1:' + $feedPort + '/latest.yml')).Content
	if ($served -is [byte[]]) { $served = [Text.Encoding]::UTF8.GetString($served) }
	$servedLines = @($served -split "`r?`n" | Where-Object { $_ -ne '' })
	if ($servedLines.Count -lt 7 -or $servedLines[0] -ne ('version: ' + $script:servedVersion) -or $served -notmatch '(?m)^files:\s*$' -or $served -notmatch '(?m)^  - url: \S+' -or $served -notmatch '(?m)^path: \S+' -or $served -notmatch '(?m)^sha512: \S+') {
		throw ('the served latest.yml is not valid update info (' + $servedLines.Count + ' lines): ' + $served)
	}
	Copy-Item -LiteralPath (Join-Path $feedDir 'latest.yml') -Destination (Join-Path $Out 'feed-latest.yml') -Force
	Log ('feed on ' + $env:NAMZU_UPDATE_FEED_URL + ' offers ' + $script:servedVersion + ' (' + $file.Length + ' bytes), installed is ' + $newVersion)
}
# Every Namzu.exe and every installer process, with its parent, one line per sample.
function Sample-Line() {
	$rows = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Namzu.exe' -or $_.Name -like 'Namzu-Setup*' } | ForEach-Object {
		$kind = if ($_.Name -like 'Namzu-Setup*') { 'INSTALLER' } elseif ($_.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main-or-node' }
		[string]$_.ProcessId + '<' + $_.ParentProcessId + ':' + $kind
	})
	return ((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff') + ' count=' + $rows.Count + ' ' + ($rows -join ' '))
}

# A helper that runs from the install folder, which the installer has to end.
function Start-Helper() {
	$helper = Join-Path $installDir 'resources\helper.exe'
	Copy-Item -LiteralPath (Join-Path $env:SystemRoot 'System32\cmd.exe') -Destination $helper -Force
	$script:helperProc = Start-Process -FilePath $helper -ArgumentList '/c', 'ping -n 600 127.0.0.1 > nul' -PassThru -WindowStyle Hidden
}

# What must hold after an update that finished.
function Check-Updated([string]$When) {
	Check (Test-Path -LiteralPath $exe) ('Namzu.exe is missing ' + $When)
	if (Test-Path -LiteralPath $exe) { Check ((Get-Item -LiteralPath $exe).Length -gt 50MB) ('Namzu.exe is too small ' + $When) }
	foreach ($need in @('resources\app.asar', 'resources\app-update.yml', 'Uninstall Namzu.exe')) {
		Check (Test-Path -LiteralPath (Join-Path $installDir $need)) ($need + ' is missing ' + $When)
	}
	Check (-not (Test-Path -LiteralPath $oldDir)) ($oldDir + ' is still there ' + $When)
	Check ((Get-DisplayVersion) -eq $newVersion) ('DisplayVersion is "' + (Get-DisplayVersion) + '", expected ' + $newVersion + ' ' + $When)
	Check ((Get-ExeVersion) -like ($newVersion + '*')) ('Namzu.exe is version "' + (Get-ExeVersion) + '", expected ' + $newVersion + ' ' + $When)
}
# What must hold after an update that stopped before it changed anything.
function Check-Untouched([string]$When) {
	Check (Test-Path -LiteralPath $exe) ('the old Namzu.exe is gone ' + $When)
	Check ((Get-ExeVersion) -like ($oldVersion + '*')) ('Namzu.exe is version "' + (Get-ExeVersion) + '", expected the old ' + $oldVersion + ' ' + $When)
	Check ((Get-DisplayVersion) -eq $oldVersion) ('DisplayVersion is "' + (Get-DisplayVersion) + '", expected the old ' + $oldVersion + ' ' + $When)
	Check (-not (Test-Path -LiteralPath $oldDir)) ($oldDir + ' is there ' + $When)
}


# ---- the swap helper -----------------------------------------------------------------------------
function Read-Shared([string]$Path) {
	if (-not (Test-Path -LiteralPath $Path)) { return '' }
	$stream = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
	try { return (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Dispose() }
}
function Packed-Updater() { return Join-Path (Staged-Dir) 'resources\updater\namzu-updater.exe' }
$updaterExe = ''
$updaterLog = ''
# The helper as the app starts it: a copy in the temp folder, the shared command line, and a wait for
# the "ready" line that says it holds the update lock.
function Start-Updater([int]$AppPid, [string]$Name, [string]$Source = '', [string]$Via = 'staged-helper') {
	$packed = if ($Source) { $Source } else { Packed-Updater }
	Check (Test-Path -LiteralPath $packed) 'the staged copy does not carry resources\updater\namzu-updater.exe'
	$dir = Join-Path $env:TEMP ('namzu-updater-' + [Guid]::NewGuid().ToString('N'))
	New-Item -ItemType Directory -Force -Path $dir | Out-Null
	$script:updaterExe = Join-Path $dir 'namzu-updater.exe'
	Copy-Item -LiteralPath $packed -Destination $script:updaterExe
	$script:updaterLog = Join-Path $Out ($Name + '.log')
	$stdout = Join-Path $Out ($Name + '.stdout')
	$list = @('--install', $installDir, '--staged', (Staged-Dir), '--version', $newVersion, '--pid', [string]$AppPid, '--log', $script:updaterLog, '--user-data', $userData, '--protocol', '1', '--via', $Via)
	$line = ($list | ForEach-Object { '"' + $_ + '"' }) -join ' '
	$proc = Start-Process -FilePath $script:updaterExe -ArgumentList $line -PassThru -RedirectStandardOutput $stdout
	# A process started with redirected output reports no ExitCode once it has ended unless its handle was
	# taken while it ran (run 47589055597 printed "the helper exited with " for a helper that exited 0).
	$null = $proc.Handle
	$until = [DateTime]::UtcNow.AddSeconds(30)
	$ready = $false
	while ([DateTime]::UtcNow -lt $until -and -not $proc.HasExited) {
		if ((Read-Shared $stdout) -match 'ready') { $ready = $true; break }
		Start-Sleep -Milliseconds 100
	}
	Check $ready 'the helper did not say ready'
	return $proc
}
# What a helper says on --selftest, as the app reads it: the protocol it speaks and the range it accepts
# (a first line alone is an older helper that accepts 1 up to itself). $null when it does not answer.
function Get-HelperProtocol([string]$File) {
	if (-not (Test-Path -LiteralPath $File)) { return $null }
	$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
	try { $text = (& $File '--selftest' 2>$null | Out-String) } catch { return $null } finally { $ErrorActionPreference = $previous }
	if ($LASTEXITCODE -ne 0) { return $null }
	$lines = @(($text -split "`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
	if ($lines.Count -lt 1 -or $lines[0] -notmatch '^namzu-updater/(\d+)$') { return $null }
	$current = [int]$Matches[1]; $min = 1; $max = $current
	if ($lines.Count -gt 1) {
		if ($lines[1] -notmatch '^accepts (\d+)-(\d+)$') { return $null }
		$min = [int]$Matches[1]; $max = [int]$Matches[2]
	}
	return @{ current = $current; min = $min; max = $max }
}
# The order the app tries, played by the script (the previous release has no hand-over code): the staged
# copy's helper, then the installed copy's, else the installer. Returns the path and the file to run.
function Choose-Helper() {
	$staged = Packed-Updater
	$installed = Join-Path $installDir 'resources\updater\namzu-updater.exe'
	foreach ($candidate in @(@('staged-helper', $staged), @('installed-helper', $installed))) {
		$said = Get-HelperProtocol $candidate[1]
		if ($said -and 1 -ge $said.min -and 1 -le $said.max) {
			Log ('helper choice: ' + $candidate[0] + ' (it says protocol ' + $said.current + ', accepts ' + $said.min + '-' + $said.max + ')')
			return @{ path = $candidate[0]; file = $candidate[1]; said = $said }
		}
		Log ('helper choice: ' + $candidate[0] + ' passed over (' + $(if ($said) { 'accepts ' + $said.min + '-' + $said.max } else { 'no answer to --selftest, or not there' }) + ')')
	}
	Log 'helper choice: installer'
	return @{ path = 'installer'; file = ''; said = $null }
}
function Wait-Updater($Process, [int]$Seconds) {
	if (-not $Process.WaitForExit($Seconds * 1000)) { try { $Process.Kill() } catch { }; Fail ('the helper did not finish within ' + $Seconds + ' seconds'); return $null }
	return $Process.ExitCode
}
# The update lock the app looks at: held while the helper has the file open with no sharing.
function Lock-Held() {
	$path = Join-Path $localAppData 'Namzu\updating.lock'
	try { $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite'); $stream.Dispose(); return $false } catch { return (Test-Path -LiteralPath $path) }
}
function Log-Ms([string]$Step) {
	$m = [regex]::Match((Read-Shared $script:updaterLog), ('step=' + $Step + ' t=(\d+)ms'))
	if ($m.Success) { return [int]$m.Groups[1].Value }
	return -1
}
function Total-Ms() {
	$m = [regex]::Match((Read-Shared $script:updaterLog), 'done total=(\d+)ms')
	if ($m.Success) { return [int]$m.Groups[1].Value }
	return -1
}
function Check-UpdaterLog([string]$When) {
	foreach ($step in @('wait', 'swap', 'verify', 'launch')) { Check ((Log-Ms $step) -ge 0) ('the helper log has no time for the ' + $step + ' step ' + $When) }
	Check ((Total-Ms) -ge 0) ('the helper log has no total ' + $When)
}
function Note-Path() { return $installDir + '.swap-state.json' }
function Result-Path() { return Join-Path $userData 'update-result.json' }
function Summary([string]$Text) {
	Log $Text
	if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value ('- ' + $Text) }
}
# The app's own processes: the main one has no --type= on its command line and no Namzu.exe as its parent
# (the engine runs from the same program as a node child of the main one and has no --type= either).
function Get-MainApps() {
	$all = @(Get-CimInstance Win32_Process -Filter "Name = 'Namzu.exe'")
	$ids = @($all | ForEach-Object { $_.ProcessId })
	@($all | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and ($ids -notcontains $_.ParentProcessId) })
}

# What was running, and since when, written next to the other evidence: a copy that ends on its own
# and one that is ended from outside look the same in the app's log, and these lines tell them apart.
function Sample-Namzu([string]$Name, [int]$Seconds) {
	$file = Join-Path $Out ($Name + '.log')
	$until = [DateTime]::UtcNow.AddSeconds($Seconds)
	while ([DateTime]::UtcNow -lt $until) {
		# Id, parent and kind (the --type= of a child, or main-or-node) of each process.
		$rows = @(Get-CimInstance Win32_Process -Filter "Name = 'Namzu.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
			$kind = if ($_.CommandLine -match '--type=([\w-]+)') { $Matches[1] } elseif ($_.CommandLine) { 'main-or-node' } else { '?' }
			[string]$_.ProcessId + '<' + $_.ParentProcessId + ':' + $kind
		})
		Add-Content -LiteralPath $file -Value ((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff') + ' count=' + $rows.Count + ' ' + ($rows -join ' '))
		Start-Sleep -Milliseconds 500
	}
}
# What a vanished app may have left: crash reports, the updater's and the lock's folders, the system's events.
function Save-DeathEvidence() {
	try {
		$lines = New-Object System.Collections.ArrayList
		foreach ($dir in @((Join-Path $userData 'Crashpad'), (Join-Path $userData 'Crashpad\reports'), $updaterDir, (Join-Path $localAppData 'Namzu'), $env:TEMP)) {
			if (-not (Test-Path -LiteralPath $dir)) { continue }
			[void]$lines.Add('== ' + $dir)
			Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue | Where-Object { $dir -ne $env:TEMP -or $_.Name -like 'namzu*' } |
				ForEach-Object { [void]$lines.Add($_.LastWriteTimeUtc.ToString('HH:mm:ss') + ' ' + $_.Length + ' ' + $_.Name) }
		}
		Set-Content -LiteralPath (Join-Path $Out 'death-evidence.log') -Value @($lines)
		Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-10) } -ErrorAction SilentlyContinue |
			ForEach-Object { $_.TimeCreated.ToUniversalTime().ToString('HH:mm:ss') + ' ' + $_.ProviderName + ' ' + (($_.Message -split "`n")[0]) } |
			Set-Content -LiteralPath (Join-Path $Out 'application-events.log')
	} catch { }
}
# The system's own account of a process that crashed or was ended, for the minutes just before now.
function Save-CrashEvents([string]$Name) {
	try {
		$found = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-10) } -ErrorAction SilentlyContinue |
			Where-Object { $_.ProviderName -in @('Application Error', 'Windows Error Reporting', '.NET Runtime', 'Application Hang') } |
			ForEach-Object { $_.TimeCreated.ToString('HH:mm:ss') + ' ' + $_.ProviderName + ' ' + (($_.Message -split "`n")[0]) }
		Set-Content -LiteralPath (Join-Path $Out ($Name + '.log')) -Value @($found)
	} catch { }
}

$feedProc = $null
$feedPort = 18765
$app = $null
$helperProc = $null
$held = $null
$installed = $false
try {
	if (@(Get-Process -Name 'Namzu' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'a Namzu process is already running on this machine; the smoke needs a clean one' }
	Log ('scenario {0}: {1} -> {2}' -f $Scenario, $oldVersion, $newVersion)
	if ($oldVersion -eq $newVersion) { throw 'the old and the new installer have the same version' }

	# --- the previous release, installed and running ------------------------------------------------
	# auto-stage starts from the new copy: the feed then offers a higher number than the one installed.
	$firstInstaller = if ($Scenario -eq 'auto-stage') { $NewInstaller } else { $OldInstaller }
	$firstVersion = if ($Scenario -eq 'auto-stage') { $newVersion } else { $oldVersion }
	$setup = Start-Process -FilePath $firstInstaller -ArgumentList '/S' -PassThru
	if (-not $setup.WaitForExit($InstallTimeoutSec * 1000)) { try { $setup.Kill() } catch { }; throw 'the old installer did not finish' }
	if ($setup.ExitCode -ne 0) { throw ('the old installer exited with ' + $setup.ExitCode) }
	$installed = $true
	Check ((Get-DisplayVersion) -eq $firstVersion) ('the old installer registered "' + (Get-DisplayVersion) + '", expected ' + $firstVersion)
	Seed-Data
	if ($Scenario -eq 'auto-stage') { Start-Feed }
	Start-OldApp
	# auto-stage proves the app's own path: nothing of the script's is left running beside it.
	if ($Scenario -ne 'auto-stage') { Start-Helper }
	$data = Get-DataHashes
	Log 'old copy installed and running with a helper under its folder'

	switch ($Scenario) {
		'auto-stage' {
			$samples = Join-Path $Out 'auto-stage-processes.log'
			$appId = $app.Id
			$logBefore = if (Test-Path -LiteralPath $installerLog) { @(Get-Content -LiteralPath $installerLog).Count } else { 0 }
			$stagedBefore = Count-Event 'update_staged'
			$failedBefore = Count-Event 'update_failed'
			$began = [DateTime]::UtcNow
			Log ('the app (pid ' + $appId + ') runs; its own update check comes about 30 s after it started')
			# Wait for the app's own staging, sampling every 0.5 s. The app must stay up the whole time.
			$diedAt = $null
			$deadline = $began.AddSeconds(900)
			$staged = $false
			while ([DateTime]::UtcNow -lt $deadline) {
				Add-Content -LiteralPath $samples -Value (Sample-Line)
				if (-not (Get-Process -Id $appId -ErrorAction SilentlyContinue)) { $diedAt = [DateTime]::UtcNow; break }
				if ((Count-Event 'update_staged') -gt $stagedBefore) { $staged = $true; break }
				Start-Sleep -Milliseconds 500
			}
			if ($diedAt) {
				Fail ('the app (pid ' + $appId + ') ended on its own ' + [int]($diedAt - $began).TotalSeconds + ' s after the smoke began watching, before it finished staging; see auto-stage-processes.log, installer.log and desktop.ndjson')
			} else {
				Check $staged 'the app did not log update_staged within 900 s of its start'
				if ($staged) {
					$stagedAt = [DateTime]::UtcNow
					Log ('update_staged logged ' + [int]($stagedAt - $began).TotalSeconds + ' s into the watch')
					# The same process must stay up for 60 s after staging finished.
					while ([DateTime]::UtcNow -lt $stagedAt.AddSeconds(60)) {
						Add-Content -LiteralPath $samples -Value (Sample-Line)
						if (-not (Get-Process -Id $appId -ErrorAction SilentlyContinue)) {
							Fail ('the app (pid ' + $appId + ') ended ' + [int]([DateTime]::UtcNow - $stagedAt).TotalSeconds + ' s after staging finished'); break
						}
						Start-Sleep -Milliseconds 500
					}
				}
				Check ($null -ne (Get-Process -Id $appId -ErrorAction SilentlyContinue)) 'the app that was started first is not running at the end'
			}
			$staged = @(Get-Item -Path ($installDir + '.update-*') -ErrorAction SilentlyContinue)
			Check ($staged.Count -eq 1) ('expected exactly one "' + $installDir + '.update-*" folder, found ' + $staged.Count)
			if ($staged.Count -ge 1) { Check (Test-Path -LiteralPath (Join-Path $staged[0].FullName 'Namzu.exe')) 'the staged folder holds no Namzu.exe' }
			Check (-not (Test-Path -LiteralPath $stagingDir)) ($stagingDir + ' is still there')
			Check ((Count-Event 'update_failed') -eq $failedBefore) 'the app logged update_failed while it checked, downloaded and staged'
			$newLines = @(Get-Content -LiteralPath $installerLog -ErrorAction SilentlyContinue | Select-Object -Skip $logBefore)
			Log ('installer.log lines written during the watch: ' + ($newLines -join ' | '))
			Check (@($newLines | Where-Object { $_ -match 'run: stage mode' }).Count -ge 1) 'installer.log has no stage run for the update the app downloaded'
			Check (@($newLines | Where-Object { $_ -match 'run: install mode|end leftovers: ending|moved .* to .*\.old' }).Count -eq 0) 'an installer run in install mode started while the app was running'
			Check (@(Get-Process -Name 'Namzu-Setup*' -ErrorAction SilentlyContinue).Count -eq 0) 'an installer process is still running'
			Check ((Get-DisplayVersion) -eq $newVersion) 'the registry changed while the copy was staged'
			Check-Data $data 'after the app staged its update'
			Summary ('auto-stage: served ' + $script:servedVersion + ', staged by the app on its own, the first app process stayed up')
		}
		'success' {
			# The old copy already logged these; only what the new copy adds counts.
			$readyBefore = Count-Event 'engine_ready'
			$shownBefore = Count-Event 'window_shown'
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			$watch.Stop()
			Log ('installer exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s (full install, nothing staged)')
			Check ($code -eq 0) ('the installer exited with ' + $code)
			Check (-not (Get-Process -Id $helperProc.Id -ErrorAction SilentlyContinue)) 'the helper of the old folder is still running'
			Check-Updated 'after the update'
			# --force-run starts the new copy; it must come up on its own.
			$ok = Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec
			Check $ok 'the new copy did not log engine_ready'
			Check ((Count-Event 'window_shown') -gt $shownBefore) 'the new copy did not log window_shown'
		}
		'stage-restart' {
			$treeBefore = Get-TreeManifest
			$versionBefore = Get-DisplayVersion
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			Check ($treeBefore -eq (Get-TreeManifest)) 'the install folder changed while the copy was staged'
			Check ((Get-DisplayVersion) -eq $versionBefore) 'the registry changed while the copy was staged'
			Check ($null -ne (Get-Process -Id $app.Id -ErrorAction SilentlyContinue)) 'the old app stopped while the copy was staged'
			Check ($null -ne (Get-Process -Id $helperProc.Id -ErrorAction SilentlyContinue)) 'the old helper stopped while the copy was staged'
			# Staging again is quick and keeps the one copy.
			Check ((Do-Stage) -eq 0) 'a second stage run did not exit with 0'
			Check-Staged 'after the second stage run'
			$readyBefore = Count-Event 'engine_ready'
			Stop-InstallProcesses
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$restart = Start-Restart
			$code = Wait-Installer $restart $UpdateTimeoutSec
			$watch.Stop()
			Log ('restart exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s (staged swap)')
			Check ($code -eq 0) ('the installer exited with ' + $code)
			Check-Updated 'after the staged restart'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'the staged folder is still there after the swap'
			Check ((Installer-Log-Tail 12) -match 'swapped in the staged copy') 'installer.log does not say the staged copy was renamed into place (the swap fell back to unpacking)'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the new copy did not log engine_ready'
		}
		'later-quit' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			# The app quits; the library then runs the installer silently without starting anything.
			Stop-InstallProcesses
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$quit = Start-QuitInstall
			$code = Wait-Installer $quit $UpdateTimeoutSec
			$watch.Stop()
			Log ('install on quit exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s')
			Check ($code -eq 0) ('the installer exited with ' + $code)
			Check-Updated 'after the install on quit'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'the staged folder is still there after the install on quit'
			Check (@(Get-InstallProcesses).Count -eq 0) 'something runs from the install folder after the install on quit'
			# The next start opens the new version.
			$readyBefore = Count-Event 'engine_ready'
			$env:NAMZU_HOME = $namzuHome; $env:NAMZU_NETWORK = 'off'
			$script:app = Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the next start did not log engine_ready'
			Check ((Get-ExeVersion) -like ($newVersion + '*')) 'the next start is not the new version'
		}
		'swap-locked' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Stop-InstallProcesses
			$held = Hold-OldFile
			$startedBefore = Count-Event 'started'
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Log ('installer exited with ' + $code + ' while a file was held')
			Check ($code -ne 0 -and $null -ne $code) 'the installer reported success over a held file'
			$tail = if (Test-Path -LiteralPath $installerLog) { Get-Content -LiteralPath $installerLog -Tail 8 | Out-String } else { '' }
			Check ($tail -match 'in use') 'installer.log has no plain line about a file in use'
			Check-Untouched 'after the failed swap'
			Check-Data $data 'after the failed swap'
			Check (Test-Path -LiteralPath (Join-Path (Staged-Dir) 'Namzu.exe')) 'the staged copy was lost by the failed swap'
			Check ((Installer-Log-Tail 12) -match 'starting the previous copy again') 'installer.log does not say the previous copy was started again'
			Check (Wait-Event 'started' $startedBefore 60) 'the old app was not started again'
			Stop-InstallProcesses
			$held.Dispose(); $held = $null
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			$watch.Stop()
			Log ('retry exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s')
			Check ($code -eq 0) ('the installer exited with ' + $code + ' once the file was released')
			Check-Updated 'after the retry'
		}
		'swap-missing' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Remove-Item -LiteralPath (Join-Path (Staged-Dir) 'resources\app-update.yml') -Force
			Stop-InstallProcesses
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' after the staged copy lost a file')
			$tail = if (Test-Path -LiteralPath $installerLog) { Get-Content -LiteralPath $installerLog -Tail 12 | Out-String } else { '' }
			Check ($tail -match 'not usable') 'installer.log does not say the staged copy was not usable'
			Check-Updated 'after the fallback to unpacking'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'the broken staged folder is still there'
		}
		'swap-killed' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Stop-InstallProcesses
			$update = Start-Update
			$until = [DateTime]::UtcNow.AddSeconds(120)
			$seen = $false
			while ([DateTime]::UtcNow -lt $until -and -not $update.HasExited) {
				if (Test-Path -LiteralPath (Join-Path $oldDir 'Namzu.exe')) { $seen = $true; break }
				Start-Sleep -Milliseconds 20
			}
			if (-not $seen) { throw 'the installer never moved the old folder aside before it ended' }
			try { $update.Kill() } catch { }
			[void]$update.WaitForExit(30000)
			Start-Sleep -Seconds 2
			Stop-InstallProcesses
			Check (Test-Path -LiteralPath (Join-Path $oldDir 'Namzu.exe')) 'the whole old copy is not in .old after the kill'
			Check-Data $data 'after the installer was killed'
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' on the run after the kill')
			Check-Updated 'after the recovery run'
		}
		'helper-update' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			$packed = Packed-Updater
			if (Test-Path -LiteralPath $packed) {
				$said = ((& $packed '--selftest' | Out-String) -split "`n")[0].Trim()
				Check ($said -eq 'namzu-updater/1') ('the packed helper says "' + $said + '"')
			}
			$readyBefore = Count-Event 'engine_ready'
			$updater = Start-Updater $app.Id 'updater-update'
			Check (Lock-Held) 'the update lock is not held while the helper runs'
			# The app quits; the straggler of the old folder is left for the helper to end.
			$watch = [Diagnostics.Stopwatch]::StartNew()
			Trace-Kill 'Stop-Process' $app.Id 'old app'
			Stop-Process -Id $app.Id -Force
			$code = Wait-Updater $updater 180
			$watch.Stop()
			$helperMs = [int]$watch.Elapsed.TotalMilliseconds
			Log ('helper exited with ' + $code + ' after ' + $helperMs + ' ms')
			Check ($code -eq 0) ('the helper exited with ' + $code)
			Check (-not (Get-Process -Id $helperProc.Id -ErrorAction SilentlyContinue)) 'the straggler under the old folder is still running'
			Check-UpdaterLog 'after the update'
			Check ((Total-Ms) -le 30000) ('the helper took ' + (Total-Ms) + ' ms, over the 30 s bound')
			Check-Updated 'after the helper update'
			Check (Test-Path -LiteralPath (Join-Path ($installDir + '.old-' + $newVersion) 'Namzu.exe')) 'the replaced copy is not beside the install folder'
			Check (-not (Lock-Held)) 'the update lock is still held after the helper ended'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the new copy did not log engine_ready'
			Check (-not (Test-Path -LiteralPath (Result-Path))) 'a result line was left after a good update'
			# The sweep the new app runs a minute after its start.
			Stop-InstallProcesses
			& $script:updaterExe '--gc' $installDir '--version' $newVersion | Out-Null
			Check (-not (Test-Path -LiteralPath ($installDir + '.old-' + $newVersion))) 'the sweep left the replaced copy behind'
			Check (Test-Path -LiteralPath $exe) 'the sweep removed the install folder'
			Summary ('helper-update: wait {0} ms, swap {1} ms, verify {2} ms, launch {3} ms, total {4} ms' -f (Log-Ms 'wait'), (Log-Ms 'swap'), (Log-Ms 'verify'), (Log-Ms 'launch'), (Total-Ms))
			# The installer fallback on the same machine, for a ratio and not an absolute claim.
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$restart = Start-Restart
			$null = Wait-Installer $restart $UpdateTimeoutSec
			$watch.Stop()
			$nsisMs = [int]$watch.Elapsed.TotalMilliseconds
			$ratio = if ($nsisMs -gt 0) { [math]::Round($helperMs / $nsisMs, 2) } else { 0 }
			Summary ('helper-update: helper {0} ms (stop to started, with the 15 s grace for a straggler), installer fallback {1} ms (full install), ratio {2}' -f $helperMs, $nsisMs, $ratio)
		}
		'helper-reopen' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			# The staged folder is what the new app is made of; a copy of it is the new app a person
			# opens again (the staged folder itself must stay whole for the swap).
			$newCopy = Join-Path $Work 'new-copy'
			Copy-Item -LiteralPath (Staged-Dir) -Destination $newCopy -Recurse
			$readyBefore = Count-Event 'engine_ready'
			$waitBefore = Count-Event 'update_wait'
			$updater = Start-Updater $app.Id 'updater-reopen'
			Trace-Kill 'Stop-Process' $app.Id 'old app'
			Stop-Process -Id $app.Id -Force
			# The straggler keeps the helper in its wait phase for its grace period: the window in which
			# a second start must not run.
			$env:NAMZU_HOME = $namzuHome; $env:NAMZU_NETWORK = 'off'
			$second = Start-Process -FilePath (Join-Path $newCopy 'Namzu.exe') -WorkingDirectory $newCopy -PassThru
			$until = [DateTime]::UtcNow.AddSeconds(14)
			$title = ''
			while ([DateTime]::UtcNow -lt $until -and -not $updater.HasExited) {
				$live = Get-Process -Id $second.Id -ErrorAction SilentlyContinue
				if ($live) { $live.Refresh(); $title = [string]$live.MainWindowTitle }
				if ($title -like '*updating*' -or $title -like '*g?ncelleniyor*') { break }
				Start-Sleep -Milliseconds 250
			}
			Check ($title -match 'pdating|ncelleniyor') ('no waiting window was shown; the window title was "' + $title + '"')
			# The app writes the line before it opens the window, so it is there once the title is; the wait
			# is on the log and bounded, in case the read raced the append.
			Check ((Wait-Event 'update_wait' $waitBefore 15)) 'the second start did not log update_wait'
			Check ((Count-Event 'engine_ready') -eq $readyBefore) 'a second app came up while the update ran'
			Check (Lock-Held) 'the update lock was not held while the second start waited'
			$code = Wait-Updater $updater 180
			Check ($code -eq 0) ('the helper exited with ' + $code)
			Check-Updated 'after the helper update'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'no app came up after the update'
			# The second start ended on its own after its notice (the helper starts the app); only the
			# app the helper started is left. It is sampled through the whole window in which it must
			# stay up, past the 30 s after which the app runs its first update check, so that if it
			# goes, the line says when and which process went first.
			Sample-Namzu 'processes-after-helper' 50
			$mains = @(Get-MainApps)
			Check ($mains.Count -eq 1) ('there are ' + $mains.Count + ' Namzu main processes after the update, expected exactly one: ' + (($mains | ForEach-Object { [string]$_.ProcessId + ' ' + $_.CommandLine }) -join ' | ') + '; all Namzu.exe: ' + ((@(Get-Process -Name Namzu -ErrorAction SilentlyContinue) | ForEach-Object { [string]$_.Id }) -join ','))
			Check (-not (Lock-Held)) 'the update lock is still held after the update'
			Trace-Kill 'Stop-Process' $second.Id 'second start'
			try { Stop-Process -Id $second.Id -Force -ErrorAction SilentlyContinue } catch { }
		}
		'helper-killed' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			Stop-InstallProcesses
			# A held file in the staged folder keeps the second rename failing and retrying for about
			# five seconds: the window in which the install folder is gone and the note says swapping.
			$held = [IO.File]::Open((Join-Path (Staged-Dir) 'resources\app.asar'), 'Open', 'Read', 'None')
			$updater = Start-Updater $app.Id 'updater-killed'
			$oldAside = $installDir + '.old-' + $newVersion
			$until = [DateTime]::UtcNow.AddSeconds(90)
			$seen = $false
			while ([DateTime]::UtcNow -lt $until -and -not $updater.HasExited) {
				$note = Read-Shared (Note-Path)
				if (($note -match '"phase":"swapping"') -and (Test-Path -LiteralPath (Join-Path $oldAside 'Namzu.exe')) -and -not (Test-Path -LiteralPath $installDir)) { $seen = $true; break }
				Start-Sleep -Milliseconds 50
			}
			if (-not $seen) { throw 'the helper never reached the point between its two renames' }
			Check (Lock-Held) 'the update lock is not held between the two renames'
			try { $updater.Kill() } catch { }
			[void]$updater.WaitForExit(30000)
			$held.Dispose(); $held = $null
			Start-Sleep -Seconds 1
			Check (-not (Lock-Held)) 'the update lock outlived the killed helper'
			Check (-not (Test-Path -LiteralPath $exe)) 'the install folder is not gone, the smoke did not stop where it meant to'
			# What the next start does first.
			$recover = Start-Process -FilePath $script:updaterExe -ArgumentList ('--recover "' + $installDir + '" --user-data "' + $userData + '"') -PassThru -Wait
			Check ($recover.ExitCode -eq 0) ('--recover exited with ' + $recover.ExitCode)
			Check (Test-Path -LiteralPath $exe) 'the old copy was not put back'
			Check ((Get-ExeVersion) -like ($oldVersion + '*')) ('the restored copy is version "' + (Get-ExeVersion) + '", expected ' + $oldVersion)
			Check (-not (Test-Path -LiteralPath $oldAside)) 'the replaced folder is still aside after the recovery'
			Check ((Read-Shared (Note-Path)) -notmatch '"phase":"swapping"') 'the note still says swapping after the recovery'
			Check ((Read-Shared (Result-Path)) -match 'restored') 'no line about the restored copy was left'
			Check-Data $data 'after the helper was killed'
			$readyBefore = Count-Event 'engine_ready'
			$env:NAMZU_HOME = $namzuHome; $env:NAMZU_NETWORK = 'off'
			$script:app = Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the restored copy did not start'
		}
		'helper-locked' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			Stop-InstallProcesses
			$held = [IO.File]::Open((Join-Path (Staged-Dir) 'resources\app.asar'), 'Open', 'Read', 'None')
			$startedBefore = Count-Event 'started'
			$updater = Start-Updater $app.Id 'updater-locked'
			$code = Wait-Updater $updater 180
			Log ('helper exited with ' + $code + ' while a staged file was held')
			Check ($code -eq 1) ('the helper exited with ' + $code + ', expected 1 (rolled back)')
			$held.Dispose(); $held = $null
			Check (Test-Path -LiteralPath $exe) 'the old Namzu.exe is gone after the rolled back swap'
			Check ((Get-ExeVersion) -like ($oldVersion + '*')) ('the old copy is version "' + (Get-ExeVersion) + '", expected ' + $oldVersion)
			Check ((Get-DisplayVersion) -eq $oldVersion) 'the uninstall entry changed although the swap was undone'
			Check (-not (Test-Path -LiteralPath ($installDir + '.old-' + $newVersion))) 'the replaced folder is still aside'
			Check (Test-Path -LiteralPath (Join-Path (Staged-Dir) 'Namzu.exe')) 'the staged copy was lost'
			Check ((Read-Shared (Result-Path)) -match 'previous version was restored') 'the line for the next start does not say the previous version was restored'
			Check (-not (Lock-Held)) 'the update lock is still held after the rollback'
			Check (Wait-Event 'started' $startedBefore 60) 'the old app was not started again'
			Check-Data $data 'after the rolled back swap'
		}
		'helper-missing' {
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			$packed = Packed-Updater
			Check (Test-Path -LiteralPath $packed) 'the staged copy does not carry the helper'
			if (Test-Path -LiteralPath $packed) {
				$said = ((& $packed '--selftest' | Out-String) -split "`n")[0].Trim()
				Check ($said -eq 'namzu-updater/1') ('the packed helper says "' + $said + '"')
				Remove-Item -LiteralPath $packed -Force
			}
			# Without the helper the app asks the installer, as before.
			$readyBefore = Count-Event 'engine_ready'
			Stop-InstallProcesses
			$restart = Start-Restart
			$code = Wait-Installer $restart $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' without the helper')
			Check-Updated 'after the installer fallback'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the new copy did not log engine_ready'
		}
		'helper-changed' {
			# The staged copy carries a helper that speaks a newer protocol than the installed release
			# knows (built with the protocol-next feature). The app runs the staged helper anyway, because
			# a newer helper still accepts the older protocol, and the update succeeds through it.
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			Check ($NextHelper -and (Test-Path -LiteralPath $NextHelper)) 'no -NextHelper file was given'
			Copy-Item -LiteralPath $NextHelper -Destination (Packed-Updater) -Force
			$said = Get-HelperProtocol (Packed-Updater)
			Check ($said -and $said.current -gt 1 -and $said.min -eq 1) 'the staged helper does not report a newer protocol that still accepts 1'
			$choice = Choose-Helper
			Check ($choice.path -eq 'staged-helper') ('the app chose "' + $choice.path + '", expected the staged helper')
			$readyBefore = Count-Event 'engine_ready'
			$updater = Start-Updater $app.Id 'updater-changed' $choice.file $choice.path
			Trace-Kill 'Stop-Process' $app.Id 'old app'
			Stop-Process -Id $app.Id -Force
			$code = Wait-Updater $updater 180
			Log ('helper exited with ' + $code)
			Check ($code -eq 0) ('the helper exited with ' + $code)
			Check-UpdaterLog 'after the update through the newer helper'
			Check ((Read-Shared $script:updaterLog) -match 'protocol=1 via=staged-helper') 'the helper log does not name the protocol and the helper that ran'
			Check-Updated 'after the update through the newer helper'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'the staged folder is still there after the swap'
			Check (-not (Lock-Held)) 'the update lock is still held after the helper ended'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the new copy did not log engine_ready'
			Check (-not (Test-Path -LiteralPath (Result-Path))) 'a result line was left after a good update'
			Summary ('helper-changed: path staged-helper, helper protocol {0}, total {1} ms' -f $said.current, (Total-Ms))
		}
		'helper-broken' {
			# The staged helper cannot answer --selftest (a file that is not a program), and neither can the
			# installed copy's, when it has one: the order ends at the installer, which still updates.
			Check ((Do-Stage) -eq 0) 'the stage run did not exit with 0'
			Check-Staged 'after staging'
			[IO.File]::WriteAllBytes((Packed-Updater), [byte[]](0x4d, 0x5a, 0x00, 0x01, 0x02))
			Check ($null -eq (Get-HelperProtocol (Packed-Updater))) 'the broken staged helper answered its self test'
			# The order falls past a broken staged helper to the installed copy's helper when that one answers
			# (releases since 0.8.44 carry one); the installer is the end of the order only when neither does.
			$installedHelper = Join-Path $installDir 'resources\updater\namzu-updater.exe'
			if (Test-Path -LiteralPath $installedHelper) {
				$choice = Choose-Helper
				Check ($choice.path -eq 'installed-helper' -or $choice.path -eq 'installer') ('the app chose "' + $choice.path + '" over a broken staged helper, expected the installed helper or the installer')
				[IO.File]::WriteAllBytes($installedHelper, [byte[]](0x4d, 0x5a, 0x00, 0x01, 0x02))
				Check ($null -eq (Get-HelperProtocol $installedHelper)) 'the broken installed helper answered its self test'
			}
			$choice = Choose-Helper
			Check ($choice.path -eq 'installer') ('the app chose "' + $choice.path + '", expected the installer')
			$readyBefore = Count-Event 'engine_ready'
			Stop-InstallProcesses
			$restart = Start-Restart
			$code = Wait-Installer $restart $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' after the staged helper failed')
			Check-Updated 'after the installer fallback'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'the staged folder is still there after the fallback'
			Check (Wait-Event 'engine_ready' $readyBefore $ReadyTimeoutSec) 'the new copy did not log engine_ready'
			Check (-not (Lock-Held)) 'the update lock is held although no helper ran'
			Summary 'helper-broken: path installer (the staged helper failed its self test)'
		}
		'stage-failure' {
			# A file where the staging folder must go: the stage run cannot create it.
			Set-Content -LiteralPath $stagingDir -Value 'blocked'
			$treeBefore = Get-TreeManifest
			$code = Do-Stage
			Check ($code -ne 0 -and $null -ne $code) 'the stage run reported success although it could not stage'
			Check ($treeBefore -eq (Get-TreeManifest)) 'the install folder changed after a failed stage run'
			Check ($null -ne (Get-Process -Id $app.Id -ErrorAction SilentlyContinue)) 'the old app stopped after a failed stage run'
			Check (-not (Test-Path -LiteralPath (Staged-Dir))) 'a staged folder exists after a failed stage run'
			Remove-Item -LiteralPath $stagingDir -Force
			# Restart then installs the whole copy itself.
			Stop-InstallProcesses
			$watch = [Diagnostics.Stopwatch]::StartNew()
			$restart = Start-Restart
			$code = Wait-Installer $restart $UpdateTimeoutSec
			$watch.Stop()
			Log ('restart exited with ' + $code + ' after ' + [int]$watch.Elapsed.TotalSeconds + ' s (full install)')
			Check ($code -eq 0) ('the installer exited with ' + $code + ' without a staged copy')
			Check-Updated 'after the full install'
		}
		'locked' {
			# The app and the helper stop first, as they do before a hand-over; then one file is held.
			Stop-InstallProcesses
			$held = Hold-OldFile
			$startedBefore = Count-Event 'started'
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Log ('installer exited with ' + $code + ' while a file was held')
			Check ($code -ne 0 -and $null -ne $code) 'the installer reported success over a held file'
			$tail = if (Test-Path -LiteralPath $installerLog) { Get-Content -LiteralPath $installerLog -Tail 6 | Out-String } else { '' }
			Check ($tail -match 'in use') 'installer.log has no plain line about a file in use'
			Check-Untouched 'after the failed update'
			Check-Data $data 'after the failed update'
			$back = Wait-Event 'started' $startedBefore 60
			Check ((Installer-Log-Tail 12) -match 'starting the previous copy again') 'installer.log does not say the previous copy was started again'
			Check $back 'the old app was not started again'
			Stop-InstallProcesses
			# Released: the same installer now finishes.
			$held.Dispose(); $held = $null
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' once the file was released')
			Check-Updated 'after the second try'
		}
		'killed' {
			Stop-InstallProcesses
			$update = Start-Update
			# Bounded poll for the moment the old folder has been moved aside, then the installer is killed.
			$until = [DateTime]::UtcNow.AddSeconds(120)
			$seen = $false
			while ([DateTime]::UtcNow -lt $until -and -not $update.HasExited) {
				if (Test-Path -LiteralPath (Join-Path $oldDir 'Namzu.exe')) { $seen = $true; break }
				Start-Sleep -Milliseconds 50
			}
			if (-not $seen) { throw 'the installer never moved the old folder aside before it ended' }
			try { $update.Kill() } catch { }
			[void]$update.WaitForExit(30000)
			Start-Sleep -Seconds 2
			Stop-InstallProcesses
			Check (Test-Path -LiteralPath (Join-Path $oldDir 'Namzu.exe')) 'the whole old copy is not in .old after the installer was killed'
			if (Test-Path -LiteralPath (Join-Path $oldDir 'Namzu.exe')) { Check ((Get-Item -LiteralPath (Join-Path $oldDir 'Namzu.exe')).Length -gt 50MB) '.old\Namzu.exe is too small' }
			Check-Data $data 'after the installer was killed'
			# Any later run of the installer recovers.
			$update = Start-Update
			$code = Wait-Installer $update $UpdateTimeoutSec
			Check ($code -eq 0) ('the installer exited with ' + $code + ' on the run after the kill')
			Check-Updated 'after the recovery run'
		}
	}
	Stop-InstallProcesses
	Check-Data $data 'at the end'
} catch {
	Fail $_.Exception.Message
} finally {
	if ($failures.Count -gt 0) { Save-CrashEvents 'crash-events'; Save-DeathEvidence }
	if ($held) { $held.Dispose() }
	if ($feedProc) { try { Trace-Kill 'Stop-Process' $feedProc.Id 'feed server'; Stop-Process -Id $feedProc.Id -Force -ErrorAction SilentlyContinue } catch { } }
	try { Stop-InstallProcesses } catch { }
	foreach ($copy in @(@($installerLog, 'installer.log'), @($appLog, 'desktop.ndjson'))) {
		if (Test-Path -LiteralPath $copy[0]) { Copy-Item -LiteralPath $copy[0] -Destination (Join-Path $Out $copy[1]) -Force }
	}
	$un = Join-Path $installDir 'Uninstall Namzu.exe'
	if (Test-Path -LiteralPath $un) { Start-Process -FilePath $un -ArgumentList '/S' -Wait }
}
@{ scenario = $Scenario; old = $oldVersion; new = $newVersion; ok = ($failures.Count -eq 0); failures = @($failures) } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Out 'result.json')
if ($failures.Count -gt 0) { exit 1 }
