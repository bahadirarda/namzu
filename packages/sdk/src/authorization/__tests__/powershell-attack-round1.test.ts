import { describe, expect, it } from 'vitest'

import { findDangerousPowerShell } from '../powershell-dangerous.js'
import { lexPowerShellLine } from '../powershell-lexer.js'
import {
	isReadOnlyPowerShellLine,
	powershellPathOperands,
	powershellPathProblem,
} from '../powershell-readonly.js'

function readOnly(line: string, edition: '5.1' | '7' = '7'): boolean {
	return isReadOnlyPowerShellLine(line, {
		edition,
		windows: true,
		directory: '/work/app',
		listDirectory: () => [],
	})
}

describe('attack round 1: network and device paths', () => {
	it.each([
		'Get-Content /\\server\\share\\f',
		'Get-Content \\/server\\share\\f',
		'Get-ChildItem \\??\\UNC\\server\\share',
		'Get-ChildItem \\\\?\\UNC\\server\\share',
		'Get-ChildItem //server/share',
		'Select-String -Pattern x /\\server\\share\\f',
		'Test-Path /\\server\\share',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
	})

	it('names the reserved device spellings with a superscript digit', () => {
		expect(powershellPathProblem('COM\u00b9', false)).toBeDefined()
		expect(powershellPathProblem('lpt\u00b2.txt', false)).toBeDefined()
		expect(powershellPathProblem('CONIN$', false)).toBeDefined()
	})
})

describe('attack round 1: a path named by an unnamed word', () => {
	it('checks the first unnamed word of Select-String when -Pattern is named', () => {
		expect(readOnly('Select-String -Pattern x \\\\server\\share\\f')).toBe(false)
		expect(readOnly('Select-String -Pattern x HKLM:\\Software')).toBe(false)
		expect(
			powershellPathOperands('Select-String -Pattern x C:\\a', { edition: '7', windows: true }),
		).toEqual(['C:\\a'])
	})

	it('still reads a pattern then a file', () => {
		expect(readOnly('Select-String TODO src\\a.ts')).toBe(true)
		expect(readOnly('Select-String -Pattern TODO src\\a.ts')).toBe(true)
		expect(readOnly('Select-String -Pattern TODO -Path src\\a.ts')).toBe(true)
	})
})

describe('attack round 1: a path that arrives through the pipeline', () => {
	it.each([
		"Write-Output '\\\\server\\share\\f' | Get-Content",
		"Write-Output '\\\\server\\share' | Get-ChildItem",
		"Write-Output 'HKLM:\\Software' | Get-Item",
		"Write-Output 'x' | Test-Path",
		'Get-Content paths.txt | Get-Content',
		'Get-Date | Resolve-Path',
		"Write-Output 'a' |\nGet-Content",
		'Get-ChildItem | Get-Content | Get-Item',
		'git ls-files | Get-Content',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
	})

	it('lets a lister of files feed a reader of files', () => {
		expect(readOnly('Get-ChildItem src | Get-Content')).toBe(true)
		expect(readOnly('Get-ChildItem src | Where-Object Name -like *.ts | Select-String TODO')).toBe(
			true,
		)
		expect(readOnly('Get-ChildItem src | Sort-Object Length | Get-FileHash')).toBe(true)
	})

	it('keeps a piped-in line piped after a trailing bar', () => {
		const lexed = lexPowerShellLine('Get-ChildItem |\nGet-Content', { edition: '7' })
		expect(lexed.commands.map((command) => [command.pipeline, command.position])).toEqual([
			[0, 0],
			[0, 1],
		])
	})
})

describe('attack round 1: program arguments', () => {
	it.each([
		'git log \'x" --output=pwn.txt "\'',
		"git log 'a b\\'",
		'rg \'a" --pre=evil "\' .',
		'git log "a b\\"',
	])('is not read-only on any edition: %s', (line) => {
		expect(readOnly(line, '7')).toBe(false)
		expect(readOnly(line, '5.1')).toBe(false)
	})
})

describe('attack round 1: waits', () => {
	it.each([
		'Start-Sleep -Seconds 1 -Milliseconds 99999',
		'Start-Sleep -Duration 5',
		'Start-Sleep 1 2000000',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
	})

	it('still allows a short wait', () => {
		expect(readOnly('Start-Sleep 2')).toBe(true)
		expect(readOnly('Start-Sleep -Milliseconds 500')).toBe(true)
	})
})

describe('attack round 1: look-alike and invisible characters', () => {
	it.each([
		'Get-Content a\u2028b',
		'Get-Content a\u2029b',
		'Get-Content\u00a0foo',
		'Get-Content\u3000foo',
		'Get-Content\u202ffoo',
		'Get-Content foo \u2013Raw',
		'Get-Content \u2018foo\u2019',
	])('is read as opaque: %s', (line) => {
		expect(lexPowerShellLine(line, { edition: '7' }).opaque).toBe(true)
		expect(readOnly(line)).toBe(false)
	})
})

describe('attack round 1: the floor sees the same folder under another spelling', () => {
	const options = {
		platform: 'win32' as const,
		directory: 'C:\\work',
		home: 'C:\\Users\\a',
		exists: () => false,
	}
	it.each([
		'Remove-Item -Recurse -Force C:\\\\Windows',
		'Remove-Item -Recurse -Force C:\\Windows\\.',
		'Remove-Item -Recurse -Force C:\\x\\..\\Windows\\System32',
		'Remove-Item -Recurse -Force C:/Windows/../Windows',
		'rm -r C:',
		'rm -r C:\\',
	])('refuses: %s', (line) => {
		expect(findDangerousPowerShell(line, options)).toBeDefined()
	})
})
