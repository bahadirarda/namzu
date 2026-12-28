/**
 * How each background job of a conversation ended, kept beside its log, and
 * which of them never did.
 *
 * The log holds the ends a reply hears while it runs. One that comes between
 * replies (a stop from the list of background work, a command that finishes on
 * an idle screen) is in no reply, and one that comes as the app is closing on a
 * signal has no writer at all, the process having given its leases back. So the
 * end of every job is put here as it happens, and a reopened conversation reads
 * it with its log: without it the row goes on saying the command runs.
 *
 * Each start is put there too. A job that started and was not seen to end, or
 * was ended only because the session closed, was cut off: it is named once when
 * the conversation is opened again, and never started again.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	BackgroundJob,
	BackgroundJobRegistry,
	Message,
	SessionId,
	SessionPaths,
	SessionRecord,
} from '@namzu/sdk'

import { pidAlive, startTokenOf, writtenBeforeBoot } from '../extensions/proc-start.js'
import type { OrphanNotice } from '../workflows/orphans.js'

const FILE = 'job-ends.jsonl'
/** The ids a cut-off job's notice goes by, beside the run ids of workflows. */
export const CUT_JOB_PREFIX = 'jobs:'
/** How many commands the line names; it counts the rest. The model is given every one. */
const MAX_NAMED = 5
const MAX_NAME_CHARS = 60
/** How much of a command the model is given to know it by. */
const MAX_COMMAND_CHARS = 300

/** One line of the file: a start, an end, or that a cut-off job's notice reached the model. */
interface JobLine {
	readonly jobId: string
	readonly started?: {
		readonly command: string
		readonly description?: string
		readonly pid: number
		/** The start time of that process as the system gives it: its pid may be another's later. */
		readonly token?: string
		readonly at: number
		readonly outputFile?: string
	}
	readonly status?: 'exited' | 'killed'
	readonly exitCode?: number
	readonly exitNote?: string
	readonly signal?: string
	readonly events?: number
	/** Why a monitor ended by itself; its row is worded by it. */
	readonly stopReason?: BackgroundJob['stopReason']
	/** It was still running when the session closed, which is what ended it. */
	readonly cut?: true
	readonly told?: true
}

function readLines(paths: SessionPaths, sessionId: SessionId): JobLine[] {
	let text: string
	try {
		text = readFileSync(fileOf(paths, sessionId), 'utf8')
	} catch {
		return []
	}
	const lines: JobLine[] = []
	for (const line of text.split('\n')) {
		if (!line) continue
		try {
			const read = JSON.parse(line) as JobLine
			if (typeof read?.jobId === 'string') lines.push(read)
		} catch {
			// A line cut short by a crash says nothing.
		}
	}
	return lines
}

/** A line of its own even after one a crash cut short, written now and not queued. */
function append(paths: SessionPaths, sessionId: SessionId, line: JobLine): void {
	// A conversation never written, or deleted since, is not made for this.
	if (!existsSync(paths.sessionLog({ sessionId }))) return
	mkdirSync(paths.sessionDir({ sessionId }), { recursive: true, mode: 0o700 })
	appendFileSync(fileOf(paths, sessionId), `\n${JSON.stringify(line)}\n`, { mode: 0o600 })
}

/** Whether the process that started a job is gone, and so is whatever would have recorded its end. */
function processGone(started: NonNullable<JobLine['started']>): boolean {
	if (!pidAlive(started.pid)) return true
	// The pid may be another process's by now.
	if (started.token) {
		const token = startTokenOf(started.pid)
		if (token) return token !== started.token
	}
	try {
		return writtenBeforeBoot(started.at)
	} catch {
		// Where the system does not say when it started, a live pid is taken at its word.
		return false
	}
}

let ownToken: string | undefined
/** This process's start time, asked once; not on Windows, where asking blocks for too long. */
function thisProcessToken(): string {
	ownToken ??= process.platform === 'win32' ? '' : startTokenOf(process.pid)
	return ownToken
}

const fileOf = (paths: SessionPaths, sessionId: SessionId): string =>
	join(paths.sessionDir({ sessionId }), FILE)

