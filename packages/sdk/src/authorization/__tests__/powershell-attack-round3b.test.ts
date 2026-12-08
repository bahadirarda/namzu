import { describe, expect, it } from 'vitest'

import { findDangerousPowerShell } from '../powershell-dangerous.js'
import { isReadOnlyPowerShellLine, powershellPathProblem } from '../powershell-readonly.js'

function readOnly(line: string, edition: '5.1' | '7' = '7'): boolean {
	return isReadOnlyPowerShellLine(line, {
		edition,
		windows: true,
		directory: '/work/app',
		listDirectory: () => [],
	})
}

/**
 * Attack round 3b: a path segment that Windows reads as another name than the text says, and a
 * recursive listing that follows links out of the folder.
 */
describe('a name that ends with a dot or a space in the middle of a path', () => {
	it.each([
		'Get-Content a.\\..\\..\\x',
		'Get-ChildItem ...\\x',
		'Get-ChildItem x\\...\\..\\..\\y',
		"Get-Content 'a \\..\\..\\x'",
		'Test-Path sub.\\x',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
		expect(readOnly(line, '5.1')).toBe(false)
	})

	it('names the problem', () => {
		expect(powershellPathProblem('a.\\b', false)).toBeDefined()
		expect(powershellPathProblem('...\\b', false)).toBeDefined()
	})

	it('still reads dots that belong to a name', () => {
		expect(readOnly('Get-Content .\\src\\a.b.ts')).toBe(true)
		expect(readOnly('Get-ChildItem .\\..\\x')).toBe(true)
		expect(readOnly('Get-Content .github\\workflows\\ci.yml')).toBe(true)
	})
})

describe('a listing that follows links', () => {
	it('is not read-only with -FollowSymlink', () => {
		expect(readOnly('Get-ChildItem -Recurse -FollowSymlink')).toBe(false)
		expect(readOnly('Get-ChildItem -Recurse -FollowSymlink | Get-Content')).toBe(false)
	})

	it('still reads a plain recursive listing', () => {
		expect(readOnly('Get-ChildItem -Recurse -File')).toBe(true)
	})
})

describe('a removal named through a variable or a wrapper', () => {
	const options = {
		directory: 'C:\\work\\repo',
		home: 'C:\\Users\\me',
		platform: 'win32' as const,
		exists: () => false,
	}

	it.each([
		'Remove-Item -Recurse -Force $HOME',
		'rm -r -fo $env:USERPROFILE',
		'ri -r ${env:USERPROFILE}',
		'Remove-Item -Recurse "$HOME"',
		'Remove-Item -Recurse -Force $env:windir',
		'rm -r $env:SystemRoot',
		'Remove-Item -Recurse $env:SystemDrive\\',
		'Remove-Item -Recurse -Force $PWD',
		'Remove-Item -Recurse (Get-Location)',
		'Remove-Item -Recurse -Force ..',
		'Remove-Item -Recurse -Force ..\\..',
		'Remove-Item -Recurse /',
		'cmd /c rd /s /q C:\\Windows',
		'cmd /c "rd /s /q C:\\"',
		'cmd /c shutdown /s',
		'powershell -c "Remove-Item -Recurse -Force $HOME"',
		'pwsh -Command Remove-Item -Recurse C:\\Users',
		'format C: /q',
	])('is refused: %s', (line) => {
		expect(findDangerousPowerShell(line, options)).toBeDefined()
	})

	it.each([
		'Remove-Item -Recurse $HOME\\scratch\\out',
		'Remove-Item -Recurse -Force .\\dist',
		'Remove-Item -Recurse -Force ..\\sibling\\tmp',
		'cmd /c echo hi',
		'cmd /c rd /s /q build',
		'Remove-Item .\\a.txt',
	])('is left alone: %s', (line) => {
		expect(findDangerousPowerShell(line, options)).toBeUndefined()
	})
})
