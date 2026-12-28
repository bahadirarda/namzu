// When the conversation follows the newest words and when it stays where the person put it, and when
// the button to them shows. The hook itself runs, over a scroller that only holds its numbers: React's
// four calls are stood in for, the frame and the size observer are run by hand and the clock stands
// still, so nothing here waits for a browser.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTranscriptScroll } from './use-transcript-scroll.js'

const hooks = vi.hoisted(() => ({
	index: 0,
	kept: [] as unknown[],
	effects: [] as (() => void)[],
}))
vi.mock('react', async (original) => {
	const changed = (before: readonly unknown[] | undefined, after: readonly unknown[]) =>
		!before || after.some((value, position) => value !== before[position])
	return {
		...(await original<typeof import('react')>()),
		useRef(initial: unknown) {
			const at = hooks.index++
			hooks.kept[at] ??= { current: initial }
			return hooks.kept[at]
		},
		useState(initial: unknown) {
			const at = hooks.index++
			if (!(at in hooks.kept)) hooks.kept[at] = initial
			return [
				hooks.kept[at],
				(value: unknown) => {
					hooks.kept[at] = value
				},
			]
		},
		useCallback(value: unknown) {
			return value
		},
		useLayoutEffect(
			setup: () => undefined | (() => void),
			dependencies: readonly unknown[] | undefined,
		) {
			const at = hooks.index++
			const held = hooks.kept[at] as
				| { dependencies: readonly unknown[]; cleanup?: () => void }
				| undefined
			if (held && !changed(held.dependencies, dependencies ?? [])) return
			hooks.effects.push(() => {
				held?.cleanup?.()
				hooks.kept[at] = { dependencies, cleanup: setup() }
			})
		},
	}
})

type Listener = (event: object) => void
function listeners() {
	const all = new Map<string, Set<Listener>>()
	return {
		addEventListener: (type: string, listener: Listener) => {
			all.set(type, (all.get(type) ?? new Set()).add(listener))
		},
		removeEventListener: (type: string, listener: Listener) => all.get(type)?.delete(listener),
		dispatch: (type: string, event: object = {}) => {
			for (const listener of all.get(type) ?? []) listener(event)
		},
	}
}

/** An element as far as the hook asks one: where it stands, what it answers to and what it holds. */
class FakeElement {
	private readonly events = listeners()
	addEventListener = this.events.addEventListener
	removeEventListener = this.events.removeEventListener
	dispatch = this.events.dispatch
	parentElement: FakeElement | null = null
	firstElementChild: FakeElement | null = null
	attributes: Record<string, string> = {}
	/** Where its top stands on screen. */
	top = 0
	height = 500
	rows: FakeElement[] = []
	scrollTop = 0
	scrollHeight = 0
	clientHeight = 0
	clientLeft = 0
	clientWidth = 0
	style = { setProperty: () => {}, removeProperty: () => {} }
	contains(other: FakeElement | null): boolean {
		for (let at = other; at; at = at.parentElement) if (at === this) return true
		return false
	}
	getAttribute(name: string) {
		return this.attributes[name] ?? null
	}
	hasAttribute(name: string) {
		return name in this.attributes
	}
	closest(selector: string): FakeElement | null {
		return selector === '[aria-expanded]' && this.hasAttribute('aria-expanded') ? this : null
	}
	matches() {
		return false
	}
	querySelectorAll() {
		return this.rows
	}
	getBoundingClientRect() {
		return { top: this.top, left: 0, height: this.height }
	}
}

/** The scroller: its place is held between its two ends, as a browser holds it. */
class Scroller extends FakeElement {
	private place = 0
	content = 2_000
	override clientHeight = 500
	constructor() {
		super()
		Object.defineProperty(this, 'scrollHeight', { get: () => this.content })
		Object.defineProperty(this, 'scrollTop', {
			get: () => Math.min(this.place, this.end),
			set: (value: number) => {
				this.place = Math.max(0, Math.min(value, this.end))
			},
		})
	}
	get end() {
		return this.content - this.clientHeight
	}
}

let frames: (() => void)[]
let resized: () => void
let windowEvents: ReturnType<typeof listeners>
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] })
	hooks.kept = []
	hooks.effects = []
	frames = []
	resized = () => {}
	windowEvents = listeners()
	vi.stubGlobal('window', windowEvents)
	vi.stubGlobal('document', { body: new FakeElement() })
	vi.stubGlobal('Element', FakeElement)
	vi.stubGlobal('KeyboardEvent', class {})
	vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'visible' }))
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
	vi.stubGlobal('cancelAnimationFrame', () => {})
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(run: () => void) {
				resized = run
			}
			observe() {}
			disconnect() {}
		},
	)
})
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

