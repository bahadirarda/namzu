import { describe, expect, it } from 'vitest'

import {
	isReadOnlyPowerShellLine,
	powershellPathOperands,
	powershellPathProblem,
} from '../powershell-readonly.js'

const WORK = '/work/app'

function readOnly(
	line: string,
	extra: {
		edition?: '5.1' | '7'
		windows?: boolean
		files?: readonly string[]
		directory?: string
		plugin?: string
	} = {},
): boolean {
	return isReadOnlyPowerShellLine(line, {
		edition: extra.edition ?? '7',
		windows: extra.windows ?? true,
		directory: extra.directory ?? WORK,
		listDirectory: () => extra.files ?? [],
		...(extra.plugin === undefined
			? {}
			: { isPluginProgram: (name: string) => name === extra.plugin }),
	})
}

const READ_ONLY = [
	'Get-ChildItem',
	'Get-ChildItem -Recurse -Force',
	'Get-ChildItem -Path src -Filter *.ts -Recurse',
	'Get-ChildItem -LiteralPath src',
	'ls',
	'dir src',
	'gci -Path src',
	'Get-Content README.md',
	'Get-Content README.md -TotalCount 20',
	'Get-Content log.txt -Tail 5 -Encoding utf8',
	'Get-Content -Raw package.json',
	'cat README.md',
	'type README.md',
	'Get-Item package.json',
	'Get-Item *.json',
	'Get-ItemProperty package.json',
	'Get-Location',
	'pwd',
	'Set-Location src',
	'cd src',
	'Test-Path package.json',
	'Test-Path -LiteralPath package.json -PathType Leaf',
	'Resolve-Path ..',
	'Convert-Path .',
	'Split-Path C:\\a\\b.txt -Leaf',
	'Join-Path a b',
	'Get-FileHash package.json -Algorithm SHA256',
	'Select-String -Pattern todo -Path src',
	'sls todo src',
	'Get-Content a.txt | Select-String todo',
	'Get-Content a.txt | Measure-Object -Line',
	'Get-ChildItem | Select-Object -First 5',
	'Get-ChildItem | Sort-Object Length -Descending',
	'Get-Process | Sort-Object CPU',
	'Get-Process | Group-Object Name',
	'Get-ChildItem | Where-Object Name -like *.ts',
	'Get-Process | Format-Table Name',
	'Get-Process | Format-List',
	'Get-Process | Out-String',
	'Get-Process | Out-Null',
	'Get-Process | ConvertTo-Json',
	'Get-Service | ConvertTo-Csv -NoTypeInformation',
	'Get-Content a.json | ConvertFrom-Json',
	'Get-Date',
	'Get-Date -Format yyyy-MM-dd',
	'Get-Random',
	'Get-Host',
	'Get-Culture',
	'Get-TimeZone',
	'Get-Uptime',
	'Get-ComputerInfo',
	'Get-PSDrive',
	'Get-Alias',
	'Get-Process',
	'Get-Process -Name node',
	'Get-Service',
	'Get-Service -Name Spooler',
	'Get-History',
	'Write-Output hello',
	'Write-Host hello',
	'echo hello',
	'Start-Sleep 2',
	'Start-Sleep -Milliseconds 500',
	'Compare-Object a b',
	'git status',
	'git diff',
	'git log --oneline',
	'git.exe status',
	'rg todo',
	'where.exe node',
	'hostname',
	'whoami',
	'ipconfig /all',
	'systeminfo',
	'tasklist',
	'arp -a',
	'Get-Location; Get-Date',
	'Get-Location && Get-Date',
	'git status 2>$null',
	'git status 2>&1',
	'Get-ChildItem C:\\Users\\me\\proj',
	'Get-Content ~/notes.txt',
	'Get-Content ~\\notes.txt',
	'Get-Content .\\a.txt',
	'Get-Content ..\\a.txt',
]

