import { describe, expect, it } from 'vitest'

import {
	type ProcessRow,
	commandPrograms,
	parseProcessRows,
	pidsWithEnvironment,
} from './mac-processes.js'

const row = (pid: number, ppid: number, pgid: number, program = '/opt/x/bin/node'): ProcessRow => ({
	pid,
	ppid,
	pgid,
	started: 'Sat Dec 26 07:12:35 2026',
	program,
})

/** This process (50) under a terminal (40), and the command it started (100, its own group). */
const HOST = [row(40, 1, 40, '/bin/zsh'), row(50, 40, 50)]
const SHELL = row(100, 50, 100, '/bin/bash')

describe('parseProcessRows', () => {
	it('reads the columns, a program path with spaces included', () => {
		const rows = parseProcessRows(
			[
				'    1     0     1 Thu Jan  1 02:11:23 1970     /sbin/launchd',
				'  276     1   276 Sat Dec 26 07:12:35 2026     /Applications/Some App.app/Contents/MacOS/Some App',
				'garbage that is not a row',
				'',
			].join('\n'),
		)
		expect(rows).toEqual([
			{ pid: 1, ppid: 0, pgid: 1, started: 'Thu Jan  1 02:11:23 1970', program: '/sbin/launchd' },
			{
				pid: 276,
				ppid: 1,
				pgid: 276,
				started: 'Sat Dec 26 07:12:35 2026',
				program: '/Applications/Some App.app/Contents/MacOS/Some App',
			},
		])
	})
})

describe('pidsWithEnvironment', () => {
	it('matches the whole entry only, wherever it stands in the line', () => {
		const listing = [
			'  10 node a.js NAMZU_SHELL_TAG=abc HOME=/x',
			'  11 node b.js HOME=/x NAMZU_SHELL_TAG=abc',
			'  12 node c.js NAMZU_SHELL_TAG=abcd',
			'  13 node d.js NAMZU_SHELL_TAG=other',
		].join('\n')
		expect(pidsWithEnvironment(listing, 'NAMZU_SHELL_TAG=abc')).toEqual([10, 11])
	})
})

describe('commandPrograms', () => {
	it('finds a descendant in a session of its own by its parents', () => {
		const rows = [...HOST, SHELL, row(101, 100, 100), row(102, 101, 102, '/bin/sleep')]
		const { outside, found } = commandPrograms({ rows, root: 100, group: 100, self: 50 })
		expect(outside).toEqual([102])
		expect([...found.keys()]).toEqual([101, 102])
	})

	it('leaves a program another command left running', () => {
		// Its shell has ended, so the system's first process is its parent.
		const rows = [...HOST, SHELL, row(200, 1, 90, '/opt/x/bin/node')]
		expect(commandPrograms({ rows, root: 100, group: 100, tagged: [], self: 50 }).outside).toEqual(
			[],
		)
	})

	it('finds by the tag one whose parent has ended, and what it started', () => {
		const rows = [...HOST, SHELL, row(300, 1, 299), row(301, 300, 301, '/bin/sleep')]
		const { outside } = commandPrograms({
			rows,
			root: 100,
			group: 100,
			tagged: [300],
			self: 50,
		})
		expect(outside).toEqual([300, 301])
	})

	it('leaves an application the command opened, and the processes of that application', () => {
		const app = '/Applications/Some Browser.app/Contents'
		const rows = [
			...HOST,
			SHELL,
			row(400, 1, 400, `${app}/MacOS/Some Browser`),
			row(
				401,
				400,
				400,
				`${app}/Frameworks/Some.framework/Helpers/Some Helper.app/Contents/MacOS/Some Helper`,
			),
			row(402, 1, 402, `${app}/Frameworks/Some.framework/Helpers/crash_handler`),
		]
		expect(
			commandPrograms({ rows, root: 100, group: 100, tagged: [400, 401, 402], self: 50 }).outside,
		).toEqual([])
	})

	it('does not take what this process’s own program runs for an application', () => {
		const contents = '/Applications/Namzu.app/Contents'
		const runtime = `${contents}/MacOS/Namzu`
		// As the app's `node` command words it.
		const rows = [
			...HOST,
			SHELL,
			row(450, 1, 450, `${contents}/Resources/toolchain/bin/../../../MacOS/Namzu`),
		]
		const found = (params: { runtime?: string }) =>
			commandPrograms({
				rows,
				root: 100,
				group: 100,
				tagged: [450],
				self: 50,
				...params,
			}).outside
		expect(found({ runtime })).toEqual([450])
		expect(found({})).toEqual([])
	})

	it('takes a developer bundle’s tools for programs, and its applications for applications', () => {
		const developer = '/Applications/Xcode.app/Contents/Developer'
		const rows = [
			...HOST,
			SHELL,
			row(460, 1, 460, `${developer}/usr/bin/git`),
			row(461, 1, 461, `${developer}/Applications/Simulator.app/Contents/MacOS/Simulator`),
		]
		expect(
			commandPrograms({ rows, root: 100, group: 100, tagged: [460, 461], self: 50 }).outside,
		).toEqual([460])
	})

	it('does not take a language runtime shipped as a bundle for an application', () => {
		const runtime =
			'/opt/x/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python'
		const rows = [...HOST, SHELL, row(500, 1, 500, runtime)]
		expect(
			commandPrograms({ rows, root: 100, group: 100, tagged: [500], self: 50 }).outside,
		).toEqual([500])
	})

	it('stops a directly started application, which the parents name', () => {
		const rows = [...HOST, SHELL, row(600, 100, 600, '/w/dist/Tool.app/Contents/MacOS/Tool')]
		expect(commandPrograms({ rows, root: 100, group: 100, self: 50 }).outside).toEqual([600])
	})

	it('finds again what an earlier signal found, unless the pid is another process now', () => {
		const rows = [...HOST, row(102, 1, 102), row(103, 1, 103)]
		const known = new Map([
			[102, 'Sat Dec 26 07:12:35 2026'],
			[103, 'Fri Dec 25 01:00:00 2026'],
		])
		expect(commandPrograms({ rows, group: 100, known, self: 50 }).outside).toEqual([102])
	})

	it('never names this process or what started it', () => {
		const rows = [...HOST, SHELL, row(101, 100, 100)]
		const everything = commandPrograms({
			rows,
			root: 40,
			group: 100,
			tagged: [40, 50],
			self: 50,
		})
		expect(everything.outside).toEqual([])
		expect(everything.found.has(40)).toBe(false)
		expect(everything.found.has(50)).toBe(false)
	})
})