function conversation() {
	const node = new Scroller()
	node.parentElement = new FakeElement()
	node.firstElementChild = new FakeElement()
	const transcript = { current: null as HTMLDivElement | null }
	const follow = { current: true }
	let owner = 'one'
	let working = false
	const render = () => {
		hooks.index = 0
		const result = useTranscriptScroll(owner, transcript, follow, undefined, working)
		const run = hooks.effects.splice(0)
		for (const effect of run) effect()
		return result
	}
	/** The browser says where the scroller is now. */
	const scrolled = () => node.dispatch('scroll')
	const paint = () => {
		for (const frame of frames.splice(0)) frame()
		scrolled()
	}
	render().ref(node as unknown as HTMLDivElement)
	render()
	paint()
	const inside = () => {
		const element = new FakeElement()
		element.parentElement = node
		return element
	}
	return {
		node,
		follow,
		render,
		inside,
		/** Words arrive, or a panel grows or shrinks. */
		grow(by: number) {
			node.content += by
			const before = node.scrollTop
			resized()
			if (node.scrollTop !== before) scrolled()
		},
		wheel(by: number) {
			node.dispatch('wheel', { deltaX: 0, deltaY: by, ctrlKey: false, target: node })
			node.scrollTop += by
			scrolled()
		},
		key(key: string, target: FakeElement, more: object = {}) {
			windowEvents.dispatch('keydown', { key, target, ...more })
		},
		fold(trigger: FakeElement, open: boolean) {
			trigger.attributes['aria-expanded'] = String(!open)
			node.dispatch('click', { target: trigger })
		},
		focus(target: FakeElement) {
			node.dispatch('focusin', { target })
			paint()
		},
		show(next: { owner?: string; working?: boolean }) {
			owner = next.owner ?? owner
			working = next.working ?? working
			render()
		},
		button: () => render().showLatest,
	}
}

it('follows the words that arrive until the person scrolls up, however little', () => {
	const chat = conversation()
	chat.grow(300)
	expect(chat.node.scrollTop).toBe(chat.node.end)
	chat.wheel(-20)
	const place = chat.node.scrollTop
	chat.grow(300)
	expect(chat.node.scrollTop).toBe(place)
})

it('takes following up again at the end, not merely near it', () => {
	const chat = conversation()
	chat.wheel(-300)
	chat.wheel(290)
	chat.grow(100)
	expect(chat.node.scrollTop).toBeLessThan(chat.node.end)
	chat.wheel(1_000)
	chat.grow(100)
	expect(chat.node.scrollTop).toBe(chat.node.end)
})

it('takes End as asking for the newest words, until a wheel says otherwise', () => {
	const chat = conversation()
	chat.wheel(-400)
	// End sends the view to where the end was when it was pressed; words landed meanwhile.
	chat.key('End', chat.node)
	const end = chat.node.end
	chat.node.content += 300
	chat.node.scrollTop = end - 100
	chat.node.dispatch('scroll')
	expect(chat.follow.current).toBe(true)

	chat.wheel(-400)
	chat.key('End', chat.node)
	chat.wheel(50)
	expect(chat.follow.current).toBe(false)
})

it('follows again as Tab reaches the newest message, unless that would carry the link away', () => {
	for (const [linkTop, followed] of [
		[400, true],
		[60, false],
	] as const) {
		hooks.kept = []
		const chat = conversation()
		const message = chat.inside()
		const link = new FakeElement()
		link.parentElement = message
		link.top = linkTop
		chat.node.rows = [message]
		chat.key('Tab', link, { shiftKey: true })
		chat.node.scrollTop -= 300
		chat.node.dispatch('scroll')
		expect(chat.follow.current).toBe(false)
		chat.key('Tab', link)
		chat.focus(link)
		expect(chat.follow.current).toBe(followed)
	}
})

it('lets go when a fold is opened, and takes following up again when it is shut', () => {
	const chat = conversation()
	const trigger = chat.inside()
	const place = chat.node.scrollTop
	chat.fold(trigger, true)
	chat.grow(300)
	expect(chat.node.scrollTop).toBe(place)
	chat.fold(trigger, false)
	chat.grow(-300)
	// The pressed line stays where it is; the view moves only as something is added.
	expect(chat.node.scrollTop).toBe(place)
	expect(chat.follow.current).toBe(true)
	chat.grow(100)
	expect(chat.node.scrollTop).toBe(chat.node.end)
})

it('does not take following up when new words landed under the open fold', () => {
	const chat = conversation()
	const trigger = chat.inside()
	const place = chat.node.scrollTop
	chat.fold(trigger, true)
	chat.grow(400)
	chat.fold(trigger, false)
	chat.grow(-300)
	chat.grow(100)
	expect(chat.node.scrollTop).toBe(place)
})

it('shows the button to the newest words only once they are far out of sight, and jumps there', () => {
	const chat = conversation()
	// 32 of room lies under the newest words: they are 200 out of sight at 232 from the end.
	chat.wheel(-232)
	expect(chat.button()).toBe(false)
	chat.wheel(-1)
	expect(chat.button()).toBe(true)
	chat.render().jumpToLatest()
	expect(chat.node.scrollTop).toBe(chat.node.end)
	expect(chat.button()).toBe(false)
})

it('shows the button sooner for a reply that finished unread, in its own conversation only', () => {
	const chat = conversation()
	chat.show({ working: true })
	chat.wheel(-100)
	expect(chat.button()).toBe(false)
	chat.show({ working: false })
	expect(chat.button()).toBe(true)
	chat.show({ owner: 'two' })
	expect(chat.button()).toBe(false)
})
