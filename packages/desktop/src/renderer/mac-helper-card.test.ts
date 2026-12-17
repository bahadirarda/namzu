import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComputerBackendView } from '../shared/computer-protocol.js'
import type { MacHelperStatus } from '../shared/protocol.js'
import {
	MacHelperCard,
	MacHelperView,
	macHelperAllowed,
	macHelperNeedsCheck,
	watchMacHelper,
} from './mac-helper-card.js'

afterEach(() => vi.unstubAllGlobals())

const missing: MacHelperStatus = { status: 'ready', accessibility: false, screenCapture: false }
const granted: MacHelperStatus = { status: 'ready', accessibility: true, screenCapture: true }

function card(status: MacHelperStatus, busy = false) {
	return renderToStaticMarkup(
		createElement(MacHelperView, {
			placement: 'settings',
			status,
			busy,
			check: vi.fn(),
			act: vi.fn(),
		}),
	)
}

it('requires a native bridge, and waits for Prepare on first run and in Settings', () => {
	const api = { macHelperPermissions: vi.fn(), macHelperAction: vi.fn() }
	for (const placement of ['settings', 'first-run'] as const) {
		const html = renderToStaticMarkup(createElement(MacHelperCard, { api, placement }))
		expect(html).toContain('Prepare helper')
		expect(html).not.toContain('draggable')
		expect(renderToStaticMarkup(createElement(MacHelperCard, { placement }))).toBe('')
	}
	expect(
		renderToStaticMarkup(
			createElement(MacHelperCard, { placement: 'chat', fallback: 'Other offer' }),
		),
	).toBe('Other offer')
	expect(api.macHelperPermissions).not.toHaveBeenCalled()
	expect(api.macHelperAction).not.toHaveBeenCalled()
})

it('offers exactly one draggable helper, a keyboard fallback and the two distinct permission panes', () => {
	const html = card(missing)
	expect(html.match(/draggable="true"/g)).toHaveLength(1)
	expect(html).toContain('Show in Finder')
	expect(html).toContain('Drag Namzu Computer Use into the list')
	expect(html).toContain('Open Accessibility in System Settings, needed')
	expect(html).toContain('Open Screen Recording in System Settings, needed')
	expect(html).toContain('Check again')
	expect(html).not.toContain('.app')
})

it('keeps the chip usable during a focus refresh and distinguishes partial permission from completion', () => {
	const partial = { ...missing, accessibility: true }
	const html = card(partial, true)
	expect(html).toContain('Checking…')
	expect(html).toContain('Open Accessibility in System Settings, allowed')
	expect(html).toContain('Open Screen Recording in System Settings, needed')
	const chip = html.match(/<button[^>]*class="mac-helper-chip"[^>]*>/)?.[0]
	expect(chip).toContain('draggable="true"')
	expect(chip).not.toContain('disabled')
	expect(macHelperAllowed(partial)).toBe(false)
	expect(macHelperAllowed(granted)).toBe(true)
	expect(card(granted)).not.toContain('draggable')
	expect(card(granted)).toContain('are on for Namzu Computer Use')
})

it('keeps native file actions unavailable while the helper cannot be prepared', () => {
	for (const reason of ['compiler', 'disabled', 'failed'] as const) {
		const html = card({ status: 'unavailable', reason })
		expect(html).not.toContain('draggable')
		expect(html).not.toContain('Show in Finder')
		expect(html).toContain('Check again')
		if (reason === 'compiler') expect(html).toContain('Xcode Command Line Tools')
	}
})

it('only checks for a native Mac backend warning and takes no instructions from its text', () => {
	const view: ComputerBackendView = {
		sessionId: 's',
		backend: 'osascript',
		version: '+',
		capabilities: { windowInput: true, uiTree: true, regionCapture: false },
	}
	expect(macHelperNeedsCheck(view)).toBe(false)
	const warning = { ...view, fallbackReason: 'Unknown warning from a host' }
	expect(macHelperNeedsCheck(warning)).toBe(true)
	expect(macHelperNeedsCheck({ ...warning, backend: 'powershell' })).toBe(false)
})

it('rechecks on focus and discards obsolete reads after a newer check or unmount', async () => {
	const focus = new EventTarget()
	vi.stubGlobal('window', focus)
	const pending: ((value: MacHelperStatus) => void)[] = []
	const read = () => new Promise<MacHelperStatus>((resolve) => pending.push(resolve))
	const show = vi.fn()
	const started = vi.fn()
	const stop = watchMacHelper(read, started, show)
	focus.dispatchEvent(new Event('focus'))
	expect(started).toHaveBeenCalledTimes(2)
	pending[1]?.(granted)
	pending[0]?.(missing)
	await Promise.resolve()
	await Promise.resolve()
	expect(show.mock.calls).toEqual([[granted]])
	focus.dispatchEvent(new Event('focus'))
	stop()
	pending[2]?.(missing)
	focus.dispatchEvent(new Event('focus'))
	await Promise.resolve()
	await Promise.resolve()
	expect(started).toHaveBeenCalledTimes(3)
	expect(show.mock.calls).toEqual([[granted]])
})
