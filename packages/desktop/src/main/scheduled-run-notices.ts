import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'

/** How the person hears about a scheduled run: it is done, it stopped, or it waits for them. */
export type ScheduledNoticeKind = 'finished' | 'failed' | 'needs-you'

/** One scheduled run's result, in the words Namzu shows. */
export interface ScheduledRunNotice {
	/** One notice per run: the run's id, or for a run that waits, its conversation and that wait. */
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

/** What is remembered between launches: where the last look stopped, and what was already told. */
export interface ScheduledNoticeMemory {
	/** Epoch ms: runs that ended before this were told, or were already over when Namzu first looked. */
	mark: number
	seen: string[]
	/** The ways tasks stood stopped at the last look, as `<job id>:<kind>`; absent from an older app. */
	stopped?: string[]
}

const SEEN_MAX = 200
const STOPPED_MAX = 1_000

/** A way a task can stop doing its work with no run to tell it: news once, when it begins. */
interface TaskStop {
	id: string
	kind: ScheduledNoticeKind
	text: string
	/** The task's "Tell me when it fails" switch can silence it. */
	optional: boolean
}

function stopsOf(job: ScheduleJobSummaryAnswer): TaskStop[] {
	const stops: TaskStop[] = []
	const stop = (id: string, kind: ScheduledNoticeKind, text: string, optional = false) =>
		stops.push({ id, kind, text, optional })
	if (job.state === 'held')
		stop('held', 'needs-you', 'Was changed outside Namzu and is held. Confirm it again.')
	// A task the person just made with the form is in front of them.
	if (job.state === 'pending-confirmation' && !job.form)
		stop('confirm', 'needs-you', 'Is waiting for you to confirm it before it can run.')
	if (job.state === 'paused') {
		if (job.pausedBy === 'auto-failure-streak')
			stop('failures', 'failed', 'Switched itself off after several failures in a row.', true)
		if (job.pausedBy === 'auto-event-rate')
			stop('events', 'failed', 'Switched itself off: what it watches changed too often.', true)
		if (job.pausedBy === 'run') stop('self', 'needs-you', 'One of its runs switched it off.', true)
	}
	if (job.state === 'active') {
		if (job.blocked?.kind === 'settings')
			stop(
				'settings',
				'needs-you',
				'Cannot run: its folder’s settings changed. Review and confirm it.',
			)
		if (job.blocked?.kind === 'watch') {
			if (job.blocked.confirm)
				stop('watch', 'needs-you', 'Cannot watch: its connector changed. Review and confirm it.')
			else stop('watch', 'failed', 'Its watch is on hold.', true)
		}
		if (job.blocked?.kind === 'gate')
			stop('gate', 'failed', 'Its check cannot start, so it is not running.', true)
	}
	return stops
}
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
			return { kind: 'needs-you', text: 'Stopped: nobody answered in time.' }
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
	/** `opening`: the first look since the app opened, so what it finds may be from before. */
	deliver(notices: ScheduledRunNotice[], opening?: boolean): void
	/**
	 * The conversations of runs that just ended or began to wait, whether or not the task asks to
	 * be told: they have something new to read. `own`: they are conversations of the person's that
	 * a task goes on in, not conversations of the runs.
	 */
	ran?(sessionIds: string[], own?: true): void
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
	/** Whether this launch has looked once: what stood stopped before it is not news to the system. */
	private looked = false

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
		const ran: string[] = []
		const wentOn: string[] = []
		let mark = memory.mark
		// The first look at task states, ever or since an update, only records them.
		const quiet = first || memory.stopped === undefined
		const stopped = new Set(memory.stopped)
		// A mark ahead of the clock means the clock was put back: it says nothing about what is new.
		const clockBack = memory.mark > this.host.now()
		for (const job of jobs) {
			const stands = stopsOf(job)
			const standing = new Set(stands.map((stop) => `${job.id}:${stop.id}`))
			for (const stop of stands) {
				const entry = `${job.id}:${stop.id}`
				if (quiet || stopped.has(entry)) continue
				if (stop.optional && job.notify?.failed === false) continue
				found.push({
					key: `state:${entry}:${this.host.now()}`,
					kind: stop.kind,
					jobName: job.name,
					text: stop.text,
					// Found as the app opened: told in the app, not as a system notification.
					at: this.looked ? this.host.now() : 0,
				})
			}
			// A job that left a state may stop that way again; a job not listed now is left as it was.
			for (const entry of stopped)
				if (entry.startsWith(`${job.id}:`) && !standing.has(entry)) stopped.delete(entry)
			for (const entry of standing) stopped.add(entry)
			const waiting = job.activeRun?.status === 'awaiting-approval' ? job.activeRun : undefined
			if (waiting) {
				// One run may wait more than once, and each wait is its own news.
				const run = `wait:${job.id}:${waiting.sessionId ?? ''}`
				const key = waiting.since ? `${run}:${waiting.since}` : run
				// Told by an app that knew the run only: that was this wait.
				if (key !== run && seen.delete(run)) seen.add(key)
				if (
					!seen.has(key) &&
					!first &&
					!waiting.answered &&
					job.notify?.awaitingApproval !== false
				) {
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
				if (!seen.has(key) && !first && waiting.sessionId)
					(waiting.inConversation ? wentOn : ran).push(waiting.sessionId)
				seen.add(key)
			}
			const last = job.lastRun
			if (!last) continue
			const ended = Date.parse(last.endedAt)
			if (!Number.isFinite(ended)) continue
			// A run that parked is already told when it parked, whatever it said when it ended.
			const run = `wait:${job.id}:${last.sessionId}`
			const parked =
				last.status === 'awaiting-approval' &&
				last.sessionId !== undefined &&
				[...seen].some((entry) => entry === run || entry.startsWith(`${run}:`))
			const key = `run:${last.runId}`
			if (ended > mark || !seen.has(key)) {
				// A finished run has a reason only when a step was left out for want of an answer.
				const leftOut = last.status === 'completed' && last.reason !== undefined
				const said = leftOut
					? { kind: 'needs-you' as const, text: 'Nobody answered, so a step was left out.' }
					: runSentence(last.status, last.refusedCalls)
				const fresh = !first && !seen.has(key) && (clockBack || ended > memory.mark)
				if (fresh && last.sessionId) (last.inConversation ? wentOn : ran).push(last.sessionId)
				// A run stopped at changed settings is told by the task's own notice.
				const told = last.status === 'blocked-config' && job.blocked?.kind === 'settings'
				if (
					said &&
					fresh &&
					!told &&
					// Another try failing as the first one did is not news.
					!last.repeat &&
					!parked &&
					(leftOut ? job.notify?.awaitingApproval !== false : wanted(job, last.status))
				)
					found.push({
						key,
						...said,
						...(said.kind === 'failed' && (job.retryAt || last.retry)
							? {
									text: `${said.text} It will ${job.retryAt ? '' : 'not '}be tried again.`,
								}
							: {}),
						jobName: job.name,
						...(last.sessionId ? { sessionId: last.sessionId } : {}),
						...(job.folder ? { folder: job.folder } : {}),
						at: ended,
					})
				// A run that only parked has not ended: how it ends is still to be told.
				if (last.status !== 'awaiting-approval') seen.add(key)
				if (ended > mark) mark = ended
			}
		}
		const next: ScheduledNoticeMemory = {
			mark: first ? memory.mark : Math.min(mark, this.host.now()),
			seen: [...seen].slice(-SEEN_MAX),
			stopped: [...stopped].slice(-STOPPED_MAX),
		}
		const changed =
			first ||
			next.mark !== memory.mark ||
			next.seen.length !== memory.seen.length ||
			JSON.stringify(next.stopped) !== JSON.stringify(memory.stopped)
		const opening = !this.looked
		this.looked = true
		this.memory = next
		if (changed) this.host.save(next)
		if (ran.length > 0) this.host.ran?.(ran)
		if (wentOn.length > 0) this.host.ran?.(wentOn, true)
		if (found.length > 0) this.host.deliver(found, opening)
	}
}

