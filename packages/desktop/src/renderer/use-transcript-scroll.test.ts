import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installMemoryPage } from './memory-page.test-support.js'
import { useTranscriptScroll } from './use-transcript-scroll.js'

// The hook listens to a scroller made of plain objects: a height, a position and the events a person's
// wheel, keys and presses raise on it. Frames and resizes are run by the case; no layout, no clock.

const VIEW = 800
const WORDS = 2_000

type Listener = (event: unknown) => void

/** An element of the conversation: what it is (`is`), where it stands and what holds it. */
class Element_ {
	scrollTop = 0
	scrollHeight = 0
	clientHeight = 0
	overflowY = 'visible'
	/** Its top edge on screen. */
	top = 0
	parentElement: Element_ | null = null
	children: Element_[] = []
	attributes = new Map<string, string>()
	constructor(readonly is: readonly string[] = []) {}
	add(child: Element_) {
		child.parentElement = this
		this.children.push(child)
		return child
	}
	matches(selectors: string) {
		return selectors.split(', ').some((name) => this.is.includes(name))
	}
	closest(selectors: string): Element_ | null {
		return this.matches(selectors) ? this : (this.parentElement?.closest(selectors) ?? null)
	}
	contains(other: Element_ | null): boolean {
		for (let at = other; at; at = at.parentElement) if (at === this) return true
		return false
	}
	getAttribute(name: string) {
		return this.attributes.get(name) ?? null
	}
	hasAttribute(name: string) {
		return this.attributes.has(name)
	}
	getBoundingClientRect() {
		return { top: this.top, bottom: this.top + this.clientHeight, height: this.clientHeight }
	}
}

class Scroller extends Element_ {
	clientWidth = 700
	clientLeft = 0
	/** Where the line before the first unseen reply stands in the words, if there is one. */
	line: number | undefined
	/** The newest message. */
	row: Element_
	private listeners = new Map<string, Set<Listener>>()
	private at = 0
	private moved = false
	constructor() {
		super()
		// As in a browser: a position outside the words is held inside them, and a move raises `scroll`.
		Object.defineProperty(this, 'scrollTop', {
			get: () => this.at,
			set: (value: number) => this.place(value),
		})
		this.clientHeight = VIEW
		this.scrollHeight = WORDS
		this.overflowY = 'auto'
		this.parentElement = Object.assign(new Element_(), {
			style: { setProperty() {}, removeProperty() {} },
		})
		this.row = this.add(new Element_(['.message', '.message.assistant']))
	}
	firstElementChild = null
	querySelectorAll() {
		return [this.row]
	}
	querySelector() {
		const at = this.line
		if (at === undefined) return null
		return { getBoundingClientRect: () => ({ top: at - this.scrollTop }) }
	}
	addEventListener(type: string, listener: Listener) {
		const set = this.listeners.get(type) ?? new Set()
		this.listeners.set(type, set.add(listener))
	}
	removeEventListener(type: string, listener: Listener) {
		this.listeners.get(type)?.delete(listener)
	}
	fire(type: string, event: unknown) {
		for (const listener of this.listeners.get(type) ?? []) listener(event)
	}
	get end() {
		return this.scrollHeight - this.clientHeight
	}
	private place(value: number) {
		const next = Math.max(0, Math.min(value, this.end))
		if (next !== this.at) this.moved = true
		this.at = next
	}
	/** The `scroll` a move left to be told. */
	tell() {
		this.place(this.at)
		if (!this.moved) return
		this.moved = false
		this.fire('scroll', {})
	}
}

