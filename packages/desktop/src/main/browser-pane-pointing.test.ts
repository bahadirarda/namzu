import type { BrowserWindow, Input, Session, WebContentsView } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserPaneState } from '../shared/browser-pane.js'
import { isPageContext } from '../shared/page-context.js'
import { type BrowserPaneDeps, BrowserPaneHost } from './browser-pane.js'
import type { ImageMaker } from './page-read.js'

/** Picking and drawing on a page of the pane, from the person's click to what is sent. */

type Listener = (...args: never[]) => void

const MAC = process.platform === 'darwin'

const picture = (width: number, height: number) => ({
	isEmpty: () => width === 0,
	getSize: () => ({ width, height }),
	toPNG: () => Buffer.from(`${width}x${height}`),
	toBitmap: () => Buffer.alloc(width * height * 4),
	resize: (size: { width: number; height: number }) => picture(size.width, size.height),
})
const images = {
	createFromBuffer: (bytes: Buffer) => {
		const [width = 0, height = 0] = bytes.toString().split('x').map(Number)
		return picture(width, height)
	},
	createFromBitmap: (_pixels: Buffer, size: { width: number; height: number }) =>
		picture(size.width, size.height),
} as unknown as ImageMaker

const found = {
	label: 'button#save',
	selector: 'button#save',
	text: 'Save',
	attributes: {},
	styles: {},
	box: { x: 10, y: 10, width: 40, height: 20 },
}

