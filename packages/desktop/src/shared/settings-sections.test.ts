import { describe, expect, it } from 'vitest'
import {
	LEGACY_SECTION_REDIRECTS,
	SETTINGS_SECTIONS,
	isSettingsSection,
	resolveSettingsSection,
} from './settings-sections.js'

describe('the sections of Settings', () => {
	it('are the fifteen pages the navigation lists', () => {
		expect([...SETTINGS_SECTIONS].sort()).toEqual(
			[
				'about',
				'appearance',
				'capabilities',
				'computer-use',
				'desktop',
				'general',
				'keyboard',
				'models',
				'notifications',
				'plugins',
				'privacy',
				'projects',
				'terminal',
				'usage',
				'your-namzu',
			].sort(),
		)
	})

	it('resolve themselves, and an id from an older version resolves to the page that took its rows', () => {
		for (const section of SETTINGS_SECTIONS)
			expect(resolveSettingsSection(section)).toEqual({ section })
		expect(resolveSettingsSection('agent').section).toBe('your-namzu')
		expect(resolveSettingsSection('tools').section).toBe('capabilities')
		expect(resolveSettingsSection('extensions').section).toBe('plugins')
		expect(resolveSettingsSection('telemetry').section).toBe('privacy')
		expect(resolveSettingsSection('updates')).toEqual({ section: 'desktop', focusId: 'version' })
		expect(resolveSettingsSection('speech')).toEqual({ section: 'desktop', focusId: 'voice' })
	})

	it('open General for anything else, and never treat an old id as a current section', () => {
		for (const unknown of ['nope', '', undefined, null, 3, '__proto__', 'constructor'])
			expect(resolveSettingsSection(unknown)).toEqual({ section: 'general' })
		for (const old of Object.keys(LEGACY_SECTION_REDIRECTS))
			expect(isSettingsSection(old)).toBe(false)
	})
})
