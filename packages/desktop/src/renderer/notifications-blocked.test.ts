import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OsState } from '../shared/os-state.js'
import { DEFAULT_DESKTOP_SETTINGS } from '../shared/settings-protocol.js'
import { installMemoryPage } from './memory-page.test-support.js'
import { NotificationsSection } from './settings-page.js'

const section = (os: Partial<OsState>) =>
	createElement(NotificationsSection, {
		settings: {
			settings: DEFAULT_DESKTOP_SETTINGS,
			change: vi.fn(),
		} as unknown as Parameters<typeof NotificationsSection>[0]['settings'],
		os: { platform: 'darwin', tray: { shown: true }, ...os },
	})

const draw = (os: Partial<OsState>) => renderToStaticMarkup(section(os))

afterEach(() => vi.unstubAllGlobals())

const disabled = (markup: string) => markup.match(/ disabled=""/g)?.length ?? 0

describe('the Notifications page where the system shows none', () => {
	it('says so on a Mac, offers System Settings and leaves the choices usable', () => {
		const markup = draw({ platform: 'darwin', notificationsBlocked: true })
		expect(markup).toContain('Notifications are off')
		expect(markup).toContain('Open System Settings')
		expect(markup).not.toContain('Windows')
		expect(disabled(markup)).toBe(disabled(draw({ platform: 'darwin' })))
	})

	it('names Windows Settings there and holds the banner choices', () => {
		const markup = draw({ platform: 'win32', notificationsBlocked: true })
		expect(markup).toContain('Open Windows Settings')
		expect(disabled(markup)).toBeGreaterThan(disabled(draw({ platform: 'win32' })))
	})

	it('draws no row while the system allows them', () => {
		for (const platform of ['darwin', 'win32', 'linux'])
			expect(draw({ platform }), platform).not.toContain('Notifications are off')
	})

	it('keeps the row on a page that showed it, and says they are on once they are allowed', async () => {
		for (const platform of ['darwin', 'win32']) {
			const body = installMemoryPage()
			const root = createRoot(body as unknown as Element)
			const show = (blocked: boolean) =>
				act(async () =>
					flushSync(() =>
						root.render(
							section({ platform, ...(blocked ? { notificationsBlocked: true as const } : {}) }),
						),
					),
				)
			await show(true)
			expect(body.textContent, platform).toContain('Notifications are off')
			await show(false)
			expect(body.textContent, platform).toContain('Notifications are on')
			expect(body.textContent, platform).not.toContain('Notifications are off')
			expect(body.textContent, platform).toMatch(/Open (System|Windows) Settings/)
			await show(true)
			expect(body.textContent, platform).toContain('Notifications are off')
			await act(async () => root.unmount())
			vi.unstubAllGlobals()
		}
	})
})
