import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UpdateState } from '../shared/update-protocol.js'
import { PluginsSidebarRow, SidebarFoot } from './navigation-rail.js'
import { Sidebar } from './sidebar.js'

const rail = (state?: UpdateState) =>
	renderToStaticMarkup(
		createElement(SidebarFoot, {
			section: 'home',
			onSettings: () => {},
			update: state ? { state, onOpen: () => {}, onCheck: () => {} } : undefined,
		}),
	)

/** The aria-label of every <button>, in document order. */
const labels = (markup: string) =>
	[...markup.matchAll(/<button\b[^>]*>/g)].map((m) => /aria-label="([^"]*)"/.exec(m[0])?.[1])

/** The closed sidebar as the window draws it, with the rows it is given. */
const sidebar = (extra: Record<string, unknown> = {}) =>
	renderToStaticMarkup(
		createElement(Sidebar, {
			projects: [],
			conversations: [],
			projectId: '',
			sessionId: '',
			conversationCollection: 'projects',
			threads: {},
			open: false,
			opening: false,
			onClose: () => {},
			onSearch: () => {},
			collapsed: true,
			onNewConversation: () => {},
			onProject: () => {},
			onConversation: () => {},
			...extra,
		}),
	)

const ready: UpdateState = { status: 'ready', version: '0.2.0' }

// The app's update has one place (.changeset/desktop-one-update-notice.md): a row at the foot of the
// sidebar. The gear carries nothing of it.
describe('the update row at the foot', () => {
	it('is one row of its own, above the Settings gear, when an update is ready', () => {
		const markup = rail(ready)
		expect(labels(markup)).toEqual(['Restart to update. Namzu 0.2.0 is ready', 'Settings'])
		expect(markup).toContain('data-frame-control="update"')
		expect(markup.match(/data-update-notice=/g)).toHaveLength(1)
	})

	it('is absent otherwise, and absent without an updater', () => {
		for (const state of [
			{ status: 'disabled' },
			{ status: 'idle' },
			{ status: 'checking' },
			{ status: 'downloading', percent: 5, bytesPerSecond: 1 },
			{ status: 'installing', version: '0.2.0', phase: 'preparing' },
		] as UpdateState[])
			expect(rail(state), state.status).not.toContain('data-update')
		expect(rail()).not.toContain('data-update')
	})

	it('has no profile control, and Settings is last with or without an update', () => {
		for (const markup of [rail(), rail(ready)]) {
			expect(markup).not.toContain('Profile')
			expect(labels(markup).at(-1)).toBe('Settings')
		}
		expect(labels(rail())).toEqual(['Settings'])
	})
})

describe('the foot of the closed sidebar', () => {
	it('keeps only the Settings gear in the foot, with nothing of the update on it', () => {
		const markup = rail(ready)
		const foot = markup.slice(markup.indexOf('class="sidebar-foot"'))
		expect(foot.match(/<button\b/g)?.length).toBe(1)
		expect(foot).toContain('aria-label="Settings"')
		expect(foot).not.toContain('data-update')
		expect(markup.slice(0, markup.indexOf('class="sidebar-foot"'))).toContain('Restart to update')
	})

	it('lays the foot out as a row of foot-sized buttons', async () => {
		const { readFileSync } = await import('node:fs')
		const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
		expect(css).toMatch(/\.sidebar-foot \{[^}]*display: flex;/)
		expect(css).toMatch(/\.sidebar-foot > \.rail-button \{[^}]*width: var\(--frame-foot-button\);/)
	})
})

describe('the closed sidebar keeps search', () => {
	it('draws New conversation, then Search, above everything else, so the two commonest actions stay first', () => {
		const markup = sidebar()
		const first = markup.indexOf('class="sidebar-new-conversation"')
		const second = markup.indexOf('data-sidebar-search')
		expect(first).toBeGreaterThan(-1)
		expect(second).toBeGreaterThan(first)
		expect(markup.indexOf('class="sidebar-scroll"')).toBeGreaterThan(second)
	})
	it('lists Plugins under Search, with only Settings at the bottom', () => {
		const markup = sidebar({
			scheduled: createElement(PluginsSidebarRow, {
				active: false,
				onClick: () => {},
			}),
			foot: createElement(SidebarFoot, {
				section: 'home',
				onSettings: () => {},
			}),
		})
		const plugins = markup.indexOf('aria-label="Plugins"')
		expect(plugins).toBeGreaterThan(markup.indexOf('data-sidebar-search'))
		const foot = markup.slice(markup.indexOf('class="sidebar-foot"'))
		expect(plugins).toBeLessThan(markup.indexOf('class="sidebar-foot"'))
		expect(foot).not.toContain('Plugins')
		expect(foot).not.toContain('Scheduled')
	})
	it('has no Search button in the foot, which has no row to lead to', () => {
		expect(labels(rail())).not.toContain('Search')
	})
})
