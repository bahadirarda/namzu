import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TRAFFIC_LIGHT_POSITION } from '../main/window-chrome.js'
import { pointerKeepsPeek } from './sidebar-peek.js'
import {
	type ShownTitle,
	TITLE_GROUP_DELAY_MS,
	TITLE_GROUP_SKIP_MS,
	TITLE_TOOLTIP_DELAY_MS,
	titleAlign,
	titleSide,
	watchTitles,
} from './ui/title-tooltips.js'
import { WindowTitlebar } from './window-titlebar.js'

const read = (path: string) =>
	readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const style = read('./style.css')
/** The declarations of the first rule written for exactly `selector`. */
const rule = (selector: string) => {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
	return style.match(new RegExp(`(?:^|[}{])\\s*${escaped} \\{([^}]*)\\}`))?.[1] ?? ''
}

const titlebar = (props: Record<string, unknown>) =>
	renderToStaticMarkup(
		createElement(WindowTitlebar, {
			appearance: 'dark',
			onBack: () => {},
			onForward: () => {},
			canGoBack: true,
			canGoForward: true,
			onToggleSidebar: () => {},
			sidebarExpanded: true,
			onOpenProject: () => {},
			onNewConversation: () => {},
			onNewWindow: () => {},
			onOpenSettings: () => {},
			onError: () => {},
			...props,
		}),
	)
const button = (markup: string, label: string) =>
	markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''

