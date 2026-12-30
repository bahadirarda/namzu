import { EventEmitter } from 'node:events'
/**
 * What goes wrong around a holder: two of them for one conversation, a connection it turns away, a
 * record that names something else, keys that arrive as someone attaches, and a viewer put aside.
 * The holder runs in the test where its clock has to be the test's own.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { type AddressInfo, type Server, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { loadHostPty } from '../../terminal/pty.js'
import { attachKept } from '../attach.js'
import { type Channel, openKept, probeKept, sayToKept, stopKept } from '../client.js'
import { AlreadyHeld, type Holder, type KeptSpec, startHolder } from '../holder.js'
import { listKept } from '../list.js'
import { openRunning } from '../open.js'
import type { ClientKind, HolderMessage } from '../protocol.js'
import { type KeptRecord, readKeptRecord, writeKeptRecord } from '../records.js'

// Real pseudo-terminals; every step waits for the message it is about.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const here = dirname(fileURLToPath(import.meta.url))
const PROGRAM = join(here, 'held-program.mjs')

let binding = process.platform !== 'win32'
try {
	await loadHostPty()
} catch {
	binding = false
}

const cleanups: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
	vi.useRealTimers()
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const folder = () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'nf-')))
	cleanups.push(() => removeTempDir(root))
	return root
}

/** Waits for what has arrived or arrives, never for a time. */
function arrivals<T>() {
	const all: T[] = []
	let wake: (() => void)[] = []
	return {
		all,
		push(value: T) {
			all.push(value)
			for (const each of wake.splice(0)) each()
		},
		async until(found: () => unknown) {
			while (!found()) await new Promise<void>((resolve) => wake.push(resolve))
		},
		reset() {
			wake = []
		},
	}
}

async function held(spec: Partial<KeptSpec> = {}, extra: NodeJS.ProcessEnv = {}) {
	const root = folder()
	const home = join(root, 'h')
	mkdirSync(home)
	const events = arrivals<{ event: string; data?: string }>()
	const server: Server = createServer((socket) => {
		let buffered = ''
		socket.setEncoding('utf8')
		socket.on('error', () => {})
		socket.on('data', (chunk: string) => {
			buffered += chunk
			const lines = buffered.split('\n')
			buffered = lines.pop() ?? ''
			for (const line of lines) events.push(JSON.parse(line))
		})
	})
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
	cleanups.push(() => server.close())
	const full: KeptSpec = {
		namzuHome: home,
		file: process.execPath,
		args: [PROGRAM],
		cwd: root,
		cols: 80,
		rows: 24,
		...spec,
	}
	const env = {
		PATH: process.env.PATH,
		HOME: root,
		KEEP_TEST_PORT: String((server.address() as AddressInfo).port),
		...extra,
	}
	const holder: Holder = await startHolder(full, env, '1.0.0')
	cleanups.push(async () => {
		holder.stop()
		await holder.done
	})
	await events.until(() => events.all.some((e) => e.event === 'start'))
	const typed = () =>
		events.all
			.filter((e) => e.event === 'input')
			.map((e) => e.data)
			.join('')
	return { home, root, holder, record: holder.record, full, env, events, typed }
}

async function connected(record: KeptRecord, kind: ClientKind) {
	const opened = await openKept(record, { kind, cols: 80, rows: 24 })
	if (opened.kind !== 'open') throw new Error(opened.kind)
	const channel: Channel = opened.channel
	const messages = arrivals<HolderMessage>()
	channel.listen(
		(message) => messages.push(message),
		() => {},
	)
	cleanups.push(() => channel.close())
	return {
		channel,
		gets: (t: HolderMessage['t']) => messages.until(() => messages.all.some((m) => m.t === t)),
		all: messages.all,
	}
}

/** The holder reads its connections as they arrive; this waits for what it is told to have landed. */
async function until(done: () => boolean): Promise<void> {
	while (!done()) await new Promise<void>((resolve) => setImmediate(resolve))
}

