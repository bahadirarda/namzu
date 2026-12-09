import type { DesktopEvent } from './protocol.js'

/**
 * What the app shows of an Overview's first turn when that turn fails: nothing. The written greeting and the
 * starters of the empty Overview stay, so the failure is turned into a turn that ended cleanly with nothing to
 * show, and the retry notices and the error text are dropped. Everything else passes as it is.
 * Returns null for an event that is not shown at all.
 */
export function quietFirstTurnEvent(event: DesktopEvent): DesktopEvent | null {
	if (event.kind === 'retry' || event.kind === 'retry-status') return null
	if (event.kind === 'state' && event.error) {
		const { error: _error, ...rest } = event
		return rest
	}
	if (
		event.kind === 'update' &&
		event.update.kind === 'turn_ended' &&
		event.update.stopReason === 'error'
	) {
		const { error: _error, reason: _reason, ...rest } = event.update
		return { ...event, update: { ...rest, stopReason: 'end_turn' } }
	}
	return event
}
