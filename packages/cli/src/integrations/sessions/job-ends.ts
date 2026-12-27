/**
 * How each background job of a conversation ended, kept beside its log.
 *
 * The log holds the ends a reply hears while it runs. One that comes between
 * replies (a stop from the list of background work, a command that finishes on
 * an idle screen) is in no reply, and one that comes as the app is closing on a
 * signal has no writer at all, the process having given its leases back. So the
 * end of every job is put here as it happens, and a reopened conversation reads
 * it with its log: without it the row goes on saying the command runs.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
	BackgroundJob,
	BackgroundJobRegistry,
	SessionId,
	SessionPaths,
	SessionRecord,
} from '@namzu/sdk'

const FILE = 'job-ends.jsonl'

const fileOf = (paths: SessionPaths, sessionId: SessionId): string =>
	join(paths.sessionDir({ sessionId }), FILE)

/** Told of each copy made of a conversation, by every session that has a job running. */
const copyListeners = new Set<(from: SessionId, to: SessionId) => void>()

/**
 * Write the end of each of `owner`'s jobs beside the conversation that was open when it started,
 * and beside each copy made of that one while the job ran.
 */
export function recordJobEnds(params: {
	readonly registry: BackgroundJobRegistry
	readonly owner: string
	readonly paths: SessionPaths
	/** The conversation open now. */
	readonly conversation: () => SessionId
	readonly onError: (error: unknown) => void
}): void {
	const { registry, paths } = params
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
	const start = registry.start.bind(registry)
	registry.start = (options) => {
		const conversation = params.conversation()
		const job = start(options)
		if (options.owner === params.owner) {
			heldBy.set(job.id, new Set([conversation]))
			copyListeners.add(copied)
		}
		return job
	}
	const write = (job: BackgroundJob, held: ReadonlySet<SessionId>): void => {
		const events = delivered.get(job.id)
		const line = JSON.stringify({
			jobId: job.id,
			status: job.status === 'killed' ? 'killed' : 'exited',
			...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}),
			...(job.exitNote ? { exitNote: job.exitNote } : {}),
			...(job.signal ? { signal: job.signal } : {}),
			...(events !== undefined ? { events } : {}),
		})
		for (const sessionId of held) {
			try {
				// A conversation never written, or deleted since, is not made for this.
				if (!existsSync(paths.sessionLog({ sessionId }))) continue
				mkdirSync(paths.sessionDir({ sessionId }), { recursive: true, mode: 0o700 })
				// Now, not later: a closing process does not wait for a queued write. On a line
				// of its own even after one a crash cut short.
				appendFileSync(fileOf(paths, sessionId), `\n${line}\n`, { mode: 0o600 })
			} catch (error) {
				params.onError(error)
			}
		}
	}
	const kill = registry.kill.bind(registry)
	registry.kill = (id) => {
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
		if (heldBy.size === 0) copyListeners.delete(copied)
	})
}

/** The log's records and, after them, the job ends kept beside it, in the shape the log gives an end. */
export function withJobEnds(
	paths: SessionPaths,
	sessionId: SessionId,
	records: readonly SessionRecord[],
): readonly SessionRecord[] {
	let text: string
	try {
		text = readFileSync(fileOf(paths, sessionId), 'utf8')
	} catch {
		return records
	}
	const ends: SessionRecord[] = []
	for (const line of text.split('\n')) {
		if (!line) continue
		try {
			ends.push({ ...JSON.parse(line), type: 'background_job_exited' } as SessionRecord)
		} catch {
			// A line cut short by a crash says nothing.
		}
	}
	return [...records, ...ends]
}

/** A copy of a conversation keeps what is known about the jobs its rows name, then and later. */
export function copyJobEnds(
	source: SessionPaths,
	sourceId: SessionId,
	records: readonly SessionRecord[],
	target: SessionPaths,
	targetId: SessionId,
): void {
	// Told first: a job that ends from here on is written to the copy by its own session.
	for (const copied of copyListeners) copied(sourceId, targetId)
	const lines = withJobEnds(source, sourceId, records).flatMap((record) => {
		if (record.type !== 'background_job_exited') return []
		const { jobId, status, exitCode, exitNote, signal, events } = record as unknown as Record<
			string,
			unknown
		>
		return [JSON.stringify({ jobId, status, exitCode, exitNote, signal, events })]
	})
	if (lines.length === 0) return
	try {
		mkdirSync(target.sessionDir({ sessionId: targetId }), { recursive: true, mode: 0o700 })
		appendFileSync(fileOf(target, targetId), `${lines.join('\n')}\n`, { mode: 0o600 })
	} catch {
		// The copy of the conversation stands without it.
	}
}
