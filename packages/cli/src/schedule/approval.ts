/**
 * How long a run that stopped for a person waits for them.
 *
 * Nothing is ever approved by waiting: when the time is up the calls are
 * declined and the run may finish without them (a run a tool paused for a
 * person has nothing to decline, and is stopped).
 */

import { type ScheduleJob, continuedConversation } from './types.js'

/** How long a run waits for a person when the job names no time of its own. */
export const DEFAULT_APPROVAL_TTL_MS = 2 * 60 * 60_000

/** What every job was written with before; a job that still carries it follows the default. */
export const LEGACY_APPROVAL_TTL_MS = 7 * 24 * 60 * 60_000

type ApprovalJob = Pick<ScheduleJob, 'approvalTtlMs' | 'approvalTtlChosen'>

/**
 * Whether the person set this job's time themselves. `approvalTtlChosen: false` marks a time this
 * version filled in. A job without the marker is older: its 7 days were the default then, and any
 * other time, today's default included, was typed by a person.
 */
function chosen(job: ApprovalJob): boolean {
	if (job.approvalTtlChosen) return true
	if (job.approvalTtlMs === LEGACY_APPROVAL_TTL_MS) return false
	// An older namzu that edits a job keeps the marker and may change the time under it.
	return !(job.approvalTtlChosen === false && job.approvalTtlMs === DEFAULT_APPROVAL_TTL_MS)
}

/** How long this job's runs wait for a person. Read where it is used; the job file is not rewritten. */
export function approvalWaitMs(job: ApprovalJob): number {
	return chosen(job) ? job.approvalTtlMs : DEFAULT_APPROVAL_TTL_MS
}

/**
 * Whether the job's next time ends a wait early: the older ask is declined and
 * the new run starts, so a waiting run does not silence the job. Not for a job
 * whose time the person set, which waits that long; not for a watch, whose
 * updates come on their own, nor a one-time or manual job, which has no next time.
 */
export function nextTimeEndsWait(
	job: ApprovalJob & Pick<ScheduleJob, 'schedule' | 'delivery'>,
	/** The waiting run, which keeps where it runs however the task was edited since. */
	run?: Pick<ScheduleJob, 'delivery'>,
): boolean {
	// A question in the person's own conversation waits for them, as any turn there does.
	if (continuedConversation(run ?? job)) return false
	return !chosen(job) && !['watch', 'at', 'manual'].includes(job.schedule.kind)
}

export interface WaitEnd {
	/** Epoch ms. */
	readonly at: number
	/** The task's next time ends this wait, not the time it waits for a person. */
	readonly nextRun: boolean
}

/**
 * When a waiting run stops waiting if nobody answers: its time, counted from when the wait began
 * or the run was last written to, or the task's next time where that comes first.
 */
export function waitEnd(
	job: ApprovalJob & Pick<ScheduleJob, 'schedule' | 'state' | 'delivery'>,
	times: {
		readonly waitingSince?: string
		readonly nextFireAt?: string
		/** When the run's conversation was last written to. */
		readonly lastActivity?: number
		/** The waiting run (see `nextTimeEndsWait`). */
		readonly run?: Pick<ScheduleJob, 'delivery'>
	},
	now: number = Date.now(),
): WaitEnd {
	const counted = times.waitingSince ? Date.parse(times.waitingSince) : now
	const timeEnds = Math.max(counted, times.lastActivity || 0) + approvalWaitMs(job)
	const next = times.nextFireAt ? Date.parse(times.nextFireAt) : Number.NaN
	return job.state === 'active' && nextTimeEndsWait(job, times.run) && next < timeEnds && next > now
		? { at: next, nextRun: true }
		: { at: timeEnds, nextRun: false }
}
