import { describe, expect, it } from 'vitest'
import { connectFallbackText, reconnectFailure } from './reconnect-outcome.js'

describe('reconnectFailure', () => {
	it('keeps the failure the host stored', () => {
		expect(reconnectFailure({ status: 'error', error: 'spawn failed' })).toBe('spawn failed')
	})
	it('falls back to a plain sentence when the failure has no text', () => {
		expect(reconnectFailure({ status: 'error' })).toBe(connectFallbackText)
		expect(reconnectFailure({ status: 'error', error: '  ' })).toBe(connectFallbackText)
	})
	it('reports nothing for a project that connected or is connecting', () => {
		expect(reconnectFailure({ status: 'ready' })).toBeNull()
		expect(reconnectFailure({ status: 'connecting' })).toBeNull()
	})
})
