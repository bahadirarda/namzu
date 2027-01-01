import { describe, expect, it, vi } from 'vitest'
import {
	macNotificationSettingsUrl,
	macNotificationsBlocked,
	windowsNotificationsBlocked,
} from './notification-permission.js'

describe('whether macOS shows the notifications', () => {
	it('is blocked only when the system says the app was refused', () => {
		const read = vi.fn((_library: string): unknown => 'denied')
		expect(macNotificationsBlocked('/app/native/read.node', read)).toBe(true)
		expect(read).toHaveBeenCalledWith('/app/native/read.node')
		for (const answer of ['allowed', 'not-determined', 'unknown', undefined])
			expect(
				macNotificationsBlocked('x', () => answer),
				String(answer),
			).toBe(false)
	})

	it('claims nothing where the library cannot be loaded', () => {
		expect(
			macNotificationsBlocked('x', () => {
				throw new Error('dlopen failed')
			}),
		).toBe(false)
		// The real loader, asked for a file that is not there.
		expect(macNotificationsBlocked('/nowhere/mac-notification-state.node')).toBe(false)
	})

	it('opens the Notifications pane at this app', () => {
		expect(macNotificationSettingsUrl('ai.namzu.desktop')).toBe(
			'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=ai.namzu.desktop',
		)
	})
})

describe('whether Windows shows the notifications', () => {
	it('is blocked when either switch is off', async () => {
		const off = (name: string) => async (_key: string, value: string) =>
			value === name ? `    ${value}    REG_DWORD    0x0` : undefined
		expect(await windowsNotificationsBlocked('ai.namzu.desktop', off('ToastEnabled'))).toBe(true)
		expect(await windowsNotificationsBlocked('ai.namzu.desktop', off('Enabled'))).toBe(true)
		expect(await windowsNotificationsBlocked('ai.namzu.desktop', async () => undefined)).toBe(false)
	})
})
