import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { type AddressInfo, type Server, type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, onTestFailed, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { type HostPty, loadHostPty } from '../../terminal/pty.js'
import { HeadlessScreen } from '../../terminal/screen.js'
import { type Channel, detachKept, openKept, probeKept, stopKept } from '../client.js'
import { HeldElsewhere, type StartedKept, startKept } from '../launch.js'
import { ModeTracker } from '../modes.js'
import { socketAddressFits } from '../paths.js'
import type { HolderMessage } from '../protocol.js'
import {
	type KeptRecord,
	keptRecordPath,
	listKeptRecords,
	readKeptRecord,
	writeKeptRecord,
} from '../records.js'
import { keep } from '../start.js'

// Real processes on real pseudo-terminals. Every step waits for the output or the message it is
// about, so the time limit only catches a hang; it is long because each step starts a program.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const here = dirname(fileURLToPath(import.meta.url))
const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href
const HOLDER = ['--import', tsx, join(here, '..', 'holder-entry.ts')]
const BUILT_HOLDER = [join(here, '..', '..', '..', 'dist', 'keep-holder.js')]
const PROGRAM = join(here, 'held-program.mjs')
const VIEWER = join(here, 'view-program.ts')
const FRESH = new ModeTracker().restore()

let binding = process.platform !== 'win32'
try {
	await loadHostPty()
} catch {
	binding = false
}

/** Waits on what has arrived so far and then on what arrives, never on a clock. */
class Arrivals<T> {
	readonly all: T[] = []
	private wake: (() => void)[] = []
	push(value: T): void {
		this.all.push(value)
		this.changed()
	}
	changed(): void {
		for (const wake of this.wake.splice(0)) wake()
	}
	async until<R>(found: () => R | undefined | false): Promise<R> {
		for (;;) {
			const result = found()
			if (result !== undefined && result !== false) return result
			await new Promise<void>((resolve) => this.wake.push(resolve))
		}
	}
}

interface ProgramEvent {
	event: 'start' | 'size' | 'input' | 'hangup'
	cols?: number
	rows?: number
	data?: string
}

const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** The test's end of the held program's connection. */
async function watcher() {
	const events = new Arrivals<ProgramEvent>()
	let gone = false
	let held: Socket | undefined
	const server: Server = createServer((socket) => {
		held = socket
		let buffered = ''
		socket.setEncoding('utf8')
		socket.on('error', () => {})
		socket.on('data', (chunk: string) => {
			buffered += chunk
			const lines = buffered.split('\n')
			buffered = lines.pop() ?? ''
			for (const line of lines) events.push(JSON.parse(line) as ProgramEvent)
		})
		socket.on('close', () => {
			gone = true
			events.changed()
		})
	})
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
	cleanups.push(() => server.close())
	return {
		events,
		port: (server.address() as AddressInfo).port,
		gone: () => events.until(() => gone),
		/** Has the program print a terminal query, with no key of a viewer behind it. */
		query: () => held?.write('?'),
		event: (name: ProgramEvent['event'], match: (e: ProgramEvent) => boolean = () => true) =>
			events.until(() => events.all.find((e) => e.event === name && match(e))),
		typed: () =>
			events.all
				.filter((e) => e.event === 'input')
				.map((e) => e.data)
				.join(''),
	}
}

async function held(
	options: {
		home?: string
		env?: NodeJS.ProcessEnv
		holder?: string[]
		graceMs?: number
		conversationId?: string
	} = {},
) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'nk-')))
	cleanups.push(() => removeTempDir(root))
	const home = options.home ? join(root, options.home) : join(root, 'h')
	mkdirSync(home, { recursive: true })
	const program = await watcher()
	const started: StartedKept = await startKept({
		namzuHome: home,
		file: process.execPath,
		args: [PROGRAM],
		cwd: root,
		cols: 80,
		rows: 24,
		...(options.graceMs ? { stopGraceMs: options.graceMs } : {}),
		...(options.conversationId ? { conversationId: options.conversationId } : {}),
		holder: options.holder ?? HOLDER,
		env: {
			PATH: process.env.PATH,
			HOME: root,
			NAMZU_HOME: home,
			TMPDIR: process.env.TMPDIR,
			TERM: 'xterm-256color',
			KEEP_TEST_PORT: String(program.port),
			...options.env,
		},
	})
	const exited = new Promise<number | null>((resolve) => {
		if (started.holder.exitCode !== null) resolve(started.holder.exitCode)
		else started.holder.once('exit', (code) => resolve(code))
	})
	cleanups.push(async () => {
		if (started.holder.exitCode !== null || started.holder.signalCode !== null) return
		if ((await stopKept(started.record)) !== 'stopped') started.holder.kill('SIGKILL')
		await exited
	})
	await program.event('start')
	return { ...started, root, home, program, exited }
}

