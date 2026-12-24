import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogueEntry } from '../../shared/settings-catalogue.js'
import type { StartSceneState } from './control.js'
import { createStartScene } from './control.js'
import { SCENES, type SceneName, loadScene } from './load.js'
import type { Draw, Place, Scene } from './pen.js'

/** As much of a page as the stage touches. Every picture is counted at the scene's own `draw`. */
class FakeElement {
	children: FakeElement[] = []
	parentElement: FakeElement | null = null
	dataset: Record<string, string> = {}
	style: Record<string, string> = {}
	attributes = new Map<string, string>()
	className = ''
	inert = false
	width = 0
	height = 0
	clientWidth = 1000
	clientHeight = 864
	rect = { left: 0, top: 0, width: 0, height: 0 }
	parts: Record<string, FakeElement> = {}
	private pen: unknown
	constructor(readonly tagName = 'div') {}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value)
	}
	getAttribute(name: string) {
		return this.attributes.get(name) ?? null
	}
	hasAttribute(name: string) {
		return this.attributes.has(name)
	}
	removeAttribute(name: string) {
		this.attributes.delete(name)
	}
	private adopt(node: FakeElement) {
		node.remove()
		node.parentElement = this
		return node
	}
	append(...nodes: FakeElement[]) {
		for (const node of nodes) {
			if (node.tagName === 'fragment') this.append(...[...node.children])
			else this.children.push(this.adopt(node))
		}
	}
	prepend(node: FakeElement) {
		this.children.unshift(this.adopt(node))
	}
	remove() {
		const parent = this.parentElement
		if (parent) parent.children = parent.children.filter((child) => child !== this)
		this.parentElement = null
	}
	replaceChildren() {
		for (const child of [...this.children]) child.remove()
	}
	getBoundingClientRect() {
		return this.rect
	}
	querySelector(selector: string) {
		return this.parts[selector] ?? null
	}
	querySelectorAll() {
		return []
	}
	getContext() {
		this.pen ??= new Proxy(
			{
				getImageData: () => ({ data: [24, 24, 24, 255] }),
				createLinearGradient: () => ({ addColorStop() {} }),
				createRadialGradient: () => ({ addColorStop() {} }),
			} as Record<string | symbol, unknown>,
			{
				get(target, key) {
					if (!(key in target)) target[key] = () => {}
					return target[key]
				},
			},
		)
		return this.pen
	}
}

class FakeQuery extends EventTarget {
	matches = false
	change(matches: boolean) {
		this.matches = matches
		this.dispatchEvent(new Event('change'))
	}
}

let queries: Map<string, FakeQuery>
let observers: (() => void)[]
let root: FakeElement
let page: EventTarget & { hidden: boolean }

const query = (text: string) => {
	const found = queries.get(text) ?? new FakeQuery()
	queries.set(text, found)
	return found
}
const reduced = () => query('(prefers-reduced-motion: reduce)')
const forced = () => query('(forced-colors: active)')

function rootChanged(name: string, value: string | undefined) {
	if (value === undefined) root.removeAttribute(name)
	else root.setAttribute(name, value)
	for (const notify of observers) notify()
}

function pageHidden(hidden: boolean) {
	page.hidden = hidden
	page.dispatchEvent(new Event('visibilitychange'))
}

/** A pane with the first screen's words: a column in its middle, as the app lays them out. */
function firstScreen(paneWidth = 1000, paneHeight = 864) {
	const pane = new FakeElement('main')
	const wide = Math.min(656, paneWidth - 32)
	const left = (paneWidth - wide) / 2
	const top = Math.round(paneHeight * 0.35)
	const part = (left: number, top: number, width: number, height: number) => {
		const node = new FakeElement()
		node.rect = { left, top, width, height }
		return node
	}
	pane.parts = {
		'[data-composer-heading]': part(left, top, wide, 36),
		'[data-chat-composer-stack]': part(left, top + 60, wide, Math.min(148, paneHeight * 0.3)),
	}
	return pane
}

