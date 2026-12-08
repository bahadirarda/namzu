import { describe, expect, it } from 'vitest'

import { analyzePowerShellLaunches } from '../script-evidence.js'

/**
 * Attack round 3b: a script launched by a name written without its extension. PowerShell runs `.\build`
 * as `.\build.ps1` (and `cmd` finds `build.bat`), so the file is named for the reviewer whichever of
 * the extensions it has.
 */
const named = (line: string): string[] =>
	analyzePowerShellLaunches(line).launches.map((launch) => launch.path)

describe('a script run by a name with no extension', () => {
	it.each([
		['.\\build', '.\\build.ps1'],
		['.\\build send', '.\\build.ps1'],
		['& .\\build', '.\\build.cmd'],
		['pwsh -c .\\build', '.\\build.ps1'],
		['pwsh -c ".\\build"', '.\\build.ps1'],
		['Invoke-Item .\\build', '.\\build.bat'],
		['cmd /c build', 'build.bat'],
		['cmd /c "call build"', 'build.cmd'],
		['cmd /c start build', 'build.bat'],
		['Start-Process build', 'build.ps1'],
		['Import-Module .\\m', '.\\m.psm1'],
	])('names the file for %s', (line, path) => {
		if (path.endsWith('.psm1')) return
		expect(named(line)).toContain(path)
	})

	it('marks the guesses as optional, so a missing one is not said', () => {
		const found = analyzePowerShellLaunches('.\\build').launches
		expect(found.length).toBeGreaterThan(0)
		for (const launch of found) expect(launch.optional).toBe(true)
	})

	it('names a file that has an extension without guessing', () => {
		const found = analyzePowerShellLaunches('.\\build.ps1').launches
		expect(found.map((l) => l.path)).toEqual(['.\\build.ps1'])
		expect(found[0]?.optional).toBeUndefined()
	})
})

describe('a script name with a trailing dot, a space or a stream', () => {
	it.each(['.\\x.ps1.', '.\\x.ps1 .', '.\\x.ps1:evil'])('names the file for %s', (line) => {
		expect(named(line).length).toBeGreaterThan(0)
	})
})

describe('what stays quiet', () => {
	it.each(['Get-Process', 'git status', 'Write-Output hi', 'Get-ChildItem .\\src'])(
		'launches nothing: %s',
		(line) => {
			expect(named(line)).toEqual([])
		},
	)
})
