# scanning.ps1 -Want on|off [-Set]: with -Set, turns Microsoft Defender's real-time scanning on (as an
# ordinary PC has it: real-time, behaviour, script, downloaded-file, archive and intrusion checks, and no
# excluded paths) or off again (as this hosted image has it, with C:\ and D:\ excluded). Without it, only
# looks. Waits until the machine says the wanted state, prints it in one line, and fails if it never does.
# Only for a throw-away hosted machine. Cloud lookups and sample sending stay as the image has them (off).
param([Parameter(Mandatory)][ValidateSet('on', 'off')][string]$Want, [switch]$Set)
$ErrorActionPreference = 'Stop'
$on = $Want -eq 'on'
# The scanner's service is at times not there for some seconds on a hosted machine (0x800106ba): asked again.
function Invoke-Again([scriptblock]$block) {
	for ($try = 1; ; $try++) {
		try { return & $block } catch { if ($try -ge 20) { throw }; Start-Sleep -Seconds 3 }
	}
}
function Write-State {
	if ($Set) {
	Set-MpPreference -DisableRealtimeMonitoring (-not $on) -DisableBehaviorMonitoring (-not $on) -DisableIOAVProtection (-not $on) -DisableScriptScanning (-not $on) -DisableArchiveScanning (-not $on) -DisableIntrusionPreventionSystem (-not $on)
	if ($on) {
		foreach ($path in @((Get-MpPreference).ExclusionPath)) { if ($path) { Remove-MpPreference -ExclusionPath $path } }
	} else {
		Add-MpPreference -ExclusionPath 'C:\', 'D:\'
	}
	}
}
function Read-State {
	$s = Get-MpComputerStatus
	$p = Get-MpPreference
	$excluded = @($p.ExclusionPath | Where-Object { $_ })
	$right = if ($on) {
		$s.AMServiceEnabled -and $s.RealTimeProtectionEnabled -and $s.OnAccessProtectionEnabled -and $s.BehaviorMonitorEnabled -and $s.IoavProtectionEnabled -and (-not $p.DisableRealtimeMonitoring) -and ($excluded.Count -eq 0) -and ($s.AMRunningMode -eq 'Normal')
	} else {
		(-not $s.RealTimeProtectionEnabled) -and (-not $s.OnAccessProtectionEnabled) -and $p.DisableRealtimeMonitoring -and ($excluded.Count -ge 1)
	}
	$said = 'mode {0}, service {1}, real-time {2}, on access {3}, behaviour {4}, downloads {5}, script scanning off {6}, cloud {7}, samples {8}, excluded: {9}' -f $s.AMRunningMode, $s.AMServiceEnabled, $s.RealTimeProtectionEnabled, $s.OnAccessProtectionEnabled, $s.BehaviorMonitorEnabled, $s.IoavProtectionEnabled, $p.DisableScriptScanning, $p.MAPSReporting, $p.SubmitSamplesConsent, $(if ($excluded.Count) { $excluded -join ' ' } else { 'none' })
	$said += ', engine {0}, signatures {1}' -f $s.AMEngineVersion, $s.AntivirusSignatureVersion
	return @{ right = [bool]$right; said = $said }
}
Invoke-Again { Write-State }
for ($i = 0; $i -lt 30; $i++) {
	$state = Invoke-Again { Read-State }
	if ($state.right) { Write-Output $state.said; exit 0 }
	Start-Sleep -Seconds 1
}
Write-Output ('NOT ' + $Want + ': ' + $state.said)
exit 1