/** The notices a person sees for one look: each alone, or one line when many came while away. */
export function groupNotices(notices: readonly ScheduledRunNotice[]): ScheduledRunNotice[] {
	if (notices.length <= GROUP_AFTER) return [...notices]
	// News of one task stays that task's: where it stands says more than how its last run ended.
	const tasks = new Set(notices.map((n) => n.jobName))
	if (tasks.size === 1) {
		const best =
			notices.find((n) => n.key.startsWith('state:')) ??
			notices.find((n) => n.kind === 'needs-you') ??
			notices[notices.length - 1]
		return best ? [best] : []
	}
	const failed = notices.some((n) => n.kind === 'failed')
	const needs = notices.some((n) => n.kind === 'needs-you')
	return [
		{
			key: `group:${notices.map((n) => n.key).join('|')}`,
			kind: failed ? 'failed' : needs ? 'needs-you' : 'finished',
			jobName: '',
			text: `${tasks.size} scheduled tasks have news.`,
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
	/** A pane got this one as it happened: none that opens later says it again. */
	drop(key: string): void {
		this.items = this.items.filter((item) => item.event.key !== key)
	}
	take(now: number): T[] {
		const fresh = this.items.filter((item) => now - item.at <= PENDING_FOR_MS)
		this.items = []
		return fresh.map((item) => item.event)
	}
}