beforeEach(() => {
	queries = new Map()
	observers = []
	root = new FakeElement('html')
	page = Object.assign(new EventTarget(), { hidden: false })
	vi.useFakeTimers()
	vi.stubGlobal(
		'document',
		Object.assign(page, {
			documentElement: root,
			createElement: (tag: string) => new FakeElement(tag),
			createDocumentFragment: () => new FakeElement('fragment'),
		}),
	)
	vi.stubGlobal(
		'window',
		Object.assign(new EventTarget(), {
			devicePixelRatio: 2,
			matchMedia: query,
			document: { documentElement: root },
		}),
	)
	vi.stubGlobal('performance', { now: () => Date.now() })
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16))
	vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id))
	vi.stubGlobal('getComputedStyle', (node: FakeElement) => ({ color: node.style.color }))
	// A path takes any drawing call and keeps nothing.
	vi.stubGlobal('Path2D', function Path2D() {
		return new Proxy({}, { get: () => () => {} })
	})
	vi.stubGlobal(
		'ImageData',
		class {
			data: Uint8ClampedArray
			constructor(width: number, height: number) {
				this.data = new Uint8ClampedArray(width * height * 4)
			}
		},
	)
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		},
	)
	vi.stubGlobal(
		'MutationObserver',
		class {
			constructor(private notify: (changes: unknown[]) => void) {}
			observe(target: unknown) {
				if (target === root) observers.push(() => this.notify([{ attributeName: 'data-motion' }]))
			}
			disconnect() {}
		},
	)
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

/** A pane's controller whose scene counts its pictures. */
function watched(pane = firstScreen()) {
	const pictures: number[] = []
	const asked: SceneName[] = []
	const load = async (name: SceneName) => {
		asked.push(name)
		const [{ mountStartScene }, { default: scene }] = await Promise.all([
			import('./mount.js'),
			SCENES[name](),
		])
		const counted: Scene = {
			...scene,
			create(place: Place): Draw | undefined {
				const draw = scene.create(place)
				return (t) => {
					pictures.push(t)
					draw?.(t)
				}
			},
		}
		return (into: HTMLElement, host: HTMLElement, held: boolean) =>
			mountStartScene(into, host, counted, held)
	}
	const control = createStartScene(pane as unknown as HTMLElement, load)
	return {
		pane,
		pictures,
		asked,
		control,
		/** Set the pane's state and let the code arrive and the first picture be drawn. */
		async set(state: Partial<StartSceneState> = {}) {
			control.set({ scene: 'observatory', shown: true, held: false, ...state })
			await vi.advanceTimersByTimeAsync(20)
			// The scene's module is a real import, which fake time does not move.
			await vi.dynamicImportSettled()
			await vi.advanceTimersByTimeAsync(20)
		},
		/** The pictures drawn in the next stretch of the page's time. */
		async during(ms: number) {
			const before = pictures.length
			await vi.advanceTimersByTimeAsync(ms)
			return pictures.length - before
		},
	}
}

