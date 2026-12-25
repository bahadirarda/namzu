/**
 * What stops every run of a task that otherwise looks switched on. Read by the scheduler before it
 * takes a run asked by hand, and by every screen that shows a task.
 */

import { existsSync } from 'node:fs'
import { GATE_START_FAILURES_BEFORE_NOTICE } from './gate.js'
import { computeProjectDigest, projectDigestChanges } from './store/digest.js'
import { confirmationHolds } from './store/jobs.js'
import type { ScheduleJob, ScheduleJobState } from './types.js'
import { movedWatchPin } from './watch/connector.js'

/** A folder's settings digest, not older than `since`. */
export type DigestReader = (
	folder: string,
	since?: number,
) => ReturnType<typeof computeProjectDigest>

/**
 * The files of the folder's Namzu settings that differ from what the task was confirmed with: every
 * run of it stops until it is confirmed again. Empty for a task that does not stand confirmed.
 */
export function settingsChanges(job: ScheduleJob, digest = computeProjectDigest): string[] {
	if (job.state !== 'active' && job.state !== 'paused') return []
	if (job.workspace === 'none' || !job.projectDigest || !confirmationHolds(job)) return []
	// A folder that is gone is a different matter, told when a run meets it.
	if (!existsSync(job.folder.canonical)) return []
	return projectDigestChanges(job.projectDigest, digest(job.folder.canonical))
}

/** Why Run now refuses a task whose folder settings changed. */
export function settingsRefusal(job: Pick<ScheduleJob, 'name'>): string {
	return `${job.name} cannot run, its folder settings changed; confirm it with \`namzu schedule confirm ${job.name}\``
}

export interface ScheduleStop {
	readonly kind: 'settings' | 'watch' | 'gate'
	/** The files that changed, or why the watch or the gate cannot go on; not yet made safe to show. */
	readonly detail?: string
	/** A confirmation is the way on. */
	readonly confirm?: true
}

export function stopOf(
	job: ScheduleJob,
	state: ScheduleJobState,
	digest: DigestReader = computeProjectDigest,
): ScheduleStop | undefined {
	// What was read before the task's last confirmation says nothing about it.
	const confirmedAt = Date.parse(job.confirmation?.at ?? '') || 0
	const changed = settingsChanges(job, (folder) => digest(folder, confirmedAt))
	if (changed.length > 0) return { kind: 'settings', detail: changed.join(', '), confirm: true }
	if (job.state !== 'active') return undefined
	const watch = state.watch?.status
	if (job.schedule.kind === 'watch' && watch?.kind === 'held')
		return {
			kind: 'watch',
			...(watch.reason ? { detail: watch.reason } : {}),
			...(movedWatchPin(job) ? { confirm: true as const } : {}),
		}
	if (job.gate && (state.counters.gateStartFailures ?? 0) >= GATE_START_FAILURES_BEFORE_NOTICE) {
		const reason = state.lastRun?.reason
		return { kind: 'gate', ...(reason ? { detail: reason } : {}) }
	}
	return undefined
}
