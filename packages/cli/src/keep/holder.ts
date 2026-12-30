/**
 * The process that holds one kept conversation. It runs the ordinary terminal program in a
 * pseudo-terminal of its own, follows its screen, passes bytes to whoever is looking and answers
 * the program's terminal queries when nobody is. It loads nothing of the engine: turns, approvals
 * and the session's lease stay in the program it holds.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, lstatSync, rmSync } from 'node:fs'
import { type Server, type Socket, createConnection, createServer } from 'node:net'
import { dirname } from 'node:path'

import { type HostPty, type HostPtyModule, importHostPty } from '../terminal/pty-binding.js'
import { HeadlessScreen } from '../terminal/screen.js'
import { APPROVAL_SETTLE_MS } from '../tui/consent-timing.js'
import { inForce } from './args.js'
import { ModeTracker } from './modes.js'
import { ensurePrivateDir, socketAddresses } from './paths.js'
import {
	type ClientMessage,
	DroppedPaste,
	type Hello,
	type HolderMessage,
	KEPT_PROTOCOL,
	Lines,
	type ProgramReport,
	type ProgramState,
	REPORTS,
	type SaidMessage,
	frame,
	parseMessage,
	reprintMark,
} from './protocol.js'
import { type KeptRecord, removeKeptRecord, writeKeptRecord } from './records.js'

/** Every row on the screen goes up into the scrollback, and the cursor home. */
const blankScreen = (rows: number): string => `\u001b[9999;1H${'\n'.repeat(rows)}\u001b[H`

export interface KeptSpec {
	readonly namzuHome: string
	readonly file: string
	readonly args: readonly string[]
	readonly cwd: string
	readonly cols: number
	readonly rows: number
	readonly conversationId?: string
	/** How long a stopped program has to end before it is killed. */
	readonly stopGraceMs?: number
	/** How long an idle program nobody looks at is left before it is ended. */
	readonly idleMs?: number
	/** A message to send once the program can take it. */
	readonly first?: SaidMessage
	/** The id to hold it under; a new one by default. */
	readonly id?: string
	/** The options to start it again with, kept in the record. */
	readonly options?: readonly string[]
	/** How long keys must stop coming before a viewer that has just come answers a waiting card. */
	readonly settleMs?: number
}

export interface Holder {
	readonly record: KeptRecord
	/** Resolves once the program is gone and everyone has been told. */
	readonly done: Promise<void>
	/** Ends the program as `namzu stop` does. */
	stop(): void
}

const SCROLLBACK = 2000
const SNAPSHOT_LIMIT = 4_000_000
/** Above the program's own bounded shutdown (leases, then the session's close). */
const STOP_GRACE_MS = 10_000
const IDLE_MS = 60_000
/** How long a connection has to say who it is. */
const HELLO_MS = 2_000
const HELLO_LIMIT = 4_096
const MESSAGE_LIMIT = 4 * 1024 * 1024
const MAX_CONNECTIONS = 32
/** A viewer this far behind is dropped; the program is never made to wait for it. */
const MAX_BEHIND = 32 * 1024 * 1024
/** How long the last messages have to reach their readers before the holder leaves. */
const FAREWELL_MS = 2_000
/** How long a socket that refuses is given before it is taken for one nobody holds. */
const RECHECK_MS = 200
/** The program asking whether the terminal can tell Shift+Enter from Enter. */
const KEYBOARD_QUERY = '\u001b[?u'
/** The answer of one that can, with nothing switched on yet. */
const KEYBOARD_REPLY = '\u001b[?0u'
/** Esc and Ctrl+C: saying no never waits. */
const REFUSALS = new Set(['\u001b', '\u001b[27u', '\u0003', '\u001b[99;5u'])

interface Viewer {
	readonly socket: Socket
	cols: number
	rows: number
	/** False until it has been sent what is on the screen; output is held back until then. */
	shown: boolean
	/** False until the screen is drawn; keys typed before that are dropped. */
	live: boolean
	/** Numbers this viewer for the program's answer that it has printed everything again. */
	readonly seq: number
	/** Output that arrived while the screen was being read. */
	pending: string[]
	/** The mark the program has still to write in its output, while it prints everything again. */
	awaiting?: 'start' | 'end'
	/** The end of the output last searched for that mark. */
	tail?: string
	/** When a key last came, from one that has just come and has not yet paused long enough. */
	quietSince?: number
	/** A paste it was in the middle of when its keys were dropped. */
	paste: DroppedPaste
}

