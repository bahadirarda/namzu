import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PtyModule, PtyProcess } from '../../../sandbox/terminal.js'
import { BackgroundJobRegistry, JobInputRefusedError } from '../registry.js'

/**
 * What may be typed into a command that runs in a terminal. The terminal here
 * is a stand-in that records what reaches the program; how it reads (whole
 * lines, hidden typing) is what each case says it is.
 */

const mode = vi.hoisted(() => ({
	read: async () => ({ lines: false, hidden: false }),
}))

vi.mock('../terminal-command.js', async (actual) => ({
	...(await actual<typeof import('../terminal-command.js')>()),
	terminalMode: () => mode.read(),
}))

beforeEach(() => {
	mode.read = async () => ({ lines: false, hidden: false })
})

/** A terminal with no process of its own, so nothing is ever signalled. */
function fakeTerminal() {
	const written: string[] = []
	let data: (chunk: string) => void = () => {}
	let exit: (event: { exitCode: number }) => void = () => {}
	const process: PtyProcess = {
		ptsName: '/dev/ttys999',
		write: (text) => written.push(text),
		resize: () => {},
		onData: (listener) => {
			data = listener
			return { dispose: () => {} }
		},
		onExit: (listener) => {
			exit = listener
			return { dispose: () => {} }
		},
		kill: () => exit({ exitCode: 130 }),
	}
	const pty: PtyModule = { spawn: () => process }
	return {
		written,
		pty,
		print: (text: string) => data(text),
		end: (exitCode: number) => exit({ exitCode }),
	}
}

/** A command in a terminal, kept as a job. */
async function job(options: { maxBytes?: number } = {}) {
	const terminal = fakeTerminal()
	const registry = new BackgroundJobRegistry({
		ptyLoader: async () => terminal.pty,
		...(options.maxBytes ? { maxOutputBytesPerJob: options.maxBytes } : {}),
	})
	const command = await registry.openTerminal({
		owner: 'turn',
		command: 'generator',
		workingDirectory: process.cwd(),
	})
	const { id } = command.keep({ shown: '' })
	return { registry, terminal, id }
}

const refusal = async (written: Promise<void>) => {
	const error = await written.then(
		() => undefined,
		(reason: unknown) => reason,
	)
	expect(error).toBeInstanceOf(JobInputRefusedError)
	return (error as JobInputRefusedError).reason
}

const CTRL_C = String.fromCharCode(3)
const CTRL_U = String.fromCharCode(21)
const DELETE = String.fromCharCode(127)
const LINE = process.platform === 'linux' ? 4095 : 1023

describe.skipIf(process.platform === 'win32')('typing into a terminal', () => {
	it('writes nothing while the terminal hides what is typed, and still lets Ctrl-C stop it', async () => {
		const { registry, terminal, id } = await job()
		mode.read = async () => ({ lines: true, hidden: true })

		expect(await refusal(registry.writeInput(id, 'hunter2\n'))).toBe('hidden')
		expect(terminal.written).toEqual([])

		await registry.writeInput(id, CTRL_C)
		expect(terminal.written).toEqual([CTRL_C])
	})

	it('writes nothing when whether it hides typing cannot be found out', async () => {
		const { registry, terminal, id } = await job()
		mode.read = async () => {
			throw new Error('no stty')
		}

		expect(await refusal(registry.writeInput(id, 'yes\n'))).toBe('unchecked')
		expect(terminal.written).toEqual([])
	})

	it('writes nothing for a reply stopped while the terminal was being asked', async () => {
		const { registry, terminal, id } = await job()
		const stop = new AbortController()
		mode.read = async () => {
			stop.abort(new Error('stopped'))
			return { lines: false, hidden: false }
		}

		await expect(registry.writeInput(id, 'deploy\n', stop.signal)).rejects.toThrow('stopped')
		expect(terminal.written).toEqual([])
	})

	it('writes nothing into a command that ended while the terminal was being asked', async () => {
		const { registry, terminal, id } = await job()
		mode.read = async () => {
			terminal.end(0)
			return { lines: false, hidden: false }
		}

		expect(await refusal(registry.writeInput(id, 'deploy\n'))).toBe('ended')
		expect(terminal.written).toEqual([])
	})

	it('takes one line at a time from a program that reads whole lines', async () => {
		const { registry, terminal, id } = await job()
		mode.read = async () => ({ lines: true, hidden: false })

		expect(await refusal(registry.writeInput(id, 'yes\nhunter2\n'))).toBe('lines')
		expect(terminal.written).toEqual([])

		await registry.writeInput(id, 'yes\n')
		expect(terminal.written).toEqual(['yes\n'])
	})

	it('refuses the part of a line that would be lost past the terminal’s buffer', async () => {
		const { registry, terminal, id } = await job()
		mode.read = async () => ({ lines: true, hidden: false })

		await registry.writeInput(id, 'a'.repeat(LINE - 1))
		expect(await refusal(registry.writeInput(id, 'bb'))).toBe('long')
		// Delete takes one back and Ctrl-U throws the line away, so both make room.
		await registry.writeInput(id, `${DELETE}bb`)
		await registry.writeInput(id, `${CTRL_U}c`)
		await registry.writeInput(id, 'd\n')

		expect(terminal.written).toHaveLength(4)
	})

	it('gives the model each part of the output once, keeping the start of a long answer', async () => {
		const { registry, terminal, id } = await job({ maxBytes: 64 })
		terminal.print(`first line\n${'x'.repeat(200)}\nlast line\n`)

		const read = registry.readUnread(id)
		expect(read.chunk).toContain('first line')
		expect(read.chunk).toContain('last line')
		terminal.print('after\n')
		expect(registry.readUnread(id).chunk).toBe('after\n')
	})
})
