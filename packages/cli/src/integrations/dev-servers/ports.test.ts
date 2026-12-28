import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'

import {
	type ReadCommand,
	listenersOf,
	ownershipOf,
	parseLsof,
	parseNetstat,
	parseSs,
	parseTasklist,
	portReserved,
	portsOf,
} from './ports.js'

/** Answers by the program and its last argument; anything else is a program that failed. */
const answering =
	(answers: Record<string, string>): ReadCommand =>
	async (program, args) =>
		answers[`${program} ${args.at(-1)}`]

describe('who holds a port', () => {
	it('reads lsof, ss, netstat and tasklist', () => {
		expect(parseLsof('p41\ncnode\nf23\np42\ncpython3\n')).toEqual([
			{ pid: 41, name: 'node' },
			{ pid: 42, name: 'python3' },
		])
		expect(
			parseSs('LISTEN 0 511 *:3000 *:* users:(("node",pid=41,fd=19),("node",pid=43,fd=19))\n'),
		).toEqual([
			{ pid: 41, name: 'node' },
			{ pid: 43, name: 'node' },
		])
		const table = [
			'  Proto  Local Address          Foreign Address        State           PID',
			'  TCP    0.0.0.0:3000           0.0.0.0:0              ABH\u00d6REN         1204',
			'  TCP    [::]:3000              [::]:0                 LISTENING       1204',
			'  TCP    127.0.0.1:52000        127.0.0.1:3000         ESTABLISHED     77',
			'  TCP    0.0.0.0:30001          0.0.0.0:0              LISTENING       99',
			'  UDP    0.0.0.0:3000           *:*                                    5',
		].join('\r\n')
		expect(parseNetstat(table, 3000)).toEqual([1204])
		expect(parseTasklist('"node.exe","1204","Console","1","10,000 K"\r\n')).toBe('node.exe')
		expect(parseTasklist('INFO: No tasks are running.\r\n')).toBeUndefined()
	})

	it('falls back to ss on Linux, and says nothing where it cannot read', async () => {
		const ss = answering({ 'ss sport = :3000': 'users:(("node",pid=41,fd=19))' })
		expect(await listenersOf(3000, 'linux', ss)).toEqual([{ pid: 41, name: 'node' }])
		expect(await listenersOf(3000, 'darwin', ss)).toEqual([])
		expect(await listenersOf(3000, 'win32', ss)).toEqual([])
	})

	it('follows a listener to the command that started it', async () => {
		const ps = answering({ 'ps 50': ' 40 30\n', 'ps 40': ' 1 30\n', 'ps 60': ' 1 60\n' })
		// Its group is the command's, or a parent is the command.
		expect(await ownershipOf(50, 30, 'linux', ps)).toBe('ours')
		expect(await ownershipOf(50, 40, 'linux', ps)).toBe('ours')
		expect(await ownershipOf(60, 30, 'linux', ps)).toBe('foreign')
		expect(await ownershipOf(70, 30, 'linux', ps)).toBe('unknown')
	})

	it('never calls a Windows process foreign: a parent may be gone', async () => {
		const parents: ReadCommand = async (_program, args) =>
			args.at(-1)?.includes('ProcessId=50)') || args.at(-1)?.includes("ProcessId=50'")
				? '40\r\n'
				: ''
		expect(await ownershipOf(50, 40, 'win32', parents)).toBe('ours')
		expect(await ownershipOf(50, 30, 'win32', parents)).toBe('unknown')
	})

	it('lists the ports of a command’s own processes, and none where it cannot read', async () => {
		const lsof = answering({
			'lsof -Fn': 'p41\nf23\nn*:5173\np42\nn127.0.0.1:24678\nn[::1]:5173\n',
		})
		expect(await portsOf(30, 'darwin', lsof)).toEqual([5173, 24678])
		expect(await portsOf(30, 'darwin', answering({}))).toEqual([])

		const ss = answering({
			'ss -ltnpH': [
				'LISTEN 0 511 *:5173 *:* users:(("node",pid=41,fd=19))',
				'LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("other",pid=60,fd=3))',
			].join('\n'),
			'ps 41': ' 30\n',
			'ps 60': ' 60\n',
		})
		expect(await portsOf(30, 'linux', ss)).toEqual([5173])

		const windows: ReadCommand = async (program) =>
			program === 'netstat'
				? [
						'  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING       50',
						'  TCP    [::]:80                [::]:0                 LISTENING       9000',
					].join('\r\n')
				: '30 8\r\n40 30\r\n50 40\r\n9000 8\r\n'
		expect(await portsOf(30, 'win32', windows)).toEqual([5173])
	})

	it('does not call a port reserved that is free, or only taken', async () => {
		const server = createServer()
		await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
		const address = server.address()
		const port = typeof address === 'object' && address ? address.port : 0
		try {
			expect(await portReserved(port)).toBe(false)
		} finally {
			await new Promise((closed) => server.close(closed))
		}
		expect(await portReserved(port)).toBe(false)
		expect(await portReserved(80, 'darwin')).toBe(false)
	})
})
