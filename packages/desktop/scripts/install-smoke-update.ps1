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
	[ValidateSet('success', 'locked', 'killed', 'stage-restart', 'later-quit', 'swap-locked', 'swap-missing', 'swap-killed', 'stage-failure')][string]$Scenario = 'success',
	[string]$Work = '',
	[int]$InstallTimeoutSec = 600,
	[int]$UpdateTimeoutSec = 300,
	[int]$ReadyTimeoutSec = 240
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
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
function Stop-InstallProcesses() {
	foreach ($p in @(Get-InstallProcesses)) {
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
function Staged-Dir() { return $installDir + '.update-' + $newVersion }
# Names, sizes and times of everything under the install folder: what "unchanged" means here.
function Get-TreeManifest() {
	$base = $installDir.Length
	return (@(Get-ChildItem -LiteralPath $installDir -Recurse -Force -File -ErrorAction SilentlyContinue |
		Sort-Object FullName | ForEach-Object { '{0}|{1}|{2}' -f $_.FullName.Substring($base), $_.Length, $_.LastWriteTimeUtc.Ticks }) -join "`n")
}
# Stages and checks the outcome; the elapsed time is the measurement the UI wording rests on.
function Do-Stage() {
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

$app = $null
$helperProc = $null
$held = $null
$installed = $false
try {
	if (@(Get-Process -Name 'Namzu' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'a Namzu process is already running on this machine; the smoke needs a clean one' }
	Log ('scenario {0}: {1} -> {2}' -f $Scenario, $oldVersion, $newVersion)
	if ($oldVersion -eq $newVersion) { throw 'the old and the new installer have the same version' }

	# --- the previous release, installed and running ------------------------------------------------
	$setup = Start-Process -FilePath $OldInstaller -ArgumentList '/S' -PassThru
	if (-not $setup.WaitForExit($InstallTimeoutSec * 1000)) { try { $setup.Kill() } catch { }; throw 'the old installer did not finish' }
	if ($setup.ExitCode -ne 0) { throw ('the old installer exited with ' + $setup.ExitCode) }
	$installed = $true
	Check ((Get-DisplayVersion) -eq $oldVersion) ('the old installer registered "' + (Get-DisplayVersion) + '", expected ' + $oldVersion)
	Seed-Data
	Start-OldApp
	Start-Helper
	$data = Get-DataHashes
	Log 'old copy installed and running with a helper under its folder'

	switch ($Scenario) {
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
			$held = [IO.File]::Open((Join-Path $installDir 'resources\app.asar'), 'Open', 'Read', 'None')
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
			$held = [IO.File]::Open((Join-Path $installDir 'resources\app.asar'), 'Open', 'Read', 'None')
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
	if ($held) { $held.Dispose() }
	try { Stop-InstallProcesses } catch { }
	foreach ($copy in @(@($installerLog, 'installer.log'), @($appLog, 'desktop.ndjson'))) {
		if (Test-Path -LiteralPath $copy[0]) { Copy-Item -LiteralPath $copy[0] -Destination (Join-Path $Out $copy[1]) -Force }
	}
	$un = Join-Path $installDir 'Uninstall Namzu.exe'
	if (Test-Path -LiteralPath $un) { Start-Process -FilePath $un -ArgumentList '/S' -Wait }
}
@{ scenario = $Scenario; old = $oldVersion; new = $newVersion; ok = ($failures.Count -eq 0); failures = @($failures) } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Out 'result.json')
if ($failures.Count -gt 0) { exit 1 }
