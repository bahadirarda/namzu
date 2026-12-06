import { describe, expect, it } from 'vitest'
import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import { withPendingValues } from './use-config-settings.js'

const view: ConfigSettingsView = {
	file: '/x/config.yaml',
	descriptors: [],
	settings: [
		{ path: 'quiet', set: true, value: false },
		{ path: 'theme', set: false },
	],
}

describe('values shown before the engine answers', () => {
	it('is the saved view itself when nothing is pending', () => {
		expect(withPendingValues(view, {})).toBe(view)
	})
	it('shows a chosen value at once, over a saved one and over an unset one', () => {
		const shown = withPendingValues(view, { quiet: { value: true }, theme: { value: 'dark' } })
		expect(shown?.settings).toEqual([
			{ path: 'quiet', set: true, value: true },
			{ path: 'theme', set: true, value: 'dark' },
		])
	})
	it('shows a cleared value as the default', () => {
		const shown = withPendingValues(view, { quiet: { value: undefined } })
		expect(shown?.settings[0]).toEqual({ path: 'quiet', set: false, value: undefined })
	})
	it('adds a setting the view has no entry for yet', () => {
		const shown = withPendingValues(view, { extra: { value: 3 } })
		expect(shown?.settings.at(-1)).toEqual({ path: 'extra', set: true, value: 3 })
	})
	it('goes back to the saved value once the pending one is dropped (a refused save)', () => {
		expect(withPendingValues(view, {})?.settings[0]).toEqual({
			path: 'quiet',
			set: true,
			value: false,
		})
	})
	it('leaves no view as no view', () => {
		expect(withPendingValues(undefined, { quiet: { value: true } })).toBeUndefined()
	})
})