/** A promise a test settles when it wants the page to answer. */
function held<T>() {
	let resolve = (_value: T) => {}
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

const owners: BrowserPaneHost[] = []
afterEach(() => {
	for (const host of owners.splice(0)) host.dispose()
})

function setup() {
	const sent: BrowserPaneState[] = []
	const children: unknown[] = []
	const appFocus = vi.fn()
	const pages: ReturnType<typeof makePage>[] = []
	let next = 1

	function makePage(partition: string) {
		const listeners = new Map<string, Listener[]>()
		let url = ''
		let bounds = { x: 0, y: 0, width: 0, height: 0 }
		const state = {
			/** What the next picture of this page is; a test holds it back to act in between. */
			capture: () => Promise.resolve(picture(200, 100)) as Promise<ReturnType<typeof picture>>,
			captured: 0,
		}
		const sendInputEvent = vi.fn()
		const contents = {
			id: next++,
			partition,
			session: { spellCheckerEnabled: true },
			getURL: () => url,
			getTitle: () => '',
			isAudioMuted: () => false,
			setAudioMuted: () => {},
			focus: () => {},
			isDestroyed: () => false,
			isLoadingMainFrame: () => false,
			getZoomFactor: () => 1,
			setBackgroundThrottling: () => {},
			setWindowOpenHandler: () => {},
			on: (event: string, listener: Listener) => {
				listeners.set(event, [...(listeners.get(event) ?? []), listener])
			},
			once: () => {},
			loadURL: (address: string) => {
				url = address
				return Promise.resolve()
			},
			close: () => {},
			sendInputEvent,
			navigationHistory: { canGoBack: () => false, canGoForward: () => false },
			mainFrame: {},
			capturePage: () => {
				state.captured++
				return state.capture()
			},
			executeJavaScript: () => Promise.resolve(undefined),
			executeJavaScriptInIsolatedWorld: (_world: number, [script]: [{ code: string }]) => {
				// The three questions the pane asks of a page.
				if (script.code.includes('const secrets = walk'))
					return Promise.resolve({ secrets: [], frames: [] })
				if (script.code.includes('const attributes = {}')) return Promise.resolve(found)
				return Promise.resolve({ ...found.box, label: found.label })
			},
		}
		const view = {
			webContents: contents,
			setBounds: (value: typeof bounds) => {
				bounds = value
			},
			getBounds: () => bounds,
			setVisible: () => {},
		}
		const page = {
			view,
			state,
			sendInputEvent,
			does: (event: string, ...args: unknown[]) => {
				for (const listener of listeners.get(event) ?? []) listener(...(args as never[]))
			},
		}
		return page
	}

	/** The clear view over the page, and what it can say. */
	const said = new Map<string, Listener>()
	const keys: Listener[] = []
	const overlayContents = {
		setWindowOpenHandler: () => {},
		on: (event: string, listener: Listener) => {
			if (event === 'before-input-event') keys.push(listener)
		},
		ipc: { on: (channel: string, listener: Listener) => said.set(channel, listener) },
		loadURL: () => Promise.resolve(),
		focus: vi.fn(),
		send: vi.fn(),
		isDestroyed: () => false,
		close: () => {},
	}
	const overlay = {
		webContents: overlayContents,
		setBackgroundColor: () => {},
		setBounds: () => {},
		getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
	}
	const pointerView = {
		webContents: {
			setWindowOpenHandler: () => {},
			on: () => {},
			loadURL: () => Promise.resolve(),
			executeJavaScript: () => Promise.resolve(),
			isDestroyed: () => false,
			close: () => {},
		},
		setBackgroundColor: () => {},
		setBounds: () => {},
		getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
	}
	const host = new BrowserPaneHost({
		window: {
			webContents: { focus: appFocus, executeJavaScript: () => Promise.resolve() },
			isDestroyed: () => false,
			isVisible: () => true,
			isMinimized: () => false,
			getContentSize: () => [1000, 700],
			contentView: {
				addChildView: (view: unknown) => {
					if (!children.includes(view)) children.push(view)
				},
				removeChildView: (view: unknown) => {
					const at = children.indexOf(view)
					if (at >= 0) children.splice(at, 1)
				},
			},
		} as unknown as BrowserWindow,
		createView: (partition) => {
			const page = makePage(partition)
			pages.push(page)
			return page.view as unknown as WebContentsView
		},
		sessionOf: () =>
			({
				setPermissionRequestHandler: () => {},
				setPermissionCheckHandler: () => {},
				setDevicePermissionHandler: () => {},
				on: () => {},
				webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => undefined },
			}) as unknown as Session,
		workFolder: () => undefined,
		caseless: false,
		send: (state) => sent.push(state),
		cookieScope: () => 'quit',
		pointing: {
			overlay: () => overlay as unknown as WebContentsView,
			pointer: () => pointerView as unknown as WebContentsView,
			images,
		} satisfies NonNullable<BrowserPaneDeps['pointing']>,
	})
	owners.push(host)
	const bounds = { x: 0, y: 40, width: 400, height: 300 }
	const openPage = (sessionId: string, address: string) => {
		const state = host.handle(sessionId, { kind: 'new', address })
		host.handle(sessionId, { kind: 'place', bounds })
		return state.active as string
	}
	/** What the clear view tells the pane, as its own message or another's. */
	const says = (channel: string, args: unknown[], sender: unknown = overlayContents) =>
		said.get(channel)?.({ sender } as never, ...(args as never[]))
	const click = (more = false) => says('page-pick-choose', [20, 20, more])
	/** Everything that can finish without the test letting it has finished. */
	const settled = () => new Promise<void>((resolve) => setImmediate(resolve))
	const pictures = () => sent.filter((state) => state.image)
	const drawings = () => sent.filter((state) => state.drawOn)
	const picking = (sessionId: string) => host.handle(sessionId, { kind: 'state' }).picking === true
	const press = (on: 'page' | 'overlay', key: Partial<Input>) => {
		const event = { preventDefault: vi.fn() }
		const input = {
			type: 'keyDown',
			key: '',
			code: '',
			control: false,
			meta: false,
			shift: false,
			alt: false,
			isAutoRepeat: false,
			isComposing: false,
			modifiers: [],
			...key,
		} as Input
		if (on === 'page') pages[0]?.does('before-input-event', event, input)
		else for (const listener of keys) listener(event as never, input as never)
		return event
	}
	const chord = (code: 'KeyS' | 'KeyX', more: Partial<Input> = {}): Partial<Input> => ({
		code,
		key: code.slice(3),
		shift: true,
		meta: MAC,
		control: !MAC,
		...more,
	})
	return {
		host,
		pages,
		sent,
		children,
		overlay,
		overlayContents,
		pointerView,
		appFocus,
		openPage,
		says,
		click,
		settled,
		pictures,
		drawings,
		picking,
		press,
		chord,
	}
}

