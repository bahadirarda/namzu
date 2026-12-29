import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, Input, Session, WebContentsView } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { BrowserCookieScope } from '../shared/settings-protocol.js'
import { browserTabsKey } from '../shared/state-registry.js'
import {
	type BrowserPaneDeps,
	BrowserPaneHost,
	pageUserAgent,
	pageViewPreferences,
	partitionOf,
} from './browser-pane.js'

type Before = (
	details: { url: string; webContentsId?: number },
	callback: (response: { cancel: boolean }) => void,
) => void

/** A page whose only job is to be a view with an id and a partition. */
type OpenHandler = (details: { url: string }) => {
	action: string
	createWindow?: (options: object) => unknown
}
const openHandlers = new Map<number, OpenHandler>()
const destroyedListeners = new Map<number, (() => void)[]>()
/** Pages that say they have unsaved changes. */
const stayingPages = new Set<number>()

type BeforeInput = (event: { preventDefault(): void }, input: Input) => void

/** What each fake page listens for, by view id, so a test can say what the page did. */
const pageListeners = new Map<number, Map<string, ((...args: never[]) => void)[]>>()
function pageDoes(id: number, event: string, ...args: unknown[]): void {
	for (const listener of pageListeners.get(id)?.get(event) ?? []) listener(...(args as never[]))
}

function fakeView(
	id: number,
	partition: string,
	onInput?: (listener: BeforeInput) => void,
): WebContentsView {
	const listeners = new Map<string, ((...args: never[]) => void)[]>()
	pageListeners.set(id, listeners)
	let url = ''
	const contents = {
		id,
		partition,
		session: { spellCheckerEnabled: true },
		getURL: () => url,
		getTitle: () => '',
		isAudioMuted: () => false,
		setAudioMuted: vi.fn(),
		reload: vi.fn(),
		reloadIgnoringCache: vi.fn(),
		stopFindInPage: vi.fn(),
		stop: vi.fn(),
		print: vi.fn(),
		focus: vi.fn(),
		downloadURL: vi.fn(),
		on: (event: string, listener: (...args: never[]) => void) => {
			listeners.set(event, [...(listeners.get(event) ?? []), listener])
			if (event === 'before-input-event') onInput?.(listener as unknown as BeforeInput)
		},
		setWindowOpenHandler: (handler: OpenHandler) => openHandlers.set(id, handler),
		once: (event: string, listener: () => void) => {
			if (event === 'destroyed')
				destroyedListeners.set(id, [...(destroyedListeners.get(id) ?? []), listener])
		},
		isDestroyed: () => false,
		setBackgroundThrottling: () => undefined,
		loadURL: vi.fn((address: string) => {
			url = address
			return Promise.resolve()
		}),
		// Asked first, a page closes unless it says it stays, as the engine does it.
		close: vi.fn((options?: { waitForBeforeUnload?: boolean }) => {
			if (!options?.waitForBeforeUnload) return
			if (stayingPages.has(id)) {
				let left = false
				pageDoes(id, 'will-prevent-unload', {
					preventDefault: () => {
						left = true
					},
				})
				if (!left) return
			}
			for (const listener of destroyedListeners.get(id)?.splice(0) ?? []) listener()
		}),
		navigationHistory: { canGoBack: () => false, canGoForward: () => false },
	}
	return {
		webContents: contents,
		setBounds: () => undefined,
		setVisible: () => undefined,
	} as unknown as WebContentsView
}

function setup(
	workFolders: Record<string, string>,
	tabState?: BrowserPaneDeps['tabState'],
	askToLeave?: BrowserPaneDeps['askToLeave'],
	deps?: Partial<BrowserPaneDeps>,
) {
	let scope: BrowserCookieScope = 'quit'
	let next = 1
	const requests = new Map<string, Before>()
	const views: WebContentsView[] = []
	const downloads = new Map<string, (event: unknown, item: unknown, contents: unknown) => void>()
	const permissions = new Map<
		string,
		(
			contents: unknown,
			permission: string,
			answer: (yes: boolean) => void,
			details: unknown,
		) => void
	>()
	const keyListeners: BeforeInput[] = []
	const forward = vi.fn().mockResolvedValue(undefined)
	const host = new BrowserPaneHost({
		window: {
			webContents: { focus: () => undefined, executeJavaScript: forward },
			isDestroyed: () => false,
			contentView: { addChildView: () => undefined, removeChildView: () => undefined },
		} as unknown as BrowserWindow,
		createView: (partition) => {
			const view = fakeView(next++, partition, (listener) => keyListeners.push(listener))
			views.push(view)
			return view
		},
		sessionOf: (partition) =>
			({
				setPermissionRequestHandler: (handler: never) => permissions.set(partition, handler),
				setProxy: () => undefined,
				setPermissionCheckHandler: () => undefined,
				setDevicePermissionHandler: () => undefined,
				on: (_event: string, handler: never) => downloads.set(partition, handler),
				webRequest: {
					onBeforeRequest: (handler: Before) => requests.set(partition, handler),
					onHeadersReceived: () => undefined,
				},
			}) as unknown as Session,
		workFolder: (sessionId) => workFolders[sessionId],
		caseless: false,
		send: () => undefined,
		cookieScope: () => scope,
		tabState,
		askToLeave,
		...deps,
	})
	return {
		host,
		downloads,
		permissions,
		keyListeners,
		forward,
		requests,
		views,
		scope: (value: BrowserCookieScope) => {
			scope = value
		},
		partitions: () =>
			views.map((view) => (view.webContents as unknown as { partition: string }).partition),
	}
}

it('reports when the requested tab is gone before control can change', () => {
	const { host } = setup({})
	const state = host.handle('a', { kind: 'takeover', tabId: 'closed-tab' })
	expect(state.notice).toBe('Could not change control. The tab is no longer available.')
})