/**
 * A viewer's side of the protocol, without a terminal. Keys sent before the screen has arrived are
 * dropped by the holder, so it is waited for.
 */
async function client(record: KeptRecord, cols: number, rows: number) {
	const opened = await openKept(record, { kind: 'view', cols, rows, history: true })
	if (opened.kind !== 'open') throw new Error(opened.kind)
	const channel: Channel = opened.channel
	const messages = new Arrivals<HolderMessage>()
	let closed = false
	channel.listen(
		(message) => messages.push(message),
		() => {
			closed = true
			messages.changed()
		},
	)
	cleanups.push(() => channel.close())
	await messages.until(() => messages.all.some((m) => m.t === 'screen'))
	const shown = () =>
		messages.all.map((m) => (m.t === 'out' || m.t === 'screen' ? m.d : '')).join('')
	return {
		channel,
		messages,
		shows: (text: string) => messages.until(() => shown().includes(text)),
		closed: () => messages.until(() => closed),
	}
}

/**
 * A command on a pseudo-terminal that stands for the person's: what it prints is drawn on a screen,
 * whose answers to terminal queries go back, and followed for modes left on.
 */
async function terminal(file: string, args: string[], home: string) {
	const cols = 80
	const rows = 24
	const pty: HostPty = (await loadHostPty()).spawn(file, args, {
		name: 'xterm-256color',
		cols,
		rows,
		cwd: home,
		env: { PATH: process.env.PATH ?? '', HOME: home, NAMZU_HOME: home },
	})
	const screen = new HeadlessScreen(cols, rows, 1000)
	const output = new Arrivals<string>()
	let text = ''
	let over = false
	const exited = new Promise<void>((resolve) =>
		pty.onExit(() => {
			over = true
			resolve()
		}),
	)
	pty.onData((data) => {
		text += data
		screen.write(data)
		output.push(data)
	})
	screen.onResponse((reply) => {
		if (!over) pty.write(reply)
	})
	cleanups.push(async () => {
		if (!over) pty.kill('SIGKILL')
		await exited
		screen.dispose()
	})
	/** The modes still on after everything printed so far. */
	const left = () => {
		const modes = new ModeTracker()
		modes.feed(text)
		return modes.restore()
	}
	onTestFailed(() => console.error(`what the terminal got:\n${JSON.stringify(text.slice(-3000))}`))
	return {
		pty,
		screen,
		exited,
		left,
		text: () => text,
		has: (wanted: string | RegExp) =>
			output.until(() => (typeof wanted === 'string' ? text.includes(wanted) : wanted.test(text))),
		/** Until the viewer in here takes keys, the given time it is shown: earlier ones are dropped. */
		takesKeys: (time = 1) =>
			output.until(() => text.split('\x1b]7717;takes-keys\x07').length > time),
	}
}

const viewerArgs = (home: string, id: string) => ['--import', tsx, VIEWER, home, id]
const viewer = (home: string, id: string) => terminal(process.execPath, viewerArgs(home, id), home)

/** A viewer run by a shell, with the terminal's settings printed around it. */
const quoted = (parts: string[]) => parts.map((part) => `'${part}'`).join(' ')
const shellViewer = (
	home: string,
	id: string,
	script: (view: string) => string,
	flags: string[] = [],
) => {
	const view = quoted([process.execPath, ...viewerArgs(home, id)])
	return terminal('/bin/bash', [...flags, '-c', script(view)], home)
}
/** A shell only stops and continues a job while it is interactive. */
const INTERACTIVE = ['--norc', '--noprofile', '-i']
const settings = (text: string) => [...text.matchAll(/TTY (\S+) END/gu)].map((match) => match[1])

