import { expect, it } from 'vitest'
import { USAGE_NOTIFICATION, readUsageNotice } from './usage-protocol.js'

it('names the notification the host sends', () => {
	expect(USAGE_NOTIFICATION).toBe('namzu/session/usage')
})

it('reads a full notice and keeps only the known fields', () => {
	expect(
		readUsageNotice({
			sessionId: 's',
			contextTokens: 10,
			contextWindowTokens: 100,
			contextMeasuredBy: 'estimate',
			cost: 0.25,
			compaction: 'finished',
			tokensBefore: 90,
			tokensAfter: 20,
			extra: 'ignored',
		}),
	).toEqual({
		sessionId: 's',
		contextTokens: 10,
		contextWindowTokens: 100,
		contextMeasuredBy: 'estimate',
		cost: 0.25,
		compaction: 'finished',
		tokensBefore: 90,
		tokensAfter: 20,
	})
})

it('drops a field that does not read and refuses a notice without a session', () => {
	expect(
		readUsageNotice({
			sessionId: 's',
			contextTokens: -1,
			contextWindowTokens: 0,
			cost: Number.NaN,
			compaction: 'later',
			contextMeasuredBy: 'guess',
		}),
	).toEqual({ sessionId: 's' })
	expect(readUsageNotice({ contextTokens: 1 })).toBeUndefined()
	expect(readUsageNotice({ sessionId: '' })).toBeUndefined()
	expect(readUsageNotice(null)).toBeUndefined()
	expect(readUsageNotice([])).toBeUndefined()
})

it('reads the tokens of a finished turn and drops figures that do not read', () => {
	expect(
		readUsageNotice({
			sessionId: 's',
			turnTokens: { turnId: 't', input: 6, output: 417, cacheWrite: 28_400, cacheRead: 175_100 },
		})?.turnTokens,
	).toEqual({ turnId: 't', input: 6, output: 417, cacheWrite: 28_400, cacheRead: 175_100 })
	// A missing cache share is none; a missing input or output means the figures cannot be trusted.
	expect(
		readUsageNotice({ sessionId: 's', turnTokens: { turnId: 't', input: 1, output: 2 } })
			?.turnTokens,
	).toEqual({ turnId: 't', input: 1, output: 2, cacheWrite: 0, cacheRead: 0 })
	for (const turnTokens of [
		{ turnId: 't', input: -1, output: 2 },
		{ turnId: 't', input: 1 },
		{ input: 1, output: 2 },
		[],
		'x',
	])
		expect(readUsageNotice({ sessionId: 's', turnTokens })).toEqual({ sessionId: 's' })
})
