# cases.ps1 -Part upgrade|killed|timing -Installers <folder> -Out <folder>
# Runs the real installers over real installs, on a throw-away hosted machine only. The folder holds
# published.exe (the released 0.8.128), fixed.exe (0.8.129 with the change), base.exe (0.8.129 with main's
# include) and flat.exe (0.8.40 in the flat layout). Every fact is written to <Out>\<part>.json and .log.
param([Parameter(Mandatory)][ValidateSet('upgrade', 'killed', 'timing')][string]$Part, [Parameter(Mandatory)][string]$Installers, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'only for a throw-away hosted machine' }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$LogFile = Join-Path $Out ($Part + '.log')
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$root = Join-Path $programs 'Namzu'
$pointerFile = Join-Path $root 'current.json'
$userData = Join-Path $env:APPDATA 'Namzu'
$appLog = Join-Path $userData 'logs\desktop.ndjson'
$installerLog = Join-Path $env:LOCALAPPDATA 'namzu-updater\installer.log'
$work = Join-Path $env:TEMP 'over-cases'
$published = Join-Path $Installers 'published.exe'
$fixed = Join-Path $Installers 'fixed.exe'
$base = Join-Path $Installers 'base.exe'
$flat = Join-Path $Installers 'flat.exe'
$utf8 = New-Object Text.UTF8Encoding($false)
$results = New-Object System.Collections.ArrayList
$script:failed = New-Object System.Collections.ArrayList
$script:case = ''

