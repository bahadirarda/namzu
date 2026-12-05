# Upgrade over a copy whose file is held open: the installer must fail in a way a person can read
# (non-zero exit, the old copy still starts) and must never touch the person's data. It installs the
# old installer silently, holds one file of the install folder open, runs the new installer silently,
# and compares the listing of the per-user data folder and of the Namzu home before and after.
# Run it only in a throwaway Windows user or Sandbox. The file is ASCII on purpose (see install-smoke.ps1).
param(
	[Parameter(Mandatory = $true)][string]$OldInstaller,
	[Parameter(Mandatory = $true)][string]$NewInstaller,
	[Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$failures = New-Object System.Collections.ArrayList

function Get-Listing([string]$Path) {
	if (-not (Test-Path -LiteralPath $Path)) { return @() }
	@(Get-ChildItem -LiteralPath $Path -Recurse -Force -File -ErrorAction SilentlyContinue |
		Where-Object { $_.FullName -notmatch '\\(logs|Cache|Code Cache|GPUCache|Crashpad)\\' } |
		Sort-Object FullName | ForEach-Object { '{0}|{1}' -f $_.FullName.Substring($Path.Length), $_.Length })
}

$userData = Join-Path $env:APPDATA 'Namzu'
$home2 = if ($env:NAMZU_HOME) { $env:NAMZU_HOME } else { Join-Path $env:USERPROFILE '.namzu' }
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Namzu'

$held = $null
try {
	Start-Process -FilePath $OldInstaller -ArgumentList '/S' -Wait
	if (-not (Test-Path -LiteralPath $installDir)) { throw 'the old installer did not install' }
	# Data the person would have: one conversation folder and one state file.
	New-Item -ItemType Directory -Force -Path (Join-Path $home2 'projects\smoke\session-1') | Out-Null
	New-Item -ItemType Directory -Force -Path $userData | Out-Null
	Set-Content -LiteralPath (Join-Path $userData 'terminal-tabs.json') -Value '[]'
	$before = @((Get-Listing $userData) + (Get-Listing $home2))

	$target = Get-ChildItem -LiteralPath (Join-Path $installDir 'resources') -Recurse -File | Select-Object -First 1
	if (-not $target) { throw 'no file under resources to hold' }
	$held = [System.IO.File]::Open($target.FullName, 'Open', 'Read', 'None')

	$proc = Start-Process -FilePath $NewInstaller -ArgumentList '/S' -PassThru
	if (-not $proc.WaitForExit(300000)) { [void]$failures.Add('the new installer did not finish'); $proc.Kill() }
	elseif ($proc.ExitCode -eq 0) { [void]$failures.Add('the installer reported success over a held file') }

	$held.Dispose(); $held = $null
	$after = @((Get-Listing $userData) + (Get-Listing $home2))
	$diff = Compare-Object $before $after
	if ($diff) { [void]$failures.Add('data changed: ' + (($diff | ForEach-Object { $_.InputObject }) -join '; ')) }
	if (-not (Test-Path -LiteralPath (Join-Path $installDir 'Namzu.exe'))) { [void]$failures.Add('the old copy is no longer installed') }
} catch {
	[void]$failures.Add($_.Exception.Message)
} finally {
	if ($held) { $held.Dispose() }
	$un = Join-Path $installDir 'Uninstall Namzu.exe'
	if (Test-Path -LiteralPath $un) { Start-Process -FilePath $un -ArgumentList '/S' -Wait }
}
@{ ok = ($failures.Count -eq 0); failures = @($failures) } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Out 'upgrade-result.json')
if ($failures.Count -gt 0) { $failures | ForEach-Object { Write-Error $_ }; exit 1 }