describe('the drawing behind a new conversation', () => {
	it('stands first in the pane, under everything, out of reach of the pointer and readers', async () => {
		const screen = watched()
		screen.pane.append(new FakeElement('header'))
		await screen.set()
		const host = screen.pane.children[0]
		expect(host?.className).toBe('start-scene')
		expect(host?.inert).toBe(true)
		expect(host?.getAttribute('aria-hidden')).toBe('true')
		expect(host?.children.filter((child) => child.tagName === 'canvas').length).toBeGreaterThan(0)
		screen.control.dispose()
		expect(screen.pane.children.map((child) => child.tagName)).toEqual(['header'])
		expect(vi.getTimerCount()).toBe(0)
	})

	it('draws at most 30 pictures a second', async () => {
		const screen = watched()
		await screen.set()
		const drawn = await screen.during(3000)
		expect(drawn).toBeGreaterThan(30)
		expect(drawn).toBeLessThanOrEqual(90)
		screen.control.dispose()
	})

	it.each([
		['the window is hidden', () => pageHidden(true), () => pageHidden(false)],
		[
			'the window is not in front',
			() => rootChanged('data-window-inactive', ''),
			() => rootChanged('data-window-inactive', undefined),
		],
		[
			'the device asks for less motion',
			() => reduced().change(true),
			() => reduced().change(false),
		],
		[
			'the app asks for less motion',
			() => rootChanged('data-motion', 'reduce'),
			() => rootChanged('data-motion', undefined),
		],
	])('stands still and wakes nothing while %s', async (_, stop, start) => {
		const screen = watched()
		await screen.set()
		stop()
		expect(await screen.during(2000)).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
		start()
		expect(await screen.during(1000)).toBeGreaterThan(10)
		screen.control.dispose()
	})

	it('draws one still picture for reduced motion', async () => {
		reduced().matches = true
		const screen = watched()
		await screen.set()
		await screen.during(2000)
		expect(screen.pictures).toEqual([0])
		screen.control.dispose()
	})

	it('stands while settings cover it or another pane is in front', async () => {
		const screen = watched()
		await screen.set()
		await screen.set({ held: true })
		expect(await screen.during(2000)).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
		expect(screen.pane.children).toHaveLength(1)
		await screen.set({ held: false })
		expect(await screen.during(1000)).toBeGreaterThan(10)
		screen.control.dispose()
	})

	it('moves only in the pane in front of a split view', async () => {
		const left = watched()
		const right = watched()
		await left.set()
		await right.set({ held: true })
		const still = right.pictures.length
		expect(still).toBe(1)
		expect(await left.during(1000)).toBeGreaterThan(10)
		expect(right.pictures).toHaveLength(still)
		expect(right.pane.children).toHaveLength(1)
		left.control.dispose()
		right.control.dispose()
	})

	it('has no layer in a conversation, and leaves with the first screen', async () => {
		const screen = watched()
		await screen.set({ shown: false })
		expect(screen.asked).toEqual([])
		expect(screen.pane.children).toHaveLength(0)
		await screen.set()
		expect(screen.pane.children).toHaveLength(1)
		await screen.set({ shown: false })
		expect(screen.pane.children).toHaveLength(0)
		expect(await screen.during(1000)).toBe(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('leaves one the first message carried off where it was put, and stops it', async () => {
		const screen = watched()
		await screen.set()
		const host = screen.pane.children[0] as FakeElement
		const leaving = new FakeElement()
		leaving.append(host)
		await screen.set({ shown: false })
		expect(host.parentElement).toBe(leaving)
		expect(host.children.length).toBeGreaterThan(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('asks for no code and makes nothing when the background is off', async () => {
		const screen = watched()
		await screen.set({ scene: 'off' })
		expect(screen.asked).toEqual([])
		expect(screen.pane.children).toHaveLength(0)
		await screen.set()
		await screen.set({ scene: 'off' })
		expect(screen.pane.children).toHaveLength(0)
		expect(vi.getTimerCount()).toBe(0)
		screen.control.dispose()
	})

	it('has no drawing where the system forces its own colours', async () => {
		forced().matches = true
		const screen = watched()
		await screen.set()
		expect(screen.asked).toEqual([])
		expect(screen.pane.children).toHaveLength(0)
		forced().change(false)
		await screen.set()
		expect(screen.pane.children).toHaveLength(1)
		forced().change(true)
		expect(screen.pane.children).toHaveLength(0)
		screen.control.dispose()
	})

	it('puts up only the scene chosen last when the choice changes before the code is there', async () => {
		const screen = watched()
		screen.control.set({ scene: 'snow', shown: true, held: false })
		await screen.set({ scene: 'moon' })
		expect(screen.asked).toEqual(['moon'])
		expect(screen.pane.children).toHaveLength(1)
		screen.control.dispose()
	})
})

describe('the scenes', () => {
	const names = Object.keys(SCENES) as SceneName[]

	it('are the choices of the setting, without Off', () => {
		const control = catalogueEntry('home-scene')?.control
		const offered = control?.kind === 'select' ? control.options.map((option) => option.value) : []
		expect(offered).toEqual([...names, 'off'])
	})

	it.each(names)('%s draws at every size a pane takes', async (name) => {
		for (const [width, height] of [
			[320, 324],
			[480, 764],
			[1000, 864],
			[2272, 1564],
		] as const) {
			const pane = firstScreen(width, height)
			const host = new FakeElement()
			host.clientWidth = width
			host.clientHeight = height
			const mount = await loadScene(name)
			const mounted = mount(pane as unknown as HTMLElement, host as unknown as HTMLElement, false)
			await vi.advanceTimersByTimeAsync(20_000)
			expect(host.children.length).toBeGreaterThan(0)
			mounted.release()
			expect(vi.getTimerCount()).toBe(0)
		}
	})
})