describe('restoring the person’s Browser tabs', () => {
	function savedState(saved?: unknown) {
		const entries = new Map<string, string>()
		const key = browserTabsKey('a')
		if (saved !== undefined) entries.set(key, JSON.stringify(saved))
		return {
			read: () => JSON.parse(entries.get(key) ?? 'null'),
			deps: {
				get: (key: string) => entries.get(key),
				set: (key: string, value: string) => {
					entries.set(key, value)
					return 'ok' as const
				},
				remove: (key: string) => {
					entries.delete(key)
				},
			},
		}
	}

	it('restores selection and titles without loading a page until an explicit activation', () => {
		const state = savedState({
			tabs: [
				{ title: 'First', url: 'https://example.test/first' },
				{ title: 'Local', url: 'file:///work/page.html' },
			],
			active: 1,
		})
		const { host, views } = setup({ a: '/work' }, state.deps)
		const restored = host.handle('a', { kind: 'state' })
		const [first, local] = restored.tabs
		expect(restored.active).toBe(local?.id)
		expect(restored.tabs).toMatchObject([
			{ title: 'First', address: 'https://example.test/first', dormant: true },
			{ title: 'Local', address: '/work/page.html', dormant: true },
		])
		expect(host.handle('b', { kind: 'state' }).tabs).toEqual([])
		host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 100, height: 100 } })
		for (const view of views) expect(view.webContents.loadURL).not.toHaveBeenCalled()
		if (!first || !local) throw new Error('Expected both restored tabs')
		host.handle('a', { kind: 'select', tabId: local.id })
		expect(views[1]?.webContents.loadURL).toHaveBeenCalledExactlyOnceWith('file:///work/page.html')
		expect(views[0]?.webContents.loadURL).not.toHaveBeenCalled()
		host.handle('a', { kind: 'switch', tabId: first.id })
		expect(views[0]?.webContents.loadURL).toHaveBeenCalledExactlyOnceWith(
			'https://example.test/first',
		)
		expect(state.read().active).toBe(0)
	})

	it('drops refused URLs, caps the restored tabs, and falls back if the active address is refused', () => {
		const urls = [
			'file:///outside/page.html',
			'javascript:alert(1)',
			'data:text/plain,contents',
			'ftp://example.test',
			...Array.from({ length: 8 }, (_, index) => `https://example.test/${index}`),
		]
		const state = savedState({ tabs: urls.map((url) => ({ url, title: '' })), active: 0 })
		const { host } = setup({ a: '/work' }, state.deps)
		const restored = host.handle('a', { kind: 'state' })
		expect(restored.tabs.map((tab) => tab.address)).toEqual(urls.slice(4, 8))
		expect(restored.active).toBe(restored.tabs[0]?.id)
	})

	it('reads malformed tab data as empty', () => {
		const state = savedState({ tabs: [{ url: 5, title: 'Invalid' }], active: 0 })
		expect(setup({}, state.deps).host.handle('a', { kind: 'state' }).tabs).toEqual([])
	})

	it('writes only person tabs with scrubbed addresses, even while an agent tab is selected', () => {
		const state = savedState()
		const { host, views } = setup({}, state.deps)
		const person = host.handle('a', { kind: 'new' }).tabs[0]
		const agent = host.newAgentTab('a')
		if (!person || !agent) throw new Error('Expected a person tab and an agent tab')
		Object.assign(views[0]?.webContents ?? {}, {
			getURL: () => 'https://name:password@example.test/page?token=secret#fragment',
		})
		Object.assign(agent.contents, { getURL: () => 'https://example.test/agent' })
		host.handle('a', { kind: 'select', tabId: person.id })
		host.handle('a', { kind: 'select', tabId: agent.id })
		expect(state.read()).toEqual({
			tabs: [{ url: 'https://example.test/page', title: '' }],
			active: 0,
		})
		host.handle('a', { kind: 'close', tabId: person.id })
		expect(state.read()).toBeNull()
	})
})

describe('the partition a browser tab lives in', () => {
	it('is one shared partition until the app quits, a persistent one across restarts, one per conversation otherwise', () => {
		expect(partitionOf('quit', 'a')).toBe(partitionOf('quit', 'b'))
		expect(partitionOf('quit', 'a')).not.toMatch(/^persist:/)
		expect(partitionOf('restarts', 'a')).toBe('persist:namzu-browser')
		expect(partitionOf('restarts', 'a')).toBe(partitionOf('restarts', 'b'))
		expect(partitionOf('conversation', 'a')).not.toBe(partitionOf('conversation', 'b'))
		expect(partitionOf('conversation', 'a')).not.toMatch(/^persist:/)
		expect(partitionOf('conversation', 'a')).not.toBe(partitionOf('quit', 'a'))
	})

	it('is chosen when a tab is made, so a change reaches new tabs and leaves open ones alone', () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new' })
		pane.scope('restarts')
		pane.host.handle('a', { kind: 'new' })
		pane.scope('conversation')
		pane.host.handle('a', { kind: 'new' })
		pane.host.handle('b', { kind: 'new' })
		const [first, second, third, fourth] = pane.partitions()
		expect(first).toBe(partitionOf('quit', 'a'))
		expect(second).toBe('persist:namzu-browser')
		expect(third).toBe(partitionOf('conversation', 'a'))
		expect(fourth).toBe(partitionOf('conversation', 'b'))
		expect(third).not.toBe(fourth)
	})
})

describe('the agent site rules when two windows share a partition', () => {
	it('are judged by whichever window holds the tab, through the one handler', () => {
		const handlers: Before[] = []
		const sessions = new Map<string, unknown>()
		const make = (firstId: number) => {
			let next = firstId
			return new BrowserPaneHost({
				window: {
					isDestroyed: () => false,
					contentView: { addChildView: () => undefined, removeChildView: () => undefined },
				} as unknown as BrowserWindow,
				createView: (partition) => {
					const view = fakeView(next++, partition)
					Object.assign(view.webContents, { setBackgroundThrottling: () => undefined })
					Object.assign(view, { setVisible: () => undefined, setBounds: () => undefined })
					return view
				},
				sessionOf: (partition) => {
					if (!sessions.has(partition))
						sessions.set(partition, {
							setPermissionRequestHandler: () => undefined,
							setProxy: () => undefined,
							setPermissionCheckHandler: () => undefined,
							setDevicePermissionHandler: () => undefined,
							on: () => undefined,
							webRequest: {
								onBeforeRequest: (handler: Before) => handlers.push(handler),
								onHeadersReceived: () => undefined,
							},
						})
					return sessions.get(partition) as Session
				},
				workFolder: () => '/work/a',
				caseless: false,
				send: () => undefined,
				cookieScope: () => 'restarts',
			})
		}
		const one = make(1)
		const two = make(100)
		one.openAgentTab('a', { deny: ['bad.test'] })
		two.openAgentTab('b', { deny: ['worse.test'] })
		// Electron keeps one handler per session, so only one is installed, and it asks both windows.
		expect(handlers).toHaveLength(1)
		const answer = (url: string, webContentsId: number) => {
			const callback = vi.fn()
			;(handlers[0] as Before)({ url, webContentsId, resourceType: 'mainFrame' } as never, callback)
			return callback.mock.calls[0]?.[0].cancel
		}
		expect(answer('https://bad.test/', 1)).toBe(true)
		expect(answer('https://worse.test/', 100)).toBe(true)
		expect(answer('https://worse.test/', 1)).toBe(false)
		expect(answer('https://ok.test/', 100)).toBe(false)
		two.dispose()
		expect(answer('https://worse.test/', 100)).toBe(false)
	})
})

