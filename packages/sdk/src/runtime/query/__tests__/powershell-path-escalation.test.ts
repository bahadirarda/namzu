import { describe, expect, it } from 'vitest'

import { powershellEscalations } from '../path-escalation.js'

const windows = (line: string) =>
	powershellEscalations(line, {
		roots: ['C:\\work\\repo'],
		cwd: 'C:\\work\\repo',
		reviewOutside: true,
		edition: '7',
		platform: 'win32',
	})

const posix = (line: string) =>
	powershellEscalations(line, {
		roots: ['/work/repo'],
		cwd: '/work/repo',
		reviewOutside: true,
		edition: '7',
		platform: 'linux',
	})

describe('a PowerShell path outside the folders, on Windows', () => {
	it('is caught after the .. segments are folded away', async () => {
		expect((await windows('Get-Content C:\\a\\..\\..\\x')).outsidePaths).toEqual(['C:\\x'])
		expect((await windows('Get-Content C:\\work\\repo\\..\\..\\x')).outsidePaths).toEqual(['C:\\x'])
		expect((await windows('Get-Content ..\\other\\a.txt')).outsidePaths).toEqual([
			'C:\\work\\other\\a.txt',
		])
		expect((await windows('Get-Content .\\src\\..\\..\\..\\x')).outsidePaths).toEqual(['C:\\x'])
	})

	it('is let through when the .. segments stay inside', async () => {
		expect((await windows('Get-Content .\\src\\..\\README.md')).outsidePaths).toEqual([])
		expect((await windows('Get-Content C:\\work\\repo\\src\\..\\a.txt')).outsidePaths).toEqual([])
	})

	it('is compared without regard to case', async () => {
		expect((await windows('Get-Content c:\\WORK\\Repo\\a.txt')).outsidePaths).toEqual([])
		expect((await windows('Get-Content c:\\WORK\\Repo2\\a.txt')).outsidePaths).toHaveLength(1)
	})

	it('reads a wildcard from the folder before it', async () => {
		expect((await windows('Get-ChildItem C:\\work\\repo\\..\\*')).outsidePaths).toHaveLength(1)
		expect((await windows('Get-ChildItem C:\\work\\repo\\src\\*.ts')).outsidePaths).toEqual([])
	})
})

describe('a PowerShell path outside the folders, on a POSIX system', () => {
	it('reads a backslash as a separator and folds the .. segments', async () => {
		expect((await posix('Get-Content ..\\..\\etc\\passwd')).outsidePaths).toEqual(['/etc/passwd'])
		expect((await posix('Get-Content src\\..\\a.txt')).outsidePaths).toEqual([])
		expect((await posix('Get-Content ../../etc/passwd')).outsidePaths).toEqual(['/etc/passwd'])
	})

	it('treats a drive path as outside, since nothing there is inside', async () => {
		expect((await posix('Get-Content C:\\Windows\\win.ini')).outsidePaths).toEqual([
			'C:\\Windows\\win.ini',
		])
	})
})