/** Told of each copy made of a conversation, by every session that has a job running. */
const copyListeners = new Set<(from: SessionId, to: SessionId) => void>()

/**
 * Write the start and the end of each of `owner`'s jobs beside the conversation that was open when
 * it started, and the end beside each copy made of that one while the job ran.
 */
export function recordJobEnds(params: {
	readonly registry: BackgroundJobRegistry
	readonly owner: string
	readonly paths: SessionPaths
	/** The conversation open now. */
	readonly conversation: () => SessionId
	readonly onError: (error: unknown) => void
}): {
	/** The session is closing: what its stop ends from here on was cut off, not stopped by anyone. */
	closing(): void
} {
	const { registry, paths } = params
	let closing = false
	const cut = new Set<string>()
	// The conversations that hold each running job's row.
	const heldBy = new Map<string, Set<SessionId>>()
	const copied = (from: SessionId, to: SessionId): void => {
		for (const held of heldBy.values()) if (held.has(from)) held.add(to)
	}
	// A monitor's events are not in the log; the count its row carried is kept with the end.
	const delivered = new Map<string, number>()
	registry.onMonitorEvent((event) => {
		if (event.kind === 'output') delivered.set(event.jobId, (delivered.get(event.jobId) ?? 0) + 1)
	})
	// Work the registry only tracks (a task a tool server runs) is not a command of this
	// process: its end says nothing about whether this one was still running.
	let external = false
	const registerExternal = registry.registerExternal.bind(registry)
	registry.registerExternal = (options) => {
		external = true
		try {
			return registerExternal(options)
		} finally {
			external = false
		}
	}
	const start = registry.start.bind(registry)
	registry.start = (options) => {
		const conversation = params.conversation()
		const job = start(options)
		if (options.owner === params.owner) {
			heldBy.set(job.id, new Set([conversation]))
			copyListeners.add(copied)
			if (external) return job
			const token = thisProcessToken()
			try {
				append(paths, conversation, {
					jobId: job.id,
					started: {
						command: job.command,
						...(job.description ? { description: job.description } : {}),
						pid: process.pid,
						...(token ? { token } : {}),
						at: job.startedAt,
						...(job.outputFile ? { outputFile: job.outputFile } : {}),
					},
				})
			} catch (error) {
				params.onError(error)
			}
		}
		return job
	}
	const write = (job: BackgroundJob, held: ReadonlySet<SessionId>): void => {
		const events = delivered.get(job.id)
		const line: JobLine = {
			jobId: job.id,
			status: job.status === 'killed' ? 'killed' : 'exited',
			...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
			...(job.exitNote ? { exitNote: job.exitNote } : {}),
			...(job.signal ? { signal: job.signal } : {}),
			...(events !== undefined ? { events } : {}),
			...(job.stopReason ? { stopReason: job.stopReason } : {}),
			// One that ran to its own end while the session closed did finish.
			...(job.status === 'killed' && cut.has(job.id) ? { cut: true as const } : {}),
		}
		for (const sessionId of held) {
			try {
				append(paths, sessionId, line)
			} catch (error) {
				params.onError(error)
			}
		}
	}
	const kill = registry.kill.bind(registry)
	registry.kill = (id) => {
		// Asked before the stop: one somebody stopped earlier, still ending, was not cut off.
		if (closing && heldBy.has(id) && registry.get(id).status === 'running') cut.add(id)
		const stopped = kill(id)
		// Written when the stop is accepted: a process that closes, or is closed, while the
		// command is still ending must not lose that it was stopped.
		const held = heldBy.get(id)
		if (held !== undefined) {
			const job = registry.get(id)
			if (job.status === 'killed') write(job, held)
		}
		return stopped
	}
	registry.onExit((job) => {
		const held = heldBy.get(job.id)
		if (held === undefined) return
		write(job, held)
		heldBy.delete(job.id)
		delivered.delete(job.id)
		cut.delete(job.id)
		if (heldBy.size === 0) copyListeners.delete(copied)
	})
	return {
		closing: () => {
			closing = true
		},
	}
}