describe('files on a partition that conversations share', () => {
	it('are judged by the work folder of the conversation whose tab asked', () => {
		const pane = setup({ a: '/work/a', b: '/work/b' })
		pane.host.handle('a', { kind: 'new' })
		pane.host.handle('b', { kind: 'new' })
		const shared = pane.requests.get(partitionOf('quit', 'a'))
		expect(shared).toBeDefined()
		const answer = (url: string, webContentsId?: number) => {
			const callback = vi.fn()
			;(shared as Before)(
				{ url, ...(webContentsId === undefined ? {} : { webContentsId }) },
				callback,
			)
			return callback.mock.calls[0]?.[0].cancel
		}
		// The first view belongs to conversation a, the second to b.
		expect(answer('file:///work/a/index.html', 1)).toBe(false)
		expect(answer('file:///work/b/index.html', 1)).toBe(true)
		expect(answer('file:///work/b/index.html', 2)).toBe(false)
		expect(answer('file:///work/a/index.html', 2)).toBe(true)
		// A request from no known tab may load no file; the web is open to all.
		expect(answer('file:///work/a/index.html')).toBe(true)
		expect(answer('https://example.com/', 1)).toBe(false)
	})
})

describe('a page that opens a window', () => {
	function opened() {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new' })
		const opener = openHandlers.get(1)
		if (!opener) throw new Error('the first tab has no open handler')
		return { pane, opener }
	}

	it('gets a tab that is the popup itself, so a sign-in page keeps its opener and its form', () => {
		const { pane, opener } = opened()
		for (const url of ['', 'about:blank', 'https://accounts.example.com/signin']) {
			const answer = opener({ url })
			expect(answer.action).toBe('allow')
			expect(answer.createWindow?.({})).toBe(pane.views[pane.views.length - 1]?.webContents)
		}
		expect(pane.views).toHaveLength(4)
	})

	it('is refused when the address is not a web address, with no tab made', () => {
		const { pane, opener } = opened()
		expect(opener({ url: 'javascript:alert(1)' }).action).toBe('deny')
		expect(opener({ url: 'file:///etc/passwd' }).action).toBe('deny')
		expect(pane.views).toHaveLength(1)
	})

	it('puts the page Electron made for the popup in the tab’s view', () => {
		const given: unknown[] = []
		const views: WebContentsView[] = []
		const pane = setup({}, undefined, undefined, {
			createView: (partition, popup) => {
				given.push(popup)
				const view = fakeView(views.length + 1, partition)
				views.push(view)
				return view
			},
		})
		pane.host.handle('a', { kind: 'new' })
		const made = {}
		openHandlers.get(1)?.({ url: 'http://localhost:3000/' }).createWindow?.({ webContents: made })
		expect(given).toEqual([undefined, made])
	})

	it('takes its tab away when the page closes its own window', () => {
		const { pane, opener } = opened()
		opener({ url: '' }).createWindow?.({})
		expect(pane.host.handle('a', { kind: 'state' }).tabs).toHaveLength(2)
		for (const listener of destroyedListeners.get(2) ?? []) listener()
		expect(pane.host.handle('a', { kind: 'state' }).tabs).toHaveLength(1)
	})
})

it('forwards only pane focus chords from the attached guest', () => {
	const pane = setup({})
	pane.host.handle('a', { kind: 'new' })
	const mac = process.platform === 'darwin'
	const send = (over: Partial<Input>) => {
		const preventDefault = vi.fn()
		const [listener] = pane.keyListeners
		expect(listener).toBeDefined()
		listener?.(
			{ preventDefault },
			{
				type: 'keyDown',
				isAutoRepeat: false,
				isComposing: false,
				key: 'J',
				code: 'KeyJ',
				shift: true,
				control: !mac,
				meta: mac,
				alt: false,
				location: 0,
				modifiers: [],
				...over,
			},
		)
		return preventDefault
	}
	expect(send({})).not.toHaveBeenCalled()
	pane.host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 300, height: 200 } })
	for (const over of [
		{ code: 'KeyB' },
		{ code: 'KeyF' },
		// Elsewhere this chord goes to the previous tab.
		...(mac ? [{ code: 'Tab' }] : []),
		{ shift: false },
		{ alt: true },
		{ modifiers: ['altGr'] },
		{ control: false, meta: false },
		{ isComposing: true },
	]) {
		expect(send(over)).not.toHaveBeenCalled()
	}
	expect(pane.forward).not.toHaveBeenCalled()
	for (const [code, action] of [
		['KeyJ', 'next-pane'],
		['KeyH', 'previous-pane'],
		['KeyM', 'focus-conversation'],
	]) {
		expect(send({ code })).toHaveBeenCalledOnce()
		expect(send({ code, type: 'keyUp' })).toHaveBeenCalledOnce()
		expect(pane.forward).toHaveBeenLastCalledWith(expect.stringContaining(action))
	}
	expect(pane.forward).toHaveBeenCalledTimes(3)
})

it('gives a page the engine’s identity without the app’s name or the shell’s', () => {
	const agent =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Some Brand/1.2.3 Chrome/152.0.1.2 Electron/44.9.1 Safari/537.36'
	const expected =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.1.2 Safari/537.36'
	expect(pageUserAgent(agent)).toBe(expected)
	expect(pageUserAgent(expected)).toBe(expected)
})

