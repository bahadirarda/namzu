import { describe, expect, it } from 'vitest'
import { subscriptionAccountScope } from './account-scope.js'

describe('the name of a subscription sign-in', () => {
	const address = 'someone@example.com'

	it('is one per person and plan of their own, and holds no address', () => {
		const name = subscriptionAccountScope(address, 'plus')
		expect(name).toMatch(/^[0-9a-f]{32}$/)
		expect(subscriptionAccountScope(' Someone@Example.com ', 'Pro', 'any')).toBe(name)
		expect(subscriptionAccountScope('other@example.com', 'plus')).not.toBe(name)
	})

	it('is one per workspace under the same address, and none without its id', () => {
		const one = subscriptionAccountScope(address, 'team', 'one')
		expect(one).not.toBe(subscriptionAccountScope(address, 'plus'))
		expect(one).not.toBe(subscriptionAccountScope(address, 'team', 'two'))
		expect(subscriptionAccountScope(address, 'team')).toBeUndefined()
	})
})