function send(socket: Socket, message: HolderMessage): void {
	if (socket.destroyed || socket.writableEnded) return
	if (socket.writableLength > MAX_BEHIND) socket.destroy()
	else socket.write(frame(message))
}

const size = (value: unknown, fallback: number): number =>
	typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2000
		? value
		: fallback

/** The conversation is held already: its socket answers. */
export class AlreadyHeld extends Error {
	constructor() {
		super('That conversation is running already.')
	}
}

/** Who has an address that is in use. */
function occupant(address: string): Promise<'holder' | 'nobody' | 'other'> {
	return new Promise((resolve) => {
		const socket = createConnection(address)
		let found: 'holder' | 'nobody' | 'other' = 'other'
		socket.setTimeout(FAREWELL_MS * 3, () => socket.destroy())
		socket.on('connect', () => {
			found = 'holder'
			// No hello: a holder ends the connection, and by then has written its record.
			socket.end('\n')
		})
		socket.on('error', (error: NodeJS.ErrnoException) => {
			if (error.code === 'ECONNREFUSED') found = 'nobody'
		})
		socket.on('data', () => {})
		socket.on('close', () => resolve(found))
	})
}

async function bind(server: Server, address: string): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const listening = (): void => {
			server.removeListener('error', failed)
			resolve()
		}
		const failed = (error: Error): void => {
			server.removeListener('listening', listening)
			reject(error)
		}
		server.once('listening', listening)
		server.once('error', failed)
		server.listen(address)
	})
}

/**
 * Bind the first address that works. An address somebody answers on holds this very conversation,
 * since the id is in its name: that is said, never worked around with the next folder.
 */
async function listen(server: Server, addresses: readonly string[]): Promise<string> {
	let failure: unknown = new Error('No folder short enough for the socket.')
	for (const address of addresses) {
		try {
			ensurePrivateDir(dirname(address))
			try {
				await bind(server, address)
			} catch (error) {
				const { code } = error as NodeJS.ErrnoException
				// macOS answers EEXIST when two bind one address at the same moment.
				if (code !== 'EADDRINUSE' && code !== 'EEXIST') throw error
				let held = await occupant(address)
				if (held === 'nobody') {
					// It may have been bound a moment ago and not be listening yet.
					await new Promise((resolve) => setTimeout(resolve, RECHECK_MS))
					held = await occupant(address)
				}
				if (held === 'holder') throw new AlreadyHeld()
				if (held !== 'nobody' || !lstatSync(address).isSocket()) throw error
				rmSync(address, { force: true })
				await bind(server, address)
			}
			chmodSync(address, 0o600)
			return address
		} catch (error) {
			if (error instanceof AlreadyHeld) throw error
			failure = error
		}
	}
	throw failure
}

