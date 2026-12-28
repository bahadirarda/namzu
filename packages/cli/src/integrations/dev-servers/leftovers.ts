/**
 * The development servers Namzu runs, written down in its own folder so that none is left on a
 * port by a Namzu that was killed. A server leads a process group of its own; what is noted is the
 * group and the number and start time of each process in it. A later Namzu ends a noted group only
 * where the Namzu that wrote it is gone and a process noted then is still in that group with that
 * start time. Where any of that cannot be read, nothing is ended. Windows has no such group, so
 * nothing is noted there.
 */

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { uptime } from 'node:os'
import { join } from 'node:path'

import { pidAlive, startTokenOf, writtenBeforeBoot } from '../extensions/proc-start.js'

/** Under Namzu's own folder, one file for each Namzu process that runs a server. */
export const NOTES_FOLDER = 'dev-servers'
/** How long a group has to end once asked, before it is made to. */
const TERM_MS = 3_000
const LOOK_EVERY_MS = 100

export interface Noted {
	readonly pid: number
	/** As the system says it, in one fixed form that a step of the clock does not move. */
	readonly start: string
}

export interface ProcessRow extends Noted {
	readonly group: number
}

export interface NoteProbes {
	/** The processes of a group; undefined where that cannot be read. */
	members(group: number): Promise<readonly number[] | undefined>
	/** Those of the processes that are there; undefined where that cannot be read. */
	rows(pids: readonly number[]): Promise<readonly ProcessRow[] | undefined>
	alive(pid: number): boolean
	signal(group: number, signal: 'SIGTERM' | 'SIGKILL'): void
	sleep(ms: number): Promise<void>
}

/** A program's answer; `empty` is the exit that says nothing matched. */
function ask(program: string, args: readonly string[], empty: number): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(
			program,
			[...args],
			// One form of a start time, whoever asks and wherever they are.
			{ timeout: 5_000, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } },
			(error, stdout) => {
				if (!error) resolve(String(stdout))
				else resolve((error as { code?: unknown }).code === empty ? '' : undefined)
			},
		)
	})
}

export function parseRows(output: string): ProcessRow[] {
	return output.split('\n').flatMap((line) => {
		const found = /^\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/u.exec(line)
		return found
			? [{ pid: Number(found[1]), group: Number(found[2]), start: found[3] as string }]
			: []
	})
}

export function createSystemProbes(
	over: {
		readonly platform?: NodeJS.Platform
		readonly ask?: typeof ask
		readonly startTicks?: (pid: number) => string
	} = {},
): NoteProbes {
	const platform = over.platform ?? process.platform
	const answer = over.ask ?? ask
	const startTicks = over.startTicks ?? ((pid: number) => startTokenOf(pid, 'linux'))
	return {
		async members(group) {
			const listed = await answer('pgrep', ['-g', String(group)], 1)
			return listed
				?.split('\n')
				.map(Number)
				.filter((pid) => Number.isInteger(pid) && pid > 0)
		},
		async rows(pids) {
			if (pids.length === 0) return []
			const listed = await answer('ps', ['-o', 'pid=,pgid=,lstart=', '-p', pids.join(',')], 1)
			if (listed === undefined) return undefined
			const rows = parseRows(listed)
			if (platform !== 'linux') return rows
			// Linux's `lstart` is worked out from the clock, so a step of the clock moves it. The ticks
			// the kernel counted at the start do not move.
			return rows.flatMap((row) => {
				const start = startTicks(row.pid)
				return start ? [{ ...row, start }] : []
			})
		},
		alive: pidAlive,
		signal(group, signal) {
			try {
				process.kill(-group, signal)
			} catch {
				// Gone between the look and the signal.
			}
		},
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	}
}

export const systemProbes: NoteProbes = createSystemProbes()

interface NoteFile {
	readonly savedAt: number
	readonly owner: Noted
	readonly servers: readonly { readonly group: number; readonly processes: readonly Noted[] }[]
}

export interface ServerNotes {
	/** A server's command leads the group `group`: note what is in it now. Said again as it grows. */
	running(group: number): void
	ended(group: number): void
	/** Everything said so far is written. */
	settled(): Promise<void>
}