let body: ReturnType<typeof installMemoryPage>
let frames: (() => void)[] = []
let resized: (() => void)[] = []
let windowKeys: Listener[] = []
const unmounts: (() => Promise<unknown>)[] = []

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(1_000_000)
	body = installMemoryPage()
	Object.assign(window, {
		addEventListener: (type: string, listener: Listener) => {
			if (type === 'keydown') windowKeys.push(listener)
		},
	})
	vi.stubGlobal('Element', Element_)
	vi.stubGlobal('KeyboardEvent', class {})
	vi.stubGlobal('getComputedStyle', (element: Element_) => ({ overflowY: element.overflowY }))
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
	vi.stubGlobal('cancelAnimationFrame', () => {})
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(run: () => void) {
				resized.push(run)
			}
			observe() {}
			disconnect() {}
		},
	)
})
afterEach(async () => {
	for (const unmount of unmounts.splice(0)) await unmount()
	frames = []
	resized = []
	windowKeys = []
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

type Told = { owner?: string; working?: boolean; unread?: boolean }

/** A conversation open at its newest words, following them. */
async function conversation() {
	const node = new Scroller()
	const transcript = { current: null as HTMLDivElement | null }
	const follow = { current: true }
	let hook!: ReturnType<typeof useTranscriptScroll>
	let told: Required<Told> = { owner: 'a', working: false, unread: false }
	function Probe(props: Required<Told>) {
		hook = useTranscriptScroll(
			props.owner,
			transcript,
			follow,
			undefined,
			props.working,
			props.unread,
		)
		return null
	}
	const root = createRoot(body as unknown as HTMLElement)
	const does = (run: () => void) =>
		act(async () => {
			flushSync(run)
			node.tell()
		})
	/** A person acts well after whatever the code last did. */
	const later = () => vi.advanceTimersByTime(500)
	const tell = (more: Told) => {
		told = { ...told, ...more }
		return does(() => root.render(createElement(Probe, told)))
	}
	const paint = () =>
		does(() => {
			for (const frame of frames.splice(0)) frame()
		})
	await tell({})
	await does(() => hook.ref(node as unknown as HTMLDivElement))
	await paint()
	unmounts.push(() => does(() => root.unmount()))

	const scrollTo = (top: number) =>
		does(() => {
			node.scrollTop = top
		})
	const event = (target: Element_, more: object = {}) => ({
		target,
		defaultPrevented: false,
		shiftKey: false,
		metaKey: false,
		...more,
	})
	const wheel = (deltaY: number) => {
		later()
		return does(() => node.fire('wheel', event(node.row, { deltaY, deltaX: 0, ctrlKey: false })))
	}
	const key = (name: string, target: Element_ = node.row, more: object = {}) => {
		later()
		return does(() => {
			const pressed = event(target, { key: name, ...more })
			for (const listener of windowKeys) listener(pressed)
			node.fire('keydown', pressed)
		})
	}
	return {
		node,
		follow,
		tell,
		paint,
		scrollTo,
		wheel,
		key,
		/** The reader turns the wheel and the view moves with it. */
		async read(top: number) {
			await wheel(top < node.scrollTop ? -100 : 100)
			await scrollTo(top)
		},
		/** More is drawn under the view, or something drawn there goes. */
		async grow(by: number) {
			await does(() => {
				node.scrollHeight += by
				for (const run of resized) run()
			})
		},
		press(trigger: Element_, open: boolean) {
			trigger.attributes.set('aria-expanded', String(open))
			return does(() => node.fire('click', event(trigger)))
		},
		focus: (target: Element_) => does(() => node.fire('focusin', event(target))),
		button: () => hook.showLatest,
		line: () => ({ ahead: hook.lineAhead, go: () => does(() => void hook.jumpToUnread()) }),
		jumpToUnread: async () => {
			let went = false
			await does(() => {
				went = hook.jumpToUnread()
			})
			return went
		},
	}
}

describe('where the view stays', () => {
	it('keeps to the newest words until the person moves up, however little', async () => {
		const c = await conversation()
		expect(c.node.scrollTop).toBe(c.node.end)
		await c.grow(300)
		expect(c.node.scrollTop).toBe(c.node.end)

		const left = c.node.end - 20
		await c.read(left)
		await c.grow(300)
		expect(c.node.scrollTop).toBe(left)
	})

	it('takes the newest words up again at the end itself, not near it', async () => {
		const c = await conversation()
		await c.read(c.node.end - 200)
		await c.read(c.node.end - 20)
		expect(c.follow.current).toBe(false)
		await c.read(c.node.end)
		expect(c.follow.current).toBe(true)
		await c.grow(100)
		expect(c.node.scrollTop).toBe(c.node.end)
	})

	it('is not brought back by the page getting shorter under it', async () => {
		const c = await conversation()
		await c.read(c.node.end - 100)
		// The browser holds the view inside the shorter words; nobody touched anything.
		vi.advanceTimersByTime(1_000)
		await c.grow(-300)
		expect(c.node.scrollTop).toBe(c.node.end)
		await c.grow(500)
		expect(c.node.scrollTop).toBe(c.node.end - 500)
	})

	it('follows a move down that End or Cmd+Down asked for', async () => {
		for (const [name, more] of [
			['End', {}],
			['ArrowDown', { metaKey: true }],
		] as const) {
			const c = await conversation()
			await c.read(c.node.end - 600)
			await c.key(name, c.node.row, more)
			await c.scrollTo(c.node.end - 300)
			expect(c.follow.current).toBe(true)
		}
	})

	it('lets a wheel turned after End have the last word', async () => {
		const c = await conversation()
		await c.read(c.node.end - 600)
		await c.key('End')
		await c.read(c.node.end - 300)
		expect(c.follow.current).toBe(false)
	})

	it('leaves alone an End that moves a box inside the conversation', async () => {
		const c = await conversation()
		const output = c.node.row.add(
			Object.assign(new Element_(), { overflowY: 'auto', scrollHeight: 900, clientHeight: 200 }),
		)
		await c.read(c.node.end - 600)
		await c.key('End', output)
		await c.scrollTo(c.node.end - 300)
		expect(c.follow.current).toBe(false)
	})

	it.each([
		['takes following up again where the focused link stays in view', 600, true],
		['holds still where following would carry the focused link away', 100, false],
	])('after Shift+Tab went up, Tab to the newest message %s', async (_name, at, follows) => {
		const c = await conversation()
		const link = c.node.row.add(Object.assign(new Element_(), { top: at }))
		await c.key('Tab', c.node.row, { shiftKey: true })
		await c.scrollTo(c.node.end - 300)
		expect(c.follow.current).toBe(false)
		await c.key('Tab')
		await c.focus(link)
		await c.paint()
		expect(c.follow.current).toBe(follows)
		expect(c.node.scrollTop).toBe(follows ? c.node.end : c.node.end - 300)
	})

	it('holds still while a fold opens, and takes up again when it shuts with nothing new below', async () => {
		const c = await conversation()
		const fold = c.node.row.add(new Element_(['[aria-expanded]']))
		const pressedAt = c.node.scrollTop
		await c.press(fold, false)
		await c.grow(400)
		expect(c.node.scrollTop).toBe(pressedAt)

		await c.press(fold, true)
		await c.grow(-400)
		expect(c.follow.current).toBe(true)
		// The pressed line does not move until something new arrives.
		expect(c.node.scrollTop).toBe(pressedAt)
		await c.grow(100)
		expect(c.node.scrollTop).toBe(c.node.end)
	})

	it('stays put when the fold shuts with new words below', async () => {
		const c = await conversation()
		const fold = c.node.row.add(new Element_(['[aria-expanded]']))
		const pressedAt = c.node.scrollTop
		await c.press(fold, false)
		await c.grow(400)
		await c.grow(200)
		await c.press(fold, true)
		await c.grow(-400)
		expect(c.follow.current).toBe(false)
		await c.grow(100)
		expect(c.node.scrollTop).toBe(pressedAt)
	})

	it('does not follow again from a fold shut after the person scrolled away', async () => {
		const c = await conversation()
		const fold = c.node.row.add(new Element_(['[aria-expanded]']))
		await c.press(fold, false)
		await c.grow(400)
		await c.read(c.node.scrollTop - 50)
		await c.press(fold, true)
		await c.grow(-400)
		expect(c.follow.current).toBe(false)
	})
})

describe('the button to the newest words', () => {
	/** How far the newest words are under the box: the end, less the room kept under them. */
	const below = (end: number, words: number) => end - words - 32

	it('shows only when they are more than 200 below', async () => {
		const c = await conversation()
		expect(c.button()).toBe(false)
		await c.read(below(c.node.end, 200))
		expect(c.button()).toBe(false)
		await c.read(below(c.node.end, 201))
		expect(c.button()).toBe(true)
	})

	it('shows from 48 after a reply finished while the person was above it, until they come down', async () => {
		const c = await conversation()
		await c.tell({ working: true })
		await c.read(below(c.node.end, 100))
		expect(c.button()).toBe(false)
		await c.tell({ working: false })
		expect(c.button()).toBe(true)
		await c.read(below(c.node.end, 48))
		expect(c.button()).toBe(false)
		// Seen once, the ordinary distance holds again.
		await c.read(below(c.node.end, 100))
		expect(c.button()).toBe(false)
	})

	it('forgets a reply finished out of sight when another conversation is opened', async () => {
		const c = await conversation()
		await c.tell({ working: true })
		await c.read(below(c.node.end, 100))
		await c.tell({ working: false })
		await c.tell({ owner: 'b' })
		expect(c.button()).toBe(false)
	})

	it('goes to where unseen replies begin first, and to the end after that', async () => {
		const c = await conversation()
		await c.read(100)
		c.node.line = 500
		await c.tell({ unread: true })
		expect(c.line().ahead).toBe(true)
		expect(await c.jumpToUnread()).toBe(true)
		// The line rests just under the top edge.
		expect(c.node.scrollTop).toBe(492)
		expect(c.line().ahead).toBe(false)
		// Passed, the button stays for the end, which is still to be read.
		expect(c.button()).toBe(true)
		expect(await c.jumpToUnread()).toBe(false)
	})
})