/** The log's records and, after them, the job ends kept beside it, in the shape the log gives an end. */
export function withJobEnds(
	paths: SessionPaths,
	sessionId: SessionId,
	records: readonly SessionRecord[],
): readonly SessionRecord[] {
	const lines = readLines(paths, sessionId)
	if (lines.length === 0) return records
	const ended = new Set(lines.flatMap((line) => (line.status ? [line.jobId] : [])))
	for (const record of records) {
		if (record.type === 'background_job_exited') ended.add(record.jobId)
	}
	const ends = lines.flatMap((line) => {
		if (line.status) return [line]
		// A process that died took its jobs' ends with it: their rows no longer run.
		return line.started && !ended.has(line.jobId) && processGone(line.started)
			? [{ jobId: line.jobId, status: 'killed' as const }]
			: []
	})
	return [
		...records,
		...ends.map((end) => ({ ...end, type: 'background_job_exited' }) as unknown as SessionRecord),
	]
}

/** How a job ended, as far as a row's words need it. */
export interface JobEnd {
	readonly status: 'exited' | 'killed'
	readonly exitCode?: number
	readonly exitNote?: string
	readonly stopReason?: NonNullable<BackgroundJob['stopReason']>
}

/**
 * The ends that were seen and written down, by job. A job nothing was written for has none here,
 * however surely its process is gone: how it ended is not known.
 */
export function recordedJobEnds(
	records: readonly SessionRecord[],
	/** Where the ends kept beside the log are, for a conversation that has that file. */
	beside?: { readonly paths: SessionPaths; readonly sessionId: SessionId },
): ReadonlyMap<string, JobEnd> {
	const ends = new Map<string, JobEnd>()
	const take = (
		jobId: string,
		{ status, exitCode, exitNote, stopReason }: Partial<JobEnd>,
	): void => {
		if (status !== 'exited' && status !== 'killed') return
		// A line written before lines kept why a monitor ended leaves the log's own reason standing.
		const why = stopReason ?? ends.get(jobId)?.stopReason
		ends.set(jobId, {
			status,
			...(typeof exitCode === 'number' ? { exitCode } : {}),
			...(typeof exitNote === 'string' ? { exitNote } : {}),
			...(why ? { stopReason: why } : {}),
		})
	}
	for (const record of records) {
		if (record.type === 'background_job_exited')
			take(record.jobId, { ...record, stopReason: record.monitor?.stopReason })
	}
	// Read after the log: a line here says more, as that a non-zero code was an answer.
	for (const line of beside ? readLines(beside.paths, beside.sessionId) : []) take(line.jobId, line)
	return ends
}

/** A job's name in the line the person reads: its label, else the start of its command. */
function shortName(started: NonNullable<JobLine['started']>): string {
	const named = started.description?.replace(/\s+/gu, ' ').trim()
	const whole = started.command.trim().replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/u, '')
	// biome-ignore lint/suspicious/noControlCharactersInRegex: a name is one line of plain words.
	const plain = (named || whole).replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ')
	return plain.length > MAX_NAME_CHARS ? `${plain.slice(0, MAX_NAME_CHARS - 1)}…` : plain
}

/**
 * The jobs of this conversation that were cut off and that the model has not been told of: one
 * notice naming them. `stillRunning` answers for jobs of this process.
 */