const NOT_READ_ONLY = [
	// Cmdlets of a module outside the core ones: the first call imports it by name from PSModulePath.
	'Get-NetAdapter',
	'Get-NetIPAddress',
	'Get-NetRoute',
	'Get-DnsClient',
	'',
	'   ',
	'Remove-Item a.txt',
	'rm a.txt',
	'del a.txt',
	'Set-Content a.txt hi',
	'Out-File a.txt',
	'Get-Date > out.txt',
	'New-Item x',
	'mkdir x',
	'Copy-Item a b',
	'Move-Item a b',
	'Rename-Item a b',
	'Add-Content a x',
	'Clear-Content a',
	'Tee-Object x',
	'Export-Csv x',
	'Import-Module x',
	'Install-Module x',
	'Register-ScheduledTask x',
	'Stop-Process -Id 4',
	'Restart-Service x',
	'Stop-Service x',
	'Set-ExecutionPolicy Bypass',
	'Invoke-Expression 1',
	'iex 1',
	'Invoke-Command x',
	'Invoke-WebRequest http://x',
	'iwr http://x',
	'curl http://x',
	'wget http://x',
	'Invoke-RestMethod http://x',
	'Start-Process x',
	'start x',
	'Invoke-Item x',
	'ii x',
	'Start-Job x',
	'& .\\x.ps1',
	'.\\x.ps1',
	'C:\\x.exe',
	'powershell -Command 1',
	'pwsh -Command 1',
	'cmd /c dir',
	'wsl ls',
	'bash -c ls',
	'reg query HKLM',
	'schtasks /query',
	'winget list',
	'sc query',
	'net user',
	'taskkill /pid 4',
	'Add-Type x',
	'New-Object x',
	'certutil -urlcache',
	'bitsadmin /list',
	'wmic process list',
	'Get-WmiObject Win32_Process',
	'Get-CimInstance Win32_Process',
	'Get-Module',
	'Get-Command',
	'Get-Help x',
	'Get-Member',
	'Get-WinEvent',
	'Get-Content a.txt -Wait',
	'Get-Content a.txt -Wai',
	'Get-ChildItem -Rec',
	'Get-ChildItem -Recurse -Credential x',
	'Get-Content -Path a.txt -Stream x',
	'Get-Process -ComputerName x',
	'Get-Service -ComputerName x',
	'Get-ChildItem \\\\server\\share',
	'Get-ChildItem //server/share',
	'Get-Content \\\\?\\C:\\a',
	'Get-Content \\\\.\\pipe\\x',
	'Get-ChildItem HKLM:\\Software',
	'Get-ChildItem Env:',
	'Get-Item Cert:\\LocalMachine',
	'Get-Item Function:',
	'Get-Content C:foo',
	'Get-Content ~root/x',
	'Get-Content a.txt:stream',
	'Get-Content C:\\a.txt:hidden',
	'Get-Content CON',
	'Get-Content NUL',
	'Get-Content COM1',
	'Get-Content LPT1',
	'Get-Content PROGRA~1',
	'Get-Content a.txt.',
	'Get-Content "a.txt "',
	'Get-Content *.txt',
	"Get-Content a.'[ch]'",
	'Get-Date -WhatIf',
	'Remove-Item a -WhatIf',
	'Remove-Item a -Confirm:$false',
	'Write-Output $x',
	'Get-ChildItem $env:TEMP',
	'Get-ChildItem (Get-Location)',
	'Get-ChildItem | Where-Object { $_.Length -gt 1 }',
	'Get-ChildItem | ForEach-Object { $_ }',
	'Get-ChildItem | % Name',
	'Get-Content a.txt | iex',
	'echo hi; Remove-Item a',
	'Get-Location | Remove-Item',
	'git status; rm a',
	'git push',
	'git commit -m x',
	'git checkout x',
	'git config core.editor x',
	'cd src; git status',
	'Set-Location src && git status',
	'Get-Date --% x',
	'Start-Sleep 3600',
	'Start-Sleep -Milliseconds 90000',
	'Start-Sleep -Seconds',
	'Get-Date -Format',
	'myfunction',
	'unknowncmd arg',
	'echo ‘x’',
	'Get-Content a.txt –Raw',
	'ls -r',
	'ls -s',
	'ls -fo',
	'gc a.txt -wait',
	'Get-Process | Stop-Process',
	'Get-Service | Restart-Service',
	'Get-Content a.txt | Set-Content b.txt',
	'Get-ChildItem | Out-File x',
	'Get-Content -LiteralPath \\\\h\\s\\f',
	'Test-Path HKLM:\\SOFTWARE',
	'Test-Path \\\\server\\share',
	'Resolve-Path \\\\server\\share',
	'Select-String x \\\\server\\share\\a',
	'Get-FileHash \\\\server\\share\\a',
	'Select-String -Path a.txt -Pattern',
	'Where-Object -FilterScript x',
	'Select-Object -Property * -Wait',
	'Format-Table -Wait',
]

