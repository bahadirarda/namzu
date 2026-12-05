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

	it('keeps the default button hidden and out of reach while nothing differs', () => {
		const out = html({ systemTray: true })
		expect(out).toContain('data-idle')
		expect(out).toContain('tabindex="-1"')
		expect(out).toContain('aria-hidden="true"')
	})

	it('offers the default button, named for the setting, once the saved value differs', () => {
		const out = html({ systemTray: false })
		expect(out).not.toContain('data-idle')
		expect(out).toContain('aria-label="Use the default for System tray"')
		expect(out).toContain('role="switch"')
	})

	it('does not offer a way back while the switch is turned off', () => {
		expect(html({ systemTray: false }, true)).toContain('data-idle')
	})
})