export function cutJobNotices(
	paths: SessionPaths,
	sessionId: SessionId,
	stillRunning: (jobId: string) => boolean,
): readonly OrphanNotice[] {
	const lines = readLines(paths, sessionId)
	const told = new Set(lines.flatMap((line) => (line.told ? [line.jobId] : [])))
	const ends = new Map(lines.flatMap((line) => (line.status ? [[line.jobId, line]] : [])))
	const cut = lines.flatMap(({ jobId, started }) => {
		if (!started || told.has(jobId)) return []
		const end = ends.get(jobId)
		if (end) return end.cut ? [{ jobId, started }] : []
		const gone = started.pid === process.pid ? !stillRunning(jobId) : processGone(started)
		return gone ? [{ jobId, started }] : []
	})
	if (cut.length === 0) return []
	const names = cut.map(({ started }) => shortName(started))
	const ids = cut.map(({ jobId }) => `${CUT_JOB_PREFIX}${jobId}`)
	const each = cut.map(({ jobId, started }) => {
		const command = started.command.replace(/\s+/gu, ' ').trim()
		const shown =
			command.length > MAX_COMMAND_CHARS ? `${command.slice(0, MAX_COMMAND_CHARS)}…` : command
		const output = started.outputFile ? ` Its output so far is in ${started.outputFile}.` : ''
		return `- job ${jobId}: ${JSON.stringify(shown)}.${output}`
	})
	const listed = names
		.slice(0, MAX_NAMED)
		.map((name) => JSON.stringify(name))
		.join(', ')
	const counted = cut.length > MAX_NAMED ? ` (and ${cut.length - MAX_NAMED} more)` : ''
	return [
		{
			runId: ids[0] as string,
			runIds: ids,
			name: 'commands',
			commands: names,
			text: [
				`${cut.length === 1 ? 'A background command' : `${cut.length} background commands`} didn't finish before the previous session ended:`,
				...each,
				'No finish was recorded: each was stopped when the session closed, or may have been running when the process exited. Check its output, or whether it took effect, before assuming it completed. Nothing was started again.',
			].join('\n'),
			line:
				cut.length === 1
					? `${JSON.stringify(names[0])} didn't finish before the last session ended.`
					: `${cut.length} commands didn't finish before the last session ended: ${listed}${counted}.`,
		},
	]
}

/** The notice of these jobs reached the model: they are not named again. */
export function markCutJobsTold(
	paths: SessionPaths,
	sessionId: SessionId,
	ids: readonly string[],
): void {
	for (const id of ids) {
		if (!id.startsWith(CUT_JOB_PREFIX)) continue
		try {
			append(paths, sessionId, { jobId: id.slice(CUT_JOB_PREFIX.length), told: true })
		} catch {
			// Not written: it is named again at the next opening.
		}
	}
}

/** A copy of a conversation keeps what is known about the jobs its rows name, then and later. */
export function copyJobEnds(
	source: SessionPaths,
	sourceId: SessionId,
	records: readonly SessionRecord[],
	target: SessionPaths,
	targetId: SessionId,
	/** The messages the copy holds, when it holds only part of the conversation. */
	history?: readonly Message[],
): void {
	// Told first: a job that ends from here on is written to the copy by its own session.
	for (const copied of copyListeners) copied(sourceId, targetId)
	const lines = withJobEnds(source, sourceId, records).flatMap((record) => {
		if (record.type !== 'background_job_exited') return []
		const { jobId, status, exitCode, exitNote, signal, events, stopReason, monitor } =
			record as unknown as Record<string, unknown> & {
				monitor?: { stopReason?: BackgroundJob['stopReason'] }
			}
		// The log's own record says why under its monitor; the copy has only these lines.
		const why = stopReason ?? monitor?.stopReason
		return [JSON.stringify({ jobId, status, exitCode, exitNote, signal, events, stopReason: why })]
	})
	// A cut-off job the model has not heard of is still to be named there: a conversation
	// that moved is opened only as its copy. One still running is not copied as cut off.
	const kept = readLines(source, sourceId)
	const told = new Set(kept.flatMap((line) => (line.told ? [line.jobId] : [])))
	const ends = new Map(kept.flatMap((line) => (line.status ? [[line.jobId, line]] : [])))
	// A branch from an earlier message never ran what came after it.
	const held = history === undefined ? undefined : JSON.stringify(history)
	for (const { jobId, started } of kept) {
		if (!started || told.has(jobId) || (held !== undefined && !held.includes(jobId))) continue
		const end = ends.get(jobId)
		if (end ? !end.cut : !processGone(started)) continue
		lines.push(
			JSON.stringify({ jobId, started }),
			JSON.stringify({ ...(end ?? { jobId, status: 'killed' }), cut: true }),
		)
	}
	if (lines.length === 0) return
	try {
		mkdirSync(target.sessionDir({ sessionId: targetId }), { recursive: true, mode: 0o700 })
		appendFileSync(fileOf(target, targetId), `${lines.join('\n')}\n`, { mode: 0o600 })
	} catch {
		// The copy of the conversation stands without it.
	}
}
