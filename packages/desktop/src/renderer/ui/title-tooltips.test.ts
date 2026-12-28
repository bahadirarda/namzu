import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ShownTitle, watchTitles } from './title-tooltips.js'

// The watcher is given a page of plain objects and the fake clock: what a pointer does is raised on
// the page, and `shown` is what the bubble would hold.

class TitledElement {
	isConnected = true
	private attributes = new Map<string, string>()
	constructor(title?: string) {
		if (title !== undefined) this.attributes.set('title', title)
	}
	getAttribute(name: string) {
		return this.attributes.get(name) ?? null
	}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value)
	}
	hasAttribute(name: string) {
		return this.attributes.has(name)
	}
	closest(selectors: string) {
		return selectors === '[title]' && this.hasAttribute('title') ? this : null
	}
	matches() {
		return false
	}
	contains(other: unknown) {
		return other === this
	}
}

let stop: () => void
let shown: ShownTitle | null
let listeners: Map<string, (event: unknown) => void>

beforeEach(() => {
	vi.useFakeTimers()
	shown = null
	listeners = new Map()
	const view = {
		Element: TitledElement,
		Node: TitledElement,
		MutationObserver: class {
			observe() {}
			disconnect() {}
		},
		setTimeout,
		clearTimeout,
		addEventListener() {},
		removeEventListener() {},
	}
	const doc = {
		defaultView: view,
		body: {},
		addEventListener: (type: string, listener: (event: unknown) => void) =>
			listeners.set(type, listener),
		removeEventListener: (type: string) => listeners.delete(type),
	}
	stop = watchTitles(doc as unknown as Document, (next) => {
		shown = next
	})
})
afterEach(() => {
	stop()
	vi.useRealTimers()
})

/** The pointer moves onto `target`. */
const point = (target: TitledElement) => {
	listeners.get('pointerover')?.({ target })
	listeners.get('pointermove')?.({ target, movementX: 1, movementY: 0 })
}
const pass = (ms: number) => vi.advanceTimersByTime(ms)
const page = () => new TitledElement()

describe('a title drawn as the app’s own tip', () => {
	it('waits for the pointer to rest, and stays a moment after it leaves', () => {
		point(new TitledElement('Copy'))
		pass(299)
		expect(shown).toBeNull()
		pass(1)
		expect(shown?.text).toBe('Copy')

		point(page())
		pass(199)
		expect(shown?.text).toBe('Copy')
		pass(1)
		expect(shown).toBeNull()
	})

	it('answers at once on the next control while one is up', () => {
		point(new TitledElement('Copy'))
		pass(300)
		point(new TitledElement('Retry'))
		pass(0)
		expect(shown?.text).toBe('Retry')
	})

	it('answers at once too when the pointer crosses the gap to the next control in time', () => {
		point(new TitledElement('Copy'))
		pass(300)
		point(page())
		pass(100)
		point(new TitledElement('Retry'))
		pass(0)
		expect(shown?.text).toBe('Retry')
	})

	it('waits again once the last one has gone', () => {
		point(new TitledElement('Copy'))
		pass(300)
		point(page())
		pass(200)
		point(new TitledElement('Retry'))
		pass(299)
		expect(shown).toBeNull()
		pass(1)
		expect(shown?.text).toBe('Retry')
	})
})
