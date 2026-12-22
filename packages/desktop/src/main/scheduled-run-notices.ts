import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'

/** How the person hears about a scheduled run: it is done, it stopped, or it waits for them. */
export type ScheduledNoticeKind = 'finished' | 'failed' | 'needs-you'

/** One scheduled run's result, in the words Namzu shows. */
export interface ScheduledRunNotice {
	/** One notice per run: the run's id, or for a run that waits, its conversation. */
	key: string
	kind: ScheduledNoticeKind
	/** The task's name; empty for a line that stands for several runs. */
	jobName: string
	/** One plain sentence. */
	text: string
	/** The conversation of that run, when it has one; the Open action goes there. */
	sessionId?: string
	/** The folder that conversation is kept with, so an older run's can still be opened. */
	folder?: string
	at: number
}

/** What is remembered between launches: where the last look stopped, and the runs already told. */
export interface ScheduledNoticeMemory {
	/** Epoch ms: runs that ended before this were told, or were already over when Namzu first looked. */
	mark: number
	seen: string[]
}

const SEEN_MAX = 200
/** More runs than this at once are told as one line: the app shows one notice at a time. */
export const GROUP_AFTER = 1

/** A run's final status as one plain sentence; `undefined` for a status that is not news. */
export function runSentence(
	status: string,
	refusedCalls?: number,
): { kind: ScheduledNoticeKind; text: string } | undefined {
	switch (status) {
		case 'completed':
			return refusedCalls
				? { kind: 'finished', text: 'Finished, but some steps were not allowed to run.' }
				: { kind: 'finished', text: 'Finished.' }
		case 'failed':
			return { kind: 'failed', text: 'Stopped with an error.' }
		case 'timed-out':
			return { kind: 'failed', text: 'Ran out of time.' }
		case 'interrupted':
			return { kind: 'failed', text: 'Was cut off before it finished. You can run it again.' }
		case 'check-failed':
			return { kind: 'failed', text: 'Its check did not work.' }
		case 'blocked-config':
			return { kind: 'failed', text: 'Could not start. Open the task to see why.' }
		case 'awaiting-approval':
			return { kind: 'needs-you', text: 'Is waiting for your approval.' }
		case 'approval-expired':
			return { kind: 'needs-you', text: 'Waited for your approval too long and stopped.' }
		case 'needs-a-person':
			return { kind: 'needs-you', text: 'Needs you to decide something.' }
		default:
			// Running, cancelled by the person, or a gate that decided not to run: nothing to tell.
			return undefined
	}
}

/** Whether the task asks to hear of a run that ended this way; the scheduler's own rule. */
function wanted(job: ScheduleJobSummaryAnswer, status: string): boolean {
	const notify = job.notify
	if (!notify) return true
	if (status === 'completed') return notify.finished
	return status === 'awaiting-approval' ? notify.awaitingApproval : notify.failed
}

export interface ScheduledNoticeHost {
	/** The jobs as the engine lists them; `null` when it cannot say. */
	jobs(): Promise<readonly ScheduleJobSummaryAnswer[] | null>
	load(): ScheduledNoticeMemory | undefined
	save(memory: ScheduledNoticeMemory): void
	now(): number
	/** Shows the notice, in the app and, when it should, as a system notification. */
	deliver(notices: ScheduledRunNotice[]): void
}

/**
 * Looks at the scheduler's run records and tells the person about each run once: finished, failed,
 * waiting for them, or unable to start, as far as the task itself asks to be told. It reads what the
 * scheduler writes, so a run in the app's own scheduler and one in the background service are told alike. The
 * first look ever only sets the starting point, so old runs are never announced.
 */
export class ScheduledRunNotices {
	private memory: ScheduledNoticeMemory | undefined
	private busy = false

	constructor(private readonly host: ScheduledNoticeHost) {}