function Log([string]$Message) {
	$line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message
	Write-Host $line
	[IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, $utf8)
}
function Check([bool]$Ok, [string]$What) {
	if ($Ok) { Log ('  ok    ' + $What) } else { Log ('  FAIL  ' + $What); [void]$script:failed.Add($script:case + ': ' + $What) }
}
function Record($Object) {
	$Object['case'] = $script:case
	[void]$results.Add($Object)
	[IO.File]::WriteAllText((Join-Path $Out ($Part + '.json')), (ConvertTo-Json -InputObject @{ results = @($results); failed = @($script:failed) } -Depth 6), $utf8)
}
function Wait-Until([scriptblock]$Condition, [int]$Seconds, [int]$PollMs = 300) {
	$until = [DateTime]::UtcNow.AddSeconds($Seconds)
	while ([DateTime]::UtcNow -lt $until) {
		if (& $Condition) { return $true }
		Start-Sleep -Milliseconds $PollMs
	}
	return [bool](& $Condition)
}
function Get-Processes() {
	@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($programs + '\', [StringComparison]::OrdinalIgnoreCase) })
}
function Kill-Tree([int]$Id) {
	$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
	try { & taskkill.exe /PID $Id /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previous }
}
function Stop-Apps() {
	foreach ($p in Get-Processes) { Kill-Tree $p.ProcessId }
	[void](Wait-Until { (Get-Processes).Count -eq 0 } 20)
}
function Install([string]$Installer) {
	$watch = [Diagnostics.Stopwatch]::StartNew()
	$p = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru
	if (-not $p.WaitForExit(600000)) { Kill-Tree $p.Id; throw ('the installer did not end: ' + $Installer) }
	$watch.Stop()
	return @{ exit = $p.ExitCode; ms = [int]$watch.ElapsedMilliseconds }
}
function Pointer() {
	if (-not (Test-Path -LiteralPath $pointerFile)) { return $null }
	try { return (Get-Content -Raw -LiteralPath $pointerFile | ConvertFrom-Json) } catch { return $null }
}
function Pointer-Text() { if (Test-Path -LiteralPath $pointerFile) { return [IO.File]::ReadAllText($pointerFile) } return '' }
function App-Folders() { @(Get-ChildItem -LiteralPath $root -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) }
function Beside() { @(Get-ChildItem -LiteralPath $programs -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'Namzu' } | ForEach-Object { $_.Name }) }
function Root-Names() { @(Get-ChildItem -LiteralPath $root -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) }
function Entry() {
	@(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
		ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath } | Where-Object { $_.DisplayName -eq 'Namzu' })
}
function Shortcuts() {
	$start = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Namzu.lnk'
	$desk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Namzu.lnk'
	return @{ start = (Test-Path -LiteralPath $start); desktop = (Test-Path -LiteralPath $desk) }
}
# Every file manifest.json of an app folder names is there with its size and hash; returns what is wrong.
function Check-Whole([string]$Version) {
	$dir = Join-Path $root ('app-' + $Version)
	$manifestPath = Join-Path $dir 'manifest.json'
	if (-not (Test-Path -LiteralPath $manifestPath)) { return @{ files = 0; wrong = @('no manifest.json') } }
	$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
	$sha = [Security.Cryptography.SHA256]::Create()
	$wrong = New-Object System.Collections.ArrayList
	$count = 0
	foreach ($f in $manifest.files) {
		$count++
		$path = '\\?\' + (Join-Path $dir ($f.path -replace '/', '\'))
		try {
			$stream = [IO.File]::OpenRead($path)
			try {
				if ($stream.Length -ne $f.size) { [void]$wrong.Add('size ' + $f.path); continue }
				$hex = -join ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') })
				if ($hex -ne $f.sha256) { [void]$wrong.Add('hash ' + $f.path) }
			} finally { $stream.Dispose() }
		} catch { [void]$wrong.Add('missing ' + $f.path) }
		if ($wrong.Count -ge 5) { break }
	}
	if (-not (Test-Path -LiteralPath (Join-Path $dir '.ready'))) { [void]$wrong.Add('no .ready') }
	return @{ files = $count; wrong = @($wrong) }
}
function Events() {
	if (-not (Test-Path -LiteralPath $appLog)) { return @() }
	$stream = [IO.File]::Open($appLog, 'Open', 'Read', 'ReadWrite')
	try { $text = (New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Dispose() }
	return @([regex]::Matches($text, '"eventName":"namzu\.desktop\.([a-z_]+)"') | ForEach-Object { $_.Groups[1].Value })
}
function Seed() {
	New-Item -ItemType Directory -Force -Path $userData, (Join-Path $work 'project'), (Join-Path $work 'home') | Out-Null
	[IO.File]::WriteAllText((Join-Path $userData 'projects.json'), (ConvertTo-Json -InputObject @((Join-Path $work 'project')) -Compress), $utf8)
	$env:NAMZU_HOME = (Join-Path $work 'home')
	$env:NAMZU_NETWORK = 'off'
	$env:NAMZU_UPDATE_FEED_URL = 'http://127.0.0.1:9/'
}
# Starts the install as its shortcut does and waits until the app says its engine is ready. Returns the
# version folder it runs from ('' for the flat layout), or $null when no app got that far.
function Start-App([int]$Seconds = 180) {
	Seed
	$before = @(Events | Where-Object { $_ -eq 'engine_ready' }).Count
	$exe = Join-Path $root 'Namzu.exe'
	if (-not (Test-Path -LiteralPath $exe)) { return $null }
	$watch = [Diagnostics.Stopwatch]::StartNew()
	try { [void](Start-Process -FilePath $exe -WorkingDirectory $root -PassThru) } catch { Log ('  could not start Namzu.exe: ' + $_.Exception.Message); return $null }
	if (-not (Wait-Until { @(Events | Where-Object { $_ -eq 'engine_ready' }).Count -gt $before } $Seconds 500)) { return $null }
	$script:readyMs = [int]$watch.ElapsedMilliseconds
	$main = @(Get-Processes | Where-Object { $_.Name -in @('Namzu-app.exe', 'Namzu.exe') -and $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and $_.CommandLine -notmatch 'bin\.js' }) | Select-Object -First 1
	if (-not $main) { return '?' }
	if ($main.ExecutablePath -match '\\app-([^\\]+)\\') { return $Matches[1] }
	return ''
}
# Back to a machine with no Namzu.
function Keep-InstallerLog() {
	if (Test-Path -LiteralPath $installerLog) {
		[IO.File]::AppendAllText((Join-Path $Out ($Part + '-installer.log')), ('--- ' + $script:case + [Environment]::NewLine + [IO.File]::ReadAllText($installerLog)), $utf8)
	}
}
function Reset() {
	Stop-Apps
	Keep-InstallerLog
	$un = Join-Path $root 'Uninstall Namzu.exe'
	if (Test-Path -LiteralPath $un) {
		$p = Start-Process -FilePath $un -ArgumentList ('/S _?=' + $root) -PassThru
		[void]$p.WaitForExit(300000)
	}
	Stop-Apps
	foreach ($path in @($root) + @(Beside | ForEach-Object { Join-Path $programs $_ }) + @($userData, $work, (Split-Path -Parent $installerLog))) {
		if (Test-Path -LiteralPath $path) {
			$previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
			& cmd.exe /c rmdir /s /q ('"' + $path + '"') 2>&1 | Out-Null
			$ErrorActionPreference = $previous
		}
	}
	foreach ($e in Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue) {
		if ((Get-ItemProperty -LiteralPath $e.PSPath).DisplayName -eq 'Namzu') { Remove-Item -LiteralPath $e.PSPath -Recurse -Force }
	}
}
function Log-Tail([int]$Lines = 14) {
	if (Test-Path -LiteralPath $installerLog) { return @(Get-Content -LiteralPath $installerLog -Tail $Lines) }
	return @()
}
function State() {
	$entry = @(Entry)
	return [ordered]@{
		pointer = (Pointer-Text).Trim(); folders = @(App-Folders); beside = @(Beside); root = @(Root-Names)
		entries = $entry.Count; version = $(if ($entry.Count) { $entry[0].DisplayVersion } else { '' })
		uninstallString = [bool]($entry.Count -and $entry[0].UninstallString); shortcuts = (Shortcuts)
		processes = @(Get-Processes).Count; log = @(Log-Tail)
	}
}
function Begin([string]$Name) { $script:case = $Name; Log ('=== ' + $Name) }

# The checks an upgrade that keeps the earlier version has to pass, right after the installer ended.
function Check-Kept([string]$Old, [string]$New, $Run) {
	Check ($Run.exit -eq 0) ('the installer exited 0 (got ' + $Run.exit + ')')
	$p = Pointer
	Check ($p -and $p.current -eq $New -and $p.previous -eq $Old -and $p.state -eq 'trial') ('current.json says current ' + $New + ', previous ' + $Old + ', trial: ' + (Pointer-Text).Trim())
	$folders = @(App-Folders)
	Check ($folders.Count -eq 2 -and $folders -contains ('app-' + $Old) -and $folders -contains ('app-' + $New)) ('both version folders and no other: ' + ($folders -join ', '))
	Check (@(Beside).Count -eq 0) ('nothing left beside the install folder: ' + (@(Beside) -join ', '))
	$entry = @(Entry)
	Check ($entry.Count -eq 1 -and $entry[0].DisplayVersion -eq $New -and $entry[0].UninstallString) ('one uninstall entry for ' + $New + ' with its UninstallString')
	$s = Shortcuts
	Check ($s.start -and $s.desktop) 'both shortcuts are there'
	Check (Test-Path -LiteralPath (Join-Path $root 'Uninstall Namzu.exe')) 'the uninstaller is there'
}

try {
if ($Part -eq 'upgrade') {
	# ---- over the released version, open while the installer runs ------------------------------------
	Begin 'open'
	Reset
	$r = Install $published
	$freshText = (Pointer-Text)
	Log ('published installed in ' + $r.ms + ' ms; current.json: ' + $freshText.Trim())
	Check ((Start-App) -eq '0.8.128') 'the released app is open'
	[IO.File]::WriteAllText((Join-Path $userData 'kept-marker.txt'), 'x')
	$oldFiles = @([IO.Directory]::GetFiles((Join-Path $root 'app-0.8.128'), '*', 'AllDirectories')).Count
	$openProcesses = @(Get-Processes).Count
	$r = Install $fixed
	Log ('fixed over the open app in ' + $r.ms + ' ms; ' + $openProcesses + ' processes ran before')
	Check-Kept '0.8.128' '0.8.129' $r
	Check (@(Get-Processes).Count -eq 0) 'no process of the old copy is left'
	$nowFiles = @([IO.Directory]::GetFiles((Join-Path $root 'app-0.8.128'), '*', 'AllDirectories')).Count
	Check ($nowFiles -eq $oldFiles) ('the earlier version folder is untouched: ' + $oldFiles + ' files before, ' + $nowFiles + ' after')
	$oldWhole = Check-Whole '0.8.128'; $newWhole = Check-Whole '0.8.129'
	Check ($oldWhole.wrong.Count -eq 0) ('every file of 0.8.128 is right (' + $oldWhole.files + '): ' + ($oldWhole.wrong -join ', '))
	Check ($newWhole.wrong.Count -eq 0) ('every file of 0.8.129 is right (' + $newWhole.files + '): ' + ($newWhole.wrong -join ', '))
	$after = State
	Check ((Start-App) -eq '0.8.129') 'the new version starts'
	Check (Wait-Until { (Pointer).state -eq 'ok' } 120) 'it is marked good'
	Check ((Pointer).previous -eq '0.8.128') 'the earlier version is still the previous one'
	Record ([ordered]@{ ms = $r.ms; after = $after; then = (Pointer-Text).Trim() })

	# ---- the same version again: as today ------------------------------------------------------------
	Begin 'same-version'
	$r = Install $fixed
	$s = State
	Log ('same version again: exit ' + $r.exit + ', folders ' + ($s.folders -join ', ') + ', current.json ' + $s.pointer)
	Check ($r.exit -eq 0 -and (Pointer).current -eq '0.8.129' -and -not (Pointer).previous) 'as today: 0.8.129 alone, no previous'
	Check ((Start-App) -eq '0.8.129') 'it starts'
	Record ([ordered]@{ ms = $r.ms; after = $s })

	# ---- a lower version: this installer over an install of a higher one -----------------------------
	Begin 'lower-version'
	Reset
	[void](Install $published)
	Rename-Item -LiteralPath (Join-Path $root 'app-0.8.128') -NewName 'app-0.8.200'
	[IO.File]::WriteAllText($pointerFile, "{`n  `"current`": `"0.8.200`",`n  `"state`": `"ok`"`n}`n", $utf8)
	$r = Install $fixed
	$s = State
	Log ('0.8.129 over an install saying 0.8.200: exit ' + $r.exit + ', folders ' + ($s.folders -join ', ') + ', current.json ' + $s.pointer)
	Check ($r.exit -eq 0 -and $s.folders.Count -eq 1 -and $s.folders[0] -eq 'app-0.8.129' -and (Pointer).current -eq '0.8.129' -and -not (Pointer).previous) 'as today: replaced as a whole by 0.8.129'
	Check ((Start-App) -eq '0.8.129') 'it starts'
	Record ([ordered]@{ ms = $r.ms; after = $s })
	Begin 'lower-released'
	$r = Install $published
	$s = State
	Log ('the released 0.8.128 over 0.8.129: exit ' + $r.exit + ', folders ' + ($s.folders -join ', ') + ', current.json ' + $s.pointer)
	Check ((Start-App) -eq '0.8.128') 'the lower version is what runs, as today'
	Record ([ordered]@{ ms = $r.ms; after = $s })

	# ---- the other ways current.json is written ------------------------------------------------------
	foreach ($format in @('launcher', 'converter')) {
		Begin ('format-' + $format)
		Reset
		[void](Install $published)
		$text = if ($format -eq 'launcher') {
			"{`n  `"current`": `"0.8.128`",`n  `"state`": `"ok`",`n  `"failed`": [`n    {`n      `"version`": `"0.8.100`",`n      `"reason`": `"exited-early`",`n      `"at`": 1`n    }`n  ],`n  `"launcherVersion`": `"0.8.128`"`n}`n"
		} else {
			'{"current":"0.8.128","previous":"0.8.127","state":"trial","launcherVersion":"0.8.128"}' + "`r`n"
		}
		[IO.File]::WriteAllText($pointerFile, $text, $utf8)
		$r = Install $fixed
		Check-Kept '0.8.128' '0.8.129' $r
		Check ((Start-App) -eq '0.8.129') 'the new version starts'
		Record ([ordered]@{ ms = $r.ms; after = (State) })
	}

	# ---- over an install of the old kind -------------------------------------------------------------
	Begin 'flat'
	Reset
	$r = Install $flat
	Check ($r.exit -eq 0 -and -not (Test-Path -LiteralPath $pointerFile) -and (Test-Path -LiteralPath (Join-Path $root 'resources\app.asar'))) 'a flat install is there'
	Check ((Start-App) -eq '') 'the flat app is open'
	$r = Install $fixed
	$s = State
	Check-Kept '0.8.40' '0.8.129' @{ exit = $r.exit }
	Check (-not (Test-Path -LiteralPath (Join-Path $root 'resources\app.asar'))) 'no flat files are left in the root'
	Log ('root: ' + ($s.root -join ', '))
	Check ((Start-App) -eq '0.8.129') 'the new version starts'
	Record ([ordered]@{ ms = $r.ms; after = $s })

	# ---- the uninstaller afterwards ------------------------------------------------------------------
	Begin 'uninstall'
	Reset
	[void](Install $published)
	[void](Start-App)
	Stop-Apps
	[void](Install $fixed)
	Check ((Start-App) -eq '0.8.129') 'two versions installed and the new one open'
	Stop-Apps
	[IO.File]::WriteAllText((Join-Path $userData 'kept-marker.txt'), 'x')
	New-Item -ItemType Directory -Force -Path (Join-Path $work 'home') | Out-Null
	[IO.File]::WriteAllText((Join-Path $work 'home\kept-marker.txt'), 'x')
	$p = Start-Process -FilePath (Join-Path $root 'Uninstall Namzu.exe') -ArgumentList ('/S _?=' + $root) -PassThru
	Check ($p.WaitForExit(300000) -and $p.ExitCode -eq 0) 'the uninstaller exited 0'
	$s = State
	Check (@(App-Folders).Count -eq 0) 'no version folder is left'
	Check (-not (Test-Path -LiteralPath (Join-Path $root 'Namzu.exe')) -and -not (Test-Path -LiteralPath $pointerFile)) 'no launcher, no current.json'
	Check (@(Entry).Count -eq 0) 'no uninstall entry'
	Check (-not $s.shortcuts.start -and -not $s.shortcuts.desktop) 'no shortcut'
	Check (@(Beside).Count -eq 0) ('nothing beside: ' + (@(Beside) -join ', '))
	Check ((Test-Path -LiteralPath (Join-Path $userData 'kept-marker.txt')) -and (Test-Path -LiteralPath (Join-Path $work 'home\kept-marker.txt'))) 'the app data and the Namzu home stay'
	Log ('left in the install folder: ' + (@(Root-Names) -join ', '))
	Record ([ordered]@{ after = $s })

	# ---- no room for two versions --------------------------------------------------------------------
	Begin 'little-room'
	Reset
	[void](Install $published)
	$drive = New-Object IO.DriveInfo($env:SystemDrive)
	$fill = Join-Path $env:SystemDrive '\over-fill.bin'
	$size = $drive.AvailableFreeSpace - 1100MB
	& fsutil.exe file createnew $fill $size | Out-Null
	try {
		Log ('free now: ' + [int]((New-Object IO.DriveInfo($env:SystemDrive)).AvailableFreeSpace / 1MB) + ' MB')
		$r = Install $fixed
		$s = State
		Log ('with little room: exit ' + $r.exit + ', folders ' + ($s.folders -join ', '))
		Check ($r.exit -eq 0 -and (Pointer).current -eq '0.8.129' -and $s.folders.Count -eq 1) 'it installs as today, one version'
		Check (@($s.log | Where-Object { $_ -match 'not room for two versions' }).Count -eq 1) 'the log says why'
	} finally { Remove-Item -LiteralPath $fill -Force -ErrorAction SilentlyContinue }
	Check ((Start-App) -eq '0.8.129') 'it starts'
	Record ([ordered]@{ ms = $r.ms; after = $s })
}

if ($Part -eq 'killed') {
	# ---- a run cut short at several points; an app that starts has to be there after each ------------
	function Count-Files([string]$Dir) {
		if (-not (Test-Path -LiteralPath $Dir)) { return 0 }
		try { return @([IO.Directory]::EnumerateFiles($Dir, '*', 'AllDirectories')).Count } catch { return 0 }
	}
	$side = $root + '.update-0.8.129.installing'
	$points = @(
		@{ name = 'after-3s'; installer = $fixed; when = { $watch.Elapsed.TotalSeconds -ge 3 } },
		@{ name = 'after-10s'; installer = $fixed; when = { $watch.Elapsed.TotalSeconds -ge 10 } },
		@{ name = 'unpack-300-files'; installer = $fixed; when = { (Count-Files $side) -ge 300 } },
		@{ name = 'unpack-7000-files'; installer = $fixed; when = { (Count-Files $side) -ge 7000 } },
		@{ name = 'unpack-13000-files'; installer = $fixed; when = { (Count-Files $side) -ge 13000 } },
		@{ name = 'version-just-placed'; installer = $fixed; when = { Test-Path -LiteralPath (Join-Path $root 'app-0.8.129') }; poll = 5 },
		@{ name = 'version-just-placed-2'; installer = $fixed; when = { Test-Path -LiteralPath (Join-Path $root 'app-0.8.129') }; poll = 5 },
		@{ name = 'registry-just-written'; installer = $fixed; when = { $e = @(Entry); $e.Count -and $e[0].DisplayVersion -eq '0.8.129' }; poll = 20 },
		@{ name = 'main-unpack-2000-files'; installer = $base; when = { (Count-Files (Join-Path $root 'app-0.8.129')) -ge 2000 }; asIs = $true },
		@{ name = 'main-unpack-9000-files'; installer = $base; when = { (Count-Files (Join-Path $root 'app-0.8.129')) -ge 9000 }; asIs = $true }
	)
	foreach ($point in $points) {
		Begin $point.name
		Reset
		[void](Install $published)
		$ran = Start-App
		Stop-Apps
		$watch = [Diagnostics.Stopwatch]::StartNew()
		$p = Start-Process -FilePath $point.installer -ArgumentList '/S' -PassThru
		$poll = 100; if ($point.poll) { $poll = $point.poll }
		$hit = $false
		while (-not $p.HasExited -and $watch.Elapsed.TotalSeconds -lt 400) {
			if (& $point.when) { $hit = $true; break }
			Start-Sleep -Milliseconds $poll
		}
		if (-not $p.HasExited) { Kill-Tree $p.Id }
		[void]$p.WaitForExit(20000)
		Stop-Apps
		$cut = State
		$sideFiles = Count-Files $side
		Log ('killed after ' + [int]$watch.Elapsed.TotalSeconds + ' s (point reached: ' + $hit + '), ' + $sideFiles + ' files beside; folders ' + ($cut.folders -join ', ') + '; current.json ' + $cut.pointer)
		$started = Start-App 120
		Log ('afterwards the shortcut opens: ' + $(if ($null -eq $started) { 'NOTHING' } else { $started }))
		$asIs = [bool]$point.asIs
		if (-not $asIs) {
			Check $hit 'the kill point was reached'
			Check ($started -eq '0.8.128' -or $started -eq '0.8.129') 'an app starts'
			Check ($cut.uninstallString) 'the uninstall entry still has its UninstallString'
			if ($started) {
				$whole = Check-Whole $started
				Check ($whole.wrong.Count -eq 0) ('the version that starts is whole: ' + ($whole.wrong -join ', '))
			}
		}
		$startedPointer = (Pointer-Text).Trim()
		Stop-Apps
		# The installer run again ends well.
		$r = Install $point.installer
		$after = State
		if (-not $asIs) {
			Check ($r.exit -eq 0 -and (Pointer).current -eq '0.8.129') 'run again, the installer finishes on 0.8.129'
			Check (@($after.beside).Count -eq 0) ('nothing left beside: ' + ($after.beside -join ', '))
			Check ((Start-App) -eq '0.8.129') 'and it starts'
		}
		Record ([ordered]@{ hit = $hit; sideFiles = $sideFiles; cut = $cut; started = $started; startedPointer = $startedPointer; rerun = $after })
	}
}

if ($Part -eq 'timing') {
	# ---- the install over the released version, with and without the old uninstaller, in turns -------
	for ($i = 1; $i -le 7; $i++) {
		$order = @('base', 'fixed'); if ($i % 2 -eq 0) { $order = @('fixed', 'base') }
		foreach ($variant in $order) {
			Begin ($variant + '-' + $i)
			Reset
			$fresh = Install $published
			$ran = Start-App
			Stop-Apps
			Start-Sleep -Seconds 5
			$installer = $base; if ($variant -eq 'fixed') { $installer = $fixed }
			$r = Install $installer
			$folders = @(App-Folders)
			$startMs = -1
			if ((Start-App) -eq '0.8.129') { $startMs = $script:readyMs }
			Log ($variant + ' ' + $i + ': installed in ' + $r.ms + ' ms, then open in ' + $startMs + ' ms; folders ' + ($folders -join ', '))
			Check ($r.exit -eq 0 -and $ran -eq '0.8.128' -and $startMs -ge 0) 'installed and starts'
			Record ([ordered]@{ pair = $i; variant = $variant; installMs = $r.ms; openMs = $startMs; folders = $folders; publishedFreshMs = $fresh.ms })
		}
	}
}
} catch {
	Log ('STOPPED: ' + $_.Exception.Message + ' at ' + $_.InvocationInfo.ScriptLineNumber)
	[void]$script:failed.Add($script:case + ': stopped: ' + $_.Exception.Message)
	Record ([ordered]@{ stopped = $_.Exception.Message; state = (State) })
} finally {
	Keep-InstallerLog
	try { Stop-Apps } catch { }
}
Log ('failures: ' + $script:failed.Count)
foreach ($f in $script:failed) { Log ('  ' + $f) }
if ($script:failed.Count -gt 0) { exit 1 }
exit 0