it('gives every page the engine’s PDF viewer, with the page still shut away from the app', () => {
	expect(pageViewPreferences('p')).toMatchObject({
		partition: 'p',
		plugins: true,
		sandbox: true,
		contextIsolation: true,
		nodeIntegration: false,
	})
})

it('wires the identity and the PDF viewer into the pages the app makes', () => {
	// The host takes its views from the app, which no test starts: the two lines are held by reading.
	const app = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
	expect(app).toContain('app.userAgentFallback = pageUserAgent(app.userAgentFallback)')
	expect(app).toContain('webPreferences: pageViewPreferences(partition)')
})

describe('a page that did not load or has crashed', () => {
	const bounds = { x: 0, y: 0, width: 400, height: 300 }
	function open() {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new', address: 'http://localhost:3000/' })
		pane.host.handle('a', { kind: 'place', bounds })
		const tab = () => pane.host.handle('a', { kind: 'state' }).tabs[0]
		return { pane, tab }
	}

	it('says why, and says nothing once a page loads', () => {
		const { tab } = open()
		for (const [code, name, url, kind, host] of [
			[-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/', 'no-server', 'localhost:3000'],
			[-102, 'ERR_CONNECTION_REFUSED', 'https://example.test/', 'unreachable', 'example.test'],
			[-105, 'ERR_NAME_NOT_RESOLVED', 'https://nothing.invalid/', 'not-found', 'nothing.invalid'],
			[-106, 'ERR_INTERNET_DISCONNECTED', 'https://example.test/', 'offline', 'example.test'],
			[-202, 'ERR_CERT_AUTHORITY_INVALID', 'https://example.test/', 'unreachable', 'example.test'],
		] as const) {
			pageDoes(1, 'did-fail-load', {}, code, name, url, true)
			expect(tab()?.error).toEqual({ kind, host, code: name })
			pageDoes(1, 'did-navigate', {}, url, 200)
			expect(tab()?.error).toBeUndefined()
		}
	})

	it('keeps quiet about a load that was called off, or one inside the page', () => {
		const { tab } = open()
		pageDoes(1, 'did-fail-load', {}, -3, 'ERR_ABORTED', 'http://localhost:3000/', true)
		pageDoes(1, 'did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://a.test/', false)
		expect(tab()?.error).toBeUndefined()
	})

	it('says a page crashed, and not one that ended cleanly', () => {
		const { tab } = open()
		pageDoes(1, 'render-process-gone', {}, { reason: 'clean-exit' })
		expect(tab()?.error).toBeUndefined()
		pageDoes(1, 'render-process-gone', {}, { reason: 'crashed' })
		expect(tab()?.error?.kind).toBe('crash')
	})
})

describe('a page with unsaved changes', () => {
	it('is asked before the tab moves to the space with web access, and stays if it is kept', () => {
		const folder = mkdtempSync(join(tmpdir(), 'namzu-pane-leave-'))
		writeFileSync(join(folder, 'page.html'), '<form><input></form>')
		let answer = false
		const askToLeave = vi.fn(() => answer)
		const pane = setup({ a: folder }, undefined, askToLeave)
		pane.host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 400, height: 300 } })
		pane.host.handle('a', { kind: 'open', path: join(folder, 'page.html'), byNamzu: true })
		const made = pane.views.length
		stayingPages.add(made)
		const go = () =>
			pane.host.handle('a', { kind: 'go', address: 'https://example.test/' }).tabs[0]?.address
		try {
			expect(go()).toBe(join(folder, 'page.html'))
			expect(askToLeave).toHaveBeenCalledOnce()
			expect(pane.views).toHaveLength(made)

			answer = true
			go()
			expect(askToLeave).toHaveBeenCalledTimes(2)
			expect(pane.views).toHaveLength(made + 1)
			expect(pane.views[made]?.webContents.loadURL).toHaveBeenCalledWith('https://example.test/')
		} finally {
			stayingPages.clear()
			rmSync(folder, { recursive: true, force: true })
		}
	})

	const bounds = { x: 0, y: 0, width: 400, height: 300 }
	/** Whether the page was let go, when it asked to stay. */
	function leaving(id: number): boolean {
		const event = { preventDefault: vi.fn() }
		pageDoes(id, 'will-prevent-unload', event)
		return event.preventDefault.mock.calls.length > 0
	}

	it('asks the person about the page in the pane, and keeps one nobody can see', () => {
		let answer = false
		const askToLeave = vi.fn(() => answer)
		const pane = setup({}, undefined, askToLeave)
		pane.host.handle('a', { kind: 'new' })
		expect(leaving(1)).toBe(false)
		expect(askToLeave).not.toHaveBeenCalled()
		pane.host.handle('a', { kind: 'place', bounds })
		expect(leaving(1)).toBe(false)
		answer = true
		expect(leaving(1)).toBe(true)
		expect(askToLeave).toHaveBeenCalledTimes(2)
	})

	it('never asks about a tab Namzu drives, and asks once the person has taken it', () => {
		const askToLeave = vi.fn(() => false)
		const pane = setup({}, undefined, askToLeave)
		const opened = pane.host.openAgentTab('a')
		if (!opened.ok) throw new Error('no tab')
		expect(leaving(1)).toBe(true)
		pane.host.handle('a', { kind: 'place', bounds })
		expect(leaving(1)).toBe(true)
		expect(askToLeave).not.toHaveBeenCalled()
		pane.host.setControl('a', opened.tab.id, 'person')
		expect(leaving(1)).toBe(false)
		expect(askToLeave).toHaveBeenCalledOnce()
	})
})

/** A file a page offers, as Electron hands it to the session. */
function fakeDownload(name: string) {
	const listeners = new Map<string, (event: unknown, state: string) => void>()
	let path = ''
	const item = {
		getFilename: () => name,
		getTotalBytes: () => 2048,
		getReceivedBytes: () => 1024,
		getSavePath: () => path,
		on: (event: string, listener: (event: unknown, state: string) => void) =>
			listeners.set(event, listener),
		once: (event: string, listener: (event: unknown, state: string) => void) =>
			listeners.set(event, listener),
		cancel: vi.fn(),
	}
	return {
		item,
		/** The person named the place in the dialog. */
		savedTo: (to: string) => {
			path = to
		},
		says: (event: string, state = '') => listeners.get(event)?.({}, state),
	}
}

