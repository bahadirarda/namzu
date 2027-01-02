# Installs the built Namzu Desktop installer silently, starts the installed app and proves from the
# app's own diagnostic log that it came up, then stops it by its process id and uninstalls it. It is
# the gate behind .github/workflows/desktop-install-smoke.yml and runs as whichever user starts it,
# so the workflow can run it as a plain account and as one whose name has a space and Turkish letters.
#
# What it decides on, never a fixed sleep:
#   - the installer process exiting (bounded), then the install folder, the packed app and the
#     uninstaller being on disk and the per-user uninstall entry being registered;
#   - the app's log (<userData>\logs\desktop.ndjson) holding window_shown, cli_started and engine_ready
#     within a bounded wait, while the process is still alive and no error dialog is on screen;
#   - the log holding none of the failure events before the app is stopped.
# The wait is a bounded poll of those files and events. It ends the moment they are all there.
#
# It never reaches a network (NAMZU_NETWORK=off), uses a throwaway Namzu home and a throwaway project
# folder, and only ever stops the process ids it started. Everything it saw is written to -Out:
# smoke.log, result.json, the app's logs, and screenshots when the session has a screen.
#
# The file is ASCII on purpose: Windows PowerShell 5.1 reads a file without a byte order mark in the
# system code page. Paths with other letters come from the user's profile at run time.
[CmdletBinding()]
param(
	[Parameter(Mandatory = $true)][string]$Installer,
	[Parameter(Mandatory = $true)][string]$Out,
	[string]$Work = '',
	[string]$Label = 'smoke',
	[int]$InstallTimeoutSec = 600,
	[int]$ReadyTimeoutSec = 240,
	[int]$QuitTimeoutSec = 10,
	[int]$UninstallTimeoutSec = 300,
	[switch]$RequireScreenshot,
	[switch]$CheckPalImageOnFeed,
	# An earlier installer. When given, it is installed first and the installer under test is then run
	# over it: the upgrade must keep the one uninstall entry (same key) and the same install folder, and
	# the app must then start as in a clean install. When the earlier install is a versioned layout of
	# an older version, that version must stay beside the new one as its previous version, and the
	# launcher must go back to it.
	[string]$PreviousInstaller = ''
)

$ErrorActionPreference = 'Stop'
Write-Host ('start: whoami={0} USERPROFILE={1} APPDATA={2} LOCALAPPDATA={3} TEMP={4} folder(LocalApplicationData)={5}' -f (& whoami.exe), $env:USERPROFILE, $env:APPDATA, $env:LOCALAPPDATA, $env:TEMP, [Environment]::GetFolderPath('LocalApplicationData'))
# The shell's answer for the account, else the environment the account was started with.
function Get-Folder([string]$Special, [string]$Variable) {
	$value = [Environment]::GetFolderPath($Special)
	if (-not $value) { $value = [Environment]::GetEnvironmentVariable($Variable) }
	return $value
}
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$LogFile = Join-Path $Out 'smoke.log'
$ResultFile = Join-Path $Out 'result.json'
$Installer = (Resolve-Path -LiteralPath $Installer).Path
if (-not $Work) { $Work = Join-Path $env:TEMP 'namzu-install-smoke' }

