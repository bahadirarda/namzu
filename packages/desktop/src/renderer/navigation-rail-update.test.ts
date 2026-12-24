import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UpdateState } from '../shared/update-protocol.js'
import { NavigationRail } from './navigation-rail.js'

const rail = (state?: UpdateState) =>
	renderToStaticMarkup(
		createElement(NavigationRail, {
			section: 'home',
			onHome: () => {},
			onSettings: () => {},
			update: state ? { state, onOpen: () => {}, onCheck: () => {} } : undefined,
		}),
	)

/** The aria-label of every <button>, in document order. */
const labels = (markup: string) =>
	[...markup.matchAll(/<button\b[^>]*>/g)].map((m) => /aria-label="([^"]*)"/.exec(m[0])?.[1])

const ready: UpdateState = { status: 'ready', version: '0.2.0' }
const railWith = (state?: UpdateState) =>
	renderToStaticMarkup(
		createElement(NavigationRail, {
			section: 'home',
			onHome: () => {},
			onSettings: () => {},
			update: state ? { state, onOpen: () => {}, onCheck: () => {} } : undefined,
		}),
	)

// The app's update has one place (.changeset/desktop-one-update-notice.md): a row at the foot of the
// sidebar, or one button on the rail while the sidebar is away. The gear carries nothing of it.
describe('the update button on the rail', () => {
	it('is one button of its own, above the Settings gear, when an update is ready', () => {
		const markup = railWith(ready)
		expect(labels(markup)).toEqual([
			'New conversation',
			'Restart to update. Namzu 0.2.0 is ready',
			'Settings',
		])
		expect(markup).toContain('data-frame-control="update"')
		expect(markup.match(/data-update="true"/g)).toHaveLength(1)
	})

	it('is absent otherwise, and absent without an updater', () => {
		for (const state of [
			{ status: 'disabled' },
			{ status: 'idle' },
			{ status: 'checking' },
			{ status: 'downloading', percent: 5, bytesPerSecond: 1 },
			{ status: 'installing', version: '0.2.0', phase: 'preparing' },
		] as UpdateState[])
			expect(railWith(state), state.status).not.toContain('data-update')
		expect(rail()).not.toContain('data-update')
	})

	it('has no profile control, and Settings is last with or without an update', () => {
		for (const markup of [rail(), railWith(ready)]) {
			expect(markup).not.toContain('Profile')
			expect(labels(markup).at(-1)).toBe('Settings')
		}
		expect(labels(rail())).toEqual(['New conversation', 'Settings'])
	})
})

describe('the collapsed rail', () => {
	it('keeps only the Settings gear in the foot, with nothing of the update on it', () => {
		const markup = railWith(ready)
		const foot = markup.slice(markup.indexOf('class="rail-foot"'))
		expect(foot.match(/<button\b/g)?.length).toBe(1)
		expect(foot).toContain('aria-label="Settings"')
		expect(foot).not.toContain('data-update')
		const stack = markup.slice(
			markup.indexOf('class="rail-stack"'),
			markup.indexOf('class="rail-foot"'),
		)
		expect(stack).toContain('Restart to update')
	})

	it('lays the stack out as a column of foot-sized buttons', async () => {
		const { readFileSync } = await import('node:fs')
		const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
		expect(css).toMatch(/\.rail-stack \{[^}]*flex-direction: column;/)
		expect(css).toMatch(/\.rail-stack > \.rail-button \{[^}]*width: var\(--frame-foot-button\);/)
	})
})

describe('the collapsed rail keeps search', () => {
	it('draws New conversation, then Search, above everything else, so the two commonest actions stay one click away', () => {
		const markup = renderToStaticMarkup(
			createElement(NavigationRail, {
				section: 'home',
				onHome: () => {},
				onSearch: () => {},
				onSettings: () => {},
			}),
		)
		expect(labels(markup).slice(0, 2)).toEqual(['New conversation', 'Search'])
		expect(labels(markup).at(-1)).toBe('Settings')
	})
	it('stacks Plugins under Search in the top, as the open sidebar orders them, with only Settings at the bottom', () => {
		const markup = renderToStaticMarkup(
			createElement(NavigationRail, {
				section: 'home',
				onHome: () => {},
				onSearch: () => {},
				onCustomize: () => {},
				onSettings: () => {},
			}),
		)
		expect(labels(markup)).toEqual(['New conversation', 'Search', 'Plugins', 'Settings'])
		const foot = markup.slice(markup.indexOf('class="rail-foot"'))
		expect(foot).not.toContain('Plugins')
		expect(foot).not.toContain('Scheduled')
	})
	it('has no Search button in a window that cannot search', () => {
		expect(labels(rail())).not.toContain('Search')
	})
})