function fakeSaving() {
	return {
		folder: () => '/home/downloads',
		ask: vi.fn(),
		show: vi.fn(),
		finished: vi.fn(),
		picture: vi.fn().mockResolvedValue(undefined),
	}
}

describe('a file a page offers', () => {
	it('is saved from the person’s tab, where they say, with its progress and result', () => {
		const saving = fakeSaving()
		const pane = setup({}, undefined, undefined, { saving })
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const file = fakeDownload('report.pdf')
		const event = { preventDefault: vi.fn() }
		pane.downloads.get(partition)?.(event, file.item, pane.views[0]?.webContents)
		expect(event.preventDefault).not.toHaveBeenCalled()
		// The host joins the folder and the name in the computer's own way.
		expect(saving.ask).toHaveBeenCalledWith(file.item, join('/home/downloads', 'report.pdf'))
		const shown = () => pane.host.handle('a', { kind: 'state' }).downloads?.[0]
		expect(shown()).toMatchObject({ name: 'report.pdf', state: 'progressing', total: 2048 })
		file.savedTo('/home/downloads/report (1).pdf')
		file.says('updated')
		expect(shown()).toMatchObject({ name: 'report (1).pdf', received: 1024 })
		file.says('done', 'completed')
		expect(shown()).toMatchObject({ state: 'done', inDownloads: true })
		const id = shown()?.id ?? ''
		pane.host.handle('a', { kind: 'download', id, action: 'show' })
		expect(saving.show).toHaveBeenCalledWith('/home/downloads/report (1).pdf')
		pane.host.handle('a', { kind: 'download', id, action: 'remove' })
		expect(shown()).toBeUndefined()
	})

	it('says a transfer that broke has failed, and calls it off', () => {
		const pane = setup({}, undefined, undefined, { saving: fakeSaving() })
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const file = fakeDownload('report.pdf')
		pane.downloads.get(partition)?.(
			{ preventDefault: vi.fn() },
			file.item,
			pane.views[0]?.webContents,
		)
		file.says('updated', 'interrupted')
		expect(file.item.cancel).toHaveBeenCalledTimes(1)
		file.says('done', 'cancelled')
		expect(pane.host.handle('a', { kind: 'state' }).downloads).toMatchObject([
			{ name: 'report.pdf', state: 'failed' },
		])
	})

	it('keeps five lines once more files than that have finished', () => {
		const pane = setup({}, undefined, undefined, { saving: fakeSaving() })
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const files = [1, 2, 3, 4, 5, 6, 7].map((number) => fakeDownload(`${number}.zip`))
		for (const file of files)
			pane.downloads.get(partition)?.(
				{ preventDefault: vi.fn() },
				file.item,
				pane.views[0]?.webContents,
			)
		const names = () =>
			pane.host.handle('a', { kind: 'state' }).downloads?.map((download) => download.name)
		expect(names()).toHaveLength(7)
		for (const file of files) file.says('done', 'completed')
		expect(names()).toEqual(['3.zip', '4.zip', '5.zip', '6.zip', '7.zip'])
	})

	it('leaves no line when the person calls the save off', () => {
		const pane = setup({}, undefined, undefined, { saving: fakeSaving() })
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const file = fakeDownload('report.pdf')
		pane.downloads.get(partition)?.(
			{ preventDefault: vi.fn() },
			file.item,
			pane.views[0]?.webContents,
		)
		file.says('done', 'cancelled')
		expect(pane.host.handle('a', { kind: 'state' }).downloads).toBeUndefined()
	})

	it('is refused to a tab Namzu drives, and the driver is told its name', () => {
		const saving = fakeSaving()
		const pane = setup({}, undefined, undefined, { saving })
		const told: unknown[] = []
		pane.host.subscribeAgent((event) => {
			told.push(event)
		})
		const opened = pane.host.openAgentTab('a')
		if (!opened.ok) throw new Error('no tab')
		const [partition = ''] = pane.partitions()
		const event = { preventDefault: vi.fn() }
		const file = fakeDownload('secret.zip')
		pane.downloads.get(partition)?.(event, file.item, pane.views[0]?.webContents)
		expect(event.preventDefault).toHaveBeenCalled()
		expect(saving.ask).not.toHaveBeenCalled()
		expect(told).toContainEqual(
			expect.objectContaining({ kind: 'download-refused', name: 'secret.zip' }),
		)
		expect(pane.host.handle('a', { kind: 'state' }).downloads).toBeUndefined()
	})

	it('is refused to a tab of Namzu’s space the person has taken, and says so to them only', () => {
		const pane = setup({}, undefined, undefined, { saving: fakeSaving() })
		const told: { kind: string }[] = []
		pane.host.subscribeAgent((event) => {
			told.push(event)
		})
		const opened = pane.host.openAgentTab('a')
		if (!opened.ok) throw new Error('no tab')
		pane.host.handle('a', { kind: 'takeover', tabId: opened.tab.id })
		const [partition = ''] = pane.partitions()
		const event = { preventDefault: vi.fn() }
		pane.downloads.get(partition)?.(event, fakeDownload('a.zip').item, pane.views[0]?.webContents)
		expect(event.preventDefault).toHaveBeenCalled()
		expect(pane.host.handle('a', { kind: 'state' }).notice).toBe('This tab can’t download files.')
		expect(told.map((entry) => entry.kind)).not.toContain('download-refused')
	})

	it('is refused when no tab of this window offered it', () => {
		const saving = fakeSaving()
		const pane = setup({}, undefined, undefined, { saving })
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const event = { preventDefault: vi.fn() }
		pane.downloads.get(partition)?.(event, fakeDownload('a.zip').item, undefined)
		expect(event.preventDefault).toHaveBeenCalled()
		expect(saving.ask).not.toHaveBeenCalled()
	})
})

