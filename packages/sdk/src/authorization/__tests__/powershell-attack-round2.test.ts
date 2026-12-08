import { describe, expect, it } from 'vitest'

import { lexPowerShellLine } from '../powershell-lexer.js'
import { isReadOnlyPowerShellLine } from '../powershell-readonly.js'

function readOnly(
	line: string,
	edition: '5.1' | '7' = '7',
	listed: readonly string[] = [],
): boolean {
	return isReadOnlyPowerShellLine(line, {
		edition,
		windows: true,
		directory: '/work/app',
		listDirectory: () => listed,
	})
}

describe('attack round 2: end of parameters', () => {
	it.each([
		"Get-ItemProperty -- '\\\\server\\share'",
		'Get-ItemProperty -- \\\\server\\share',
		"Join-Path -Resolve -- '\\\\server\\share' x",
		'Get-ItemProperty -Name x -- \\\\server\\share',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
		expect(readOnly(line, '5.1')).toBe(false)
	})
})

describe('attack round 2: a program argument that is a network or device path', () => {
	it.each([
		"rg foo '\\\\server\\share'",
		"rg foo '\\??\\UNC\\server\\share'",
		'rg foo \\??\\UNC\\server\\share',
		"rg foo '/\\server\\share'",
		"git -C '\\\\server\\share' status",
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
	})
})

describe('attack round 2: a pipe that starts a line', () => {
	it.each([
		"Write-Output '\\\\server\\share'\n| Get-Content",
		"Write-Output '\\\\server\\share'\r\n| Get-ChildItem",
		'Get-Process;| Get-Content x',
		'| Get-Content x',
	])('is not read-only: %j', (line) => {
		expect(readOnly(line)).toBe(false)
	})

	it('does not lex a command behind a pipe with nothing before it', () => {
		expect(lexPowerShellLine('| Get-Content x', { edition: '7' }).complete).toBe(false)
		expect(lexPowerShellLine('Get-Process\n| Sort-Object', { edition: '7' }).complete).toBe(false)
	})

	it('still reads a pipe at the end of a line', () => {
		expect(readOnly('Get-ChildItem |\nSort-Object Name')).toBe(true)
	})
})

describe('attack round 2: a property that holds a path, piped into a path reader', () => {
	it.each([
		'Get-ChildItem | Select-Object -ExpandProperty LinkTarget | Get-Content',
		'Get-ChildItem | Select-Object -ExpandProperty Target | Get-ChildItem',
		'Get-ChildItem | Select-Object -ExpandProperty LinkTarget | Test-Path',
	])('is not read-only: %s', (line) => {
		expect(readOnly(line)).toBe(false)
	})

	it('still lets a lister feed a reader and a filter through', () => {
		expect(readOnly('Get-ChildItem | Select-Object -First 3 | Get-Content')).toBe(true)
	})
})

describe('attack round 2: many short sleeps', () => {
	it('is not read-only when the sleeps add up past the limit', () => {
		expect(readOnly(Array.from({ length: 200 }, () => 'sleep 10').join('; '))).toBe(false)
		expect(readOnly('Start-Sleep 6; Start-Sleep 6')).toBe(false)
	})

	it('still reads a short sleep', () => {
		expect(readOnly('Start-Sleep 4; Start-Sleep 5')).toBe(true)
	})
})

describe('attack round 2: a folder change on Windows PowerShell 5.1, then a program', () => {
	it.each(['cd sub; hostname', 'Set-Location sub; whoami', 'cd sub; git status'])(
		'is not read-only on 5.1: %s',
		(line) => {
			expect(readOnly(line, '5.1')).toBe(false)
		},
	)

	it('keeps a folder change alone, and a program alone', () => {
		expect(readOnly('cd sub; Get-ChildItem', '5.1')).toBe(true)
		expect(readOnly('hostname', '5.1')).toBe(true)
	})
})
