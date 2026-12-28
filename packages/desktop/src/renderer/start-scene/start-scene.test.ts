import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogueEntry } from '../../shared/settings-catalogue.js'
import { takeScene } from '../home-screen.js'
import type { StartSceneState } from './control.js'
import { createStartScene } from './control.js'
import { SCENES, type SceneName, loadScene } from './load.js'
import { measure } from './measure.js'
import type { Draw, Place, Scene } from './pen.js'
import { readSpan, readWords } from './words.js'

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
	offsetLeft = 0
	offsetTop = 0
	offsetWidth = 0
	offsetHeight = 0
	rect = { left: 0, top: 0, width: 0, height: 0 }
	listeners = new Map<string, () => void>()
	get classList() {
		return { contains: (name: string) => this.className.split(' ').includes(name) }
	}
	addEventListener(type: string, listener: () => void) {
		this.listeners.set(type, listener)
	}
	closest() {
		return this.parentElement
	}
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
		if (noSurface && this.tagName === 'canvas' && this.width > 1) return null
		this.pen ??= new Proxy(
			{
				// A scene that moves a whole layer reaches its canvas through the pen.
				canvas: this,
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
let observers: ((name: string) => void)[]
let resizers: { notify: () => void; targets: Set<unknown> }[]
let theme: string
let noSurface: boolean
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
	for (const notify of observers) notify(name)
}

/** The pane takes another size, and whoever watches it hears of it. */
function resize(node: FakeElement, width: number, height = node.clientHeight) {
	node.clientWidth = width
	node.clientHeight = height
	for (const one of resizers) if (one.targets.has(node)) one.notify()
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
	resizers = []
	theme = 'dark'
	noSurface = false
	root = new FakeElement('html')
	page = Object.assign(new EventTarget(), { hidden: false })
	vi.useFakeTimers()
	vi.stubGlobal(
		'document',
		Object.assign(page, {
			documentElement: root,
			createElement: (tag: string) => new FakeElement(tag),
			createDocumentFragment: () => new FakeElement('fragment'),
			createRange: () => {
				let node: FakeElement | undefined
				return {
					selectNodeContents: (picked: FakeElement) => {
						node = picked
					},
					getBoundingClientRect: () => node?.rect,
				}
			},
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
	vi.stubGlobal('getComputedStyle', (node: FakeElement) => ({
		color: `${theme} ${node.style.color}`,
		opacity: node.style.opacity || '0.4',
	}))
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
			private one: { notify: () => void; targets: Set<unknown> }
			constructor(notify: () => void) {
				this.one = { notify, targets: new Set() }
				resizers.push(this.one)
			}
			observe(target: unknown) {
				this.one.targets.add(target)
			}
			disconnect() {
				this.one.targets.clear()
			}
		},
	)
	vi.stubGlobal(
		'MutationObserver',
		class {
			constructor(private notify: (changes: unknown[]) => void) {}
			observe(target: unknown) {
				if (target === root) observers.push((attributeName) => this.notify([{ attributeName }]))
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
	const composed: Place[] = []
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
				composed.push(place)
				const draw = scene.create(place)
				return (t) => {
					pictures.push(t)
					draw?.(t)
				}
			},
		}
		return (into: HTMLElement, host: HTMLElement, state: { held: boolean; covered: boolean }) =>
			mountStartScene(into, host, counted, state)
	}
	const control = createStartScene(pane as unknown as HTMLElement, load)
	return {
		pane,
		pictures,
		composed,
		asked,
		host: () => pane.children[0] as FakeElement,
		control,
		/** Set the pane's state and let the code arrive and the first picture be drawn. */
		async set(state: Partial<StartSceneState> = {}) {
			control.set({ scene: 'observatory', shown: true, held: false, covered: false, ...state })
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
		screen.control.set({ scene: 'snow', shown: true, held: false, covered: false })
		await screen.set({ scene: 'moon' })
		expect(screen.asked).toEqual(['moon'])
		expect(screen.pane.children).toHaveLength(1)
		screen.control.dispose()
	})
})

describe('the drawing while the screen changes', () => {
	it('puts up one layer when a scene is chosen again before its code is there', async () => {
		const pane = firstScreen()
		const arrive: (() => void)[] = []
		let mounts = 0
		const control = createStartScene(pane as unknown as HTMLElement, (name) => {
			return new Promise((done) => {
				arrive.push(() => {
					void loadScene(name).then((mount) =>
						done((...args) => {
							mounts++
							return mount(...args)
						}),
					)
				})
			})
		})
		const choose = async (scene: 'snow' | 'off') => {
			control.set({ scene, shown: true, held: false, covered: false })
			await vi.advanceTimersByTimeAsync(20)
		}
		await choose('snow')
		await choose('off')
		await choose('snow')
		for (const one of arrive) one()
		await vi.dynamicImportSettled()
		await vi.advanceTimersByTimeAsync(20)
		expect(arrive).toHaveLength(2)
		expect(mounts).toBe(1)
		expect(pane.children).toHaveLength(1)
		control.dispose()
		expect(pane.children).toHaveLength(0)
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		['settings or a side pane cover it', { covered: true }, { covered: false }],
		['the window is hidden', undefined, undefined],
	])('composes nothing while %s, and once when it is seen again', async (_, hide, show) => {
		const screen = watched()
		await screen.set()
		if (hide) await screen.set(hide)
		else pageHidden(true)
		resize(screen.host(), 700)
		theme = 'light'
		rootChanged('class', '')
		await vi.advanceTimersByTimeAsync(2000)
		expect(screen.composed).toHaveLength(1)
		expect(vi.getTimerCount()).toBe(0)
		if (show) await screen.set(show)
		else pageHidden(false)
		expect(screen.composed).toHaveLength(2)
		expect(screen.composed[1]?.W).toBe(700)
		screen.control.dispose()
	})

	it('composes anew for a theme that changes while the window is not in front', async () => {
		const screen = watched()
		await screen.set()
		rootChanged('data-window-inactive', '')
		expect(screen.composed).toHaveLength(1)
		theme = 'light'
		rootChanged('class', '')
		expect(screen.composed).toHaveLength(2)
		expect(screen.composed[1]?.paper).toContain('light')
		expect(await screen.during(2000)).toBe(0)
		screen.control.dispose()
	})

	it('stretches the standing picture to a new size and draws again while the drag goes on', async () => {
		const screen = watched()
		await screen.set()
		const host = screen.host()
		const widest = () =>
			Math.max(
				...host.children.map(
					(canvas) =>
						Number.parseFloat(canvas.style.left ?? '0') +
						Number.parseFloat(canvas.style.width ?? '0'),
				),
			)
		for (const canvas of host.children) {
			const [, left, width] =
				/left:([\d.]+)px;.*?width:([\d.]+)px/.exec(String(canvas.style.cssText)) ?? []
			canvas.style.left = `${left}px`
			canvas.style.width = `${width}px`
		}
		resize(host, 1300)
		expect(widest()).toBe(1300)
		expect(screen.composed).toHaveLength(1)
		// A step every 50 ms, which would put off a picture that waits for the size to rest.
		for (let width = 1300; width < 1500; width += 20) {
			await vi.advanceTimersByTimeAsync(50)
			resize(host, width)
		}
		expect(screen.composed.length).toBeGreaterThan(2)
		await vi.advanceTimersByTimeAsync(150)
		expect(screen.composed.at(-1)?.W).toBe(1480)
		screen.control.dispose()
	})

	it('does not put off a new size when the words move with it', async () => {
		const screen = watched()
		await screen.set()
		resize(screen.host(), 800)
		const heading = screen.pane.parts['[data-composer-heading]'] as FakeElement
		heading.rect = { ...heading.rect, top: heading.rect.top + 20 }
		for (const one of resizers) if (!one.targets.has(screen.host())) one.notify()
		await vi.advanceTimersByTimeAsync(150)
		expect(screen.composed).toHaveLength(2)
		screen.control.dispose()
	})

	it('keeps its moment when less motion is asked for while it moves', async () => {
		const screen = watched()
		await screen.set({ scene: 'exposure' })
		await screen.during(5000)
		const before = screen.pictures.length
		reduced().change(true)
		await screen.during(2000)
		expect(screen.pictures).toHaveLength(before)
		const stopped = screen.pictures.at(-1) ?? 0
		reduced().change(false)
		await screen.during(100)
		expect(screen.pictures[before]).toBeGreaterThan(stopped)
		expect(screen.pictures[before]).toBeLessThan(stopped + 0.2)
		screen.control.dispose()
	})

	it('leaves the screen empty, and nothing behind, when no surface can be had', async () => {
		noSurface = true
		const screen = watched()
		await screen.set({ scene: 'frost' })
		expect(screen.host().children.filter((child) => child.tagName === 'canvas')).toHaveLength(0)
		screen.control.dispose()
		expect(screen.pane.children).toHaveLength(0)
		expect(resizers.every((one) => one.targets.size === 0)).toBe(true)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('fades from where it had arrived when the first message takes it', async () => {
		const screen = watched()
		await screen.set()
		const host = screen.host()
		const home = new FakeElement()
		screen.pane.append(home)
		home.closest = () => screen.pane
		screen.pane.parts[':scope > .start-scene'] = host
		const surface = new FakeElement()
		takeScene(home as unknown as HTMLElement, surface as unknown as HTMLElement)
		expect(host.parentElement).toBe(surface)
		expect(host.style.opacity).toBe('0.4')
		expect(host.dataset.leaving).toBe('')
		screen.control.dispose()
		expect(host.parentElement).toBe(surface)
	})
})

describe('what a scene is composed round', () => {
	const words = (look: 'glass' | 'ink') => {
		const pane = firstScreen()
		return readWords(
			pane as unknown as HTMLElement,
			new FakeElement() as unknown as HTMLElement,
			look,
		)
	}

	it('keeps an ink scene a little further off than the bare rectangles', () => {
		const glass = words('glass').find((word) => word.kind === 'heading')
		const ink = words('ink').find((word) => word.kind === 'heading')
		expect(ink).toEqual({
			kind: 'heading',
			x: (glass?.x ?? 0) - 14,
			y: (glass?.y ?? 0) - 14,
			w: (glass?.w ?? 0) + 28,
			h: (glass?.h ?? 0) + 28,
		})
	})

	it('composes a glass scene once across two panes side by side', () => {
		const content = new FakeElement()
		const panes = [0, 578].map((left) => {
			const cell = new FakeElement()
			cell.className = 'workspace-canvas-pane'
			Object.assign(cell, { offsetLeft: left, offsetWidth: 574, offsetHeight: 900 })
			content.append(cell)
			const pane = new FakeElement('main')
			cell.append(pane)
			return pane as unknown as HTMLElement
		})
		const [left, right] = panes.map((pane) => readSpan(pane))
		expect(left).toEqual({ width: 1152, origin: 0 })
		expect(right).toEqual({ width: 1152, origin: 578 })
		const column = [{ kind: 'dock' as const, x: 30, y: 350, w: 500, h: 150 }]
		const second = measure({ look: 'glass' }, 574, 864, column, right)
		expect([second.W, second.origin, second.viewWidth]).toEqual([1152, 578, 574])
		expect(second.safe.left).toBeGreaterThan(578)
		const ink = measure({ look: 'ink' }, 574, 864, column, right)
		expect([ink.W, ink.origin]).toEqual([574, 0])
	})

	it('composes a pane that stands alone by itself', () => {
		expect(readSpan(firstScreen() as unknown as HTMLElement)).toBeUndefined()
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
			const mounted = mount(pane as unknown as HTMLElement, host as unknown as HTMLElement, {
				held: false,
				covered: false,
			})
			await vi.advanceTimersByTimeAsync(20_000)
			expect(host.children.length).toBeGreaterThan(0)
			mounted.release()
			expect(vi.getTimerCount()).toBe(0)
		}
	})
})