it('closes the tab a menu link opened once its file is saved', () => {
	const popupMenu = vi.fn()
	const pane = setup({}, undefined, undefined, { popupMenu, saving: fakeSaving() })
	pane.host.handle('a', { kind: 'new', address: 'localhost:1' })
	pane.host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 400, height: 300 } })
	pageDoes(
		1,
		'context-menu',
		{},
		{
			isEditable: false,
			selectionText: '',
			linkURL: 'http://localhost:1/file.zip',
			srcURL: '',
			mediaType: 'none',
			editFlags: {},
		},
	)
	const items = popupMenu.mock.calls[0]?.[0] as { label?: string; click?: () => void }[]
	items.find((item) => item.label === 'Open link in new tab')?.click?.()
	expect(pane.host.handle('a', { kind: 'state' }).tabs).toHaveLength(2)
	const [partition = ''] = pane.partitions()
	const file = fakeDownload('file.zip')
	pane.downloads.get(partition)?.(
		{ preventDefault: vi.fn() },
		file.item,
		pane.views[1]?.webContents,
	)
	file.says('done', 'completed')
	expect(pane.host.handle('a', { kind: 'state' }).tabs).toHaveLength(1)
})

describe('what a tab says about its page', () => {
	it('keeps the title on a reload and drops it, with the picture, on a page that failed', async () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new', address: 'http://localhost:1/' })
		const tab = () => pane.host.handle('a', { kind: 'state' }).tabs[0]
		pageDoes(1, 'did-navigate', {}, 'http://localhost:1/', 200)
		pageDoes(1, 'page-title-updated', {}, 'Page one')
		pageDoes(1, 'page-favicon-updated', {}, ['data:image/png;base64,AA=='])
		await Promise.resolve()
		await Promise.resolve()
		pageDoes(1, 'did-navigate', {}, 'http://localhost:1/', 200)
		expect(tab()).toMatchObject({ title: 'Page one', favicon: 'data:image/png;base64,AA==' })
		pageDoes(1, 'did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://nowhere.test/', true)
		expect(tab()?.title).not.toBe('Page one')
		expect(tab()?.favicon).toBeUndefined()
	})

	it('gives no page a picture that arrived after it was left', async () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new', address: 'http://localhost:1/' })
		pageDoes(1, 'page-favicon-updated', {}, ['data:image/png;base64,AA=='])
		// Gone to another site before the picture arrives.
		void pane.views[0]?.webContents.loadURL('http://localhost:2/')
		await Promise.resolve()
		await Promise.resolve()
		expect(pane.host.handle('a', { kind: 'state' }).tabs[0]?.favicon).toBeUndefined()
	})

	it('opens a closed tab again at the whole address, without a name or password', () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new', address: 'localhost:1' })
		Object.assign(pane.views[0]?.webContents ?? {}, {
			getURL: () => 'http://name:word@localhost:1/find?q=red+flowers#two',
		})
		const id = pane.host.handle('a', { kind: 'state' }).active ?? ''
		pane.host.handle('a', { kind: 'close', tabId: id })
		pane.host.handle('a', { kind: 'reopen' })
		expect(pane.views[1]?.webContents.loadURL).toHaveBeenCalledWith(
			'http://localhost:1/find?q=red+flowers#two',
		)
	})
})

describe('a page that asks for the camera or microphone', () => {
	it('is refused, and the tab says which it asked for until its next page', () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const ask = (mediaTypes: string[]) => {
			const answer = vi.fn()
			pane.permissions.get(partition)?.(pane.views[0]?.webContents, 'media', answer, { mediaTypes })
			expect(answer).toHaveBeenCalledWith(false)
		}
		const refused = () => pane.host.handle('a', { kind: 'state' }).tabs[0]?.refused
		ask(['video'])
		expect(refused()).toBe('camera')
		ask(['audio'])
		expect(refused()).toBe('camera and microphone')
		pageDoes(1, 'did-navigate', {}, 'http://localhost:3000/')
		expect(refused()).toBeUndefined()
	})

	it('says nothing of any other permission, which is refused too', () => {
		const pane = setup({})
		pane.host.handle('a', { kind: 'new' })
		const [partition = ''] = pane.partitions()
		const answer = vi.fn()
		pane.permissions.get(partition)?.(pane.views[0]?.webContents, 'geolocation', answer, {})
		expect(answer).toHaveBeenCalledWith(false)
		expect(pane.host.handle('a', { kind: 'state' }).tabs[0]?.refused).toBeUndefined()
	})
})