describe.skipIf(!binding)('a second holder for one conversation', () => {
	it('is refused while the first answers, and leaves its record alone', async () => {
		const { record, full, env, home } = await held({ id: '0a0b0c0d' })

		await expect(startHolder(full, env, '1.0.0')).rejects.toBeInstanceOf(AlreadyHeld)

		expect(readKeptRecord(home, record.id)).toEqual(record)
		expect(await probeKept(record)).toBe('alive')
	})
})

describe.skipIf(!binding)('two holders started at the same moment for one conversation', () => {
	it('end up as one', async () => {
		const { full, env } = await held()
		const spec = { ...full, id: '0e0f0a0b' }

		const started = await Promise.allSettled([
			startHolder(spec, env, '1.0.0'),
			startHolder(spec, env, '1.0.0'),
		])

		const holders = started.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []))
		for (const holder of holders)
			cleanups.push(async () => {
				holder.stop()
				await holder.done
			})
		expect(holders).toHaveLength(1)
		expect(started.find((each) => each.status === 'rejected')).toMatchObject({
			reason: expect.any(AlreadyHeld),
		})
	})
})

describe.skipIf(!binding)('a holder with no room for another connection', () => {
	it('is not taken for one that is gone', async () => {
		const { record, home } = await held()
		const open: Channel[] = []
		for (let i = 0; i < 32; i++) open.push((await connected(record, 'program')).channel)

		expect(await probeKept(record)).toBe('silent')
		expect((await listKept(home)).map((kept) => kept.live)).toEqual([true])
		expect(existsSync(record.address)).toBe(true)
		for (const channel of open) channel.close()
	})
})

describe('a record that names something else', () => {
	it('has nothing of it deleted', async () => {
		const home = folder()
		mkdirSync(join(home, 'run'), { mode: 0o700 })
		// One at the very place a socket would be, one anywhere else: neither is a socket.
		const there = join(home, 'run', 'keep-aaaa0001.sock')
		const elsewhere = join(home, 'run', 'notes.txt')
		for (const [id, address] of [
			['aaaa0001', there],
			['aaaa0002', elsewhere],
		] as const) {
			writeFileSync(address, 'kept')
			writeKeptRecord(home, {
				v: 1,
				kind: 'kept',
				id,
				cliVersion: '1.0.0',
				folder: home,
				address,
				token: 't',
				holderPid: 1,
				startedAt: new Date().toISOString(),
				state: 'working',
			})
		}

		await listKept(home)

		expect([existsSync(there), existsSync(elsewhere)]).toEqual([true, true])
	})
})

describe.skipIf(!binding)('keys that arrive as someone attaches to a waiting card', () => {
	/** A holder whose program says it waits, with a viewer whose keys are taken. */
	async function waiting(settleMs: number) {
		const up = await held({ settleMs })
		const program = await connected(up.record, 'program')
		program.channel.send({ t: 'report', state: 'waiting', reprints: false })
		await until(() => up.holder.record.state === 'waiting')
		const view = await connected(up.record, 'view')
		await view.gets('ready')
		return { ...up, view }
	}

	it('are dropped until they stop coming, and saying no never waits', async () => {
		const { view, events, typed } = await waiting(3_600_000)

		view.channel.send({ t: 'in', d: '\r' })
		view.channel.send({ t: 'in', d: '1' })
		view.channel.send({ t: 'in', d: '\u001b' })
		await events.until(() => typed() !== '')

		expect(typed()).toBe('\u001b')
	})

	it('are taken once they have stopped', async () => {
		const { view, events, typed } = await waiting(0)

		view.channel.send({ t: 'in', d: '\r' })
		await events.until(() => typed() !== '')

		expect(typed()).toBe('\r')
	})
})

describe.skipIf(!binding)('the keyboard question of a program nobody looks at yet', () => {
	it('is answered, so Shift+Enter stays apart from Enter for whoever attaches', async () => {
		const { events, typed } = await held({}, { KEEP_TEST_ASK_KEYBOARD: '1' })

		await events.until(() => typed() !== '')

		expect(typed()).toBe('\u001b[?0u')
	})
})

