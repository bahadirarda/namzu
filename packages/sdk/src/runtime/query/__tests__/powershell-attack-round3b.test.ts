import { describe, expect, it } from 'vitest'

import { powershellEscalations } from '../path-escalation.js'

/**
 * Attack round 3b: a path that names a place outside the folders through the home folder spelled with a
 * backslash, or a `..` after a wildcard.
 */
const here = process.platform
const roots = here === 'win32' ? ['C:\\work\\repo'] : ['/work/repo']

const onThisHost = (line: string) =>
	powershellEscalations(line, {
		roots,
		cwd: roots[0] as string,
		reviewOutside: true,
		edition: '7',
		platform: here,
	})

const onWindows = (line: string) =>
	powershellEscalations(line, {
		roots: ['C:\\work\\repo'],
		cwd: 'C:\\work\\repo',
		reviewOutside: true,
		edition: '7',
		platform: 'win32',
	})

describe('the home folder spelled with a backslash', () => {
	it.each([
		'Get-Content ~\\.ssh\\id_rsa',
		'Get-Content ~/.ssh/id_rsa',
		'Get-ChildItem ~',
		'Select-String -Pattern x -Path ~\\.aws\\credentials',
		'rg token ~\\.config',
		'git -C ~ status',
	])('is outside on this host: %s', async (line) => {
		expect((await onThisHost(line)).outsidePaths.length).toBeGreaterThan(0)
	})

	it.each(['Get-Content ~\\x', 'Get-Content ~/x', 'rg a ~'])(
		'is outside when the home folder of another system is meant: %s',
		async (line) => {
			const found = await powershellEscalations(line, {
				roots: [process.platform === 'win32' ? '/work/repo' : 'C:\\work\\repo'],
				cwd: process.platform === 'win32' ? '/work/repo' : 'C:\\work\\repo',
				reviewOutside: true,
				edition: '7',
				platform: process.platform === 'win32' ? 'linux' : 'win32',
			})
			expect(found.outsidePaths.length).toBeGreaterThan(0)
		},
	)
})

describe('a .. after a wildcard', () => {
	it.each([
		'Get-ChildItem .\\*\\..\\..\\',
		'Get-ChildItem C:\\work\\repo\\*\\..\\..\\..\\Users',
		'Get-Content .\\*\\..\\..\\x',
		'Get-ChildItem src\\??\\..\\..\\..',
	])('is outside: %s', async (line) => {
		expect((await onWindows(line)).outsidePaths.length).toBeGreaterThan(0)
	})

	it.each(['Get-ChildItem .\\*\\src', 'Get-ChildItem .\\src\\..\\*.ts', 'Get-Content .\\*.md'])(
		'stays inside: %s',
		async (line) => {
			expect((await onWindows(line)).outsidePaths).toEqual([])
		},
	)
})

describe('a line the strict reader does not read in full', () => {
	it.each([
		'Set-Content ..\\..\\x $a',
		'Set-Content ..\\..\\x (Get-Date)',
		'$a = 1; Set-Content ..\\..\\x $a',
		'$x | Out-File C:\\Windows\\x',
		'Copy-Item .\\a "C:\\Users\\a\\Desktop\\$n"',
		'Set-Content -Path ..\\..\\x -Value "$a"',
		'echo $a > ..\\..\\x',
		'Set-Content $env:USERPROFILE\\x hi',
		'Set-Content "$env:TEMP\\x" hi',
		'Set-Content $PSScriptRoot\\..\\..\\x hi',
		'Set-Content (Join-Path .. x) hi',
	])('still reports the path it names: %s', async (line) => {
		expect((await onWindows(line)).outsidePaths.length).toBeGreaterThan(0)
	})

	it.each([
		'Get-ChildItem src | ForEach-Object { Set-Content $_.FullName x }',
		'foreach ($f in Get-ChildItem .\\src\\*.ts) { (Get-Content $f) -replace "a","b" | Set-Content $f }',
		'Set-Content .\\out\\$name.txt $x',
		'$x = Get-Content package.json | ConvertFrom-Json; $x.version',
		'Get-Process | Where-Object { $_.CPU -gt 10 }',
		'git commit -m "fix: a/b $x"',
	])('leaves an ordinary line alone: %s', async (line) => {
		expect((await onWindows(line)).outsidePaths).toEqual([])
	})
})