function Log([string]$Message) {
	$line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message
	Write-Host $line
	[IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SmokeWin {
	public delegate bool EnumProc(IntPtr h, IntPtr l);
	[DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
	[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
	[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
	[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
	[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int msg, int wparam, StringBuilder lparam);
	// The text of every control in a window, such as the message of an error dialog.
	public static string ChildText(long handle) {
		List<string> parts = new List<string>();
		EnumChildWindows(new IntPtr(handle), delegate (IntPtr c, IntPtr l) {
			StringBuilder t = new StringBuilder(4096);
			SendMessage(c, 0x000D, t.Capacity, t);
			if (t.Length > 0) parts.Add(t.ToString());
			return true;
		}, IntPtr.Zero);
		return string.Join(" | ", parts.ToArray());
	}
	[StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
	public class Info {
		public long Handle; public uint Pid; public string Class; public string Title; public bool Visible;
		public int Left, Top, Right, Bottom;
	}
	public static List<Info> All() {
		List<Info> found = new List<Info>();
		EnumWindows(delegate (IntPtr h, IntPtr l) {
			Info i = new Info();
			i.Handle = h.ToInt64();
			uint pid; GetWindowThreadProcessId(h, out pid); i.Pid = pid;
			StringBuilder c = new StringBuilder(256); GetClassName(h, c, 256); i.Class = c.ToString();
			StringBuilder t = new StringBuilder(512); GetWindowText(h, t, 512); i.Title = t.ToString();
			i.Visible = IsWindowVisible(h);
			RECT r; GetWindowRect(h, out r); i.Left = r.L; i.Top = r.T; i.Right = r.R; i.Bottom = r.B;
			found.Add(i);
			return true;
		}, IntPtr.Zero);
		return found;
	}
}
'@
[void][SmokeWin]::SetProcessDPIAware()

# The process ids of a process and everything started under it.
function Get-ProcessTree([int]$RootId) {
	$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId)
	$ids = New-Object 'System.Collections.Generic.HashSet[int]'
	[void]$ids.Add($RootId)
	$grew = $true
	while ($grew) {
		$grew = $false
		foreach ($p in $all) {
			if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
				[void]$ids.Add([int]$p.ProcessId)
				$grew = $true
			}
		}
	}
	return @($ids)
}

# Stops one process and what it started, by its exact id.
function Stop-Tree([int]$RootId) {
	if (-not (Get-Process -Id $RootId -ErrorAction SilentlyContinue)) { return }
	# taskkill writes to stderr when the process ends between the check and the kill; that is not an error here.
	$previous = $ErrorActionPreference
	$ErrorActionPreference = 'Continue'
	try { & taskkill.exe /PID $RootId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $previous }
}

# The words of a dialog, read through UI Automation (a task dialog's text is not a window of its own).
function Get-DialogText([long]$Handle) {
	try {
		Add-Type -AssemblyName UIAutomationClient
		$root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$Handle)
		$all = $root.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
		$names = @()
		foreach ($el in $all) { $n = $el.Current.Name; if ($n) { $names += $n } }
		return (($names -join ' | ') -replace '\s+', ' ')
	} catch { return 'text unavailable: ' + $_.Exception.Message }
}

# What on screen says the app is in trouble: an error dialog of the app, or Windows Error Reporting.
function Get-Problems([int[]]$Tree) {
	$found = @()
	foreach ($w in [SmokeWin]::All()) {
		if ($w.Visible -and $w.Class -eq '#32770' -and ($Tree -contains [int]$w.Pid)) {
			$text = ([SmokeWin]::ChildText($w.Handle) -replace '\s+', ' ')
			$ui = Get-DialogText $w.Handle
			if ($ui) { $text = $text + ' / ' + $ui }
			if ($text.Length -gt 1500) { $text = $text.Substring(0, 1500) }
			$found += ('a dialog "{0}" of process {1} is on screen: {2}' -f $w.Title, $w.Pid, $text)
		}
	}
	foreach ($p in @(Get-Process -Name 'WerFault', 'WerFaultSecure' -ErrorAction SilentlyContinue)) {
		$found += ('Windows Error Reporting ({0}, process {1}) is running' -f $p.ProcessName, $p.Id)
	}
	return @($found)
}

# The app's own log, one object per line it has written so far. A half-written last line is skipped.
# The events come out one by one: call it as @(Read-Events ...), or one event alone has no Count.
function Read-Events([string]$Path) {
	$events = @()
	if (-not (Test-Path -LiteralPath $Path)) { return }
	$stream = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
	try {
		$reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)
		$text = $reader.ReadToEnd()
	} finally { $stream.Dispose() }
	foreach ($raw in ($text -split "`n")) {
		$line = $raw.Trim()
		if (-not $line) { continue }
		try {
			$o = $line | ConvertFrom-Json
			$events += [pscustomobject]@{
				Name = ([string]$o.eventName) -replace '^namzu\.desktop\.', ''
				Severity = [string]$o.severityText
				Operation = [string]$o.attributes.'namzu.desktop.operation'
				Reason = [string]$o.attributes.'namzu.desktop.failure.reason'
				Code = [string]$o.attributes.'namzu.desktop.failure.code'
				ElapsedMs = $o.attributes.'namzu.desktop.elapsedMs'
				Connection = [string]$o.attributes.'namzu.desktop.connection'
				ExitCode = [string]$o.attributes.'namzu.desktop.exitCode'
			}
		} catch { }
	}
	return $events
}

# Events that mean the app did not come up, or came up broken. cli_closed is expected when the app is
# stopped on purpose, so it is only judged before that.
$FailureEvents = @(
	'startup_failed', 'unhandled_error', 'ipc_failed', 'cli_closed', 'cli_transport_failed',
	'renderer_load_failed', 'renderer_process_gone', 'renderer_failed', 'project_restore_failed'
)
# A clean machine has no account and the network is off. The app treats that as its normal first state
# (an empty Pal list, an empty schedule), so any failure event here is a real fault. The one close that
# is none: the app put that engine to sleep first, and it ended with 0. Call it as @(Get-Failures ...).
function Get-Failures($Events) {
	$asleep = @()
	foreach ($e in $Events) {
		if ($e.Name -eq 'engine_stopped' -and $e.Connection) { $asleep += $e.Connection }
		if ($FailureEvents -notcontains $e.Name) { continue }
		if ($e.Name -eq 'cli_closed' -and $e.ExitCode -eq '0' -and $asleep -contains $e.Connection) { continue }
		$e
	}
}
$ShutdownFailureEvents = @('unhandled_error', 'shutdown_failed')

# A picture of the app's window. A session that owns the display copies it from the screen; a session
# with none of its own (a scheduled task) cannot, so the window paints itself into a bitmap instead.
function Save-Screenshot([int]$MainId) {
	$result = [ordered]@{ window = $false; desktop = $false; note = '' }
	try {
		Add-Type -AssemblyName System.Drawing
		Add-Type -AssemblyName System.Windows.Forms
		# The window the person sees; in a session with no desktop of its own none is marked visible,
		# so the largest titled window of the app stands in.
		$candidates = @([SmokeWin]::All() | Where-Object { $_.Pid -eq $MainId -and $_.Title -and ($_.Right - $_.Left) -gt 200 -and ($_.Bottom - $_.Top) -gt 150 })
		$main = @($candidates | Where-Object { $_.Visible }) + @($candidates) | Select-Object -First 1
		if (-not $main) { $result.note = 'no visible window of the app was found'; return $result }
		$width = $main.Right - $main.Left; $height = $main.Bottom - $main.Top
		$label = ('window "{0}" {1}x{2}' -f $main.Title, $width, $height)
		[void][SmokeWin]::SetForegroundWindow([IntPtr]$main.Handle)
		Start-Sleep -Milliseconds 500
		try {
			$screen = [Windows.Forms.SystemInformation]::VirtualScreen
			$shot = New-Object Drawing.Bitmap($screen.Width, $screen.Height)
			$g = [Drawing.Graphics]::FromImage($shot)
			$g.CopyFromScreen($screen.Left, $screen.Top, 0, 0, $shot.Size)
			$g.Dispose()
			$shot.Save((Join-Path $Out 'desktop.png'), [Drawing.Imaging.ImageFormat]::Png)
			$result.desktop = $true
			$left = [Math]::Max($main.Left, $screen.Left); $top = [Math]::Max($main.Top, $screen.Top)
			$cropWidth = [Math]::Min($main.Right, $screen.Right) - $left; $cropHeight = [Math]::Min($main.Bottom, $screen.Bottom) - $top
			if ($cropWidth -gt 0 -and $cropHeight -gt 0) {
				$crop = $shot.Clone((New-Object Drawing.Rectangle(($left - $screen.Left), ($top - $screen.Top), $cropWidth, $cropHeight)), $shot.PixelFormat)
				$crop.Save((Join-Path $Out 'window.png'), [Drawing.Imaging.ImageFormat]::Png)
				$crop.Dispose()
				$result.window = $true
				$result.note = $label + ', copied from the screen'
			}
			$shot.Dispose()
		} catch {
			$why = $_.Exception.Message
			$shot = New-Object Drawing.Bitmap($width, $height)
			$g = [Drawing.Graphics]::FromImage($shot)
			$dc = $g.GetHdc()
			$ok = [SmokeWin]::PrintWindow([IntPtr]$main.Handle, $dc, 2)
			$g.ReleaseHdc($dc); $g.Dispose()
			if ($ok) {
				$shot.Save((Join-Path $Out 'window.png'), [Drawing.Imaging.ImageFormat]::Png)
				$result.window = $true
				$result.note = $label + ', painted by the window itself (the screen was not available: ' + $why + ')'
			} else { $result.note = $label + ': the screen was not available (' + $why + ') and the window could not paint itself' }
			$shot.Dispose()
		}
	} catch { $result.note = 'screenshot failed: ' + $_.Exception.Message }
	return $result
}

$failures = New-Object System.Collections.ArrayList
$receipt = [ordered]@{
	label = $Label; user = [Environment]::UserName; installDir = ''; userData = ''; installerExit = $null
	events = @(); readyMs = $null; quit = ''; screenshot = $null; uninstall = ''; upgradedFrom = ''; failures = @()
}
$app = $null
$installDir = ''
$userData = ''
$userDataCreated = $false

try {
	$localAppData = Get-Folder 'LocalApplicationData' 'LOCALAPPDATA'
	$appData = Get-Folder 'ApplicationData' 'APPDATA'
	$profileDir = Get-Folder 'UserProfile' 'USERPROFILE'
	Log ('user {0}, profile {1}' -f [Environment]::UserName, $profileDir)
	Log ('environment says APPDATA={0} LOCALAPPDATA={1}' -f $env:APPDATA, $env:LOCALAPPDATA)
	# A process started under another account may carry the starter's variables; the profile is the truth.
	$env:APPDATA = $appData; $env:LOCALAPPDATA = $localAppData; $env:USERPROFILE = $profileDir
	$userData = Join-Path $appData 'Namzu'
	$receipt.userData = $userData
	$logPath = Join-Path $userData 'logs\desktop.ndjson'

	if (@(Get-Process -Name 'Namzu' -ErrorAction SilentlyContinue).Count -gt 0) {
		throw 'a Namzu process is already running on this machine; the smoke needs a clean one'
	}

	# --- a0. an earlier install the new installer must upgrade in place -------------------------------
	$previousEntryKey = ''
	# The version the earlier install runs when it is a versioned layout, else empty.
	$previousVersion = ''
	$keptVersion = ''
	$previousInstallDir = Join-Path $localAppData 'Programs\Namzu'
	if ($PreviousInstaller) {
		Log ('installing the earlier {0} silently first' -f (Split-Path -Leaf $PreviousInstaller))
		$before = Start-Process -FilePath $PreviousInstaller -ArgumentList '/S' -PassThru
		if (-not $before.WaitForExit($InstallTimeoutSec * 1000)) {
			Stop-Tree $before.Id
			throw ('the earlier installer did not exit within {0} seconds' -f $InstallTimeoutSec)
		}
		if ($before.ExitCode -ne 0) { throw ('the earlier installer exited with {0}' -f $before.ExitCode) }
		if (-not (Test-Path -LiteralPath (Join-Path $previousInstallDir 'Uninstall Namzu.exe'))) { throw 'the earlier install has no uninstaller' }
		$firstEntry = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
			Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).DisplayName -eq 'Namzu' })
		if ($firstEntry.Count -ne 1) { throw ('the earlier install registered {0} uninstall entries named Namzu, expected one' -f $firstEntry.Count) }
		$previousEntryKey = $firstEntry[0].PSChildName
		Log ('the earlier install is in {0}, uninstall entry {1}' -f $previousInstallDir, $previousEntryKey)
		# A copy the earlier installer started must not keep files open under the upgrade.
		foreach ($running in @(Get-Process -Name 'Namzu', 'Namzu-app' -ErrorAction SilentlyContinue)) { Stop-Tree $running.Id }
		$previousPointer = Join-Path $previousInstallDir 'current.json'
		if (Test-Path -LiteralPath $previousPointer) {
			$previousVersion = [string](Get-Content -Raw -LiteralPath $previousPointer | ConvertFrom-Json).current
			Log ('the earlier install is a versioned layout on {0}' -f $previousVersion)
		}
	}

	# --- a. install -----------------------------------------------------------------------------
	Log ('installing {0} silently' -f (Split-Path -Leaf $Installer))
	$setup = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru
	if (-not $setup.WaitForExit($InstallTimeoutSec * 1000)) {
		Stop-Tree $setup.Id
		throw ('the installer did not exit within {0} seconds' -f $InstallTimeoutSec)
	}
	$receipt.installerExit = $setup.ExitCode
	Log ('installer exited with {0}' -f $setup.ExitCode)
	if ($setup.ExitCode -ne 0) { throw ('the installer exited with {0}' -f $setup.ExitCode) }

	$installDir = Join-Path $localAppData 'Programs\Namzu'
	$receipt.installDir = $installDir
	$exe = Join-Path $installDir 'Namzu.exe'
	# The install is a versioned layout: Namzu.exe is the launcher and the app lives in app-<version>\.
	$pointerFile = Join-Path $installDir 'current.json'
	if (-not (Test-Path -LiteralPath $pointerFile)) { throw ('the install is missing ' + $pointerFile) }
	$pointer = Get-Content -Raw -LiteralPath $pointerFile | ConvertFrom-Json
	$appDir = Join-Path $installDir ('app-' + $pointer.current)
	$appExe = Join-Path $appDir 'Namzu-app.exe'
	if ((Get-Item -LiteralPath $exe).Length -gt 5MB) { throw 'Namzu.exe is the whole app, not the launcher' }
	foreach ($need in @($exe, $appExe, (Join-Path $appDir '.ready'), (Join-Path $appDir 'resources\app.asar'), (Join-Path $appDir 'resources\cli'), (Join-Path $appDir 'resources\updater\namzu-updater.exe'), (Join-Path $installDir 'Uninstall Namzu.exe'))) {
		if (-not (Test-Path -LiteralPath $need)) { throw ('the install is missing {0}' -f $need) }
	}
	# The installed copy must know where to update from: resources\app-update.yml names a provider and a
	# url (Desktop 0.8.51 to 0.8.54 shipped it with only a cache folder name and could never update).
	$updateYml = Join-Path $appDir 'resources\app-update.yml'
	if (-not (Test-Path -LiteralPath $updateYml)) { throw ('the install is missing ' + $updateYml) }
	$updateText = Get-Content -Raw -LiteralPath $updateYml
	if ($updateText -notmatch '(?m)^provider:\s*\S') { throw ($updateYml + ' names no provider, so this copy could not update itself: ' + ($updateText -replace '\s+', ' ')) }
	if ($updateText -notmatch '(?m)^url:\s*https?://\S+') { throw ($updateYml + ' names no url, so this copy could not update itself: ' + ($updateText -replace '\s+', ' ')) }
	Log ('app-update.yml: {0}' -f (($updateText -split "`r?`n" | Where-Object { $_ }) -join ' | '))
	$entry = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
		Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).DisplayName -eq 'Namzu' })
	if ($entry.Count -ne 1) { throw ('expected one per-user uninstall entry named Namzu, found {0}' -f $entry.Count) }
	if ($PreviousInstaller) {
		# The upgrade is in place: the same uninstall key (the installer's GUID did not change) and the same folder.
		if ($entry[0].PSChildName -ne $previousEntryKey) { throw ('the upgrade registered a different uninstall entry ({0}, was {1})' -f $entry[0].PSChildName, $previousEntryKey) }
		if ($installDir -ne $previousInstallDir) { throw ('the upgrade installed to {0}, not over {1}' -f $installDir, $previousInstallDir) }
		$receipt.upgradedFrom = Split-Path -Leaf $PreviousInstaller
		Log 'the upgrade kept the one uninstall entry and the install folder'
		if ($previousVersion -and [version]$previousVersion -lt [version]$pointer.current) {
			# The same state the app's own update leaves: the version that ran stays as the previous one.
			if ([string]$pointer.previous -ne $previousVersion) { throw ('after the upgrade current.json names "{0}" as the previous version, expected {1}' -f $pointer.previous, $previousVersion) }
			if ($pointer.state -ne 'trial') { throw ('after the upgrade current.json is in state {0}, expected trial' -f $pointer.state) }
			$previousAppDir = Join-Path $installDir ('app-' + $previousVersion)
			foreach ($need in @((Join-Path $previousAppDir 'Namzu-app.exe'), (Join-Path $previousAppDir '.ready'), (Join-Path $previousAppDir 'resources\app.asar'))) {
				if (-not (Test-Path -LiteralPath $need)) { throw ('the upgrade removed the previous version: {0} is missing' -f $need) }
			}
			$keptVersion = $previousVersion
			Log ('the upgrade kept {0} beside {1}' -f $previousVersion, $pointer.current)
		} elseif ($previousVersion) {
			Write-Host ('::notice::the earlier install is {0} and this one is {1}: not newer, so there is no previous version to check' -f $previousVersion, $pointer.current)
			Log ('no previous version to check: {0} is not older than {1}' -f $previousVersion, $pointer.current)
		}
	}
	Log ('installed to {0}' -f $installDir)

	# The Pal computer image the installed app names must be downloadable from the update feed: an app
	# a few versions behind sets its Pal computer up from this archive, so a release that dropped it
	# leaves that app with a 404. The check is opt-in (-CheckPalImageOnFeed), for an installer that is
	# already released. In desktop-release.yml this smoke runs before the publish job, when the new
	# archive is not on the feed yet, so the publish job's own step ("The image this release names can
	# be downloaded") does the check there. The installer may also carry no manifest (the stage job
	# leaves it out); then there is nothing to check and the log says so. No WSL is needed: one byte
	# is requested with a Range header.
	$palManifest = Join-Path $appDir 'resources\pal-computer\manifest.json'
	if (-not $CheckPalImageOnFeed) {
		Log 'the Pal computer archive feed check is left to the publish step (-CheckPalImageOnFeed runs it here)'
	} elseif (Test-Path -LiteralPath $palManifest) {
		$palFile = [string](Get-Content -Raw -LiteralPath $palManifest | ConvertFrom-Json).file
		if ($palFile -notmatch '^namzu-local-computer-[A-Za-z0-9._-]+\.tar\.zst$') { throw ('the Pal computer manifest names an unexpected archive: ' + $palFile) }
		$palUrl = 'https://github.com/bahadirarda/namzu/releases/download/desktop-latest/' + $palFile
		$palStatus = 0
		for ($try = 1; $try -le 3 -and $palStatus -ne 200 -and $palStatus -ne 206; $try++) {
			try {
				$palRequest = [Net.HttpWebRequest]::Create($palUrl)
				$palRequest.Method = 'GET'
				$palRequest.AddRange(0, 0)
				$palResponse = $palRequest.GetResponse()
				$palStatus = [int]$palResponse.StatusCode
				$palResponse.Close()
			} catch [Net.WebException] {
				$palStatus = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
				if ($palStatus -eq 404) { break }
				Start-Sleep -Seconds (5 * $try)
			}
		}
		if ($palStatus -ne 200 -and $palStatus -ne 206) { throw ('the Pal computer archive {0} the installed app names is not downloadable from the update feed (status {1})' -f $palFile, $palStatus) }
		Log ('Pal computer archive {0} is downloadable (status {1})' -f $palFile, $palStatus)
	} else {
		Log 'the installer carries no Pal computer manifest; the archive check is skipped'
	}

	# The document runtime the installer packs runs on a machine that has nothing else: the installed
	# interpreter, started with an empty environment (no PATH, no Python of the machine's own), imports
	# every document library, and a pip install into it is refused with the plain message.
	$runtimeRoot = Join-Path $appDir 'resources\runtime\python'
	$runtimePython = Join-Path $runtimeRoot 'python\python.exe'
	foreach ($need in @($runtimePython, (Join-Path $runtimeRoot 'python\python3.exe'), (Join-Path $runtimeRoot 'runtime.json'), (Join-Path $runtimeRoot 'LICENSES\THIRD-PARTY.txt'))) {
		if (-not (Test-Path -LiteralPath $need)) { throw ('the install is missing the document runtime file {0}' -f $need) }
	}
	function Invoke-RuntimePython([string[]]$Arguments) {
		$psi = New-Object Diagnostics.ProcessStartInfo
		$psi.FileName = $runtimePython
		$psi.Arguments = ($Arguments | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
		$psi.UseShellExecute = $false
		$psi.RedirectStandardOutput = $true
		$psi.RedirectStandardError = $true
		$psi.CreateNoWindow = $true
		$psi.WorkingDirectory = $env:SystemRoot
		$psi.EnvironmentVariables.Clear()
		$psi.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
		$proc = [Diagnostics.Process]::Start($psi)
		$outTask = $proc.StandardOutput.ReadToEndAsync()
		$errTask = $proc.StandardError.ReadToEndAsync()
		if (-not $proc.WaitForExit(120000)) { try { $proc.Kill() } catch {}; throw 'the packed document runtime did not finish within 120 seconds' }
		[pscustomobject]@{ Exit = $proc.ExitCode; Out = $outTask.Result.Trim(); Err = $errTask.Result.Trim() }
	}
	New-Item -ItemType Directory -Force -Path $Work | Out-Null
	$importCheck = Join-Path $Work 'runtime-import-check.py'
	Set-Content -LiteralPath $importCheck -Encoding ASCII -Value "import openpyxl, docx, pptx, pypdf, pdfplumber, pypdfium2, reportlab, pandas, lxml, PIL, xlsxwriter, numpy, pdf2image, pdfminer; print('ok')"
	$imports = Invoke-RuntimePython @('-I', '-B', $importCheck)
	if ($imports.Exit -ne 0 -or $imports.Out -ne 'ok') { throw ('the packed document runtime failed its import check (exit {0}): {1} {2}' -f $imports.Exit, $imports.Out, $imports.Err) }
	$block = Invoke-RuntimePython @('-m', 'pip', 'install', 'six')
	if ($block.Exit -ne 1 -or $block.Err -notlike '*The Namzu document libraries are fixed*') { throw ('pip install into the packed document runtime was not refused (exit {0}): {1}' -f $block.Exit, $block.Err) }
	$receipt.documentRuntime = 'imports ok with an empty environment; pip install refused'
	Log 'document runtime: every library imports with an empty environment, pip install is refused'

	# Every program the installer carries runs on a machine that has nothing else: started with an empty
	# environment whose only PATH entry is System32 (no Git, no Node, no Python of the machine's own). One
	# named line each; the list is scripts/bundled-programs.mjs, which a test holds this block to.
	function Invoke-Bundled([string]$File, [string]$Arguments, [string]$Folder) {
		$psi = New-Object Diagnostics.ProcessStartInfo
		$psi.FileName = $File
		$psi.Arguments = $Arguments
		$psi.UseShellExecute = $false
		$psi.RedirectStandardOutput = $true
		$psi.RedirectStandardError = $true
		$psi.CreateNoWindow = $true
		$psi.WorkingDirectory = $env:SystemRoot
		$psi.EnvironmentVariables.Clear()
		$psi.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
		$psi.EnvironmentVariables['ComSpec'] = Join-Path $env:SystemRoot 'System32\cmd.exe'
		$psi.EnvironmentVariables['PATH'] = Join-Path $env:SystemRoot 'System32'
		$proc = [Diagnostics.Process]::Start($psi)
		$outTask = $proc.StandardOutput.ReadToEndAsync()
		$errTask = $proc.StandardError.ReadToEndAsync()
		if (-not $proc.WaitForExit(60000)) { try { $proc.Kill() } catch {}; throw ('{0} did not finish within 60 seconds' -f $File) }
		[pscustomobject]@{ Exit = $proc.ExitCode; Out = $outTask.Result.Trim(); Err = $errTask.Result.Trim() }
	}
	# A program that cannot load a DLL on a clean PC exits with these (STATUS_DLL_NOT_FOUND, STATUS_INVALID_IMAGE_FORMAT).
	$LoadFailures = @(-1073741515, -1073741701)
	$resourcesDir = Join-Path $appDir 'resources'
	$cmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
	$bundled = [ordered]@{}
	$node = Invoke-Bundled $cmdExe ('/d /s /c ""{0}" --version"' -f (Join-Path $resourcesDir 'toolchain\bin\node.cmd')) $resourcesDir
	if ($node.Exit -ne 0 -or $node.Out -notmatch '^v\d+\.\d+\.\d+') { throw ('bundled node: exit {0}: {1} {2}' -f $node.Exit, $node.Out, $node.Err) }
	$bundled['node'] = $node.Out
	$npm = Invoke-Bundled $cmdExe ('/d /s /c ""{0}" --version"' -f (Join-Path $resourcesDir 'toolchain\bin\npm.cmd')) $resourcesDir
	if ($npm.Exit -ne 0 -or $npm.Out -notmatch '^\d+\.\d+\.\d+') { throw ('bundled npm: exit {0}: {1} {2}' -f $npm.Exit, $npm.Out, $npm.Err) }
	$bundled['npm'] = $npm.Out
	$git = Invoke-Bundled (Join-Path $resourcesDir 'toolchain\git\cmd\git.exe') '--version' $resourcesDir
	if ($git.Exit -ne 0 -or $git.Out -notmatch '^git version \d+\.\d+') { throw ('bundled git: exit {0}: {1} {2}' -f $git.Exit, $git.Out, $git.Err) }
	$bundled['git'] = $git.Out
	# MinGit has no bash.exe: its sh.exe is the shell the command tool runs lines in, so it must run a line.
	$shell = Invoke-Bundled (Join-Path $resourcesDir 'toolchain\git\usr\bin\sh.exe') '-c "echo ok"' $resourcesDir
	if ($shell.Exit -ne 0 -or $shell.Out -ne 'ok') { throw ('bundled shell (git usr\bin\sh.exe): exit {0}: {1} {2}' -f $shell.Exit, $shell.Out, $shell.Err) }
	$bundled['shell'] = 'ok'
	$cuaDir = Join-Path $resourcesDir 'computer-use\cua-driver'
	$cua = Join-Path $cuaDir 'cua-driver.exe'
	foreach ($need in @($cua, (Join-Path $cuaDir 'NAMZU-CUA-DRIVER.txt'))) {
		if (-not (Test-Path -LiteralPath $need)) { throw ('the install is missing the computer use driver file {0}' -f $need) }
	}
	$cuaNote = [IO.File]::ReadAllText((Join-Path $cuaDir 'NAMZU-CUA-DRIVER.txt'))
	if ($cuaNote -notmatch '(?m)^sha256 ([0-9a-f]{64})\s*$') { throw 'NAMZU-CUA-DRIVER.txt records no sha256' }
	$cuaWant = $Matches[1]
	$cuaHave = (Get-FileHash -LiteralPath $cua -Algorithm SHA256).Hash.ToLowerInvariant()
	if ($cuaHave -ne $cuaWant) { throw ('the installed cua-driver.exe is not the pinned build ({0}, expected {1})' -f $cuaHave, $cuaWant) }
	# It must start on a PC without the Visual C++ runtime installed: only a load failure is a failure here.
	$cuaRun = Invoke-Bundled $cua '--version' $cuaDir
	if ($LoadFailures -contains $cuaRun.Exit) { throw ('the computer use driver cannot load on a clean PC (exit {0}): {1}' -f $cuaRun.Exit, $cuaRun.Err) }
	$bundled['cua-driver'] = ('starts (exit {0}) {1}' -f $cuaRun.Exit, $cuaRun.Out)
	$receipt.bundledPrograms = $bundled
	foreach ($name in $bundled.Keys) { Log ('bundled program {0}: {1}' -f $name, $bundled[$name]) }

	# The native helper the installer packs answers its handshake. It is asked two things that touch
	# nothing: hello (its protocol and version) and quit. It is never asked to read or drive the desktop.
	try {
		$helper = Join-Path $appDir 'resources\native\namzu-native.exe'
		if (-not (Test-Path -LiteralPath $helper)) { throw ('the install is missing {0}' -f $helper) }
		$psi = New-Object Diagnostics.ProcessStartInfo
		$psi.FileName = $helper
		$psi.UseShellExecute = $false
		$psi.RedirectStandardInput = $true
		$psi.RedirectStandardOutput = $true
		$psi.RedirectStandardError = $true
		$psi.CreateNoWindow = $true
		$helperProc = [Diagnostics.Process]::Start($psi)
		# Windows PowerShell gives the child's stdin the console code page, which may be UTF-8 with a byte
		# order mark in front of the first line. The helper's protocol is plain UTF-8 lines ending in LF, so
		# write them through a writer that has neither.
		$helperIn = New-Object IO.StreamWriter($helperProc.StandardInput.BaseStream, (New-Object Text.UTF8Encoding($false)))
		$helperIn.NewLine = "`n"
		try {
			$helperIn.WriteLine('{"id":1,"op":"hello","protocol":"namzu-native/1","cliVersion":"0.0.0"}')
			$helperIn.Flush()
			$helloTask = $helperProc.StandardOutput.ReadLineAsync()
			if (-not $helloTask.Wait(20000)) { throw 'the packed native helper did not answer hello within 20 seconds' }
			$hello = $helloTask.Result
			Log ('native helper hello reply: ' + $hello)
			$helloJson = ConvertFrom-Json -InputObject $hello
			if ($helloJson.id -ne 1 -or $helloJson.ok -ne $true) { throw ('the packed native helper refused hello: ' + $hello) }
			$helperIn.WriteLine('{"id":2,"op":"quit"}')
			$helperIn.Flush()
			if (-not $helperProc.WaitForExit(20000)) { throw 'the packed native helper did not end after quit' }
			if ($helperProc.ExitCode -ne 0) { throw ('the packed native helper exited with {0}' -f $helperProc.ExitCode) }
		} finally {
			if (-not $helperProc.HasExited) { Stop-Tree $helperProc.Id }
		}
	} catch { throw ('Native helper: ' + $_.Exception.Message) }

	# The installed engine answers the Pal list for this account, with a throwaway Namzu home. The app asks
	# the same question at launch, but when it asks is not ours to time, so this asks it directly: it is
	# the first thing that touches the Pal folders, and a refusal names its cause in the reply.
	try {
		$palHome = Join-Path $Work 'pal-check-home'
		New-Item -ItemType Directory -Force -Path $palHome | Out-Null
		$palJs = Join-Path $Work 'pal-check.mjs'
		$palSrc = @'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
const [exe, cli, project] = process.argv.slice(2)
const child = spawn(exe, [join(cli, 'dist', 'bin.js'), 'acp', '--desktop'], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'], env: process.env })
let buf = ''
let answered = false
child.stdout.on('data', (c) => {
  buf += c
  for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    let m; try { m = JSON.parse(line) } catch { continue }
    if (m.id === 1) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'namzu/pals/list', params: {} }) + '\n')
    if (m.id === 2) { answered = true; console.log('PAL-LIST ' + JSON.stringify(m)); child.kill() }
  }
})
child.on('close', () => { if (!answered) console.log('PAL-LIST no answer') })
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, capabilities: ['permission', 'namzu/tasks'], clientInfo: { name: 'namzu-desktop', version: '0.0.0' } } }) + '\n')
'@
		[IO.File]::WriteAllText($palJs, $palSrc, (New-Object Text.UTF8Encoding($false)))
		$env:ELECTRON_RUN_AS_NODE = '1'
		$env:NAMZU_HOME = $palHome
		$env:NAMZU_NETWORK = 'off'
		try { $palOut = (& $appExe $palJs $appExe (Join-Path $appDir 'resources\cli') $Work 2>&1 | Out-String) } finally { Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue }
		$palLine = @($palOut -split "`r?`n" | Where-Object { $_ -like 'PAL-LIST *' })
		if ($palLine.Count -ne 1) { throw ('the installed engine did not answer the Pal list: ' + $palOut) }
		$palReply = $palLine[0].Substring('PAL-LIST '.Length)
		Log ('Pal list reply: ' + $palReply)
		if ($palReply -notmatch '"result":\[\]') { throw ('the installed engine refused the Pal list: ' + $palReply) }
	} catch { throw ('Pal list: ' + $_.Exception.Message) }

	# --- b. start -------------------------------------------------------------------------------
	New-Item -ItemType Directory -Force -Path $Work | Out-Null
	$namzuHome = Join-Path $Work 'namzu-home'
	$project = Join-Path $Work 'project'
	New-Item -ItemType Directory -Force -Path $namzuHome, $project, $userData | Out-Null
	$userDataCreated = $true
	# One saved folder, so the app starts its engine at launch with no click and no key.
	[IO.File]::WriteAllText((Join-Path $userData 'projects.json'), (ConvertTo-Json -InputObject @($project) -Compress), (New-Object Text.UTF8Encoding($false)))
	$env:NAMZU_HOME = $namzuHome
	$env:NAMZU_NETWORK = 'off'
	Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

	# The shortcut starts the launcher with the install folder as its working folder; the launcher starts
	# app-<version>\Namzu-app.exe detached and ends, so the app is found by its program path.
	$launcher = Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru
	$app = $null
	$until = [DateTime]::UtcNow.AddSeconds(60)
	while ([DateTime]::UtcNow -lt $until -and -not $app) {
		$mains = @(Get-CimInstance Win32_Process -Filter "Name = 'Namzu-app.exe'" -ErrorAction SilentlyContinue |
			Where-Object { $_.ExecutablePath -eq $appExe -and $_.CommandLine -and $_.CommandLine -notmatch '--type=' })
		if ($mains.Count -gt 0) { $app = Get-Process -Id $mains[0].ProcessId -ErrorAction SilentlyContinue }
		if (-not $app) { Start-Sleep -Milliseconds 200 }
	}
	if (-not $app) { throw ('the launcher (exit ' + $(if ($launcher.HasExited) { $launcher.ExitCode } else { 'still running' }) + ') started no Namzu-app.exe') }
	$appId = $app.Id
	Log ('started Namzu.exe (the launcher), which started Namzu-app.exe as process {0}' -f $appId)
	$deadline = [DateTime]::UtcNow.AddSeconds($ReadyTimeoutSec)
	$want = @('window_shown', 'cli_started', 'engine_ready')
	$events = @()
	$ready = $false
	$started = [DateTime]::UtcNow
	while ($true) {
		$events = @(Read-Events $logPath)
		$names = @($events | ForEach-Object { $_.Name })
		$bad = @(Get-Failures $events)
		if ($bad.Count -gt 0) { throw ('the app logged {0}' -f (($bad | ForEach-Object { $_.Name + ' ' + $_.Operation + ' ' + $_.Reason + ' ' + $_.Code }) -join '; ')) }
		$app.Refresh()
		if ($app.HasExited) { throw ('the app exited (code {0}) before it was ready; it logged: {1}' -f $app.ExitCode, ($names -join ', ')) }
		$problems = @(Get-Problems (Get-ProcessTree $appId))
		if ($problems.Count -gt 0) { throw ($problems -join '; ') }
		$missing = @($want | Where-Object { $names -notcontains $_ })
		if ($missing.Count -eq 0) { $ready = $true; break }
		if ([DateTime]::UtcNow -gt $deadline) { throw ('not ready after {0} seconds; still missing {1}; it logged: {2}' -f $ReadyTimeoutSec, ($missing -join ', '), ($names -join ', ')) }
		Start-Sleep -Milliseconds 500
	}
	$receipt.readyMs = [int]([DateTime]::UtcNow - $started).TotalMilliseconds
	Log ('ready after {0} ms: {1}' -f $receipt.readyMs, (@($events | ForEach-Object { $_.Name }) -join ', '))
	foreach ($e in $events) { if ($e.Name -in $want) { Log ('  {0} at {1} ms since the process started' -f $e.Name, $e.ElapsedMs) } }

	# The app's own verdict on updates: it logged that its updater has a feed, and did not log that updates are off.
	$updateEvents = @(Read-Events $logPath)
	$off = @($updateEvents | Where-Object { $_.Name -eq 'update_disabled' })
	if ($off.Count -gt 0) { [void]$failures.Add('the app logged update_disabled: updates are off for this installed copy') }
	if (@($updateEvents | Where-Object { $_.Name -eq 'update_feed_ready' }).Count -eq 0) { [void]$failures.Add('the app never logged update_feed_ready: its updater has no feed') }
	$receipt.updatesOn = ($off.Count -eq 0)

	$shot = Save-Screenshot $appId
	$receipt.screenshot = $shot
	Log ('screenshot: window={0} desktop={1} {2}' -f $shot.window, $shot.desktop, $shot.note)
	if ($RequireScreenshot -and -not $shot.window) { [void]$failures.Add('no screenshot of the window could be taken: ' + $shot.note) }

	# Whatever else arrived while the screenshot was taken counts too.
	$bad = @(Get-Failures @(Read-Events $logPath))
	if ($bad.Count -gt 0) { [void]$failures.Add('the app logged ' + (($bad | ForEach-Object { $_.Name + ' ' + $_.Operation + ' ' + $_.Reason + ' ' + $_.Code }) -join '; ') + ' after it was ready') }

	# --- stop by process id -----------------------------------------------------------------------
	$tree = Get-ProcessTree $appId
	[void]$app.CloseMainWindow()
	if ($app.WaitForExit($QuitTimeoutSec * 1000)) {
		$receipt.quit = 'closed its window and exited by itself'
	} else {
		Stop-Tree $appId
		$receipt.quit = 'did not exit when its window was closed; stopped by process id ' + $appId
	}
	Log $receipt.quit
	foreach ($leftover in $tree) {
		if ($leftover -ne $appId -and (Get-Process -Id $leftover -ErrorAction SilentlyContinue)) {
			Log ('process {0} of the app was still running after the app stopped; stopping it by its id' -f $leftover)
			Stop-Tree $leftover
		}
	}
	$events = @(Read-Events $logPath)
	$late = @($events | Where-Object { $ShutdownFailureEvents -contains $_.Name })
	if ($late.Count -gt 0) { [void]$failures.Add('the app logged ' + (($late | ForEach-Object { $_.Name + ' ' + $_.Reason + ' ' + $_.Code }) -join '; ') + ' while stopping') }
	$receipt.events = @($events | ForEach-Object { $_.Name })

	# --- going back to the previous version -------------------------------------------------------
	# A new version that ends in its first minute is given up on by the launcher. Say that of the one
	# just installed (a trial that began now, and no app running) and see the launcher start the one
	# that was kept.
	if ($keptVersion) {
		$pointer = Get-Content -Raw -LiteralPath $pointerFile | ConvertFrom-Json
		$trial = [ordered]@{ current = $pointer.current; previous = $keptVersion; state = 'trial'; trialSince = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
		[IO.File]::WriteAllText($pointerFile, (ConvertTo-Json -InputObject $trial -Compress), (New-Object Text.UTF8Encoding($false)))
		$oldExe = Join-Path $installDir ('app-' + $keptVersion + '\Namzu-app.exe')
		[void](Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru)
		$app = $null
		$until = [DateTime]::UtcNow.AddSeconds(60)
		while ([DateTime]::UtcNow -lt $until -and -not $app) {
			$mains = @(Get-CimInstance Win32_Process -Filter "Name = 'Namzu-app.exe'" -ErrorAction SilentlyContinue |
				Where-Object { $_.ExecutablePath -eq $oldExe -and $_.CommandLine -and $_.CommandLine -notmatch '--type=' })
			if ($mains.Count -gt 0) { $app = Get-Process -Id $mains[0].ProcessId -ErrorAction SilentlyContinue }
			if (-not $app) { Start-Sleep -Milliseconds 200 }
		}
		if (-not $app) { throw ('the launcher did not go back to ' + $keptVersion) }
		$back = Get-Content -Raw -LiteralPath $pointerFile | ConvertFrom-Json
		if ($back.current -ne $keptVersion) { throw ('the launcher started {0} but current.json names {1}' -f $keptVersion, $back.current) }
		$receipt.wentBackTo = $keptVersion
		Log ('the launcher went back to {0}' -f $keptVersion)
		$tree = Get-ProcessTree $app.Id
		Stop-Tree $app.Id
		foreach ($leftover in $tree) { if (Get-Process -Id $leftover -ErrorAction SilentlyContinue) { Stop-Tree $leftover } }
	}
} catch {
	[void]$failures.Add($_.Exception.Message)
	Log ('FAILED: ' + $_.Exception.Message)
	if ($app -and -not $app.HasExited) {
		try { $receipt.screenshot = Save-Screenshot $app.Id } catch { }
	}
} finally {
	if ($app -and -not $app.HasExited) { Log ('stopping process {0} by its id' -f $app.Id); Stop-Tree $app.Id }
	# The app's own logs, whatever happened.
	try {
		$logs = Join-Path $Out 'logs'
		New-Item -ItemType Directory -Force -Path $logs | Out-Null
		foreach ($name in 'desktop.ndjson', 'desktop.previous.ndjson') {
			$from = Join-Path $userData ('logs\' + $name)
			if ($userData -and (Test-Path -LiteralPath $from)) { Copy-Item -LiteralPath $from -Destination (Join-Path $logs $name) -Force }
		}
	} catch { }
}

# --- uninstall --------------------------------------------------------------------------------------
if ($installDir -and (Test-Path -LiteralPath (Join-Path $installDir 'Uninstall Namzu.exe'))) {
	try {
		Log 'uninstalling silently'
		# _?= keeps the uninstaller in this process; it must be the last argument and is not quoted.
		$un = Start-Process -FilePath (Join-Path $installDir 'Uninstall Namzu.exe') -ArgumentList ('/S _?=' + $installDir) -PassThru
		if (-not $un.WaitForExit($UninstallTimeoutSec * 1000)) {
			Stop-Tree $un.Id
			throw ('the uninstaller did not exit within {0} seconds' -f $UninstallTimeoutSec)
		}
		if ($un.ExitCode -ne 0) { throw ('the uninstaller exited with {0}' -f $un.ExitCode) }
		if (Test-Path -LiteralPath (Join-Path $installDir 'Namzu.exe')) { throw 'Namzu.exe is still in the install folder after the uninstall' }
		if (@(Get-ChildItem -LiteralPath $installDir -Filter 'app-*' -Directory -ErrorAction SilentlyContinue).Count -gt 0) { throw 'an app folder is still in the install folder after the uninstall' }
		$left = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
			Where-Object { (Get-ItemProperty -LiteralPath $_.PSPath).DisplayName -eq 'Namzu' })
		if ($left.Count -gt 0) { throw 'the per-user uninstall entry is still registered after the uninstall' }
		# Judge only a run that started the app: a smoke that failed earlier never created the folder.
		if ($userDataCreated -and -not (Test-Path -LiteralPath $userData)) { throw 'the uninstall removed the app data folder; it should keep a person''s profile' }
		$receipt.uninstall = 'removed the app and its uninstall entry, kept the app data folder'
		Log $receipt.uninstall
	} catch {
		$receipt.uninstall = $_.Exception.Message
		[void]$failures.Add('uninstall: ' + $_.Exception.Message)
		Log ('FAILED: uninstall: ' + $_.Exception.Message)
	}
}

$receipt.failures = @($failures)
[IO.File]::WriteAllText($ResultFile, (ConvertTo-Json -InputObject $receipt -Depth 6), (New-Object Text.UTF8Encoding($false)))
if ($failures.Count -gt 0) {
	Log ('{0}: {1} failure(s)' -f $Label, $failures.Count)
	exit 1
}
Log ('{0}: passed' -f $Label)
exit 0