describe.skipIf(!binding)('a card that a viewer may not have seen yet', () => {
	/** The holder's clock is the test's own; keys and reports are read in the order sent. */
	async function looking(state: 'working' | 'waiting') {
		let now = 0
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
		cleanups.push(() => clock.mockRestore())
		const up = await held({ settleMs: 100 })
		const program = await connected(up.record, 'program')
		const says = async (next: 'working' | 'waiting') => {
			program.channel.send({ t: 'report', state: next, reprints: false })
			await until(() => up.holder.record.state === next)
		}
		if (state === 'waiting') await says('waiting')
		const view = await connected(up.record, 'view')
		await view.gets('ready')
		const at = (time: number) => {
			now = time
		}
		const types = (d: string) => view.channel.send({ t: 'in', d })
		return { ...up, view, says, at, types }
	}

	it('takes no key typed before the terminal had it all, however late that is', async () => {
		const { view, at, types, events, typed } = await looking('waiting')

		at(1_000)
		view.channel.send({ t: 'seen' })
		types('\r')
		types('\u001b')
		await events.until(() => typed() !== '')

		expect(typed()).toBe('\u001b')
	})

	it('takes none while keys that began before it are still coming', async () => {
		const { says, at, types, events, typed } = await looking('working')

		at(10)
		types('a')
		await events.until(() => typed() === 'a')
		await says('waiting')
		at(20)
		types('\r')
		types('\u001b')
		await events.until(() => typed().endsWith('\u001b'))

		expect(typed()).toBe('a\u001b')
	})

	it('drops the whole of a paste whose start it dropped', async () => {
		const { at, types, events, typed } = await looking('waiting')

		// A terminal's reply always passes: it says the holder has read what came before.
		const read = '\u001b[1;1R'
		types('\u001b[200~x')
		types(read)
		await events.until(() => typed() !== '')
		at(1_000)
		types('y\r\u001b[201~')
		types('z')
		await events.until(() => typed().endsWith('z'))

		expect(typed()).toBe(`${read}z`)
	})
})

describe.skipIf(!binding)('what a held session says it runs on', () => {
	it('is what it is started with again', async () => {
		const { record, holder, home } = await held({
			options: ['--model', 'm1', '--permission-mode', 'accept-edits'],
		})
		const program = await connected(record, 'program')
		const choice = {
			mode: 'plan',
			route: { provider: 'openai', model: 'm2', fast: false },
		}

		program.channel.send({ t: 'report', state: 'idle', reprints: false, choice })
		await until(() => holder.record.state === 'idle')

		expect(readKeptRecord(home, record.id)?.args).toEqual([
			'--permission-mode',
			'plan',
			'--provider',
			'openai',
			'--model',
			'm2',
		])
	})
})

describe.skipIf(!binding)('a viewer put aside with Ctrl+Z', () => {
	it('keeps an idle program from being ended', async () => {
		const { record, holder, home } = await held({ idleMs: 60_000 })
		const program = await connected(record, 'program')
		program.channel.send({ t: 'report', state: 'idle', reprints: false })
		await until(() => holder.record.state === 'idle')
		const view = await connected(record, 'view')
		await view.gets('ready')
		// From here the idle clock is this test's own.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

		let gone = false
		view.channel.send({ t: 'away' })
		void view.gets('bye').then(() => {
			gone = true
		})
		// The holder's screen is parsed on a timer, which is this test's own here.
		await until(() => {
			vi.advanceTimersByTime(1)
			return gone
		})
		await vi.advanceTimersByTimeAsync(600_000)

		expect(await probeKept(record)).toBe('alive')
		// Gone for good, it is ended as ever.
		view.channel.close()
		await until(() => {
			vi.advanceTimersByTime(60_000)
			return readKeptRecord(home, record.id) === undefined
		})
		await holder.done
		expect(await stopKept(record)).toBe('gone')
	})
})

