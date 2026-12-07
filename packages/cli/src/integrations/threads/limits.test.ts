import { describe, expect, it } from 'vitest'
import { clockText, isLimitFailure, limitResetAt } from './limits.js'

const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime()

describe('a provider limit', () => {
	it('is told from other failures by its words', () => {
		expect(isLimitFailure('You have hit your usage limit. Try again in 2h 5m.')).toBe(true)
		expect(isLimitFailure('429 Too Many Requests')).toBe(true)
		expect(isLimitFailure('Rate limit exceeded')).toBe(true)
		expect(isLimitFailure('The file could not be found')).toBe(false)
		expect(isLimitFailure(undefined)).toBe(false)
	})

	it('has a time when the failure says how long', () => {
		expect(limitResetAt('usage limit reached, try again in 2h 5m', NOW)).toBe(NOW + 7_500_000)
		expect(limitResetAt('rate limit. Retry after 30 seconds', NOW)).toBe(NOW + 30_000)
		expect(limitResetAt('rate limit', NOW, 45_000)).toBe(NOW + 45_000)
	})

	it('reads a clock time as the next time it is that hour', () => {
		const at = limitResetAt('usage limit reached, resets at 14:05', NOW)
		expect(clockText(at as number)).toBe('14:05')
		expect(at).toBeGreaterThan(NOW)
		const tomorrow = limitResetAt('usage limit reached, resets at 9:30 am', NOW)
		expect(new Date(tomorrow as number).getDate()).toBe(9)
	})

	it('has no time when nobody says: it never guesses', () => {
		expect(limitResetAt('usage limit reached', NOW)).toBeUndefined()
		expect(limitResetAt(undefined, NOW)).toBeUndefined()
	})
})
