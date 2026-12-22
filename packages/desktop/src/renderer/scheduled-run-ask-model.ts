import type { ScheduleAsk } from '../shared/schedule-protocol.js'
import { siteName } from './handoff-card-model.js'

/** "at 14:30" today, "on Tue 14:30" further off. */
function when(iso: string, now: Date): string {
	const at = new Date(iso)
	if (Number.isNaN(at.getTime())) return ''
	const clock = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
	if (at.toDateString() === now.toDateString()) return `at ${clock}`
	return `on ${at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock}`
}

/** What waits and what happens if nobody answers. */
export function runAskLead(ask: ScheduleAsk, now: Date): string {
	const approval = ask.kind === 'approval'
	const first = approval
		? `“${ask.name}” is waiting for your approval. Approve runs exactly what is shown here.`
		: `“${ask.name}” stopped because it needs you.`
	const time = ask.endsAt ? when(ask.endsAt, now) : ''
	if (!time || ask.answered) return first
	if (ask.endsWith === 'next-run')
		return approval
			? `${first} With no answer before the next run ${time}, this is declined and that run starts.`
			: `${first} If it still waits at the next run ${time}, this one is stopped and that run starts.`
	return approval
		? `${first} With no answer it is declined ${time}, and the run finishes without it.`
		: `${first} If nobody comes, the run is stopped ${time}.`
}

/**
 * What to do at a run a tool paused. The run has no window left open, so a sign-in names the command
 * that opens one for the task's own browser profile: the app has no other way to it.
 */
export function describeRunHandoff(handoff: NonNullable<ScheduleAsk['handoff']>): string {
	const site = siteName(handoff.origin)
	if (handoff.tool === 'browser' && handoff.loginCommand)
		return `Sign in${site ? ` to ${site}` : ''} for this task’s browser, then choose Continue. To open that window, run this in a terminal: ${handoff.loginCommand}`
	return `${handoff.reason.replace(/[.\s]+$/, '')}. When that is done, choose Continue.`
}
