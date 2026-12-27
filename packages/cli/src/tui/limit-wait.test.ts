import { describe, expect, it } from 'vitest'

import { waitsOutLimits, withoutLimitWait } from './limit-wait.js'

describe('going on after a usage limit', () => {
	it('is on unless switched off', () => {
		expect(waitsOutLimits(undefined)).toBe(true)
		expect(waitsOutLimits({})).toBe(true)
		expect(waitsOutLimits({ continueAtUsageLimit: false })).toBe(false)
	})

	it('takes the timer off a limit’s wait and keeps the pause', () => {
		const park = { turnId: 't', autoResume: { attempt: 1, at: 1, named: true as const } }
		expect(withoutLimitWait(park)).toEqual({ turnId: 't' })
	})

	it('leaves the retry of a lost connection alone', () => {
		expect(withoutLimitWait({ turnId: 't', autoResume: { attempt: 1, at: 1 } })).toBeNull()
		expect(withoutLimitWait({ turnId: 't' })).toBeNull()
	})

	it('turns a spent allowance, timed or still asking, into one Enter continues', () => {
		const spentAllowance = {
			resubmit: null,
			label: 'Account',
			others: false,
			waiting: { kind: 'human' as const, text: 'go' },
		}
		const asking = { turnId: 'allowance', spentAllowance } as never
		expect(withoutLimitWait(asking)?.spentAllowance?.manual).toBe(true)
		const timed = {
			turnId: 'allowance',
			spentAllowance,
			autoResume: { attempt: 1, at: 1, named: true as const },
		} as never
		const held = withoutLimitWait(timed)
		expect(held?.autoResume).toBeUndefined()
		expect(held?.spentAllowance?.manual).toBe(true)
	})
})
