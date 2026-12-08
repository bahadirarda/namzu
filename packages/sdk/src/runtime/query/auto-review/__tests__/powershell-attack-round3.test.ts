import { describe, expect, it } from 'vitest'

import { analyzePowerShellLaunches } from '../script-evidence.js'

/**
 * Attack round 3: a PowerShell line that runs a script file without the review text saying so. The
 * reviewer is shown the text of a local script a line launches; every spelling below launches one, and
 * each must either name the file or say that the launch could not be resolved.
 */
const named = (line: string): string[] =>
	analyzePowerShellLaunches(line).launches.map((launch) => launch.path)

describe('a script run from inside a block or a group', () => {
	it.each([
		'if ($true) { .\\x.ps1 }',
		'try { .\\x.ps1 } catch {}',
		'1 | ForEach-Object { & .\\x.ps1 }',
		'Invoke-Command { .\\x.ps1 }',
		'Start-Job { .\\x.ps1 }',
		'& { .\\x.ps1 }',
		'foreach ($i in 1) { .\\x.ps1 }',
		'(.\\x.ps1)',
	])('names the file for %s', (line) => {
		expect(named(line)).toContain('.\\x.ps1')
	})
})

describe('a script file read, then run as text', () => {
	it.each([
		'Get-Content .\\x.ps1 | iex',
		'Get-Content .\\x.ps1 -Raw | Invoke-Expression',
		'iex (Get-Content .\\x.ps1 -Raw)',
		'Invoke-Expression ([IO.File]::ReadAllText(".\\x.ps1"))',
	])('names the file and says the text is run for %s', (line) => {
		const found = analyzePowerShellLaunches(line)
		expect(found.unresolved.length).toBeGreaterThan(0)
		if (!line.includes('ReadAllText'))
			expect(found.launches.map((l) => l.path)).toContain('.\\x.ps1')
	})
})

describe('a script run through a program, a job or a module', () => {
	it.each([
		['pwsh -c "& .\\x.ps1"', '.\\x.ps1'],
		['powershell -Command ". .\\x.ps1"', '.\\x.ps1'],
		['cmd /c "call x.cmd"', 'x.cmd'],
		['node x.js', 'x.js'],
		['python x.py', 'x.py'],
		['wscript x.vbs', 'x.vbs'],
		['cscript //nologo x.js', 'x.js'],
		['.\\x.vbs', '.\\x.vbs'],
		['Invoke-Command -FilePath x.ps1', 'x.ps1'],
		['Start-Job -FilePath x.ps1', 'x.ps1'],
		['Import-Module .\\m.psm1', '.\\m.psm1'],
		['Set-Alias go .\\x.ps1; go', '.\\x.ps1'],
	])('names the file for %s', (line, path) => {
		expect(named(line)).toContain(path)
	})
})

describe('a launch through a value built at run time', () => {
	it.each([
		'[scriptblock]::Create((Get-Content x.ps1 -Raw)).Invoke()',
		'Get-ChildItem *.ps1 | ForEach-Object { & $_ }',
		'foreach ($f in $files) { . $f }',
		'$f = ".\\x.ps1"; & $f',
	])('is said to be unresolved: %s', (line) => {
		expect(analyzePowerShellLaunches(line).unresolved.length).toBeGreaterThan(0)
	})
})

describe('what stays quiet', () => {
	it.each([
		'Get-Content x.ps1',
		'Select-String -Pattern x -Path x.ps1',
		'git add x.ps1',
		'Write-Output "if (1) { 2 }"',
	])('does not launch anything: %s', (line) => {
		expect(named(line)).toEqual([])
	})
})
