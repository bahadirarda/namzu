/** A Browser pane over pages that are only their address, list and listeners. */
import type { BrowserWindow, Session, WebContentsView } from 'electron'
import { vi } from 'vitest'
import { type BrowserPaneDeps, BrowserPaneHost } from '../browser-pane.js'

type Listener = (...args: unknown[]) => unknown
type Entry = { url: string; title: string }

export interface FakePage {
	id: number
	listeners: Map<string, Listener[]>
	entries: Entry[]
	index: number
	closed: boolean
	/** What the page answers when asked whether it holds something not sent. */
	holdsInput: boolean
	does(event: string, ...args: unknown[]): void
	/** A navigation that reached its document. */
	commit(url: string, code?: number): void
	view: WebContentsView
	loadURL: ReturnType<typeof vi.fn>
	restore: ReturnType<typeof vi.fn>
}

export function fakePane(deps: Partial<BrowserPaneDeps> = {}) {
	const pages: FakePage[] = []
	const before = new Map<
		string,
		(
			details: { url: string; webContentsId?: number; resourceType?: string },
			answer: (verdict: { cancel: boolean }) => void,
		) => void
	>()
	let next = 1

	const makePage = (partition: string): FakePage => {
		const id = next++
		let url = ''
		let bounds = { x: 0, y: 0, width: 0, height: 0 }
		const listeners = new Map<string, Listener[]>()
		const on = (event: string, listener: Listener) => {
			listeners.set(event, [...(listeners.get(event) ?? []), listener])
		}
		const page = {
			id,
			listeners,
			entries: [] as Entry[],
			index: -1,
			closed: false,
			holdsInput: false,
			does(event: string, ...args: unknown[]) {
				for (const listener of listeners.get(event) ?? []) listener(...args)
			},
			commit(to: string, code = 200) {
				url = to
				page.does('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: to })
				page.does('did-navigate', {}, to, code)
			},
		} as FakePage
		const show = (index: number) => {
			const entry = page.entries[index]
			if (!entry) return
			page.index = index
			page.commit(entry.url)
		}
		page.loadURL = vi.fn((to: string) => {
			page.entries = [...page.entries.slice(0, page.index + 1), { url: to, title: '' }]
			page.index = page.entries.length - 1
			page.commit(to)
			return Promise.resolve()
		})
		page.restore = vi.fn((saved: { entries: Entry[]; index: number }) => {
			page.entries = saved.entries.map((entry) => ({ ...entry }))
			show(saved.index)
			return Promise.resolve()
		})
		const contents = {
			id,
			partition,
			session: { spellCheckerEnabled: true },
			ipc: { on },
			on,
			once: on,
			getURL: () => url,
			getTitle: () => page.entries[page.index]?.title ?? '',
			isDestroyed: () => page.closed,
			// Asked first, as the engine does, a page says it has closed; nobody here asks to stay.
			close: (options?: { waitForBeforeUnload?: boolean }) => {
				page.closed = true
				if (options?.waitForBeforeUnload) page.does('destroyed')
			},
			isAudioMuted: () => false,
			setAudioMuted: () => {},
			focus: () => {},
			isFocused: () => false,
			isLoadingMainFrame: () => false,
			isDevToolsOpened: () => false,
			reload: vi.fn(),
			reloadIgnoringCache: vi.fn(),
			stop: vi.fn(),
			loadURL: page.loadURL,
			setWindowOpenHandler: () => {},
			setBackgroundThrottling: () => {},
			setWebRTCIPHandlingPolicy: vi.fn(),
			getZoomFactor: () => 1,
			setZoomFactor: () => {},
			disableDeviceEmulation: () => {},
			enableDeviceEmulation: () => {},
			executeJavaScriptInIsolatedWorld: (_world: number, scripts: { code: string }[]) =>
				Promise.resolve(
					scripts[0]?.code.includes('seek(document)') &&
						!scripts[0].code.includes('MutationObserver')
						? page.holdsInput
						: undefined,
				),
			mainFrame: { framesInSubtree: [] },
			navigationHistory: {
				canGoBack: () => page.index > 0,
				canGoForward: () => page.index < page.entries.length - 1,
				goBack: () => show(page.index - 1),
				goForward: () => show(page.index + 1),
				goToIndex: (index: number) => show(index),
				getAllEntries: () => page.entries.map((entry) => ({ ...entry })),
				getActiveIndex: () => page.index,
				length: () => page.entries.length,
				restore: page.restore,
			},
		}
		page.view = {
			webContents: contents,
			setBounds: (to: typeof bounds) => {
				bounds = to
			},
			getBounds: () => bounds,
			setVisible: () => {},
		} as unknown as WebContentsView
		pages.push(page)
		return page
	}

	const headers = new Map<
		string,
		(
			details: { url: string; webContentsId?: number; resourceType?: string },
			answer: (changed: { responseHeaders?: Record<string, string[]> }) => void,
		) => void
	>()
	const sessions = new Map<string, Session>()
	/** The proxy each space was given, by partition. */
	const proxies = new Map<string, unknown>()
	const host = new BrowserPaneHost({
		window: {
			webContents: { focus: () => {}, executeJavaScript: () => Promise.resolve() },
			isDestroyed: () => false,
			isVisible: () => true,
			isMinimized: () => false,
			getContentSize: () => [1200, 800],
			getContentBounds: () => ({ x: 100, y: 50, width: 1200, height: 800 }),
			contentView: { addChildView: () => {}, removeChildView: () => {} },
		} as unknown as BrowserWindow,
		createView: (partition) => makePage(partition).view,
		sessionOf: (partition) => {
			let session = sessions.get(partition)
			if (!session) {
				session = {
					setPermissionRequestHandler: () => {},
					// Answers nothing, so that what a space loads is loaded at once.
					setProxy: (config: unknown) => {
						proxies.set(partition, config)
					},
					setPermissionCheckHandler: () => {},
					setDevicePermissionHandler: () => {},
					on: () => {},
					webRequest: {
						onBeforeRequest: (handler: never) => before.set(partition, handler),
						onHeadersReceived: (handler: never) => headers.set(partition, handler),
					},
				} as unknown as Session
				sessions.set(partition, session)
			}
			return session
		},
		workFolder: () => '/work',
		caseless: false,
		send: () => {},
		cookieScope: () => 'quit',
		...deps,
	})

	/** The page behind a tab's view now. */
	const pageNamed = (address: string): FakePage => {
		const page = [...pages]
			.reverse()
			.find((page) => !page.closed && page.view.webContents.getURL() === address)
		if (!page) throw new Error(`No page at ${address}`)
		return page
	}

	/** Whether the engine would cancel a request a page makes. */
	const refused = (page: FakePage, url: string, resourceType = 'xhr'): boolean => {
		const partition = (page.view.webContents as unknown as { partition: string }).partition
		let cancel: boolean | undefined
		before.get(partition)?.({ url, webContentsId: page.id, resourceType }, (verdict) => {
			cancel = verdict.cancel
		})
		if (cancel === undefined) throw new Error('The request got no answer')
		return cancel
	}

	/** The space a page was made in. */
	const spaceOf = (page: FakePage): string =>
		(page.view.webContents as unknown as { partition: string }).partition

	/** The list of connections a response for this page is given; undefined where none is added. */
	const listed = (page: FakePage, url: string, resourceType = 'mainFrame'): string | undefined => {
		let answer: string | undefined
		headers.get(spaceOf(page))?.({ url, webContentsId: page.id, resourceType }, (changed) => {
			answer = changed.responseHeaders?.['Connection-Allowlist']?.[0]
		})
		return answer
	}

	return { host, pages, pageNamed, refused, proxies, spaceOf, listed }
}

/** The window's saved tab lists, as a map. */
export function tabStore() {
	const entries = new Map<string, string>()
	return {
		entries,
		get: (key: string) => entries.get(key),
		set: (key: string, value: string) => {
			entries.set(key, value)
			return 'ok' as const
		},
		remove: (key: string) => {
			entries.delete(key)
		},
	}
}