export function createServerNotes(options: {
	/** Namzu's own folder. */
	readonly home: string
	readonly platform?: NodeJS.Platform
	readonly probes?: NoteProbes
	readonly now?: () => number
	readonly pid?: number
	/** A write that failed: the server runs all the same, only a later Namzu will not know of it. */
	readonly failed?: (error: unknown) => void
}): ServerNotes {
	const probes = options.probes ?? systemProbes
	const pid = options.pid ?? process.pid
	const folder = join(options.home, NOTES_FOLDER)
	const file = join(folder, `${pid}-${randomBytes(6).toString('hex')}.json`)
	const noted = new Map<number, readonly Noted[]>()
	let owner: Noted | undefined
	let last: Promise<void> = Promise.resolve()

	const write = async (): Promise<void> => {
		if (noted.size === 0) {
			await rm(file, { force: true })
			return
		}
		owner ??= (await probes.rows([pid]))?.find((row) => row.pid === pid)
		// Without its own start time nobody could ever tell this Namzu is gone.
		if (!owner) return
		const document: NoteFile = {
			savedAt: (options.now ?? Date.now)(),
			owner: { pid, start: owner.start },
			servers: [...noted].map(([group, processes]) => ({ group, processes })),
		}
		await mkdir(folder, { recursive: true, mode: 0o700 })
		const half = `${file}.tmp`
		await writeFile(half, JSON.stringify(document), { mode: 0o600 })
		await rename(half, file)
	}
	const next = (work: () => Promise<void>): void => {
		last = last.then(work).catch((error: unknown) => options.failed?.(error))
	}
	const off = (options.platform ?? process.platform) === 'win32'

	return {
		running(group) {
			if (off || !Number.isInteger(group) || group <= 1) return
			next(async () => {
				const members = await probes.members(group)
				const rows = members && (await probes.rows(members))
				const inside = rows?.filter((row) => row.group === group)
				if (!inside?.length) return
				noted.set(
					group,
					inside.map(({ pid, start }) => ({ pid, start })),
				)
				await write()
			})
		},
		ended(group) {
			if (off) return
			next(async () => {
				if (noted.delete(group)) await write()
			})
		},
		settled: () => last,
	}
}

function readNotes(text: string): NoteFile | undefined {
	const one = (value: unknown): value is Noted => {
		const found = value as Noted | null
		return Number.isInteger(found?.pid) && typeof found?.start === 'string' && found.start !== ''
	}
	try {
		const document = JSON.parse(text) as NoteFile
		return typeof document?.savedAt === 'number' &&
			one(document.owner) &&
			Array.isArray(document.servers) &&
			document.servers.every(
				(server) =>
					Number.isInteger(server?.group) &&
					server.group > 1 &&
					Array.isArray(server.processes) &&
					server.processes.every(one),
			)
			? document
			: undefined
	} catch {
		return undefined
	}
}

/** Ends what a Namzu that is gone left running; the groups that were ended. */
export async function endLeftServers(options: {
	readonly home: string
	readonly platform?: NodeJS.Platform
	readonly probes?: NoteProbes
	readonly now?: number
	readonly uptimeSeconds?: number
}): Promise<readonly number[]> {
	if ((options.platform ?? process.platform) === 'win32') return []
	const probes = options.probes ?? systemProbes
	const folder = join(options.home, NOTES_FOLDER)
	const names = await readdir(folder).catch(() => [] as string[])
	const ended: number[] = []
	for (const name of names.filter((each) => each.endsWith('.json'))) {
		const file = join(folder, name)
		const text = await readFile(file, 'utf8').catch(() => undefined)
		if (text === undefined) continue
		const notes = readNotes(text)
		// From before the computer started: every number in it belongs to something else by now.
		if (
			!notes ||
			writtenBeforeBoot(notes.savedAt, options.now ?? Date.now(), options.uptimeSeconds ?? uptime())
		) {
			await rm(file, { force: true })
			continue
		}
		if (probes.alive(notes.owner.pid)) {
			const rows = await probes.rows([notes.owner.pid])
			if (!rows) continue
			const now = rows.find((row) => row.pid === notes.owner.pid)
			if (now?.start === notes.owner.start) continue
		}
		let unread = false
		for (const server of notes.servers) {
			const rows = await probes.rows(server.processes.map((each) => each.pid))
			if (!rows) {
				unread = true
				continue
			}
			const ours = rows.some(
				(row) =>
					row.group === server.group &&
					server.processes.some((each) => each.pid === row.pid && each.start === row.start),
			)
			if (!ours) continue
			await endGroup(probes, server.group)
			ended.push(server.group)
		}
		if (!unread) await rm(file, { force: true })
	}
	return ended
}

async function endGroup(probes: NoteProbes, group: number): Promise<void> {
	probes.signal(group, 'SIGTERM')
	for (let waited = 0; waited < TERM_MS; waited += LOOK_EVERY_MS) {
		await probes.sleep(LOOK_EVERY_MS)
		const left = await probes.members(group)
		if (left && left.length === 0) return
	}
	probes.signal(group, 'SIGKILL')
}

const writers = new Map<string, ServerNotes>()

/** The one writer of this process, shared by all its conversations. */
export function serverNotes(home: string, failed: (error: unknown) => void): ServerNotes {
	let writer = writers.get(home)
	if (!writer) {
		writer = createServerNotes({ home, failed })
		writers.set(home, writer)
	}
	return writer
}
