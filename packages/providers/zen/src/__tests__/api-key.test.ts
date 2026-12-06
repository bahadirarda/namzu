import { describe, expect, it } from 'vitest'
import { ZenGoProvider, ZenProvider } from '../index.js'

describe('an API key is required', () => {
	it.each([undefined, '', '   ', 'public'])('Zen rejects the key %j', (apiKey) => {
		expect(() => new ZenProvider({ apiKey })).toThrow(/requires an API key/)
	})

	it('Zen Go rejects an absent key', () => {
		expect(() => new ZenGoProvider({} as never)).toThrow(/requires an API key/)
	})
})
