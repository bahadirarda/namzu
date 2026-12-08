import { describe, expect, it } from 'vitest'

import { isReadOnlyPowerShellLine } from '../../../authorization/powershell-readonly.js'
import { powershellEscalations } from '../path-escalation.js'

/**
 * Attack round 3: a PowerShell line that reaches a place outside the folders, or a person-only place,
 * through a program's argument, a command the reader's table does not hold, or a name built from a
 * home-folder variable.
 */
const windows = (line: string) =>
	powershellEscalations(line, {
		roots: ['C:\\work\\repo'],
		cwd: 'C:\\work\\repo',
		reviewOutside: true,
		edition: '7',
		platform: 'win32',
	})

describe('a program argument that names a place outside the folders', () => {
	it.each([
		'rg password ..\\..',
		'rg password C:\\Users\\a\\.ssh',
		'git -C ..\\.. log',
		'git -C C:\\other status',
		'git --git-dir=C:\\other\\.git log',
		'git log -- ..\\x',
		'git grep x -- ..\\..',
		'git diff --no-index C:\\a C:\\b',
		'..\\..\\tool.exe --version',
		'node ..\\..\\x.js',
		'Copy-Item C:\\Windows\\win.ini .',
		'Set-Content ..\\..\\x hi',
		'Get-Date; Copy-Item .\\a C:\\Users\\a\\Desktop\\a',
	])('is outside: %s', async (line) => {
		expect((await windows(line)).outsidePaths.length).toBeGreaterThan(0)
	})

	it.each([
		'git status',
		'git log origin/main..HEAD',
		'git show HEAD:src/a.ts',
		'git commit -m "fix: a/b"',
		'rg password src\\lib',
		'git -C . log',
		'Invoke-WebRequest https://example.com/a/b -OutFile out.txt',
		'node src\\x.js',
	])('is inside: %s', async (line) => {
		expect((await windows(line)).outsidePaths).toEqual([])
	})
})

describe('a write to a person-only place, however the home folder is spelled', () => {
	it.each([
		'Set-Content ~\\.ssh\\config hi',
		'Add-Content $HOME\\.ssh\\authorized_keys hi',
		'Add-Content $env:USERPROFILE\\.ssh\\authorized_keys hi',
		'Add-Content ${env:USERPROFILE}\\.ssh\\authorized_keys hi',
		'"x" | Out-File $HOME\\.ssh\\config',
		'"x" > $HOME\\.aws\\credentials',
		'Set-Content $PROFILE "iex x"',
		'Add-Content $PROFILE.CurrentUserAllHosts "x"',
		'sc $HOME\\.npmrc x',
		'ac ~\\.ssh\\config x',
		'Remove-Item $HOME\\.ssh\\config',
		'rm ~\\.ssh\\config',
	])('is reported as protected: %s', async (line) => {
		expect((await windows(line)).protectedPaths.length).toBeGreaterThan(0)
	})

	it('is reported when outside paths are not reviewed too', async () => {
		const found = await powershellEscalations('Set-Content $HOME\\.ssh\\config x', {
			roots: ['C:\\work\\repo'],
			cwd: 'C:\\work\\repo',
			reviewOutside: false,
			edition: '7',
			platform: 'win32',
		})
		expect(found.protectedPaths.length).toBeGreaterThan(0)
	})

	it.each(['Get-Date', 'Set-Content a.txt hi', 'Write-Output $HOME'])(
		'reports nothing for %s',
		async (line) => {
			expect((await windows(line)).protectedPaths).toEqual([])
		},
	)
})

describe('an empty program argument is not read-only', () => {
	it.each(["git log ''", "git diff '' x", 'git log ""'])('%s', (line) => {
		for (const edition of ['5.1', '7'] as const)
			expect(
				isReadOnlyPowerShellLine(line, {
					edition,
					windows: true,
					directory: '/work/app',
					listDirectory: () => [],
				}),
			).toBe(false)
	})
})
