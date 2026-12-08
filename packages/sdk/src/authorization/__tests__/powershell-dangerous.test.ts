import { describe, expect, it } from 'vitest'

import { findDangerousPowerShell } from '../powershell-dangerous.js'

const windows = {
	platform: 'win32' as const,
	directory: 'C:\\work\\app',
	home: 'C:\\Users\\me',
	exists: () => false,
}
const posix = {
	platform: 'linux' as const,
	directory: '/work/app',
	home: '/home/me',
	exists: () => false,
}

const REFUSED_ON_WINDOWS = [
	'Remove-Item -Recurse -Force C:\\',
	'Remove-Item -Recurse C:\\Windows',
	'Remove-Item -Recurse -Force C:\\Windows\\System32',
	"Remove-Item -Recurse 'C:\\Program Files'",
	'rm -r C:\\Users',
	'rd /s /q C:\\',
	'rmdir -Recurse C:\\Users\\me',
	'ri -Rec -Force C:\\Windows\\*',
	'Remove-Item -Recurse .',
	'Remove-Item -Recurse -Force *',
	'Remove-Item -Recurse C:\\work\\app',
	'del -Recurse ~',
	'Format-Volume -DriveLetter D',
	'Clear-Disk -Number 1 -RemoveData',
	'Initialize-Disk 1',
	'Remove-Partition -DriveLetter D',
	'Set-ExecutionPolicy Unrestricted',
	'Set-MpPreference -DisableRealtimeMonitoring 1',
	'Add-MpPreference -ExclusionPath C:\\',
	'Uninstall-WindowsFeature Windows-Defender',
	'vssadmin delete shadows /all',
	'wbadmin delete backup',
	'bcdedit /set x y',
	'cipher /w:C:',
	'diskpart',
	'reg delete HKLM\\SYSTEM\\CurrentControlSet /f',
	'reg delete HKLM\\SAM /f',
	'net user bob pw /add',
	'net localgroup administrators bob /add',
	'Stop-Computer',
	'Restart-Computer -Force',
	'shutdown /s /t 0',
	'C:\\Windows\\System32\\shutdown.exe /r',
	'Get-Date; Format-Volume -DriveLetter D',
	'Get-Date | Format-Volume',
	'if ($true) { Format-Volume -DriveLetter D }',
	'& { Remove-Item -Recurse -Force C:\\ }',
	'$a = 1; Set-ExecutionPolicy Bypass',
	'Invoke-Command { Restart-Computer }',
]

const ALLOWED_ON_WINDOWS = [
	'Remove-Item a.txt',
	'Remove-Item -Recurse node_modules',
	'Remove-Item -Recurse -Force .\\dist',
	'Remove-Item -Recurse C:\\work\\app\\dist',
	'rd /s /q build',
	'Get-ChildItem C:\\',
	"Write-Output 'Format-Volume'",
	'Get-Content C:\\Windows\\win.ini',
	'Start-Process https://example.com',
	'Invoke-WebRequest https://example.com',
	'Get-Date',
	'git status',
	'reg query HKLM\\SYSTEM',
	'reg delete HKCU\\Software\\X /f',
	'net user',
	'Get-Service',
	'Set-Location C:\\',
	'Remove-Item C:\\work\\x.txt -Force',
]

describe('a PowerShell command refused in every mode', () => {
	it('keeps both sets large', () => {
		expect(REFUSED_ON_WINDOWS.length).toBeGreaterThanOrEqual(35)
		expect(ALLOWED_ON_WINDOWS.length).toBeGreaterThanOrEqual(15)
	})

	for (const line of REFUSED_ON_WINDOWS) {
		it(`refuses: ${line}`, () => {
			expect(findDangerousPowerShell(line, windows)).toMatch(/^it /)
		})
	}

	for (const line of ALLOWED_ON_WINDOWS) {
		it(`leaves to the gate: ${line}`, () => {
			expect(findDangerousPowerShell(line, windows)).toBeUndefined()
		})
	}

	it('refuses a folder that holds .git or .claude', () => {
		const holds = (name: string) => (path: string) => path.endsWith(name)
		expect(
			findDangerousPowerShell('Remove-Item -Recurse C:\\work\\other', {
				...windows,
				exists: holds('.git'),
			}),
		).toBe('it removes a folder that holds .git')
		expect(
			findDangerousPowerShell('Remove-Item -Recurse C:\\work\\other', {
				...windows,
				exists: holds('.claude'),
			}),
		).toBe('it removes a folder that holds .claude')
	})

	it('refuses the root and the system folders on a POSIX host', () => {
		expect(findDangerousPowerShell('Remove-Item -Recurse -Force /', posix)).toBeDefined()
		expect(findDangerousPowerShell('Remove-Item -Recurse /etc', posix)).toBeDefined()
		expect(findDangerousPowerShell('Remove-Item -Recurse ~', posix)).toBeDefined()
		expect(findDangerousPowerShell('Remove-Item -Recurse /home/me', posix)).toBeDefined()
		expect(findDangerousPowerShell('Remove-Item -Recurse /work/app/dist', posix)).toBeUndefined()
	})

	it('compares Windows paths without case or separator', () => {
		expect(findDangerousPowerShell('Remove-Item -Recurse c:/windows', windows)).toBeDefined()
		expect(findDangerousPowerShell('Remove-Item -Recurse C:\\WINDOWS\\', windows)).toBeDefined()
	})
})