	/** One look; safe to call on a timer, a call that overlaps the last is dropped. */
	async check(): Promise<void> {
		if (this.busy) return
		this.busy = true
		try {
			const jobs = await this.host.jobs()
			if (jobs) this.observe(jobs)
		} catch {
			// A read that failed is tried again at the next look.
		} finally {
			this.busy = false
		}
	}

	observe(jobs: readonly ScheduleJobSummaryAnswer[]): void {
		this.memory ??= this.host.load()
		const first = this.memory === undefined
		const memory: ScheduledNoticeMemory = this.memory ?? { mark: this.host.now(), seen: [] }
		const seen = new Set(memory.seen)
		const found: ScheduledRunNotice[] = []
		let mark = memory.mark
		for (const job of jobs) {
			const waiting = job.activeRun?.status === 'awaiting-approval' ? job.activeRun : undefined
			if (waiting) {
				const key = `wait:${job.id}:${waiting.sessionId ?? ''}`
				if (!seen.has(key) && !first && job.notify?.awaitingApproval !== false) {
					const said = waiting.handoff
						? { kind: 'needs-you' as const, text: 'Stopped because it needs you.' }
						: runSentence('awaiting-approval')
					if (said)
						found.push({
							key,
							...said,
							jobName: job.name,
							...(waiting.sessionId ? { sessionId: waiting.sessionId } : {}),
							...(job.folder ? { folder: job.folder } : {}),
							at: this.host.now(),
						})
				}
				seen.add(key)
			}
			const last = job.lastRun
			if (!last) continue
			const ended = Date.parse(last.endedAt)
			if (!Number.isFinite(ended)) continue
			// A run that parked is already told when it parked, whatever it said when it ended.
			const parked = last.sessionId ? seen.has(`wait:${job.id}:${last.sessionId}`) : false
			const key = `run:${last.runId}`
			if (ended > mark || !seen.has(key)) {
				const said = runSentence(last.status, last.refusedCalls)
				const fresh = !first && ended > memory.mark && !seen.has(key)
				if (said && fresh && !(parked && said.kind === 'needs-you') && wanted(job, last.status))
					found.push({
						key,
						...said,
						jobName: job.name,
						...(last.sessionId ? { sessionId: last.sessionId } : {}),
						...(job.folder ? { folder: job.folder } : {}),
						at: ended,
					})
				seen.add(key)
				if (ended > mark) mark = ended
			}
		}
		const next: ScheduledNoticeMemory = {
			mark: first ? memory.mark : mark,
			seen: [...seen].slice(-SEEN_MAX),
		}
		const changed = first || next.mark !== memory.mark || next.seen.length !== memory.seen.length
		this.memory = next
		if (changed) this.host.save(next)
		if (found.length > 0) this.host.deliver(found)
	}
}

/** The notices a person sees for one look: each alone, or one line when many came while away. */
export function groupNotices(notices: readonly ScheduledRunNotice[]): ScheduledRunNotice[] {
	if (notices.length <= GROUP_AFTER) return [...notices]
	const failed = notices.some((n) => n.kind === 'failed')
	const needs = notices.some((n) => n.kind === 'needs-you')
	return [
		{
			key: `group:${notices.map((n) => n.key).join('|')}`,
			kind: failed ? 'failed' : needs ? 'needs-you' : 'finished',
			jobName: '',
			text: `${notices.length} scheduled tasks have news.`,
			at: Math.max(...notices.map((n) => n.at)),
		},
	]
}

const PENDING_FOR_MS = 60_000

/** Notices a window may have missed because it was still opening; each is handed out once. */
export class PendingRunNotices<T extends { key: string }> {
	private items: { event: T; at: number }[] = []
	add(event: T, now: number): void {
		this.items.push({ event, at: now })
	}
	take(now: number): T[] {
		const fresh = this.items.filter((item) => now - item.at <= PENDING_FOR_MS)
		this.items = []
		return fresh.map((item) => item.event)
	}
}
