import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesktopSettings } from '../shared/settings-protocol.js'
import { AppSwitch, shippedSwitchDefault } from './app-switch.js'
import type { DesktopSettingsControls } from './use-desktop-settings.js'

function html(saved: Partial<DesktopSettings>, disabled = false): string {
	const settings = {
		settings: saved as DesktopSettings,
		error: '',
		change: async () => {},
		confirmation: undefined,
		confirm: async () => {},
		dismiss: () => {},
	} as DesktopSettingsControls
	return renderToStaticMarkup(
		createElement(AppSwitch, {
			settings,
			settingKey: 'systemTray',
			label: 'System tray',
			checked: true,
			disabled,
			onChange: () => {},
		}),
	)
}

describe('a switch the app owns', () => {
	it('reads the value Namzu ships with from the catalogue', () => {
		expect(shippedSwitchDefault('systemTray')).toBe(true)
		expect(shippedSwitchDefault('keepAwakeAppOpen')).toBe(false)
	})

	it('draws no reset icon at all while nothing differs', () => {
		const out = html({ systemTray: true })
		expect(out).not.toContain('settings-reset')
		expect(out).not.toContain('Use the default for')
		expect(out).toContain('role="switch"')
	})

	it('offers the default button, named for the setting, once the saved value differs', () => {
		const out = html({ systemTray: false })
		expect(out).toContain('settings-reset')
		expect(out).toContain('title="Back to default · On"')
		expect(out).toContain('aria-label="Use the default for System tray"')
		expect(out).toContain('role="switch"')
	})

	it('does not offer a way back while the switch is turned off', () => {
		expect(html({ systemTray: false }, true)).not.toContain('settings-reset')
	})
})