describe('a PowerShell line that only reads', () => {
	it('keeps both sets large', () => {
		expect(READ_ONLY.length).toBeGreaterThanOrEqual(40)
		expect(NOT_READ_ONLY.length).toBeGreaterThanOrEqual(40)
	})

	for (const line of READ_ONLY) {
		it(`is read-only: ${line}`, () => {
			expect(readOnly(line)).toBe(true)
		})
	}

	for (const line of NOT_READ_ONLY) {
		it(`is not read-only: ${JSON.stringify(line)}`, () => {
			expect(readOnly(line)).toBe(false)
		})
	}
})

describe('the rules that depend on the host and the edition', () => {
	it('reads `2>&1` only on PowerShell 7', () => {
		expect(readOnly('git status 2>&1', { edition: '7' })).toBe(true)
		expect(readOnly('git status 2>&1', { edition: '5.1' })).toBe(false)
	})

	it('reads `&&` only on PowerShell 7', () => {
		expect(readOnly('Get-Location && Get-Date', { edition: '5.1' })).toBe(false)
	})

	it('on Windows PowerShell 5.1 a program is not vouched for when the folder holds a file of its name', () => {
		expect(readOnly('git status', { edition: '5.1', files: [] })).toBe(true)
		expect(readOnly('git status', { edition: '5.1', files: ['GIT.EXE'] })).toBe(false)
		expect(readOnly('git status', { edition: '5.1', files: ['git.cmd'] })).toBe(false)
		expect(readOnly('git status', { edition: '5.1', files: ['git.ps1'] })).toBe(false)
	})

	it('does not look in the folder on PowerShell 7', () => {
		expect(readOnly('git status', { edition: '7', files: ['git.exe'] })).toBe(true)
	})

	it('a program is not vouched for on 5.1 when the folder cannot be read', () => {
		const line = 'git status'
		expect(
			isReadOnlyPowerShellLine(line, {
				edition: '5.1',
				directory: WORK,
				listDirectory: () => {
					throw new Error('denied')
				},
			}),
		).toBe(false)
	})

	it('a program a plugin supplies is not the plain program', () => {
		expect(readOnly('git status', { plugin: 'git' })).toBe(false)
	})

	it('a program is not vouched for on 5.1 with no folder to look in', () => {
		expect(isReadOnlyPowerShellLine('git status', { edition: '5.1', windows: true })).toBe(false)
	})

	it('on a host where `ls` and `cat` are programs, only full cmdlet names read', () => {
		expect(readOnly('ls', { windows: false })).toBe(false)
		expect(readOnly('cat a', { windows: false })).toBe(false)
		expect(readOnly('Get-ChildItem', { windows: false })).toBe(true)
	})

	it('git beside a folder change is not read-only', () => {
		expect(readOnly('cd sub; git status')).toBe(false)
		expect(readOnly('Set-Location sub; git log')).toBe(false)
	})
})

describe('path operands', () => {
	it('lists the operands of the commands it knows', () => {
		expect(
			powershellPathOperands('Get-Content a.txt; Get-ChildItem -Path src -Force; Remove-Item x', {
				edition: '7',
				windows: true,
			}),
		).toEqual(['a.txt', 'src'])
	})

	it('lists none for a line it cannot read', () => {
		expect(powershellPathOperands('Get-Content $x', { edition: '7', windows: true })).toEqual([])
	})

	it('names what is wrong with a path', () => {
		expect(powershellPathProblem('\\\\h\\s', false)).toBe('a network or device path')
		expect(powershellPathProblem('HKLM:\\x', false)).toBe('a provider path')
		expect(powershellPathProblem('C:x', false)).toBe('a drive-relative path')
		expect(powershellPathProblem('C:\\a.txt:s', false)).toBe('an alternate data stream')
		expect(powershellPathProblem('a\\NUL.txt', false)).toBe('a reserved device name')
		expect(powershellPathProblem('PROGRA~1', false)).toBe('a short 8.3 name')
		expect(powershellPathProblem('a.', false)).toBe('a name that ends with a dot or a space')
		expect(powershellPathProblem('*.ts', false)).toBe('a wildcard where this reader takes none')
		expect(powershellPathProblem('*.ts', true)).toBeUndefined()
		expect(powershellPathProblem('C:\\Users\\me', false)).toBeUndefined()
		expect(powershellPathProblem('..', false)).toBeUndefined()
		expect(powershellPathProblem('C:\\', false)).toBeUndefined()
	})
})