/** A terminal that is only its bytes: what is typed is handed over as the reads arrive. */
function fakeTerminal() {
	const printed = arrivals<string>()
	const stdin = Object.assign(new EventEmitter(), {
		isTTY: true,
		isRaw: false,
		setRawMode: () => {},
		resume: () => {},
		pause: () => {},
	}) as unknown as NodeJS.ReadStream
	const stdout = Object.assign(new EventEmitter(), {
		isTTY: true,
		columns: 80,
		rows: 24,
		write: (data: string) => {
			printed.push(data)
			return true
		},
	}) as unknown as NodeJS.WriteStream
	let errors = ''
	return {
		stdin,
		stdout,
		stderr: {
			write: (text: string) => {
				errors += text
			},
		},
		errors: () => errors,
		has: (text: string) => printed.until(() => printed.all.join('').includes(text)),
	}
}

describe.skipIf(!binding)('an attached terminal', () => {
	const attached = async () => {
		const up = await held()
		const terminal = fakeTerminal()
		const code = attachKept(
			{ record: up.record, live: true },
			{ ...terminal, env: up.env, namzuHome: up.home, entry: PROGRAM },
		)
		await terminal.has('READY')
		return { ...up, terminal, code }
	}

	it('keeps a letter whole when a read ends in the middle of it', async () => {
		const { terminal, events, typed, holder } = await attached()
		const bytes = Buffer.from('şğü', 'utf8')
		// Keys are taken one turn after the holder says so; a letter typed until then is dropped.
		await until(() => {
			terminal.stdin.emit('data', Buffer.from('.'))
			return typed() !== ''
		})

		terminal.stdin.emit('data', bytes.subarray(0, 3))
		terminal.stdin.emit('data', bytes.subarray(3))
		await events.until(() => typed().endsWith('ü'))

		expect(typed().replaceAll('.', '')).toBe('şğü')
		holder.stop()
	})

	it('says so when the conversation is stopped from elsewhere', async () => {
		const { terminal, code, record } = await attached()

		await stopKept(record)
		await code

		expect(terminal.errors()).toBe(`${record.id} was stopped.\n`)
	})
})

describe.skipIf(!binding)('--resume with a message on a running conversation', () => {
	it('hands it to the program as a message, never as keys', async () => {
		const { home, record, typed } = await held({ conversationId: 'c1' })
		const program = await connected(record, 'program')
		const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
		cleanups.push(() => said.mockRestore())

		// No terminal here to show it on afterwards, which is all this says.
		await openRunning({
			namzuHome: home,
			conversationId: 'c1',
			background: false,
			message: { typed: 'y', piped: 'from a pipe' },
		})
		await program.gets('say')

		expect(program.all.find((each) => each.t === 'say')).toEqual({
			t: 'say',
			typed: 'y',
			piped: 'from a pipe',
		})
		expect(typed()).toBe('')
	})

	it('keeps a message for a program that is not there to take it yet', async () => {
		const { record } = await held({ first: { typed: 'the task' } })

		expect(await sayToKept(record, { typed: 'and this' })).toBe(true)
		const program = await connected(record, 'program')
		await program.gets('say')
		await until(() => program.all.filter((each) => each.t === 'say').length === 2)

		expect(program.all.filter((each) => each.t === 'say')).toEqual([
			{ t: 'say', typed: 'the task' },
			{ t: 'say', typed: 'and this' },
		])
	})
})