describe('the tabs of the pane, as the person works them', () => {
	const addresses = (pane: ReturnType<typeof setup>) =>
		pane.host.handle('a', { kind: 'state' }).tabs.map((tab) => tab.address)
	const active = (pane: ReturnType<typeof setup>) => {
		const state = pane.host.handle('a', { kind: 'state' })
		return state.tabs.findIndex((tab) => tab.id === state.active)
	}
	function three() {
		const pane = setup({})
		for (const port of [1, 2, 3])
			pane.host.handle('a', { kind: 'new', address: `localhost:${port}` })
		return pane
	}

	it('steps, chooses, moves, closes the others and opens a closed one again', () => {
		const pane = three()
		const key = (chord: Parameters<typeof pane.host.handle>[1] & { kind: 'key' }) =>
			pane.host.handle('a', chord)
		key({ kind: 'key', chord: { do: 'next' } })
		expect(active(pane)).toBe(0)
		key({ kind: 'key', chord: { do: 'previous' } })
		expect(active(pane)).toBe(2)
		key({ kind: 'key', chord: { do: 'select', number: 2 } })
		expect(active(pane)).toBe(1)
		pane.host.handle('a', {
			kind: 'move',
			tabId: pane.host.handle('a', { kind: 'state' }).active ?? '',
			to: 0,
		})
		expect(active(pane)).toBe(0)
		expect(addresses(pane)[0]).toContain('localhost:2')
		const first = pane.host.handle('a', { kind: 'state' }).tabs[0]?.id ?? ''
		pane.host.handle('a', { kind: 'move', tabId: first, to: 2 })
		expect(addresses(pane)[2]).toContain('localhost:2')
		pane.host.handle('a', { kind: 'close-others', tabId: first })
		expect(addresses(pane)).toHaveLength(1)
		key({ kind: 'key', chord: { do: 'reopen' } })
		key({ kind: 'key', chord: { do: 'reopen' } })
		expect(addresses(pane)).toHaveLength(3)
		key({ kind: 'key', chord: { do: 'close' } })
		expect(addresses(pane)).toHaveLength(2)
	})

	it('takes the browser keys from the person’s page and leaves every key to a tab Namzu holds', () => {
		const pane = three()
		pane.host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 400, height: 300 } })
		const press = (index: number, key: string, code: string) => {
			const event = { preventDefault: vi.fn() }
			const mac = process.platform === 'darwin'
			pane.keyListeners[index]?.(event, {
				type: 'keyDown',
				key,
				code,
				meta: mac,
				control: !mac,
				shift: false,
				alt: false,
				modifiers: [] as string[],
			} as Input)
			return event.preventDefault.mock.calls.length > 0
		}
		expect(press(2, 'w', 'KeyW')).toBe(true)
		expect(addresses(pane)).toHaveLength(2)

		const agent = setup({})
		const opened = agent.host.openAgentTab('a')
		if (!opened.ok) throw new Error('no tab')
		agent.host.handle('a', { kind: 'place', bounds: { x: 0, y: 0, width: 400, height: 300 } })
		const event = { preventDefault: vi.fn() }
		const mac = process.platform === 'darwin'
		agent.keyListeners[0]?.(event, {
			type: 'keyDown',
			key: 'w',
			code: 'KeyW',
			meta: mac,
			control: !mac,
			shift: false,
			alt: false,
			modifiers: [] as string[],
		} as Input)
		expect(event.preventDefault).not.toHaveBeenCalled()
		expect(addresses(agent)).toHaveLength(1)
	})

	it('keeps find and pane keys from a tab Namzu holds, and typed letters from any command', () => {
		const mac = process.platform === 'darwin'
		const press = (pane: ReturnType<typeof setup>, over: Partial<Input>) => {
			const event = { preventDefault: vi.fn() }
			pane.keyListeners[0]?.(event, {
				type: 'keyDown',
				key: 'f',
				code: 'KeyF',
				meta: mac,
				control: !mac,
				shift: false,
				alt: false,
				modifiers: [] as string[],
				...over,
			} as Input)
			return event.preventDefault.mock.calls.length > 0
		}
		const bounds = { x: 0, y: 0, width: 400, height: 300 }
		const agent = setup({})
		if (!agent.host.openAgentTab('a').ok) throw new Error('no tab')
		agent.host.handle('a', { kind: 'place', bounds })
		for (const over of [{}, { key: 'g', code: 'KeyG' }, { key: 'J', code: 'KeyJ', shift: true }])
			expect(press(agent, over)).toBe(false)
		expect(agent.forward).not.toHaveBeenCalled()

		const person = setup({}, undefined, undefined, {
			shortcuts: () => ({ 'close-tab': 'A', 'find-next': '', 'browser-address': 'Ctrl+G' }),
		})
		person.host.handle('a', { kind: 'new' })
		person.host.handle('a', { kind: 'place', bounds })
		expect(press(person, { key: 'a', code: 'KeyA', meta: false, control: false })).toBe(false)
		expect(person.host.handle('a', { kind: 'state' }).tabs).toHaveLength(1)
		// The key taken from Find next does what it was given to, not what it used to do.
		expect(press(person, { key: 'g', code: 'KeyG', meta: false, control: true })).toBe(true)
		expect(person.forward).toHaveBeenCalledWith(expect.stringContaining('browser-pane-address'))
		expect(person.forward).not.toHaveBeenCalledWith(expect.stringContaining('browser-pane-find'))
	})

	it('shows the page menu on the person’s page and never for a click of Namzu’s', () => {
		const popupMenu = vi.fn()
		const params = {
			isEditable: false,
			selectionText: '',
			linkURL: '',
			srcURL: '',
			mediaType: 'none',
			x: 0,
			y: 0,
			misspelledWord: '',
			dictionarySuggestions: [],
			editFlags: {
				canUndo: false,
				canRedo: false,
				canCut: false,
				canCopy: false,
				canPaste: false,
				canSelectAll: true,
			},
		}
		const bounds = { x: 0, y: 0, width: 400, height: 300 }
		const person = setup({}, undefined, undefined, { popupMenu })
		person.host.handle('a', { kind: 'new' })
		person.host.handle('a', { kind: 'place', bounds })
		pageDoes(1, 'context-menu', {}, params)
		expect(popupMenu).toHaveBeenCalledTimes(1)

		popupMenu.mockClear()
		const agent = setup({}, undefined, undefined, { popupMenu })
		if (!agent.host.openAgentTab('a').ok) throw new Error('no tab')
		agent.host.handle('a', { kind: 'place', bounds })
		pageDoes(1, 'context-menu', {}, params)
		expect(popupMenu).not.toHaveBeenCalled()
	})
})

describe('a tab a page opens or closes by itself', () => {
	const bounds = { x: 0, y: 0, width: 400, height: 300 }
	it('is on screen at once, and closing it goes back to the page that opened it', () => {
		const shown = new Set<unknown>()
		const pane = setup({}, undefined, undefined, {
			window: {
				webContents: { focus: () => undefined, executeJavaScript: () => Promise.resolve() },
				isDestroyed: () => false,
				contentView: {
					addChildView: (view: unknown) => shown.add(view),
					removeChildView: (view: unknown) => shown.delete(view),
				},
			} as unknown as BrowserWindow,
		})
		for (const port of [1, 2, 3])
			pane.host.handle('a', { kind: 'new', address: `localhost:${port}` })
		const first = pane.host.handle('a', { kind: 'state' }).tabs[0]?.id ?? ''
		pane.host.handle('a', { kind: 'select', tabId: first })
		pane.host.handle('a', { kind: 'place', bounds })
		openHandlers.get(1)?.({ url: 'http://localhost:4/' }).createWindow?.({})
		expect([...shown]).toEqual([pane.views[3]])
		for (const listener of destroyedListeners.get(4) ?? []) listener()
		expect([...shown]).toEqual([pane.views[0]])
		expect(pane.host.handle('a', { kind: 'state' }).active).toBe(first)
	})
})