describe('picking an element of the page', () => {
	it('sends the picture and its words to the conversation the page belongs to, once', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'pick', on: true })
		expect(pane.picking('a')).toBe(true)
		expect(pane.children).toContain(pane.overlay)
		pane.click()
		await pane.settled()
		expect(pane.pictures()).toHaveLength(1)
		const [{ sessionId, image }] = pane.pictures() as [BrowserPaneState]
		expect(sessionId).toBe('a')
		expect(image?.name).toBe('page-element.png')
		expect(isPageContext(image?.context)).toBe(true)
		expect(image?.context).toContain('button#save')
		// The mode is over, the view gone and the keyboard back in the app.
		expect(pane.picking('a')).toBe(false)
		expect(pane.children).not.toContain(pane.overlay)
		expect(pane.appFocus).toHaveBeenCalled()
		// The picture is not part of what the pane holds from then on.
		expect(pane.host.handle('a', { kind: 'state' })).not.toHaveProperty('image')
	})

	it('goes on picking while Shift is held', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'pick', on: true })
		pane.click(true)
		await pane.settled()
		expect(pane.picking('a')).toBe(true)
		pane.click()
		await pane.settled()
		expect(pane.pictures()).toHaveLength(2)
		expect(pane.picking('a')).toBe(false)
	})

	it('looks again under a resting pointer, and no more once the picking is over', async () => {
		vi.useFakeTimers()
		try {
			const pane = setup()
			pane.openPage('a', 'https://a.test/')
			pane.host.handle('a', { kind: 'pick', on: true })
			const drawn = () => pane.overlayContents.send.mock.calls.filter((call) => call[1])
			// Past the looks the pane asks for as it places the page.
			await vi.advanceTimersByTimeAsync(300)
			pane.says('page-pick-point', [20, 20])
			await vi.advanceTimersByTimeAsync(0)
			expect(drawn()).toHaveLength(1)
			// A page that moved by itself is looked at again, and so is one just scrolled.
			await vi.advanceTimersByTimeAsync(300)
			expect(drawn()).toHaveLength(2)
			pane.says('page-pick-scroll', [20, 20, 0, 10])
			await vi.advanceTimersByTimeAsync(40)
			expect(drawn()).toHaveLength(3)
			pane.host.handle('a', { kind: 'pick', on: false })
			await vi.advanceTimersByTimeAsync(1_000)
			expect(drawn()).toHaveLength(3)
			expect(pane.overlayContents.send).toHaveBeenLastCalledWith('page-pick-box', undefined)
		} finally {
			vi.useRealTimers()
		}
	})

	it('takes one click at a time, and holds the page still while it reads it', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		const slow = held<ReturnType<typeof picture>>()
		const page = pane.pages[0]!
		page.state.capture = () => slow.promise
		pane.host.handle('a', { kind: 'pick', on: true })
		pane.says('page-pick-scroll', [5, 5, 0, 10])
		expect(page.sendInputEvent).toHaveBeenCalledTimes(1)
		expect(page.sendInputEvent.mock.calls[0]?.[0]).toMatchObject({
			type: 'mouseWheel',
			deltaY: -10,
		})
		pane.click(true)
		pane.click(true)
		await pane.settled()
		pane.says('page-pick-scroll', [5, 5, 0, 10])
		expect(page.sendInputEvent).toHaveBeenCalledTimes(1)
		slow.resolve(picture(200, 100))
		await pane.settled()
		expect(pane.pictures()).toHaveLength(1)
	})

	it.each([
		[
			'another tab comes up',
			(pane: ReturnType<typeof setup>) => pane.openPage('a', 'https://b.test/'),
		],
		[
			'another conversation comes up',
			(pane: ReturnType<typeof setup>) => pane.openPage('b', 'https://b.test/'),
		],
		[
			'the person stops it',
			(pane: ReturnType<typeof setup>) => pane.host.handle('a', { kind: 'pick', on: false }),
		],
		[
			'the page goes to another document',
			(pane: ReturnType<typeof setup>) => pane.pages[0]?.does('did-navigate', {}, '', 200),
		],
	])('sends nothing from a page read while %s', async (_name, interrupt) => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		const slow = held<ReturnType<typeof picture>>()
		pane.pages[0]!.state.capture = () => slow.promise
		pane.host.handle('a', { kind: 'pick', on: true })
		pane.click()
		await pane.settled()
		expect(pane.pages[0]!.state.captured).toBe(1)
		interrupt(pane)
		slow.resolve(picture(200, 100))
		await pane.settled()
		expect(pane.pictures()).toEqual([])
		expect(pane.picking('a')).toBe(false)
	})

	it('hears only its own clear view', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'pick', on: true })
		pane.says('page-pick-choose', [20, 20, false], {})
		pane.says('page-pick-cancel', [], {})
		pane.says('page-pick-choose', ['20', 20, false])
		await pane.settled()
		expect(pane.pictures()).toEqual([])
		expect(pane.picking('a')).toBe(true)
		pane.says('page-pick-cancel', [])
		expect(pane.picking('a')).toBe(false)
	})

	it('ends when Namzu acts on the page, so its click is not taken as the person’s', () => {
		const pane = setup()
		const tabId = pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'pick', on: true })
		pane.host.expectInput('a', tabId, 'mouseDown')()
		expect(pane.picking('a')).toBe(false)
		expect(pane.children).not.toContain(pane.overlay)

		pane.host.handle('a', { kind: 'pick', on: true })
		const shown = pane.host.agentPoint('a', tabId, { kind: 'press', x: 1, y: 1 })
		expect(shown).toBeDefined()
		expect(pane.picking('a')).toBe(false)
		expect(pane.children).toContain(pane.pointerView)
		// Picking again takes the arrow off the page.
		pane.host.handle('a', { kind: 'pick', on: true })
		expect(pane.children).not.toContain(pane.pointerView)
	})

	it('shows no arrow for a tab nobody sees, and takes it away with the page', () => {
		const pane = setup()
		const first = pane.openPage('a', 'https://a.test/')
		pane.openPage('a', 'https://b.test/')
		expect(pane.host.agentPoint('a', first, { kind: 'press', x: 1, y: 1 })).toBeUndefined()
		const second = pane.host.handle('a', { kind: 'state' }).active as string
		pane.host.agentPoint('a', second, { kind: 'press', x: 1, y: 1 })
		expect(pane.children).toContain(pane.pointerView)
		pane.host.handle('a', { kind: 'place', bounds: null })
		expect(pane.children).not.toContain(pane.pointerView)
	})
})

