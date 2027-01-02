import { afterEach, expect, it, vi } from 'vitest'
import { personActed } from './motion-setting.js'

afterEach(() => vi.unstubAllGlobals())

it('takes what arrives before the first press or key as the start, not as something asked for', () => {
	vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } })
	expect(personActed()).toBe(false)
	vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } })
	expect(personActed()).toBe(true)
	// Where the browser does not say, things move as they always did.
	vi.stubGlobal('navigator', {})
	expect(personActed()).toBe(true)
})
