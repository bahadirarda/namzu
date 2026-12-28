/**
 * One command running in a pseudo-terminal the registry can keep as a job.
 *
 * A pipe cannot do this: a program that asks questions looks for a terminal,
 * and a command whose stdin is the null device reads end-of-file at once. The
 * terminal binding is the host's (see `sandbox/terminal.ts`); this wraps the
 * process it starts in the shape the registry reads a job through, stops the
 * whole tree as it stops any other command, and answers the one question that
 * guards writing into it: whether the terminal is hiding what is typed.
 */

import { execFile, execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { constants } from 'node:os'

import { SANDBOX_KILL_GRACE_MS } from '../../constants/sandbox/index.js'
import { isSignalablePid, killTree, registerProcessTag } from '../../process/kill-tree.js'
import type { PtyModule } from '../../sandbox/terminal.js'
import type { TerminalCommandExit } from '../../types/job/index.js'
import { stopAtHostExit } from './host-exit-finalizer.js'

/** The size the terminal reports to the program. */
const COLUMNS = 80
const ROWS = 24

/** Output held for the waiting call: this much from the start and as much from the end. */
const HELD_HALF_CHARS = 512 * 1024

/** How often a stop looks for what the shell left behind, and how long it waits after the last kill. */
const GROUP_POLL_MS = 50
const GROUP_GIVE_UP_MS = 2_000
/** How much of what was printed before a job takes over is kept for its log. */
const PRINTED_MAX_CHARS = 8 * 1024 * 1024

/** Whether a process is there, or a group where `target` is negative. */
function alive(target: number): boolean {
	try {
		process.kill(target, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM'
	}
}

/**
 * The processes of a terminal's session. An interactive shell gives each of its
 * jobs a group of its own, which a signal to the shell's group does not reach.
 * Linux names them by the session the shell leads; elsewhere `ps` lists what is
 * attached to the device.
 */
function attachedTo(leader: number, ptsName: string | undefined): number[] {
	if (process.platform === 'linux') return sessionMembers(leader)
	if (ptsName === undefined || process.platform === 'win32') return []
	try {
		const listed = execFileSync('ps', ['-o', 'pid=', '-t', ptsName.replace(/^\/dev\//, '')], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 2_000,
		})
		return listed.split(/\s+/).map(Number).filter(isSignalablePid)
	} catch {
		// No `ps`, or nothing is attached any more: the group is what is left to signal.
		return []
	}
}

function sessionMembers(leader: number): number[] {
	let names: string[]
	try {
		names = readdirSync('/proc')
	} catch {
		return []
	}
	const members: number[] = []
	for (const name of names) {
		if (!/^\d+$/.test(name)) continue
		try {
			const stat = readFileSync(`/proc/${name}/stat`, 'latin1')
			// The command name may hold spaces and parentheses; the fields start after the last one.
			const session = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[3])
			if (session === leader && isSignalablePid(Number(name))) members.push(Number(name))
		} catch {
			// The process ended while the list was read.
		}
	}
	return members
}

function signalName(signal: number | undefined): string | undefined {
	if (!signal) return undefined
	return Object.entries(constants.signals).find(([, value]) => value === signal)?.[0]
}

/**
 * The job's process, as the registry reads one (`JobChild`), with the terminal's
 * input beside it.
 */
export class TerminalCommandChild {
	readonly pid: number | undefined
	readonly ptsName: string | undefined
	readonly stdout: {
		on(event: 'data', listener: (data: string) => void): void
		off(event: 'data', listener: (data: string) => void): void
	}
	readonly stderr = null
	readonly exited: Promise<TerminalCommandExit>
	ending: TerminalCommandExit | undefined

	private readonly events = new EventEmitter()
	private readonly send: (data: string) => void
	private readonly hangUp: (signal: string) => void
	private head = ''
	private tail = ''
	private omitted = 0
	private carriageReturn = ''
	/** Until a job reads the output, it is held here for the call that waits. */
	private holding = true
	/** A stop was asked for, so the command is over only when everything it ran is. */
	private stopping = false
	/** What was attached to the terminal when a stop was first asked for. */
	private attached: readonly number[] | undefined
	/** All of what was printed while it was held, up to a bound. */
	private readonly whole: string[] = []
	private wholeLength = 0

	constructor(
		pty: PtyModule,
		spawn: {
			readonly file: string
			readonly args: readonly string[]
			readonly env: Record<string, string>
			readonly cwd: string
			/** The environment tag a kill finds detached processes by. */
			readonly tag?: string
		},
	) {
		const terminal = pty.spawn(spawn.file, spawn.args, {
			name: spawn.env.TERM ?? 'dumb',
			cols: COLUMNS,
			rows: ROWS,
			cwd: spawn.cwd,
			env: spawn.env,
		})
		this.pid = terminal.pid
		this.ptsName = terminal.ptsName
		this.send = (data) => terminal.write(data)
		this.hangUp = (signal) => terminal.kill(signal)
		if (spawn.tag !== undefined) registerProcessTag(this, spawn.tag)
		this.stdout = {
			on: (_event, listener) => {
				this.holding = false
				this.events.on('data', listener)
			},
			off: (_event, listener) => {
				this.events.off('data', listener)
			},
		}
		const untrack = stopAtHostExit({ child: this, kill: (signal) => this.signal(signal) })
		const data = terminal.onData((chunk) => this.accept(chunk, false))
		this.exited = new Promise((resolve) => {
			const exit = terminal.onExit((event) => {
				data.dispose()
				exit.dispose()
				this.accept('', true)
				const signal = signalName(event.signal)
				this.whenStopped(() => {
					untrack()
					this.ending = signal === undefined ? { exitCode: event.exitCode } : { signal }
					this.events.emit(
						'close',
						this.ending.exitCode ?? null,
						(this.ending.signal as NodeJS.Signals | undefined) ?? null,
					)
					resolve(this.ending)
				})
			})
		})
	}

	/**
	 * A terminal is done when its shell exits, unlike a pipe, which stays open
	 * while anything holds it. After a stop, what the shell started may outlive
	 * it by ignoring the hang-up: the end waits for the group to empty, and what
	 * is still there after the grace period is killed.
	 */
	private whenStopped(done: () => void): void {
		const pid = this.pid
		if (!this.stopping || !isSignalablePid(pid)) {
			done()
			return
		}
		const killAt = Date.now() + SANDBOX_KILL_GRACE_MS
		const check = (): void => {
			const left = (this.attached ?? []).filter((id) => alive(id))
			if ((!alive(-pid) && left.length === 0) || Date.now() >= killAt + GROUP_GIVE_UP_MS) {
				// What left both the group and the terminal is on neither list, and may ignore
				// the signals it was found by.
				killTree(this, 'SIGKILL')
				done()
				return
			}
			if (Date.now() >= killAt) this.kill9(left)
			setTimeout(check, GROUP_POLL_MS)
		}
		check()
	}

	/** The terminal turns a line feed into CR LF; the program wrote the line feed. */
	private accept(chunk: string, last: boolean): void {
		let text = this.carriageReturn + chunk
		this.carriageReturn = ''
		if (!last && text.endsWith('\r')) {
			this.carriageReturn = '\r'
			text = text.slice(0, -1)
		}
		text = text.replace(/\r\n/g, '\n')
		if (text === '') return
		if (this.holding) this.hold(text)
		this.events.emit('data', text)
		this.events.emit('output', text)
	}

	/** What was printed while no job read it, from the start. */
	printed(): string {
		return this.whole.join('')
	}

	private hold(chunk: string): void {
		if (this.wholeLength < PRINTED_MAX_CHARS) {
			const kept = chunk.slice(0, PRINTED_MAX_CHARS - this.wholeLength)
			this.whole.push(kept)
			this.wholeLength += kept.length
		}
		let text = chunk
		const room = HELD_HALF_CHARS - this.head.length
		if (room > 0 && this.tail === '') {
			this.head += text.slice(0, room)
			text = text.slice(room)
		}
		if (text === '') return
		this.tail += text
		const extra = this.tail.length - HELD_HALF_CHARS
		if (extra > 0) {
			this.omitted += extra
			this.tail = this.tail.slice(extra)
		}
	}

	takeOutput(): string {
		const gap = this.omitted > 0 ? `\n[${this.omitted} characters omitted]\n` : ''
		const text = `${this.head}${gap}${this.tail}`
		this.head = ''
		this.tail = ''
		this.omitted = 0
		return text
	}

	onOutput(listener: (chunk: string) => void): () => void {
		this.events.on('output', listener)
		return () => {
			this.events.off('output', listener)
		}
	}

	write(data: string): void {
		this.send(data)
	}

	/**
	 * Signal the command's process group. A terminal's own goodbye is a hang-up,
	 * and an interactive shell ignores the terminate signal, so that one is sent
	 * with it.
	 */
	signal(signal: NodeJS.Signals): void {
		if (this.ending !== undefined) return
		this.stopping = true
		// A binding that does not say which process it started: it can only be asked to stop it.
		if (this.pid === undefined) {
			this.hangUp(signal)
			return
		}
		// Listed once, before the first signal: once the shell is gone the terminal no
		// longer names them, and its device name may be another terminal's.
		this.attached ??= attachedTo(this.pid, this.ptsName)
		if (signal === 'SIGKILL') {
			this.kill9(this.attached)
			return
		}
		if (signal === 'SIGTERM') killTree(this, 'SIGHUP')
		killTree(this, signal)
	}

	private kill9(others: readonly number[]): void {
		killTree(this, 'SIGKILL')
		for (const id of others) {
			try {
				process.kill(id, 'SIGKILL')
			} catch {
				// Already gone.
			}
		}
	}

	once(event: 'spawn', listener: () => void): unknown
	once(
		event: 'close',
		listener: (code: number | null, signal: NodeJS.Signals | null) => void,
	): unknown
	once(event: string, listener: (...args: never[]) => void): unknown {
		return this.events.once(event, listener as (...args: unknown[]) => void)
	}

	on(event: 'error', listener: (error: Error) => void): unknown {
		return this.events.on(event, listener)
	}
}

/** Bytes that stop or end what runs, and answer nothing: Ctrl-C, Ctrl-D, Ctrl-Z, Ctrl-\. */
const CONTROL_ONLY = new RegExp(`^[${String.fromCharCode(3, 4, 26, 28)}]+$`)

export function isControlOnlyInput(data: string): boolean {
	return CONTROL_ONLY.test(data)
}

/**
 * How the terminal is reading, and whether it is hiding what is typed while still
 * reading whole lines:
 * how every password prompt reads (`sudo`, `ssh`, `read -s`, `getpass`), in any
 * language. A program that reads key by key (a REPL, a menu) also turns the
 * echo off, but not line reading, so it is not taken for one.
 *
 * Read from the terminal itself with `stty`. Rejects when that cannot be done.
 */
export function terminalMode(
	ptsName: string,
	platform: NodeJS.Platform = process.platform,
): Promise<{ readonly lines: boolean; readonly hidden: boolean }> {
	const args = [platform === 'linux' ? '-F' : '-f', ptsName, '-a']
	const read = (program: string): Promise<string> =>
		new Promise((resolve, reject) => {
			execFile(program, args, { timeout: 5000 }, (error, stdout) =>
				error ? reject(error) : resolve(stdout),
			)
		})
	return read('/bin/stty')
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'ENOENT') throw error
			return read('stty')
		})
		.then((settings) => {
			const words = new Set(settings.split(/[\s;]+/))
			const lines = words.has('icanon')
			return { lines, hidden: lines && words.has('-echo') }
		})
}
