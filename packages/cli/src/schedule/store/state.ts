/**
 * `schedule/state/<job-id>.json`: what the daemon remembers about a job
 * between evaluations. The daemon writes while it owns the home lease; a
 * foreground run-now or park settlement takes the same lease for its state
 * transition. Operator removal can also clear pending state explicitly, so
 * callers outside those leased paths must reread before replacing a view.
 */

import { nextFireTime } from '@namzu/sdk'
import type { SchedulePaths } from '../paths.js'
import type { ScheduleJob, ScheduleJobState } from '../types.js'
import { readVersioned, writeJsonAtomic } from './atomic.js'

export function emptyState(jobId: string): ScheduleJobState {
	return {
		v: 1,
		kind: 'schedule-state',
		jobId,
		counters: { runs: 0, failures: 0, failureStreak: 0 },
	}
}

export function readState(paths: SchedulePaths, jobId: string): ScheduleJobState {
	return (
		readVersioned<ScheduleJobState>(paths.stateOf(jobId), 'schedule-state', 1) ?? emptyState(jobId)
	)
}

export function writeState(paths: SchedulePaths, state: ScheduleJobState): void {
	writeJsonAtomic(paths.stateOf(state.jobId), state)
}

/**
 * A person who resumes, edits or confirms a job is saying "try again", so the
 * run of failures that paused it (or was heading there) starts over, and so does
 * the count of starts its gate could not make: the gate may be another one now,
 * or gone. The lifetime failure count stays as history.
 */
export function restartFailureStreak(paths: SchedulePaths, jobId: string): void {
	const kept = readState(paths, jobId)
	const { gateStartFailures, ...counters } = kept.counters
	if (counters.failureStreak === 0 && !gateStartFailures) return
	writeState(paths, { ...kept, counters: { ...counters, failureStreak: 0 } })
}

type Timed = Pick<ScheduleJob, 'schedule' | 'expiresAt'>

/** Whether the job's end date has been reached: from then on nothing of it may start. */
export function pastEndDate(job: Pick<ScheduleJob, 'expiresAt'>, now = new Date()): boolean {
	return job.expiresAt !== undefined && Date.parse(job.expiresAt) <= now.getTime()
}

/**
 * Whether the job's state lets a person start it by hand. A task switched off or finished still
 * does; one waiting to be confirmed does not. The confirmation and the end date are asked apart.
 */
export function startableByHand(job: Pick<ScheduleJob, 'state'>): boolean {
	return job.state !== 'pending-confirmation'
}

/**
 * Why the job's schedule can bring no further run: its end date has passed, or it is a one-time
 * job whose time has passed. Undefined while it can still run on its schedule.
 */
export function timeOver(job: Timed, now = new Date()): 'end-date' | 'one-time' | undefined {
	if (pastEndDate(job, now)) return 'end-date'
	if (job.schedule.kind === 'at' && Date.parse(job.schedule.at) <= now.getTime()) return 'one-time'
	return undefined
}

/** What a person is told when a task they confirmed or saved can no longer run on schedule. */
export const TIME_OVER_NOTE = 'Its time has passed, so it will not run. Give it a new time.'

/**
 * When an active job fires next: what the scheduler last computed, or — before
 * it has looked at the job — the spec's own next time. Undefined for a job
 * that is not active, or whose next time is at or after its expiry.
 */
export function nextFireOf(
	job: Pick<ScheduleJob, 'state' | 'schedule' | 'expiresAt'>,
	state: Pick<ScheduleJobState, 'nextFireAt'>,
	now = new Date(),
): string | undefined {
	if (job.state !== 'active') return undefined
	const next =
		state.nextFireAt && Date.parse(state.nextFireAt) > now.getTime()
			? state.nextFireAt
			: nextFireTime(job.schedule, now)?.toISOString()
	// A time at or after the job's expiry is not a next run.
	if (next && job.expiresAt && Date.parse(next) >= Date.parse(job.expiresAt)) return undefined
	return next
}

/** `state` without the waiting occurrence `key`, wherever it waits. */
export function withoutOccurrence(state: ScheduleJobState, key: string): ScheduleJobState {
	return withoutUndefined({
		...state,
		queued: state.queued?.key === key ? undefined : state.queued,
		queuedNext: state.queuedNext?.key === key ? undefined : state.queuedNext,
	})
}

/** Drop optional keys whose value is undefined, so a spread can remove a field. */
export function withoutUndefined<T extends object>(value: T): T {
	return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}