describe('a picture of the page to draw on', () => {
	it('goes to the window of the conversation it was asked in', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'page-picture' })
		await pane.settled()
		expect(pane.drawings().map((state) => [state.sessionId, state.drawOn?.name])).toEqual([
			['a', 'page-screenshot.png'],
		])
		expect(pane.host.handle('a', { kind: 'state' })).not.toHaveProperty('drawOn')
	})

	it('is dropped when another tab is up by the time it is taken', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		const slow = held<ReturnType<typeof picture>>()
		pane.pages[0]!.state.capture = () => slow.promise
		pane.host.handle('a', { kind: 'page-picture' })
		await pane.settled()
		pane.openPage('a', 'https://b.test/')
		slow.resolve(picture(200, 100))
		await pane.settled()
		expect(pane.drawings()).toEqual([])
	})

	it('is not taken of a page that is off the screen', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.host.handle('a', { kind: 'place', bounds: null })
		pane.host.handle('a', { kind: 'page-picture' })
		await pane.settled()
		expect(pane.pages[0]!.state.captured).toBe(0)
		expect(pane.drawings()).toEqual([])
	})

	it('says so when the page gives no picture', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.pages[0]!.state.capture = () => Promise.resolve(picture(0, 0))
		pane.host.handle('a', { kind: 'page-picture' })
		await pane.settled()
		expect(pane.drawings()).toEqual([])
		expect(pane.sent.at(-1)?.notice).toBe('Couldn’t take a picture of the page. Try again.')
	})
})

describe('the keys that point at the page', () => {
	it('picks and stops from the page or the view over it, once for a held key', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		expect(pane.press('page', pane.chord('KeyS')).preventDefault).toHaveBeenCalled()
		expect(pane.picking('a')).toBe(true)
		pane.press('overlay', pane.chord('KeyS', { isAutoRepeat: true }))
		expect(pane.picking('a')).toBe(true)
		pane.press('overlay', pane.chord('KeyS'))
		expect(pane.picking('a')).toBe(false)
		pane.press('page', pane.chord('KeyS'))
		pane.press('overlay', { key: 'Escape', code: 'Escape' })
		expect(pane.picking('a')).toBe(false)
	})

	it('takes the picture to draw on, and ends the picking first', async () => {
		const pane = setup()
		pane.openPage('a', 'https://a.test/')
		pane.press('page', pane.chord('KeyS'))
		pane.press('overlay', pane.chord('KeyX'))
		await pane.settled()
		expect(pane.picking('a')).toBe(false)
		expect(pane.drawings()).toHaveLength(1)
	})
})
