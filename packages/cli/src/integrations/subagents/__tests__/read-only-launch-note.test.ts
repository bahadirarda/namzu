import { describe, expect, it } from 'vitest'

import { readOnlyLaunchNote } from '../runtime.js'

describe('the note a read-only launch carries', () => {
	it('says the child is read-only, and warns when the brief reads like a change', () => {
		expect(readOnlyLaunchNote('explore', 'which python is installed?')).toContain('read-only')
		expect(readOnlyLaunchNote('explore', 'which python is installed?')).not.toContain('relaunch')
		expect(readOnlyLaunchNote('plan', 'install the deps and run the tests')).toContain(
			'relaunch it as general-purpose',
		)
	})

	it('says nothing for other types', () => {
		expect(readOnlyLaunchNote('general-purpose', 'install it')).toBeUndefined()
		expect(readOnlyLaunchNote(undefined, 'install it')).toBeUndefined()
	})
})