describe('the buttons at the head of the sidebar', () => {
	it('keeps back and forward as one pair after the sidebar button', () => {
		const markup = titlebar({})
		const names = [...markup.matchAll(/aria-label="(Toggle sidebar|Go back|Go forward)"/g)].map(
			(m) => m[1],
		)
		expect(names).toEqual(['Toggle sidebar', 'Go back', 'Go forward'])
		expect(markup.indexOf('window-titlebar-history')).toBeGreaterThan(
			markup.indexOf('data-sidebar-toggle'),
		)
		expect(markup.indexOf('window-titlebar-history')).toBeLessThan(
			markup.indexOf('aria-label="Go back"'),
		)
	})

	it('gives an arrow with nowhere to go no words to show', () => {
		const markup = titlebar({ canGoBack: false, canGoForward: true })
		expect(button(markup, 'Go back')).toContain('disabled')
		expect(button(markup, 'Go back')).not.toContain('title=')
		expect(button(markup, 'Go forward')).toMatch(/title="Go forward( · [^"]+)?"/)
	})

	it('writes every title the same way: the name, then its keys as the menus write them', () => {
		const titles = (platform: string) => {
			vi.stubGlobal('navigator', { platform })
			const markup = titlebar({})
			return ['Toggle sidebar', 'Go back', 'Go forward'].map(
				(name) => button(markup, name).match(/title="([^"]*)"/)?.[1],
			)
		}
		try {
			expect(titles('MacIntel')).toEqual(['Toggle sidebar · ⌘B', 'Go back · ⌘[', 'Go forward · ⌘]'])
			expect(titles('Win32')).toEqual([
				'Toggle sidebar · Ctrl+B',
				'Go back · Alt+Left',
				'Go forward · Alt+Right',
			])
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('put the first button, and the traffic lights, on the column of the rows icons', () => {
		const theme = read('./theme.css')
		const px = (token: string) => Number(theme.match(new RegExp(`${token}:\\s*(\\d+)px;`))?.[1])
		const column = px('--frame-row-inset') + px('--frame-row-padding')
		expect(column).toBe(18)
		// The button's 16px icon stands in its middle: full screen on a Mac, and Windows and Linux.
		expect(px('--frame-cluster-inset') + (px('--frame-control-size') - 16) / 2).toBe(column)
		expect(TRAFFIC_LIGHT_POSITION.x).toBe(column)
	})

	it('keeps the narrow window close button apart from the word, at the end of its row', () => {
		expect(style).toMatch(/\.sidebar-close \{\s*margin-inline-start: auto;\s*\}/)
	})

	it('says when the sidebar is over the page, and leaves the words to the keyboard while closed', () => {
		const open = button(titlebar({}), 'Toggle sidebar')
		expect(open).not.toContain('data-peeking')
		expect(open).not.toContain('data-title-on-focus')
		const peeking = button(titlebar({ sidebarPeeks: true, sidebarPeeking: true }), 'Toggle sidebar')
		expect(peeking).toContain('data-peeking')
		expect(peeking).toContain('data-title-on-focus')
		expect(peeking).toContain('title=')
	})

	it('are round, faint with nowhere to go, and brighten under the pointer', () => {
		expect(rule('.window-titlebar-button')).toContain('--control-radius: 999px')
		expect(rule('.window-titlebar-button:disabled')).toContain('opacity: 0.4')
		expect(rule('.window-titlebar-button:disabled')).toContain('cursor: not-allowed')
		expect(rule('.window-titlebar-button:hover:not(:disabled)')).toContain(
			'color: var(--foreground)',
		)
		// An open sidebar is no reason for its button to stand out from the two arrows.
		expect(style).not.toContain('.window-titlebar-button[aria-expanded')
	})

	it('keeps the buttons and the pair out of the drag region, not the room between them', () => {
		expect(rule('.window-titlebar-cluster')).not.toContain('app-region')
		expect(rule('.window-titlebar-history')).toContain('-webkit-app-region: no-drag')
		expect(style).toMatch(/button,\s*input,[^{]*\{\s*-webkit-app-region: no-drag;/)
	})

	it('never presses a disabled button in', () => {
		expect(read('./ui/button.tsx')).toContain(
			'not-disabled:not-aria-disabled:[&:active:not([aria-haspopup])]:scale-[0.97]',
		)
	})
})

describe('the closed sidebar over the page', () => {
	const at = { onSidebar: false, onToggle: false, zone: 'far' as const, sidebarRight: 288 }

	it('stays for a pointer anywhere within its width, the title bar included', () => {
		expect(pointerKeepsPeek({ ...at, x: 140 })).toBe(true)
		expect(pointerKeepsPeek({ ...at, x: 287 })).toBe(true)
		expect(pointerKeepsPeek({ ...at, x: 400, onToggle: true })).toBe(true)
	})

	it('may leave for a pointer past it', () => {
		expect(pointerKeepsPeek({ ...at, x: 288 })).toBe(false)
		expect(pointerKeepsPeek({ ...at, x: 600 })).toBe(false)
	})
})

/** Just enough of a document for watchTitles: elements with attributes, and their events. */
function fakeDocument() {
	class Node {
		contains(other: unknown) {
			return other === this
		}
	}
	class Element extends Node {
		isConnected = true
		constructor(
			readonly attributes: Record<string, string>,
			readonly group: Element | null = null,
		) {
			super()
		}
		getAttribute(name: string) {
			return this.attributes[name] ?? null
		}
		setAttribute(name: string, value: string) {
			this.attributes[name] = value
		}
		hasAttribute(name: string) {
			return name in this.attributes
		}
		matches(selector: string) {
			const name = /^\[([\w-]+)\]$/.exec(selector)?.[1]
			if (name) return name in this.attributes
			return selector === ':focus-visible'
		}
		closest(selector: string) {
			if (selector === '[data-title-group]') return this.group
			return this.matches(selector) ? this : null
		}
	}
	const listeners = new Map<string, EventListener>()
	const view = {
		Node,
		Element,
		MutationObserver: class {
			observe() {}
			disconnect() {}
		},
		setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
		clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
		addEventListener: () => {},
		removeEventListener: () => {},
	}
	const doc = {
		defaultView: view,
		body: {},
		addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener),
		removeEventListener: (type: string) => listeners.delete(type),
	}
	const send = (type: string, target: unknown, extra: object = {}) =>
		listeners.get(type)?.({ target, movementX: 1, movementY: 0, ...extra } as unknown as Event)
	return { Element, doc: doc as unknown as Document, send }
}

describe('the words of the title bar buttons', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	const world = () => {
		const { Element, doc, send } = fakeDocument()
		const shown: (ShownTitle | null)[] = []
		const stop = watchTitles(doc, (value) => shown.push(value))
		const group = new Element({})
		const words = () => shown.at(-1)?.text
		const point = (target: unknown) => send('pointermove', target)
		const leave = (target: unknown) => send('pointerout', target, { relatedTarget: null })
		return { Element, group, words, point, leave, send, stop }
	}

	it('come after the group delay, and at once on the next button of the group', () => {
		const { Element, group, words, point, leave, stop } = world()
		const back = new Element({ title: 'Go back' }, group)
		const forward = new Element({ title: 'Go forward' }, group)
		point(back)
		vi.advanceTimersByTime(TITLE_GROUP_DELAY_MS - 1)
		expect(words()).toBeUndefined()
		vi.advanceTimersByTime(1)
		expect(words()).toBe('Go back')
		leave(back)
		point(forward)
		expect(words()).toBe('Go forward')
		stop()
	})

	it('wait again once the group has been left a while, or after a press', () => {
		const { Element, group, words, point, leave, send, stop } = world()
		const back = new Element({ title: 'Go back' }, group)
		const forward = new Element({ title: 'Go forward' }, group)
		point(back)
		vi.advanceTimersByTime(TITLE_GROUP_DELAY_MS)
		leave(back)
		vi.advanceTimersByTime(1000)
		point(forward)
		expect(words()).toBeUndefined()
		vi.advanceTimersByTime(TITLE_GROUP_DELAY_MS)
		expect(words()).toBe('Go forward')
		send('pointerdown', forward)
		leave(forward)
		point(back)
		expect(words()).toBeUndefined()
		stop()
	})

	it('start at their button in a group, so they run clear of what stands under it to the left', () => {
		const { Element, group, stop } = world()
		expect(titleAlign(new Element({ title: 'Go back' }, group) as never)).toBe('start')
		expect(titleAlign(new Element({ title: 'Elsewhere' }) as never)).toBe('center')
		stop()
	})

	it('stand above their element, or beside it where the element names that side', () => {
		const { Element, stop } = world()
		const row = new Element({ title: ':4173', 'data-title-side': 'inline-start' })
		expect(titleSide(row as never)).toBe('inline-start')
		expect(titleSide(new Element({ title: 'Go back' }) as never)).toBe('top')
		stop()
	})

	it('keep the longer wait outside a group', () => {
		const { Element, words, point, stop } = world()
		point(new Element({ title: 'Elsewhere' }))
		vi.advanceTimersByTime(TITLE_TOOLTIP_DELAY_MS - 1)
		expect(words()).toBeUndefined()
		vi.advanceTimersByTime(1)
		expect(words()).toBe('Elsewhere')
		stop()
	})

	it('stay a moment after the pointer leaves, and hand on at once to the next title', () => {
		const { Element, words, point, stop } = world()
		const plain = new Element({})
		const one = new Element({ title: 'One' })
		point(one)
		vi.advanceTimersByTime(TITLE_TOOLTIP_DELAY_MS)
		point(plain)
		vi.advanceTimersByTime(199)
		expect(words()).toBe('One')
		point(new Element({ title: 'Two' }))
		vi.advanceTimersByTime(0)
		expect(words()).toBe('Two')
		point(plain)
		vi.advanceTimersByTime(200)
		expect(words()).toBeUndefined()
		stop()
	})

	it('still answer at once in a group for a while after they stayed and went', () => {
		const { Element, group, words, point, stop } = world()
		const plain = new Element({})
		point(new Element({ title: 'Go back' }, group))
		vi.advanceTimersByTime(TITLE_GROUP_DELAY_MS)
		point(plain)
		vi.advanceTimersByTime(TITLE_GROUP_SKIP_MS - 1)
		expect(words()).toBeUndefined()
		point(new Element({ title: 'Go forward' }, group))
		expect(words()).toBe('Go forward')
		point(plain)
		vi.advanceTimersByTime(TITLE_GROUP_SKIP_MS)
		point(new Element({ title: 'Go back' }, group))
		expect(words()).toBeUndefined()
		stop()
	})

	it('are for the keyboard alone on a control that answers the pointer itself', () => {
		const { Element, group, words, point, send, stop } = world()
		const toggle = new Element({ title: 'Toggle sidebar', 'data-title-on-focus': '' }, group)
		point(toggle)
		vi.advanceTimersByTime(1000)
		expect(words()).toBeUndefined()
		send('focusin', toggle)
		vi.advanceTimersByTime(TITLE_GROUP_DELAY_MS)
		expect(words()).toBe('Toggle sidebar')
		stop()
	})
})