describe('the picture that stands in for a page under a menu', () => {
	const bounds = { x: 0, y: 0, width: 400, height: 300 }
	const picture = { isEmpty: () => false, toJPEG: () => Buffer.from('jpeg') }
	function watched() {
		const sent: { still?: string; active?: string }[] = []
		const pane = setup({}, undefined, undefined, { send: (state) => sent.push(state) })
		return { pane, sent }
	}
	function capturing(view: WebContentsView | undefined, capture: () => Promise<unknown>) {
		Object.assign(view?.webContents ?? {}, { capturePage: capture })
	}

	it('goes when the tab it is of is closed, and never covers a page that failed', async () => {
		const { pane, sent } = watched()
		pane.host.handle('a', { kind: 'new', address: 'localhost:1' })
		pane.host.handle('a', { kind: 'new', address: 'localhost:2' })
		capturing(pane.views[1], () => Promise.resolve(picture))
		pane.host.handle('a', { kind: 'place', bounds })
		pane.host.handle('a', { kind: 'freeze' })
		await Promise.resolve()
		expect(sent.at(-1)?.still).toBeDefined()
		const second = sent.at(-1)?.active ?? ''
		expect(pane.host.handle('a', { kind: 'close', tabId: second }).still).toBeUndefined()

		capturing(pane.views[0], () => Promise.resolve(picture))
		pane.host.handle('a', { kind: 'place', bounds })
		pane.host.handle('a', { kind: 'freeze' })
		await Promise.resolve()
		pageDoes(1, 'render-process-gone', {}, { reason: 'crashed' })
		expect(sent.at(-1)?.still).toBeUndefined()
		sent.length = 0
		pane.host.handle('a', { kind: 'place', bounds })
		expect(sent.at(-1)).toBeDefined()
		expect(sent.at(-1)?.still).toBeUndefined()
	})

	it('that arrives after its conversation was deleted brings nothing back', async () => {
		const { pane, sent } = watched()
		pane.host.handle('a', { kind: 'new', address: 'localhost:1' })
		let arrive: (value: unknown) => void = () => undefined
		capturing(
			pane.views[0],
			() =>
				new Promise((resolve) => {
					arrive = resolve
				}),
		)
		pane.host.handle('a', { kind: 'place', bounds })
		pane.host.handle('a', { kind: 'freeze' })
		pane.host.forgetConversation('a')
		sent.length = 0
		arrive(picture)
		await Promise.resolve()
		await Promise.resolve()
		expect(sent).toEqual([])
		expect(pane.host.knows('a')).toBe(false)
	})
})

describe('a tab of Namzu’s it only read, when the reply ends', () => {
	const bounds = { x: 600, y: 80, width: 400, height: 500 }

	/** Three agent tabs, the first in front of the conversation's pane, and the view id of each. */
	function read() {
		const made = setup({})
		const ids = ['one', 'two', 'three'].map((name) => {
			const tab = made.host.newAgentTab('a', `http://127.0.0.1:1/${name}`)
			if (!tab) throw new Error('no tab')
			return tab.id
		})
		const view = (at: number) => made.views[at]?.webContents.id as number
		const open = () => ids.map((id) => made.host.readTabMayClose('a', id))
		return { ...made, ids, view, open }
	}

	it('may close every one while the pane is shut, and never a tab of the person’s', () => {
		const pane = read()
		expect(pane.open()).toEqual([true, true, true])
		const theirs = pane.host.handle('a', { kind: 'new', address: 'http://127.0.0.1:1/mine' })
		const own = theirs.tabs.find((tab) => tab.owner === 'person')
		expect(pane.host.readTabMayClose('a', own?.id ?? '')).toBe(false)
		expect(pane.host.readTabMayClose('b', pane.ids[0] ?? '')).toBe(false)
	})

	it('keeps the one in front of the person while the pane shows, a menu over it too', () => {
		const pane = read()
		pane.host.handle('a', { kind: 'place', bounds })
		expect(pane.open()).toEqual([false, true, true])
		pane.host.handle('a', { kind: 'freeze' })
		expect(pane.open()).toEqual([false, true, true])
		pane.host.handle('a', { kind: 'place', bounds: null })
		expect(pane.open()).toEqual([true, true, true])
	})

	it.each(['mouseDown', 'keyDown', 'mouseWheel', 'touchStart'])(
		'keeps a tab the person put a %s on',
		(type) => {
			const pane = read()
			pageDoes(pane.view(1), 'input-event', {}, { type })
			expect(pane.open()).toEqual([true, false, true])
		},
	)

	it('keeps a tab the person worked from the pane, after they have left it too', () => {
		const pane = read()
		const [first, second, third] = pane.ids as [string, string, string]
		pane.host.handle('a', { kind: 'select', tabId: second })
		pane.host.handle('a', { kind: 'takeover', tabId: third })
		pane.host.handle('a', { kind: 'handback', tabId: third })
		pane.host.handle('a', { kind: 'select', tabId: first })
		pane.host.handle('a', { kind: 'select', tabId: second })
		expect(pane.open()).toEqual([false, false, false])
	})

	it('keeps a tab the person moved from the Back list or let onto the web', () => {
		const pane = read()
		const [, second, third] = pane.ids as [string, string, string]
		pane.host.handle('a', { kind: 'entries', tabId: second, direction: 'back' })
		expect(pane.open()).toEqual([true, true, true])
		pane.host.handle('a', { kind: 'jump', tabId: second, index: 0 })
		pane.host.handle('a', { kind: 'allow-web', tabId: third })
		expect(pane.open()).toEqual([true, false, false])
	})

	it('keeps a tab Namzu acted on or asked to show', async () => {
		const pane = read()
		const [, second, third] = pane.ids as [string, string, string]
		pane.host.beginAct('a', second)
		pane.host.endAct('a', second)
		pane.host.presentAgentTab('a', third).catch(() => undefined)
		expect(pane.open()).toEqual([true, false, false])
	})

	it('is not held by an emptied search or a pick that was called off', () => {
		const pane = read()
		pane.host.handle('a', { kind: 'find', text: '' })
		pane.host.handle('a', { kind: 'pick', on: false })
		expect(pane.open()).toEqual([true, true, true])
	})
})