export async function startHolder(
	spec: KeptSpec,
	env: NodeJS.ProcessEnv,
	cliVersion: string,
	load: () => Promise<HostPtyModule> = importHostPty,
): Promise<Holder> {
	const binding = await load()
	const id = spec.id ?? randomBytes(4).toString('hex')
	const token = randomBytes(32).toString('hex')
	const expected = Buffer.from(token)
	let cols = size(spec.cols, 80)
	let rows = size(spec.rows, 24)

	const connections = new Set<Socket>()
	/** The last one is the one whose size and terminal replies count. */
	const viewers: Viewer[] = []
	/** Viewers put aside with Ctrl+Z, which will be back: they are not looking and end nothing. */
	const aside = new Set<Socket>()
	const screen = new HeadlessScreen(cols, rows, SCROLLBACK)
	const modes = new ModeTracker()
	let printed = false
	/** The end of the output last searched for a query. */
	let asked = ''
	let answering = true
	let pty: HostPty | undefined
	let over = false
	let stopping = false
	let killTimer: NodeJS.Timeout | undefined
	let finished: () => void = () => {}
	const done = new Promise<void>((resolve) => {
		finished = resolve
	})

	/** The held program's own connection, once it has made one. */
	let program: { socket: Socket; reprints: boolean } | undefined
	let idleTimer: NodeJS.Timeout | undefined
	let programState: ProgramState | undefined
	/** The start of a reprint mark that one read cut in two, kept for the next. */
	let cut = ''
	/** Messages for the program that it is not yet there to take. */
	const unsaid: SaidMessage[] = spec.first ? [spec.first] : []
	/** Set when the program is ended for being idle: its record stays, to say it is done. */
	let retiring = false
	/** What the program last said of itself: it could not start. */
	let broken = false
	/** Until the program names its conversation, the one it was started on stands. */
	let named = false
	let seq = 0

	const server = createServer()
	const address = await listen(server, socketAddresses(spec.namzuHome, id, env))
	let record: KeptRecord = {
		v: KEPT_PROTOCOL,
		kind: 'kept',
		id,
		cliVersion,
		...(spec.conversationId ? { conversationId: spec.conversationId } : {}),
		...(spec.options ? { args: spec.options } : {}),
		folder: spec.cwd,
		address,
		token,
		holderPid: process.pid,
		startedAt: new Date().toISOString(),
		state: 'working',
	}

	const resize = (): void => {
		const primary = viewers.at(-1)
		if (!primary || over || (primary.cols === cols && primary.rows === rows)) return
		cols = primary.cols
		rows = primary.rows
		try {
			screen.resize(cols, rows)
			pty?.resize(cols, rows)
		} catch {
			/* Ended while this was being asked. */
		}
	}

	const tellProgram = (joined: boolean, attached?: number): void => {
		if (program)
			send(program.socket, {
				t: 'viewers',
				count: viewers.length,
				cols,
				rows,
				joined,
				...(attached === undefined ? {} : { attached }),
			})
	}

	/** An idle program nobody looks at is ended after a while; anything else calls that off. */
	const armIdle = (): void => {
		clearTimeout(idleTimer)
		idleTimer = undefined
		if (programState !== 'idle' || viewers.length > 0 || aside.size > 0 || stopping || over) return
		idleTimer = setTimeout(() => {
			retiring = true
			stop()
		}, spec.idleMs ?? IDLE_MS)
	}

	const tellMessages = (): void => {
		if (!program) return
		for (const message of unsaid.splice(0)) send(program.socket, { t: 'say', ...message })
	}

	const drop = (viewer: Viewer): void => {
		const at = viewers.indexOf(viewer)
		if (at < 0) return
		viewers.splice(at, 1)
		resize()
		tellProgram(false)
		armIdle()
	}

	const ready = (viewer: Viewer): void => {
		viewer.live = true
		viewer.quietSince = performance.now()
		send(viewer.socket, { t: 'ready' })
	}

	/**
	 * The keys of a viewer that has just come to a waiting card are dropped until they stop coming,
	 * so that an Enter still on its way, or repeating, answers nothing it was not aimed at. That
	 * holds for a card that turns up while they are still coming.
	 */
	const settled = (viewer: Viewer, keys: string): string => {
		const rest = keys.replace(REPORTS, '')
		if (REFUSALS.has(rest)) {
			viewer.paste = new DroppedPaste()
			return keys
		}
		const left = viewer.paste.pass(keys)
		if (viewer.quietSince === undefined || rest === '') return left
		const now = performance.now()
		if (now - viewer.quietSince >= (spec.settleMs ?? APPROVAL_SETTLE_MS)) {
			viewer.quietSince = undefined
			return left
		}
		viewer.quietSince = now
		if (programState !== 'waiting') return left
		viewer.paste.drop(keys)
		return keys.match(REPORTS)?.join('') ?? ''
	}

	const dismiss = (viewer: Viewer, stays = false): void => {
		// After the screen has read everything sent so far, so the count matches what was shown.
		screen.afterParsed(() => {
			const lines = screen.lines()
			let written = lines.length - 1
			while (written >= 0 && lines[written] === '') written--
			send(viewer.socket, { t: 'bye', below: Math.max(0, written - screen.cursorRow()) })
			if (!stays) viewer.socket.end()
			else if (!viewer.socket.destroyed) aside.add(viewer.socket)
			drop(viewer)
		})
	}

	const attach = (viewer: Viewer, history: boolean): void => {
		viewers.push(viewer)
		resize()
		armIdle()
		if (!printed) {
			viewer.shown = true
			ready(viewer)
			tellProgram(true)
			return
		}
		const { before, after } = modes.replay()
		const title = screen.title
		const heading = title === '' ? '' : `\u001b]0;${title}\u0007`
		// A program on the main screen prints its whole conversation again, so a new terminal gets all
		// of it and not only what the holder's screen still has. A full screen is drawn from here.
		if (program?.reprints && !modes.onAlternateScreen) {
			// Sent nothing until the program marks where it starts printing again.
			viewer.awaiting = 'start'
			tellProgram(true, viewer.seq)
			return
		}
		tellProgram(true)
		screen.afterParsed(() => {
			if (!viewers.includes(viewer)) return
			const drawn = screen.serialize(history ? SCROLLBACK : 0, SNAPSHOT_LIMIT)
			send(viewer.socket, { t: 'screen', d: `${before}${drawn}${after}${heading}` })
			viewer.shown = true
			for (const data of viewer.pending.splice(0)) send(viewer.socket, { t: 'out', d: data })
			ready(viewer)
		})
	}

	/** Output for a viewer waiting for the program to print everything again. */
	const follow = (viewer: Viewer, data: string): void => {
		let rest = (viewer.tail ?? '') + data
		let out = data
		if (viewer.awaiting === 'start') {
			const mark = reprintMark('start', viewer.seq)
			const at = rest.indexOf(mark)
			if (at < 0) {
				viewer.tail = rest.slice(-mark.length)
				return
			}
			rest = rest.slice(at + mark.length)
			viewer.awaiting = 'end'
			viewer.shown = true
			const { before, after } = modes.replay()
			const title = screen.title
			const heading = title === '' ? '' : `\u001b]0;${title}\u0007`
			// What the terminal already shows is moved into its scrollback first: the program prints
			// from the top of a blank screen, and erases nothing that was there before.
			out = `${blankScreen(viewer.rows)}${before}${after}${heading}${rest}`
		}
		const mark = reprintMark('end', viewer.seq)
		if (rest.includes(mark)) {
			viewer.awaiting = undefined
			viewer.tail = undefined
			// Before the last bytes, so that keys are taken by the time the terminal has them all.
			ready(viewer)
		} else viewer.tail = rest.slice(-mark.length)
		send(viewer.socket, { t: 'out', d: out })
	}

	/** What is on the screen and above it, as text. */
	const text = (socket: Socket): void => {
		screen.afterParsed(() => {
			const lines = screen.lines()
			while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
			send(socket, { t: 'text', d: lines.join('\n') })
			socket.end()
		})
	}

	const kill = (signal: 'SIGHUP' | 'SIGKILL'): void => {
		if (!pty || over) return
		try {
			// The program leads its own process group in the pseudo-terminal.
			process.kill(-pty.pid, signal)
		} catch {
			try {
				pty.kill(signal)
			} catch {
				/* Already gone. */
			}
		}
	}

	const stop = (): void => {
		if (stopping || over) return
		stopping = true
		kill('SIGHUP')
		killTimer = setTimeout(() => kill('SIGKILL'), spec.stopGraceMs ?? STOP_GRACE_MS)
	}

	const report = (message: ProgramReport): void => {
		if (!program || over) return
		program.reprints = message.reprints === true
		programState =
			message.state === 'idle' || message.state === 'waiting' ? message.state : 'working'
		broken = message.broken === true
		named ||= typeof message.conversationId === 'string'
		const { name: _name, conversationId: previous, ...rest } = record
		// Started again, it runs on what it runs on now, not on what was first typed.
		const { choice } = message
		const args =
			typeof choice?.mode === 'string' ? inForce(spec.options ?? [], choice) : record.args
		const next: KeptRecord = {
			...rest,
			state: programState,
			...(args ? { args } : {}),
			...(typeof message.folder === 'string' && message.folder !== ''
				? { folder: message.folder }
				: {}),
			...(typeof message.name === 'string' && message.name !== '' ? { name: message.name } : {}),
			...(typeof message.conversationId === 'string'
				? { conversationId: message.conversationId }
				: !named && previous
					? { conversationId: previous }
					: {}),
		}
		if (
			next.state !== record.state ||
			next.name !== record.name ||
			next.folder !== record.folder ||
			next.conversationId !== record.conversationId ||
			JSON.stringify(next.args) !== JSON.stringify(record.args)
		) {
			record = next
			try {
				writeKeptRecord(spec.namzuHome, record)
			} catch {
				/* The list shows the last one written. */
			}
		}
		armIdle()
	}

	server.on('connection', (socket) => {
		socket.on('error', () => {})
		if (connections.size >= MAX_CONNECTIONS) {
			socket.destroy()
			return
		}
		connections.add(socket)
		socket.setEncoding('utf8')
		const lines = new Lines()
		let hello: Hello | undefined
		let viewer: Viewer | undefined
		const deadline = setTimeout(() => socket.destroy(), HELLO_MS)
		socket.once('close', () => {
			clearTimeout(deadline)
			connections.delete(socket)
			if (program?.socket === socket) program = undefined
			if (viewer) drop(viewer)
			if (aside.delete(socket)) armIdle()
		})

		const greet = (message: Hello): void => {
			const presented = Buffer.from(typeof message.token === 'string' ? message.token : '')
			if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
				socket.destroy()
				return
			}
			clearTimeout(deadline)
			hello = message
			// Any version may end it: there is no other way for a newer one to take the conversation over.
			if (message.v !== KEPT_PROTOCOL && message.kind !== 'stop') {
				send(socket, { t: 'refused', v: KEPT_PROTOCOL, cli: cliVersion })
				socket.end()
				return
			}
			send(socket, { t: 'welcome', v: KEPT_PROTOCOL, cli: cliVersion })
			if (message.kind === 'view') {
				viewer = {
					socket,
					cols: size(message.cols, cols),
					rows: size(message.rows, rows),
					shown: false,
					live: false,
					seq: ++seq,
					pending: [],
					paste: new DroppedPaste(),
				}
				attach(viewer, message.history === true)
			} else if (message.kind === 'stop') stop()
			else if (message.kind === 'program') {
				program = { socket, reprints: false }
				tellProgram(false)
				tellMessages()
			} else if (message.kind === 'logs') text(socket)
			else if (message.kind !== 'say') {
				if (message.kind === 'detach') for (const each of viewers) dismiss(each)
				socket.end()
			}
		}

		const take = (message: ClientMessage): void => {
			if (hello === undefined) {
				if (message.t === 'hello') greet(message)
				else socket.destroy()
				return
			}
			if (program?.socket === socket) {
				if (message.t === 'report') report(message)
				return
			}
			if (hello.kind === 'say') {
				// One being ended takes nothing more: the sender is told by the silence.
				if (message.t === 'say' && !stopping && !over) {
					const { t: _t, ...said } = message
					unsaid.push(said)
					tellMessages()
					programState = 'working'
					armIdle()
					send(socket, { t: 'said' })
				}
				socket.end()
				return
			}
			if (!viewer) return
			if (message.t === 'in' && typeof message.d === 'string') {
				if (over) return
				const primary = viewer === viewers.at(-1)
				if (!viewer.live) viewer.paste.drop(message.d)
				// The terminal's replies always pass: the program may wait for one while it prints.
				const keys = !viewer.live
					? primary
						? (message.d.match(REPORTS)?.join('') ?? '')
						: ''
					: settled(viewer, primary ? message.d : message.d.replace(REPORTS, ''))
				try {
					if (keys !== '') pty?.write(keys)
				} catch {
					/* The descriptor closed between the check and the write. */
				}
			} else if (message.t === 'seen') {
				// What it typed before it had all of the screen is still on its way: the wait is from here.
				if (viewer.live) viewer.quietSince = performance.now()
			} else if (message.t === 'size') {
				const at = viewers.indexOf(viewer)
				if (at < 0) return
				viewer.cols = size(message.cols, viewer.cols)
				viewer.rows = size(message.rows, viewer.rows)
				viewers.splice(at, 1)
				viewers.push(viewer)
				resize()
				tellProgram(false)
			} else if (message.t === 'leave') dismiss(viewer)
			else if (message.t === 'away') {
				dismiss(viewer, true)
				viewer = undefined
			}
		}

		socket.on('data', (chunk: string) => {
			const complete = lines.feed(chunk, hello === undefined ? HELLO_LIMIT : MESSAGE_LIMIT)
			if (complete === null) {
				socket.destroy()
				return
			}
			for (const line of complete) {
				if (socket.destroyed) return
				const message = parseMessage<ClientMessage>(line)
				if (message === null) socket.destroy()
				else take(message)
			}
		})
	})

	const finish = (code: number, signal: number): void => {
		if (over) return
		over = true
		clearTimeout(killTimer)
		clearTimeout(idleTimer)
		try {
			// Ended from outside, the row stays while there is a conversation to resume; one that left by
			// itself takes its row with it, and one that failed says so.
			const endedAt = new Date().toISOString()
			if (stopping && record.conversationId && !broken)
				writeKeptRecord(spec.namzuHome, { ...record, state: 'done', endedAt })
			else if (stopping ? !broken : code === 0 && !signal) removeKeptRecord(spec.namzuHome, id)
			else writeKeptRecord(spec.namzuHome, { ...record, state: 'failed', endedAt })
		} catch {
			/* A record that cannot be written is found stale later. */
		}
		// Closing the server removes the socket file.
		server.close()
		const open = [...connections]
		let left = open.length
		const last = (): void => {
			clearTimeout(timer)
			for (const socket of open) socket.destroy()
			screen.dispose()
			finished()
		}
		const timer = setTimeout(last, FAREWELL_MS)
		for (const socket of open) {
			socket.once('close', () => {
				if (--left === 0) last()
			})
			const why = retiring ? { retired: true } : stopping ? { stopped: true } : {}
			send(socket, { t: 'exit', code, signal, ...why })
			socket.end()
		}
		if (left === 0) last()
	}

	screen.onResponse((reply) => {
		if (!answering || over) return
		try {
			pty?.write(reply)
		} catch {
			/* Ended while the reply was being written. */
		}
	})

	try {
		writeKeptRecord(spec.namzuHome, record)
		pty = binding.spawn(spec.file, [...spec.args], {
			name: env.TERM || 'xterm-256color',
			cols,
			rows,
			cwd: spec.cwd,
			env: {
				...Object.fromEntries(
					Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
				),
				// The program's own line back here (`program.ts` reads these and takes them away).
				NAMZU_KEPT_ID: id,
				NAMZU_KEPT_ADDRESS: address,
				NAMZU_KEPT_TOKEN: token,
			},
		})
	} catch (error) {
		server.close()
		removeKeptRecord(spec.namzuHome, id)
		throw error
	}
	/** A mark cut by a read is held until it is whole: in two halves it would reach every terminal. */
	const whole = (chunk: string): string => {
		const data = cut + chunk
		cut = ''
		const at = data.lastIndexOf('\u001b')
		const tail = at < 0 ? '' : data.slice(at)
		const marking = viewers.some(
			(each) => each.awaiting === 'start' && reprintMark('start', each.seq).startsWith(tail),
		)
		if (tail === '' || !marking || viewers.some((each) => tail === reprintMark('start', each.seq)))
			return data
		cut = tail
		return data.slice(0, at)
	}
	pty.onData((chunk) => {
		try {
			const data = whole(chunk)
			if (data === '') return
			printed = true
			modes.feed(data)
			// Queries are answered here only for output nobody else is shown.
			const unwatched = viewers.length === 0
			// The program asks this once, at its start, when nobody may be looking yet: without an
			// answer it never asks for the protocol, and every terminal that attaches later sends
			// Shift+Enter as Enter. The mode is given to each viewer and ignored by one without it.
			const recent = asked + data
			asked = recent.slice(1 - KEYBOARD_QUERY.length)
			if (unwatched && recent.includes(KEYBOARD_QUERY)) pty?.write(KEYBOARD_REPLY)
			screen.afterParsed(() => {
				answering = unwatched
			})
			// Emptied where the program starts printing again, so that nothing is kept twice.
			const marked = viewers.find((each) => each.awaiting === 'start')
			screen.write(
				marked
					? data.replace(reprintMark('start', marked.seq), '\u001b[2J\u001b[3J\u001b[H')
					: data,
			)
			for (const viewer of viewers) {
				if (viewer.awaiting) follow(viewer, data)
				else if (viewer.shown) {
					// Another terminal's reprint reaches this one too, and starts on a blank screen.
					const out = marked
						? data.replace(reprintMark('start', marked.seq), blankScreen(viewer.rows))
						: data
					send(viewer.socket, { t: 'out', d: out })
				} else viewer.pending.push(data)
			}
		} catch {
			/* A bad byte stream must not take the holder down. */
		}
	})
	pty.onExit(({ exitCode, signal }) => finish(exitCode, signal ?? 0))

	return {
		get record() {
			return record
		},
		done,
		stop,
	}
}
