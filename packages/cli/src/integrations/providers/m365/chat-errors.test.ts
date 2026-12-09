import { describe, expect, it } from 'vitest'

import { type TurnEnd, classifyTurn, nextMidnightUtc } from './chat-errors.js'
import { findM365Model } from './models.js'

const model = findM365Model('claude-sonnet') as NonNullable<ReturnType<typeof findM365Model>>
const NOW = Date.UTC(2026, 11, 9, 10, 0, 0)

function end(
	partial: Partial<TurnEnd> & { text?: string; disengaged?: boolean; botConnection?: boolean },
): TurnEnd {
	const { text = '', disengaged = false, botConnection = false, ...rest } = partial
	return { reading: { text, disengaged, botConnection }, ...rest }
}

describe('what a finished turn means', () => {
	const rows: [
		string,
		TurnEnd,
		{ kind: string; status: number; sentence: RegExp; effect: string },
	][] = [
		[
			'throttle',
			end({ result: { value: 'Throttled', errorCode: 'PerUserThrottled' } }),
			{ kind: 'throttle', status: 429, sentence: /slowing this account/, effect: 'account-lull' },
		],
		[
			'daily allowance',
			end({ result: { value: 'OutOfCredits', errorCode: 'TotalTurnDailyQuotaExhausted' } }),
			{ kind: 'credits', status: 429, sentence: /midnight UTC/, effect: 'account-lull' },
		],
		[
			'model allowance',
			end({ result: { value: 'OutOfCredits', message: 'priority access used today' } }),
			{
				kind: 'credits',
				status: 429,
				sentence: /daily allowance for this model/,
				effect: 'model-lull',
			},
		],
		[
			'weekly allowance',
			end({ result: { value: 'OutOfCredits', message: 'priority access this week' } }),
			{ kind: 'credits', status: 429, sentence: /weekly allowance/, effect: 'model-lull' },
		],
		[
			'licence',
			end({ result: { value: 'ForbiddenRequest', errorCode: 'InvalidCopilotLicense' } }),
			{
				kind: 'auth',
				status: 403,
				sentence: /premium Microsoft 365 Copilot licence/,
				effect: 'model-refused',
			},
		],
		[
			'claude licence',
			end({ result: { value: 'ForbiddenRequest', errorCode: 'ClaudeUnavailableForLicense' } }),
			{ kind: 'auth', status: 403, sentence: /Claude is not available/, effect: 'model-refused' },
		],
		[
			'premium licence',
			end({
				result: { value: 'ForbiddenRequest', errorCode: 'PremiumModelUnavailableForLicense' },
			}),
			{ kind: 'auth', status: 403, sentence: /requires a Premium/, effect: 'model-refused' },
		],
		[
			'disengaged',
			end({ disengaged: true }),
			{ kind: 'bad_request', status: 422, sentence: /too many tools/, effect: 'lean' },
		],
		[
			'canned apology',
			end({ botConnection: true }),
			{
				kind: 'server',
				status: 502,
				sentence: /could not serve this model/,
				effect: 'model-hidden',
			},
		],
		[
			'internal error',
			end({ result: { value: 'InternalError' } }),
			{ kind: 'server', status: 502, sentence: /could not serve/, effect: 'model-hidden' },
		],
		[
			'empty success',
			end({ result: { value: 'Success' } }),
			{ kind: 'server', status: 502, sentence: /empty reply/, effect: 'none' },
		],
		[
			'failed turn',
			end({ turnState: 'Failed', text: 'part' }),
			{ kind: 'server', status: 502, sentence: /could not finish/, effect: 'none' },
		],
		[
			'too long',
			end({ result: { value: 'InvalidRequest', errorCode: 'InputTokenLimitExceeded' } }),
			{ kind: 'context_overflow', status: 400, sentence: /too long/, effect: 'rollover' },
		],
		[
			'unknown model',
			end({ invokeFailed: true }),
			{
				kind: 'bad_request',
				status: 400,
				sentence: /does not offer this model/,
				effect: 'model-hidden',
			},
		],
	]
	for (const [name, input, expected] of rows) {
		it(`${name}: one sentence, never retried`, () => {
			const failure = classifyTurn(input, model, NOW)
			expect(failure?.error).toMatchObject({
				kind: expected.kind,
				status: expected.status,
				shouldRetry: false,
			})
			expect(failure?.error.detail).toMatch(expected.sentence)
			expect(failure?.effect.kind).toBe(expected.effect)
			expect(failure?.error.detail).not.toMatch(/https?:|access_token|eyJ/)
		})
	}

	it('lets a real answer through', () => {
		expect(
			classifyTurn(end({ text: 'hello', result: { value: 'Success' } }), model, NOW),
		).toBeUndefined()
	})

	it('puts the lull of a throttle an hour out and a daily one at midnight UTC', () => {
		const throttle = classifyTurn(end({ result: { value: 'Throttled' } }), model, NOW)
		expect(throttle?.effect).toEqual({ kind: 'account-lull', untilMs: NOW + 3_600_000 })
		const daily = classifyTurn(
			end({ result: { value: 'OutOfCredits', errorCode: 'TotalTurnDailyQuotaExhausted' } }),
			model,
			NOW,
		)
		expect(daily?.effect).toEqual({ kind: 'account-lull', untilMs: nextMidnightUtc(NOW) })
		expect(nextMidnightUtc(NOW)).toBe(Date.UTC(2026, 11, 10))
	})
})