describe.skipIf(!binding)('what the holder writes of its program', () => {
	const reported = async (
		program: Awaited<ReturnType<typeof connected>>,
		said: {
			state: 'working' | 'idle'
			conversationId?: string
			folder?: string
			broken?: boolean
		},
	) => program.channel.send({ t: 'report', reprints: true, ...said })

	it('keeps the conversation it was started on until the program names one', async () => {
		const { home, record } = await held({ conversationId: 'c1' })
		const program = await connected(record, 'program')

		await reported(program, { state: 'working' })
		await vi.waitFor(() => expect(readKeptRecord(home, record.id)?.state).toBe('working'))
		expect(readKeptRecord(home, record.id)?.conversationId).toBe('c1')

		await reported(program, { state: 'working', conversationId: 'c2' })
		await reported(program, { state: 'idle' })
		await vi.waitFor(() => expect(readKeptRecord(home, record.id)?.state).toBe('idle'))
		expect(readKeptRecord(home, record.id)?.conversationId).toBeUndefined()
	})

	it('writes the folder the program moved to, which is where it is resumed', async () => {
		const { home, record } = await held()
		const program = await connected(record, 'program')

		await reported(program, { state: 'working', folder: '/somewhere/else' })

		await vi.waitFor(() => expect(readKeptRecord(home, record.id)?.folder).toBe('/somewhere/else'))
	})

	it('says one that could not start failed, however it then ends', async () => {
		const { home, record } = await held({ conversationId: 'c1' })
		const program = await connected(record, 'program')
		await reported(program, { state: 'idle', broken: true })
		// Said on another connection, so it is read before the stop is asked.
		await vi.waitFor(() => expect(readKeptRecord(home, record.id)?.state).toBe('idle'))

		await stopKept(record)

		expect(readKeptRecord(home, record.id)?.state).toBe('failed')
	})

	it('drops the row of one that could not start and was then left by itself', async () => {
		const { home, record, holder } = await held({ conversationId: 'c1' })
		const program = await connected(record, 'program')
		program.channel.send({ t: 'report', state: 'idle', reprints: false, broken: true })
		await vi.waitFor(() => expect(readKeptRecord(home, record.id)?.state).toBe('idle'))
		const looking = await connected(record, 'view')
		await looking.gets('ready')
		looking.channel.send({ t: 'in', d: 'q' })

		await holder.done

		expect(readKeptRecord(home, record.id)).toBeUndefined()
	})
})

describe.skipIf(!binding)('a reprint mark that one read cuts in two', () => {
	it('reaches no terminal in halves', async () => {
		const { record } = await held({}, { KEEP_TEST_CUT_MARK: '2' })
		const looking = await connected(record, 'view')
		await looking.gets('screen')
		const program = await connected(record, 'program')
		program.channel.send({ t: 'report', state: 'working', reprints: true })
		const out = (): string => looking.all.map((each) => (each.t === 'out' ? each.d : '')).join('')

		const second = await openKept(record, { kind: 'view', cols: 90, rows: 24 })
		if (second.kind !== 'open') throw new Error(second.kind)
		cleanups.push(() => second.channel.close())
		second.channel.listen(
			() => {},
			() => {},
		)

		await vi.waitFor(() => expect(out()).toContain('AGAIN'))
		expect(out()).not.toContain('reprint;start')
		expect(out()).not.toContain('7717;namzu\u001b')
		expect(out()).not.toMatch(/\]7717;namzu-r(?!eprint;end)/u)
	})
})

describe.skipIf(!binding)('a held program that does not answer', () => {
	it('is left with Ctrl+C by the terminal that waits for it', async () => {
		const up = await held()
		const program = await connected(up.record, 'program')
		// It says it can print everything again, and then never does.
		program.channel.send({ t: 'report', state: 'working', reprints: true })
		await vi.waitFor(() => expect(readKeptRecord(up.home, up.record.id)?.state).toBe('working'))
		const terminal = fakeTerminal()
		const code = attachKept(
			{ record: up.record, live: true },
			{ ...terminal, env: up.env, namzuHome: up.home, entry: PROGRAM },
		)
		await program.gets('viewers')
		await vi.waitFor(() => expect(terminal.stdin.listenerCount('data')).toBe(1))

		terminal.stdin.emit('data', Buffer.from('\x03'))

		expect(await code).toBe(0)
		expect(await probeKept(up.record)).toBe('alive')
	})
})