describe.skipIf(!binding)('a kept conversation', () => {
	it('is started, attached to, detached from and stopped, leaving the terminal as found', async () => {
		const { record, home, program, exited } = await held()

		expect(statSync(keptRecordPath(home, record.id)).mode & 0o777).toBe(0o600)
		expect(statSync(dirname(keptRecordPath(home, record.id))).mode & 0o777).toBe(0o700)
		expect(statSync(record.address).mode & 0o777).toBe(0o600)
		expect(statSync(dirname(record.address)).mode & 0o777).toBe(0o700)
		expect(listKeptRecords(home)).toEqual([record])
		expect(await probeKept(record)).toBe('alive')

		const person = await shellViewer(
			home,
			record.id,
			(view) => `echo "TTY $(stty -g) END"; ${view}; echo "TTY $(stty -g) END"; echo OVER`,
		)
		// Attached late: the screen is drawn from what the holder followed, modes included.
		await person.has('READY')
		await person.has('\x1b[?2004h')
		await person.takesKeys()
		person.pty.write('hello')
		await person.has('GOT "hello"')
		expect(person.screen.bracketedPaste()).toBe(true)

		expect(await detachKept(record)).toBe('detached')
		await person.has('OVER')
		expect(person.text()).toContain('OUTCOME {"kind":"detached"}')
		expect(person.left()).toBe(FRESH)
		expect(person.screen.bracketedPaste()).toBe(false)
		const [before, after] = settings(person.text())
		expect(after).toBe(before)
		// What was on the screen is still there, and what followed did not write over it.
		await person.screen.settled()
		const lines = person.screen.lines()
		expect(lines.findIndex((line) => line.startsWith('OUTCOME'))).toBeGreaterThan(
			lines.findIndex((line) => line.includes('GOT "hello"')),
		)
		expect(person.text()).not.toContain(record.token)

		// Still running, and it can be attached to again.
		const second = await client(record, 80, 24)
		await second.shows('GOT "hello"')
		expect(await stopKept(record)).toBe('stopped')
		await program.event('hangup')
		await program.gone()
		expect(await exited).toBe(0)
		expect(readKeptRecord(home, record.id)).toBeUndefined()
		expect(await probeKept(record)).toBe('gone')
		expect(() => statSync(record.address)).toThrow()
	})

	it('starts from the built entry as well', async () => {
		const { record, program } = await held({ holder: BUILT_HOLDER })
		expect(await stopKept(record)).toBe('stopped')
		await program.gone()
	})

	it('answers the terminal queries of the program while nobody looks', async () => {
		const { record, program } = await held()
		const first = await client(record, 80, 24)
		first.channel.send({ t: 'in', d: 'p' })
		await first.shows('\x1b[6n')
		first.channel.send({ t: 'leave' })
		await first.closed()
		// The viewer gave no answer, so nothing but the key has reached the program.
		expect(program.typed()).toBe('p')

		// A key sent right before leaving still arrives.
		const last = await client(record, 80, 24)
		last.channel.send({ t: 'in', d: 'k' })
		last.channel.send({ t: 'leave' })
		await last.closed()
		await program.events.until(() => program.typed().startsWith('pk'))
		expect(program.typed()).toBe('pk')

		// The holder drops a viewer before it ends its connection, so nobody is there now and it
		// answers itself. The query must not come from a key: its output could still be the viewer's.
		program.query()
		// biome-ignore lint/suspicious/noControlCharactersInRegex: a cursor position report
		await program.events.until(() => /^pk\x1b\[\d+;\d+R$/u.test(program.typed()))
	})

	it('is shown to a second viewer as well, with the size of the latest', async () => {
		const { record, program } = await held()
		const first = await client(record, 100, 30)
		await program.event('size', (e) => e.cols === 100 && e.rows === 30)
		const second = await client(record, 60, 20)
		await program.event('size', (e) => e.cols === 60 && e.rows === 20)
		await second.shows('READY')

		first.channel.send({ t: 'in', d: 'one' })
		await second.shows('GOT "one"')
		await first.shows('GOT "one"')
		// A terminal's reply counts only from the latest; the keys beside it still arrive.
		first.channel.send({ t: 'in', d: 'x\x1b[3;4R' })
		await program.events.until(() => program.typed().endsWith('x'))
		second.channel.send({ t: 'in', d: '\x1b[5;6R' })
		await program.events.until(() => program.typed().endsWith('\x1b[5;6R'))
		expect(program.typed()).not.toContain('[3;4R')

		second.channel.send({ t: 'leave' })
		await second.closed()
		await program.events.until(() => {
			const last = program.events.all.filter((e) => e.event === 'size').pop()
			return last?.cols === 100 && last.rows === 30
		})
		first.channel.send({ t: 'size', cols: 90, rows: 25 })
		await program.event('size', (e) => e.cols === 90 && e.rows === 25)
	})

	it('follows the size of the terminal that shows it', async () => {
		const { record, home, program } = await held()
		const person = await viewer(home, record.id)
		await person.has('READY')
		person.pty.resize(111, 33)
		await program.event('size', (e) => e.cols === 111 && e.rows === 33)
		await person.has('SIZE 111x33')
	})

	it('goes on while the viewer is put aside with Ctrl+Z, and is shown again after', async () => {
		const { record, home, program } = await held()
		const person = await shellViewer(
			home,
			record.id,
			(view) => `${view}; echo "SHELL HAS IT"; read line; fg >/dev/null; echo OVER`,
			INTERACTIVE,
		)
		await person.has('READY')
		await person.takesKeys()
		person.pty.write('one')
		await person.has('GOT "one"')
		person.pty.write('\x1b[122;5u')
		await person.has('SHELL HAS IT')
		expect(person.text()).toContain('Namzu is suspended. Run fg to bring it back.')
		expect(person.left()).toBe(FRESH)

		const meanwhile = await client(record, 80, 24)
		meanwhile.channel.send({ t: 'in', d: 'two' })
		await meanwhile.shows('GOT "two"')
		expect(program.typed()).toBe('onetwo')
		meanwhile.channel.send({ t: 'leave' })
		await meanwhile.closed()

		person.pty.write('\r')
		await person.has('GOT "two"')
		expect(person.left()).not.toBe(FRESH)
		await person.takesKeys(2)
		person.pty.write('q')
		await person.has('OVER')
		expect(person.text()).toContain(
			'OUTCOME {"kind":"ended","code":0,"signal":0,"stopped":false,"retired":false}',
		)
		expect(person.left()).toBe(FRESH)
		expect(program.typed()).toBe('onetwoq')
	})

	it('outlives a viewer that is killed and one whose terminal closes', async () => {
		const { record, home, program } = await held()
		for (const signal of ['SIGKILL', 'SIGHUP']) {
			const person = await viewer(home, record.id)
			await person.has('READY')
			person.pty.kill(signal)
			await person.exited
			expect(await probeKept(record)).toBe('alive')
		}
		const after = await client(record, 80, 24)
		after.channel.send({ t: 'in', d: 'still' })
		await after.shows('GOT "still"')
		expect(program.events.all.some((e) => e.event === 'hangup')).toBe(false)
	})

	it('hangs the program up when the holder dies, and the viewer gives the terminal back', async () => {
		const { record, home, holder, program, exited } = await held()
		// A holder that is killed cannot take its socket file with it.
		cleanups.push(() => rmSync(record.address, { force: true }))
		const person = await shellViewer(
			home,
			record.id,
			(view) => `echo "TTY $(stty -g) END"; ${view}; echo "TTY $(stty -g) END"; echo OVER`,
		)
		await person.has('READY')
		holder.kill('SIGKILL')
		await exited
		await program.event('hangup')
		await program.gone()
		await person.has('OVER')
		expect(person.text()).toContain('OUTCOME {"kind":"lost"}')
		expect(person.left()).toBe(FRESH)
		const [before, after] = settings(person.text())
		expect(after).toBe(before)

		// The record stays behind and nothing answers to it.
		expect(readKeptRecord(home, record.id)).toEqual(record)
		expect(await probeKept(record)).toBe('gone')
		const gone = await viewer(home, record.id)
		await gone.has('OUTCOME {"kind":"gone"}')
	})

	it('keeps a record of a program that failed, and none of one that ended', async () => {
		const failing = await held()
		const person = await viewer(failing.home, failing.record.id)
		await person.has('READY')
		await person.takesKeys()
		person.pty.write('c')
		await person.has('OUTCOME {"kind":"ended","code":3,"signal":0,"stopped":false,"retired":false}')
		expect(await failing.exited).toBe(0)
		expect(readKeptRecord(failing.home, failing.record.id)?.state).toBe('failed')
		expect(await probeKept(failing.record)).toBe('gone')

		const ending = await held()
		const other = await client(ending.record, 80, 24)
		other.channel.send({ t: 'in', d: 'q' })
		await other.messages.until(() => other.messages.all.find((m) => m.t === 'exit'))
		await ending.exited
		expect(listKeptRecords(ending.home)).toEqual([])
	})

	it('kills a program that does not end when it is stopped', async () => {
		const { record, home, program } = await held({
			env: { KEEP_TEST_IGNORE_HANGUP: '1' },
			graceMs: 200,
		})
		expect(await stopKept(record)).toBe('stopped')
		await program.gone()
		expect(listKeptRecords(home)).toEqual([])
	})

	it('answers only to its token and to its own protocol', async () => {
		const { record, program } = await held()
		const wrong = { ...record, token: '0'.repeat(record.token.length) }
		// The connection is closed without a word; something is still there, so it is not gone.
		expect(await probeKept(wrong)).toBe('silent')
		expect(await stopKept(wrong)).toBe('silent')
		expect(await probeKept({ ...record, token: 'short' })).toBe('silent')
		expect(await openKept(record, { kind: 'view', v: 99 })).toMatchObject({ kind: 'other-version' })
		expect(await probeKept(record)).toBe('alive')
		expect(program.events.all.some((e) => e.event === 'hangup')).toBe(false)
	})

	it('is ended by a version that does not speak its protocol, and keeps its conversation listed', async () => {
		const { record, home, program } = await held({ conversationId: 'c1' })
		const opened = await openKept(record, { kind: 'stop', v: 99 })
		expect(opened.kind).toBe('open')
		await program.gone()
		await vi.waitFor(() => expect(listKeptRecords(home)[0]?.state).toBe('done'))
	})

	it('finds a short place for its socket when the home is too deep for one', async () => {
		const deep = join('a-folder-with-a-long-name'.repeat(3), 'another-one'.repeat(3))
		const { record, home } = await held({ home: deep })
		expect(socketAddressFits(join(home, 'run', `keep-${record.id}.sock`))).toBe(false)
		expect(socketAddressFits(record.address)).toBe(true)
		expect(record.address.startsWith(home)).toBe(false)
		expect(statSync(dirname(record.address)).mode & 0o777).toBe(0o700)
		expect(await probeKept(record)).toBe('alive')
	})

	it('lets one of two starts on the same conversation hold it, and the other give way', async () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'nk-')))
		cleanups.push(() => removeTempDir(root))
		const home = join(root, 'h')
		mkdirSync(home)
		const program = await watcher()
		const start = () =>
			keep({
				namzuHome: home,
				entry: PROGRAM,
				options: [],
				conversationId: 'c1',
				cwd: root,
				cols: 80,
				rows: 24,
				holder: HOLDER,
				env: {
					PATH: process.env.PATH,
					HOME: root,
					NAMZU_HOME: home,
					TMPDIR: process.env.TMPDIR,
					KEEP_TEST_PORT: String(program.port),
				},
			})

		const results = await Promise.allSettled([start(), start()])

		const won = results.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []))
		cleanups.push(async () => void (await Promise.all(won.map((record) => stopKept(record)))))
		expect(won).toHaveLength(1)
		const lost = results.flatMap((each) => (each.status === 'rejected' ? [each.reason] : []))
		expect(lost[0]).toBeInstanceOf(HeldElsewhere)
		expect((lost[0] as HeldElsewhere).record?.id).toBe(won[0]?.id)
		expect(listKeptRecords(home).map((record) => record.id)).toEqual([won[0]?.id])
	})
})

describe('a stale record', () => {
	it('is one nothing listens for', async () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'nk-')))
		cleanups.push(() => removeTempDir(root))
		mkdirSync(join(root, 'run'), { mode: 0o700 })
		const record: KeptRecord = {
			v: 1,
			kind: 'kept',
			id: '0123abcd',
			cliVersion: '1.0.0',
			folder: root,
			address: join(root, 'run', 'keep-0123abcd.sock'),
			token: '0'.repeat(64),
			holderPid: 1,
			startedAt: new Date().toISOString(),
			state: 'idle',
		}
		writeKeptRecord(root, record)
		expect(listKeptRecords(root)).toEqual([record])
		expect(await probeKept(record)).toBe('gone')
	})
})
