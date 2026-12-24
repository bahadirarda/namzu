import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { conversationTop } from './conversation-tabs-visibility.js'
import { PalBar, type PalBarProps } from './pal-bar.js'

const base: PalBarProps = {
	idPrefix: 'window-pane',
	palName: 'Kiro',
	status: 'idle',
	activeTab: 'chat',
	computerTabOpen: false,
	profileOpen: false,
	onRename: vi.fn(),
	onPause: vi.fn(),
	onDelete: vi.fn(),
	onToggleProfile: vi.fn(),
	onOpenComputer: vi.fn(),
	onCloseComputer: vi.fn(),
	onToggleChat: vi.fn(),
	onToggleFloating: vi.fn(),
}
const render = (props: Partial<PalBarProps> = {}) =>
	renderToStaticMarkup(createElement(PalBar, { ...base, ...props }))

it('shows no strip for a Pal while the setting is off', () => {
	const top = (showTabs: boolean, extra = {}) =>
		conversationTop({ showTabs, palWorkspace: true, pageOpen: false, palsPage: false, ...extra })
	expect(top(false)).toBe('pal-bar')
	expect(top(true)).toBe('strip')
	expect(top(false, { palsPage: true })).toBe('bar')
	expect(top(false, { pageOpen: true })).toBe('bar')
	expect(
		conversationTop({ showTabs: false, palWorkspace: false, pageOpen: false, palsPage: false }),
	).toBe('bar')
})

it('draws the Pal bar as a bar: name, state, actions, profile and computer, with no tabs', () => {
	const html = render()
	expect(html).not.toContain('role="tab')
	expect(html).not.toContain('tablist')
	expect(html).toContain('class="conversation-bar"')
	expect(html).toContain('Kiro')
	expect(html).toContain('Ready to chat')
	expect(html).toContain('aria-label="Actions for Kiro"')
	expect(html).toContain('aria-label="Show Kiro profile"')
	expect(html).toContain('aria-label="Open Kiro’s computer"')
	expect(html).not.toContain('Hide conversation panel')
})

it('says the profile is open, and offers the conversation controls and a way out while the computer is in front', () => {
	const html = render({
		computerTabOpen: true,
		activeTab: 'computer',
		profileOpen: true,
		chatOpen: true,
	})
	expect(html).toContain('aria-label="Hide Kiro profile"')
	// One word "conversation" (.changeset/one-word-conversation-desktop.md).
	expect(html).toContain('aria-label="Hide conversation panel"')
	expect(html).toContain('aria-label="Show floating conversation"')
	expect(html).toContain('aria-label="Close Kiro’s computer"')
	expect(html).not.toContain('role="tab')
})

it('puts the paused state in the bar', () => {
	expect(render({ paused: true, status: 'paused' })).toContain('Paused')
})
