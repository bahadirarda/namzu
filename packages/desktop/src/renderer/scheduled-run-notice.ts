import type { DesktopEvent } from '../shared/protocol.js'

type RunNotice = Extract<DesktopEvent, { kind: 'scheduled-run-notice' }>

export interface ShownRunNotice {
	message: string
	tone: 'success' | 'error' | 'warning'
	/** 0 keeps the notice until it is dismissed: news that asks something of the person stays. */
	timeoutMs: number
}

/**
 * The in-app notice for a scheduled run, or `undefined` when it stays quiet: Namzu has focus on
 * that run's own conversation, so the person is already looking at what the notice would say.
 */
export function scheduledRunNoticeFor(
	event: RunNotice,
	view: { focused: boolean; activeSession: string },
): ShownRunNotice | undefined {
	if (view.focused && event.sessionId !== undefined && event.sessionId === view.activeSession)
		return undefined
	return {
		message: event.jobName ? `${event.jobName}: ${event.text}` : event.text,
		tone: event.tone === 'finished' ? 'success' : event.tone === 'failed' ? 'error' : 'warning',
		timeoutMs: event.tone === 'finished' ? 8_000 : 0,
	}
}
