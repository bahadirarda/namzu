import { describe, expect, it } from 'vitest'
import type { DesktopEvent } from './protocol.js'
import { quietFirstTurnEvent } from './quiet-first-turn.js'

const failed = {
	kind: 'update',
	sessionId: 's',
	projectId: 'p',
	update: { kind: 'turn_ended', stopReason: 'error', error: 'It broke.', reason: 'boom' },
} as unknown as DesktopEvent

describe('an Overview first turn that fails', () => {
	it('ends as a clean turn with no error text, so nothing is shown and nothing needs attention', () => {
		const kept = quietFirstTurnEvent(failed) as unknown as { update: Record<string, unknown> }
		expect(kept.update.stopReason).toBe('end_turn')
		expect(kept.update.error).toBeUndefined()
		expect(kept.update.reason).toBeUndefined()
	})

	it('shows no retry notice and no error on the state', () => {
		expect(quietFirstTurnEvent({ kind: 'retry', sessionId: 's', turnId: 't' })).toBeNull()
		expect(
			quietFirstTurnEvent({
				kind: 'retry-status',
				sessionId: 's',
			} as unknown as DesktopEvent),
		).toBeNull()
		const state = quietFirstTurnEvent({
			kind: 'state',
			sessionId: 's',
			running: false,
			error: 'It broke.',
		} as unknown as DesktopEvent) as unknown as Record<string, unknown>
		expect(state.error).toBeUndefined()
	})

	it('lets a good turn and every other event through untouched', () => {
		const text = {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			update: { kind: 'agent_message_chunk', text: 'Hello' },
		} as unknown as DesktopEvent
		expect(quietFirstTurnEvent(text)).toBe(text)
		const done = {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			update: { kind: 'turn_ended', stopReason: 'end_turn' },
		} as unknown as DesktopEvent
		expect(quietFirstTurnEvent(done)).toBe(done)
	})
})
