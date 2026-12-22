import type { ScheduleResultAnswer } from '../shared/schedule-protocol.js'

/** How each ending reads after the task's name. A posted row is a record, so it speaks of then. */
const ENDINGS: Readonly<Record<string, string>> = {
	completed: 'finished',
	failed: 'failed',
	'timed-out': 'ran out of time',
	'blocked-config': 'could not start',
	'check-failed': 'failed its check',
	'needs-a-person': 'needs you to decide something',
	'awaiting-approval': 'stopped to wait for your approval',
	'approval-expired': 'stopped waiting for approval',
	interrupted: 'was interrupted',
	cancelled: 'was stopped',
}

function when(iso: string, now: Date): string {
	const at = new Date(iso)
	if (Number.isNaN(at.getTime())) return ''
	const clock = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
	if (at.toDateString() === now.toDateString()) return clock
	return `${at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock}`
}

export function resultSentence(result: ScheduleResultAnswer, now: Date): string {
	const time = when(result.at, now)
	return `Scheduled task “${result.jobName}” ${ENDINGS[result.status] ?? 'ended'}${time ? ` · ${time}` : ''}`
}

/**
 * The rows to draw, oldest first. A run that waited and then ended is told once, by how it ended.
 */
export function resultRows(results: readonly ScheduleResultAnswer[]): ScheduleResultAnswer[] {
	const ended = new Set(
		results.filter((item) => item.status !== 'awaiting-approval').map((item) => item.runId),
	)
	return results
		.filter((item) => item.status !== 'awaiting-approval' || !ended.has(item.runId))
		.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
