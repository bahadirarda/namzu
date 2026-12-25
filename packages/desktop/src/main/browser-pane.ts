import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import type {
	BrowserWindow,
	ContextMenuParams,
	DownloadItem,
	NativeImage,
	Rectangle,
	Session,
	WebContents,
	WebContentsView,
	WebPreferences,
} from 'electron'
import {
	BROWSER_ZOOM_STEPS,
	type BrowserBounds,
	type BrowserChord,
	type BrowserDevice,
	type BrowserDownload,
	type BrowserPageError,
	type BrowserPaneRequest,
	type BrowserPaneState,
	type BrowserRefusedMedia,
	type BrowserTabControl,
	type BrowserTabOwner,
	type BrowserTabView,
	MAX_AGENT_BROWSER_TABS,
	MAX_BROWSER_TABS,
	tabTakesPageSize,
	tabTakesViewSize,
} from '../shared/browser-pane.js'
import type { CommandShortcuts } from '../shared/commands.js'
import {
	BROWSER_PANE_ADDRESS_EVENT,
	BROWSER_PANE_FIND_EVENT,
	BROWSER_PANE_FOCUS_EVENT,
	browserChord,
	keyIsForTyping,
	pageChord,
	paneFocusChord,
} from '../shared/pane-keys.js'
import type { BrowserCookieScope } from '../shared/settings-protocol.js'
import { browserTabsKey } from '../shared/state-registry.js'
import {
	type AddressRules,
	type SiteRules,
	addressText,
	fileAllowed,
	isThisComputer,
	resolveAddress,
	restorableAddress,
	siteAllowed,
} from './browser-address.js'
import { type PageMenuItem, buildPageMenu } from './context-menu.js'
import type { StateStore } from './state-store/store.js'

/**
 * The Browser pane's pages.
 *
 * Safety model. A page here is untrusted web content, so it is kept as far from the app as a page
 * in any other browser: each page is its own `WebContentsView`, never a `<webview>` (the main
 * window still refuses those), with no preload, no Node, context isolation and the sandbox on. Its
 * session is a partition of its own and holds no cookie, storage or cache of the app. How long a
 * sign-in in it lasts is the person's choice (`browserCookies`, read when a tab is made): one
 * partition shared by every conversation and gone when the app closes, a `persist:` partition kept
 * across restarts, or a partition for each conversation, gone when the app closes. Every permission a
 * page can ask for (camera, microphone, notifications, location, a device) is denied, and
 * `window.open` opens a tab in this pane instead of a window. A file is downloaded only from a tab of
 * the person's own space, and only to the place they name in the save dialog. A page may load
 * `http` and `https` addresses; a `file:` address, whether typed, linked, redirected to or
 * fetched by a page as a script, style or image, is allowed only inside the conversation's work
 * folder (see `browser-address.ts`).
 *
 * Tabs the agent opens obey every rule above. They differ in four ways: each has an owner, the agent's
 * tabs count against a cap of their own (`MAX_AGENT_BROWSER_TABS`) and never use up the person's;
 * they live in a partition of their own, so the person's sign-ins are out of the agent's reach;
 * they are never removed from the window or moved off it while the agent drives them (a page that is
 * not in the window cannot be captured), only hidden; and background throttling is off for them so a
 * page the person is not looking at still runs. The agent reaches them only through
 * `agent-pane-relay.ts`, which is the one place a debugger is attached. While the agent holds a tab,
 * nothing its page does works the pane: no pane key, no menu on right click, no download.
 */

const MAX_TABS = MAX_BROWSER_TABS
/** How many closed tabs of the person's can be opened again. */
const MAX_CLOSED_TABS = 10
/** How many files' lines the pane keeps; the oldest finished one goes first. */
const MAX_DOWNLOADS = 5
/** The largest page picture that is kept, in bytes. */
const MAX_ICON_BYTES = 128 * 1024
const CANNOT_SAVE_PICTURE = 'Couldn’t save the screenshot. Try again.'
/** How long an agent's tab still reads as working after its last call, so a run of calls shows as one. */
export const WORKING_LINGER_MS = 600
/** The size an agent's tab has while it is not on screen, so its page still lays out like a window. */
const HIDDEN_SIZE = { x: 0, y: 0, width: 1280, height: 800 }

type View = WebContentsView
interface Tab {
	id: string
	view: View
	title: string
	loading: boolean
	restored?: { url: string; dormant: boolean }
	owner: BrowserTabOwner
	control: BrowserTabControl
	agentSiteRules?: boolean
	/** The tab whose page asked for this one: closing this one goes back to it. */
	opener?: string
	/** Settles when a page is in the view that a debugger can talk to. */
	ready?: Promise<void>
	/** An agent's tab: true while a call is on the page, and for a moment after so the mark does not flicker. */
	working?: boolean
	/** Clears `working` a moment after the last call ended. */
	workingTimer?: ReturnType<typeof setTimeout>
	/** An agent's tab put outside the window for a picture: how many pictures wait on it, and where it was. */
	revealed?: { count: number; bounds: Rectangle }
	/** The page size the person asked for, when not the pane's own. */
	device?: BrowserDevice
	/** The view's rectangle from before a size was chosen. */
	unsized?: Rectangle
	/** What the person is looking for in the page, and where the search stands. */
	find?: { text: string; count: number; at: number }
	/** Why there is no page: the pane draws this and keeps the view off the screen. */
	error?: BrowserPageError
	/** The page's picture as a `data:` address, and the origin it was taken from. */
	icon?: { data: string; origin: string }
	audible?: boolean
	refused?: BrowserRefusedMedia
	/** Opened by a page for an address that has not shown a page yet, as a link to a file does. */
	awaitsPage?: boolean
}
/** Whether `next` is no looser than `current`: every deny kept, and an allow list only narrower. */
export function siteRulesTighten(current: SiteRules, next: SiteRules): boolean {
	const denied = new Set(next.deny ?? [])
	if (!(current.deny ?? []).every((entry) => denied.has(entry))) return false
	const was = current.allow ?? []
	if (was.length === 0) return true
	const now = next.allow ?? []
	if (now.length === 0) return false
	const allowed = new Set(was)
	return now.every((entry) => allowed.has(entry))
}

interface SavedTab {
	url: string
	title: string
}

interface SavedTabs {
	tabs: SavedTab[]
	active: number
}

function readSavedTabs(raw: string | undefined): SavedTabs | undefined {
	if (!raw) return undefined
	try {
		const record = JSON.parse(raw)
		if (!Array.isArray(record?.tabs) || !Number.isInteger(record.active)) return undefined
		const tabs = record.tabs.slice(0, MAX_TABS) as SavedTab[]
		if (!tabs.every((tab) => typeof tab?.url === 'string' && typeof tab.title === 'string'))
			return undefined
		return { tabs, active: record.active }
	} catch {
		return undefined
	}
}

function sizedAs(tab: Tab): { owner: BrowserTabOwner; agentRules?: boolean } {
	return { owner: tab.owner, ...(tab.agentSiteRules ? { agentRules: true } : {}) }
}

/**
 * A tab whose space is the person's own: theirs, and not one a page of Namzu's opened. Only such a
 * tab saves files, and only such a tab is remembered when it closes.
 */
function personsSpace(tab: Tab): boolean {
	return tab.owner === 'person' && !tab.agentSiteRules
}

/** A tab Namzu holds now: its keys, its clicks and its downloads are Namzu's, not the person's. */
function agentHolds(tab: Tab): boolean {
	return tab.owner === 'agent' && tab.control === 'agent'
}

function isWeb(url: string): boolean {
	return url.startsWith('http://') || url.startsWith('https://')
}

function originOf(url: string): string {
	try {
		return new URL(url).origin
	} catch {
		return ''
	}
}

/** The picture of a page from the addresses it offers, read with no cookie of the tab's. */
async function pageIcon(
	contents: WebContents,
	urls: readonly string[],
): Promise<string | undefined> {
	const url = urls.find((candidate) => isWeb(candidate) || candidate.startsWith('data:image/'))
	if (!url) return undefined
	if (url.startsWith('data:')) return url.length <= MAX_ICON_BYTES ? url : undefined
	try {
		const answer = await contents.session.fetch(url, { credentials: 'omit' })
		const type = answer.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
		if (!answer.ok || !type.startsWith('image/')) return undefined
		if (Number(answer.headers.get('content-length') ?? 0) > MAX_ICON_BYTES) return undefined
		const bytes = Buffer.from(await answer.arrayBuffer())
		if (!bytes.length || bytes.length > MAX_ICON_BYTES) return undefined
		return `data:${type};base64,${bytes.toString('base64')}`
	} catch {
		return undefined
	}
}

/** A page's zoom in percent, when it is not the usual one. The engine keeps it over a reload. */
function zoomOf(contents: WebContents): { zoom?: number } {
	const percent = Math.round((contents.getZoomFactor?.() ?? 1) * 100)
	return percent === 100 || !Number.isFinite(percent) ? {} : { zoom: percent }
}

/** The next zoom step above or below a factor; the outermost one at either end. */
function zoomStep(factor: number, step: 'in' | 'out' | 'reset'): number {
	if (step === 'reset') return 1
	const further =
		step === 'in'
			? BROWSER_ZOOM_STEPS.find((candidate) => candidate > factor + 0.001)
			: [...BROWSER_ZOOM_STEPS].reverse().find((candidate) => candidate < factor - 0.001)
	return further ?? factor
}

function tabUrl(tab: Tab): string {
	return tab.restored?.url ?? tab.view.webContents.getURL()
}

/** The settings of every page's view, the person's and the agent's alike. */
export function pageViewPreferences(partition: string): WebPreferences {
	return {
		partition,
		nodeIntegration: false,
		contextIsolation: true,
		sandbox: true,
		webSecurity: true,
		allowRunningInsecureContent: false,
		safeDialogs: true,
		// The engine's PDF viewer is a plugin; without it a PDF is a blank page.
		plugins: true,
	}
}

/**
 * The identity pages are given: the engine's own, without the names of the app and of the shell it
 * is built on, which some sites refuse to sign a person in to. The Chromium version stays as it is.
 * The app sets it as its default before any session exists: an override on a session does not
 * reach shared workers, service workers or frames of another site. The client hints name only
 * Chromium already.
 */
export function pageUserAgent(userAgent: string): string {
	return userAgent.replace(
		/(\(KHTML, like Gecko\)).*?(\sChrome\/\S+).*?(\sSafari\/\S+).*$/,
		'$1$2$3',
	)
}

/** The host a failed page is of; a file has none, so its path stands for it. */
function hostOf(url: string): string {
	try {
		return new URL(url).host || addressText(url)
	} catch {
		return url
	}
}

/** What a failed load is, from Chromium's error number. */
function failureKind(code: number, url: string): BrowserPageError['kind'] {
	if (code === -105) return 'not-found'
	if (code === -106) return 'offline'
	// Refused by this computer: the server somebody is working on is not running.
	if (code === -102 && URL.canParse(url) && isThisComputer(new URL(url).hostname))
		return 'no-server'
	return 'unreachable'
}

/** Read in a world of its own, which the page's scripts cannot change. */
const EMPTY_PAGE = '!document.head?.hasChildNodes() && !document.body?.hasChildNodes()'
const PANE_WORLD = 1001

interface Browser {
	tabs: Tab[]
	personActive?: string
	saved?: string
	/** The sites the agent's tabs here may reach, as passed when the agent opened its first tab. */
	agentSites?: SiteRules
	active?: string
	notice?: string
	/** The picture standing in for the page while something lies over it. */
	still?: string
	/** The same picture as it was taken, for a screenshot asked for from a menu over the page. */
	frozen?: { tabId: string; image: NativeImage }
	/** The addresses of the person's closed tabs, newest last. */
	closed?: string[]
	downloads?: Download[]
}

interface Download {
	view: BrowserDownload
	item?: DownloadItem
	/** Where the finished file is. */
	path?: string
}

/** What the host says about an agent's tab, to whoever drives it. */
export type AgentTabEvent =
	| { kind: 'added'; sessionId: string; tabId: string; openerTabId?: string }
	| { kind: 'download-refused'; sessionId: string; tabId: string; name: string }
	| { kind: 'closed'; sessionId: string; tabId: string }
	| { kind: 'control'; sessionId: string; tabId: string; control: BrowserTabControl }

/** An agent's tab as the relay sees it: its id and the page, never the view. */
export interface AgentTabHandle {
	id: string
	contents: WebContents
	/** Settles when the tab holds a page; a debugger sent a call before that waits for it. */
	ready: Promise<void>
	/**
	 * For a picture of a tab nobody is looking at that its page will not give hidden: shows the view inside
	 * the window, at its own size, with only its top-left pixel inside the window's bottom-right corner. Chromium
	 * draws a view only while some part of it is inside the window; the rest is clipped, so a person sees at most
	 * one pixel for the moment of the capture. Returns what puts it back as it was. Undefined when the tab is
	 * the one on screen or already gone.
	 */
	revealInCorner?: () => (() => void) | undefined
}

export type AgentTabRefusal = 'tab-cap' | 'address'

export interface BrowserPaneDeps {
	window: BrowserWindow
	/** Builds a view from web preferences; Electron's `WebContentsView`. */
	/** `popup` is the page Electron already made for a window a page opened; the view takes it. */
	createView: (partition: string, popup?: WebContents) => View
	sessionOf: (partition: string) => Session
	/** The conversation's work folder, from the host's own record; undefined when it has none. */
	workFolder: (sessionId: string) => string | undefined
	caseless: boolean
	send: (state: BrowserPaneState) => void
	/** How long sign-ins last, read each time a tab is made so a change reaches new tabs. */
	cookieScope: () => BrowserCookieScope
	tabState?: Pick<StateStore, 'get' | 'set' | 'remove'>
	/**
	 * Asks the person whether to leave a page that says it has unsaved changes; true to leave. The
	 * engine needs the answer before it goes on, so this one is not a promise.
	 */
	askToLeave?: () => boolean
	/** The keys the person chose, read at each press. */
	shortcuts?: () => CommandShortcuts
	/** Shows a native menu over the window, at the pointer. */
	popupMenu?: (items: PageMenuItem[]) => void
	/** The person's clipboard. Only their own choice from a menu writes to it. */
	copyText?: (text: string) => void
	/** Opens a web address in the computer's own browser. */
	openOutside?: (url: string) => void
	/** How a file from the person's tabs is saved. Without it no file is saved. */
	saving?: {
		/** The downloads folder, where the save dialog starts. */
		folder: () => string
		/** Has the person name the place; by default the engine's own save dialog. */
		ask: (item: DownloadItem, suggested: string) => void
		show: (path: string) => void
		finished?: (path: string) => void
		/** Saves a picture of a page where the person says; undefined when they call it off. */
		picture: (suggested: string, png: Buffer) => Promise<string | undefined>
	}
}

/** The partition of the built-in browser's tabs: where its cookies and storage live. */
export function partitionOf(scope: BrowserCookieScope, sessionId: string): string {
	if (scope === 'restarts') return 'persist:namzu-browser'
	if (scope === 'quit') return 'namzu-browser-shared'
	return `namzu-browser-${createHash('sha256').update(sessionId).digest('hex').slice(0, 24)}`
}

/**
 * The partition of the agent's tabs. They never share one with the person's, so a sign-in the person
 * made in their own tabs is not in the agent's reach. The choice of how long it lasts is the same
 * setting as for the person's.
 */
export function agentPartitionOf(scope: BrowserCookieScope, sessionId: string): string {
	if (scope === 'restarts') return AGENT_PERSISTENT_PARTITION
	if (scope === 'quit') return 'namzu-agent-shared'
	return `namzu-agent-${createHash('sha256').update(sessionId).digest('hex').slice(0, 24)}`
}

/** The agent's `persist:` partition, which clearing sign-ins must clear with the person's. */
export const AGENT_PERSISTENT_PARTITION = 'persist:namzu-agent'

/** The windows that share a session, by session: one request handler serves them all. */
const hostsOfSession = new WeakMap<object, Set<BrowserPaneHost>>()
const knownSessions = new Set<WeakRef<object>>()
function hostsOfSessions(): Set<BrowserPaneHost>[] {
	const out: Set<BrowserPaneHost>[] = []
	for (const ref of knownSessions) {
		const ses = ref.deref()
		const peers = ses && hostsOfSession.get(ses)
		if (peers) out.push(peers)
		else knownSessions.delete(ref)
	}
	return out
}

/** How long the window has to put a tab on screen once it was asked to. */
export const SHOW_WAIT_MS = 1500

/** One window's browser pages, kept per conversation. */
export class BrowserPaneHost {
	private readonly browsers = new Map<string, Browser>()
	private readonly guarded = new Set<string>()
	private attached: { sessionId: string; tab: Tab } | undefined
	/** Where the renderer last asked for the page, so a tab that changes is put there at once. */
	private placed: { sessionId: string; bounds: BrowserBounds } | undefined
	private disposed = false
	private readonly agentListeners = new Set<(event: AgentTabEvent) => void | Promise<void>>()
	/** Counts every placing and every freezing, so a picture that arrives late can tell it is stale. */
	private stillToken = 0
	/** Each request to show a tab that waits for the window to put it on screen. */
	private readonly showing = new Set<{ tab: Tab; look: () => void }>()

	constructor(private readonly deps: BrowserPaneDeps) {}

	private rules(sessionId: string): AddressRules {
		return { workFolder: this.deps.workFolder(sessionId), caseless: this.deps.caseless }
	}

	private browser(sessionId: string): Browser {
		let browser = this.browsers.get(sessionId)
		if (!browser) {
			browser = { tabs: [] }
			this.browsers.set(sessionId, browser)
			this.restoreTabs(sessionId, browser)
		}
		return browser
	}

	private restoreTabs(sessionId: string, browser: Browser): void {
		const saved = readSavedTabs(this.deps.tabState?.get(browserTabsKey(sessionId)))
		saved?.tabs.forEach((entry, index) => {
			const url = restorableAddress(entry.url, this.rules(sessionId))
			if (!url) return
			const tab = this.personTab(sessionId)
			tab.title = entry.title.slice(0, 512)
			tab.restored = { url, dormant: true }
			browser.tabs.push(tab)
			if (index === saved.active) browser.active = tab.id
		})
		browser.active ??= browser.tabs[0]?.id
		this.saveTabs(sessionId, browser)
	}

	private saveTabs(sessionId: string, browser: Browser): void {
		const store = this.deps.tabState
		if (!store || this.disposed) return
		const tabs: SavedTab[] = []
		let active = -1
		for (const tab of browser.tabs) {
			if (tab.owner !== 'person' || tab.agentSiteRules || tab.view.webContents.isDestroyed())
				continue
			const url = restorableAddress(tabUrl(tab), this.rules(sessionId))
			if (!url) continue
			if (tab.id === browser.active) browser.personActive = tab.id
			if (tab.id === browser.personActive) active = tabs.length
			tabs.push({ url, title: tab.title.slice(0, 512) })
		}
		const saved = tabs.length ? JSON.stringify({ tabs, active: Math.max(0, active) }) : ''
		if (saved === browser.saved) return
		browser.saved = saved
		const key = browserTabsKey(sessionId)
		if (saved) store.set(key, saved)
		else store.remove(key)
	}

	private activateRestored(sessionId: string, tab: Tab): boolean {
		const restored = tab.restored
		if (!restored?.dormant) return false
		const url = restorableAddress(restored.url, this.rules(sessionId))
		if (!url) {
			this.closeTab(sessionId, tab.id)
			return true
		}
		restored.dormant = false
		void tab.view.webContents.loadURL(url).catch(() => {
			if (tab.restored !== restored || !this.browsers.get(sessionId)?.tabs.includes(tab)) return
			restored.dormant = true
			this.refreshPlacement(sessionId)
			this.emit(sessionId)
		})
		return true
	}

	private tabOfContents(
		webContentsId: number | undefined,
	): { sessionId: string; tab: Tab } | undefined {
		if (webContentsId === undefined) return undefined
		for (const [sessionId, browser] of this.browsers) {
			const tab = browser.tabs.find((candidate) => candidate.view.webContents.id === webContentsId)
			if (tab) return { sessionId, tab }
		}
		return undefined
	}

	/**
	 * Whether a request is cancelled, or undefined when none of this window's tabs asked. A file is
	 * judged by the work folder of the conversation whose tab asked. The agent's site rules are a
	 * second layer under the engine's own: a page of an agent's tab may not be taken to a site the
	 * rules shut, whatever asked for it. Only a page (the main frame or a frame in it) is judged; a
	 * script or image from another host is not a visit.
	 */
	judgeRequest(details: {
		url: string
		webContentsId?: number
		resourceType?: string
	}): boolean | undefined {
		const asked = this.tabOfContents(details.webContentsId)
		if (!asked) return undefined
		const blocked =
			details.url.startsWith('file:') && !fileAllowed(details.url, this.rules(asked.sessionId))
		const shut =
			(asked.tab.owner === 'agent' || asked.tab.agentSiteRules === true) &&
			(details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') &&
			!siteAllowed(details.url, this.browser(asked.sessionId).agentSites)
		return blocked || shut
	}

	/** Shuts a partition's doors once: permissions, downloads and files outside the work folder. */
	private guard(sessionId: string, owner: BrowserTabOwner = 'person'): string {
		const scope = this.deps.cookieScope()
		const partition =
			owner === 'agent' ? agentPartitionOf(scope, sessionId) : partitionOf(scope, sessionId)
		if (this.guarded.has(partition)) return partition
		this.guarded.add(partition)
		const ses = this.deps.sessionOf(partition)
		ses.setPermissionCheckHandler(() => false)
		ses.setDevicePermissionHandler(() => false)
		// One handler per session, however many windows share it: Electron keeps only the last handler
		// set on a session, so each window joins a registry and the one handler asks them all.
		let peers = hostsOfSession.get(ses)
		if (peers) {
			peers.add(this)
			return partition
		}
		peers = new Set([this])
		hostsOfSession.set(ses, peers)
		knownSessions.add(new WeakRef(ses))
		const hosts = peers
		// Nothing is ever granted. A camera or microphone asked for is noted, so the person is told.
		ses.setPermissionRequestHandler((contents, permission, callback, details) => {
			callback(false)
			if (permission !== 'media') return
			const types = (details as { mediaTypes?: readonly string[] } | undefined)?.mediaTypes
			for (const host of hosts) if (host.noteRefusedMedia(contents?.id, types)) break
		})
		ses.on('will-download', (event, item, contents) => {
			for (const host of hosts) {
				const allowed = host.judgeDownload(item, contents?.id)
				if (allowed === true) return
				if (allowed === false) break
			}
			event.preventDefault()
		})
		ses.webRequest.onBeforeRequest((details, callback) => {
			let verdict: boolean | undefined
			for (const host of hosts) {
				verdict = host.judgeRequest(details)
				if (verdict !== undefined) break
			}
			// A request from no known tab may load no file.
			callback({ cancel: verdict ?? details.url.startsWith('file:') })
		})
		return partition
	}

	/** Whether one of this window's tabs asked for a camera or microphone; it is refused either way. */
	noteRefusedMedia(webContentsId: number | undefined, types?: readonly string[]): boolean {
		const asked = this.tabOfContents(webContentsId)
		if (!asked) return false
		const { tab } = asked
		const camera = !types?.length || types.includes('video')
		const microphone = !types?.length || types.includes('audio')
		const before = tab.refused
		tab.refused =
			(camera && microphone) ||
			(before !== undefined && before !== (camera ? 'camera' : 'microphone'))
				? 'camera and microphone'
				: camera
					? 'camera'
					: 'microphone'
		if (tab.refused !== before) this.emit(asked.sessionId)
		return true
	}

	/**
	 * Whether a file one of this window's tabs offers may be saved: only from the person's own space,
	 * and only where they say. Undefined when none of this window's tabs offered it. A refusal in a tab
	 * Namzu holds is told to whoever drives it; in a tab the person holds, to the person.
	 */
	judgeDownload(item: DownloadItem, webContentsId: number | undefined): boolean | undefined {
		const asked = this.tabOfContents(webContentsId)
		if (!asked) return undefined
		const { sessionId, tab } = asked
		const name = basename(item.getFilename()) || 'download'
		const saving = this.deps.saving
		if (agentHolds(tab)) {
			void this.tell({
				kind: 'download-refused',
				sessionId,
				tabId: tab.id,
				name: name.slice(0, 200),
			})
			return false
		}
		if (!personsSpace(tab) || !saving) {
			this.refuse(sessionId, 'This tab can’t download files.')
			return false
		}
		const folder = saving.folder()
		saving.ask(item, join(folder, name))
		const download = this.addDownload(sessionId, {
			view: {
				id: randomUUID(),
				name,
				state: 'progressing',
				received: 0,
				total: item.getTotalBytes(),
			},
			item,
		})
		const chosen = () => {
			const path = item.getSavePath()
			if (path) download.view.name = basename(path)
			return path
		}
		item.on('updated', (_event, state) => {
			chosen()
			// A broken transfer is reported here and never finishes by itself, and nothing resumes it.
			if (state === 'interrupted') {
				if (download.view.state !== 'progressing') return
				download.view.state = 'failed'
				item.cancel()
				this.emit(sessionId)
				return
			}
			download.view.received = item.getReceivedBytes()
			download.view.total = item.getTotalBytes()
			this.emit(sessionId)
		})
		item.once('done', (_event, state) => {
			// A tab that was opened only to fetch this file has nothing to show.
			if (tab.awaitsPage && this.browsers.get(sessionId)?.tabs.includes(tab))
				this.closeTab(sessionId, tab.id)
			download.item = undefined
			const path = chosen()
			const browser = this.browsers.get(sessionId)
			if (!browser) return
			// A broken one is called off above and keeps the line that says it failed.
			if (state === 'cancelled' && download.view.state !== 'failed') {
				browser.downloads = browser.downloads?.filter((entry) => entry !== download)
			} else if (state === 'completed') {
				download.path = path
				download.view.state = 'done'
				download.view.received = item.getReceivedBytes()
				if (dirname(path) === folder) download.view.inDownloads = true
				saving.finished?.(path)
			} else download.view.state = 'failed'
			this.trimDownloads(browser, download)
			this.emit(sessionId)
		})
		return true
	}

	private addDownload(sessionId: string, download: Download): Download {
		const browser = this.browser(sessionId)
		browser.downloads = [...(browser.downloads ?? []), download]
		this.trimDownloads(browser, download)
		this.emit(sessionId)
		return download
	}

	/**
	 * Takes the oldest finished lines past the limit, never the one that just changed. A file still
	 * coming keeps its line, so the list can be longer for a while.
	 */
	private trimDownloads(browser: Browser, latest: Download): void {
		const downloads = [...(browser.downloads ?? [])]
		while (downloads.length > MAX_DOWNLOADS) {
			const finished = downloads.findIndex(
				(entry) => entry !== latest && entry.view.state !== 'progressing',
			)
			if (finished < 0) break
			downloads.splice(finished, 1)
		}
		browser.downloads = downloads
	}

	private actOnDownload(sessionId: string, id: string, action: 'stop' | 'show' | 'remove'): void {
		const browser = this.browser(sessionId)
		const download = browser.downloads?.find((entry) => entry.view.id === id)
		if (!download) return
		if (action === 'stop') download.item?.cancel()
		else if (action === 'show') {
			if (download.path) this.deps.saving?.show(download.path)
		} else if (download.view.state !== 'progressing')
			browser.downloads = browser.downloads?.filter((entry) => entry !== download)
	}

	private view(sessionId: string): BrowserPaneState {
		const browser = this.browser(sessionId)
		return {
			sessionId,
			tabs: browser.tabs.map((tab): BrowserTabView => {
				const contents = tab.view.webContents
				const url = tabUrl(tab)
				return {
					id: tab.id,
					title: tab.title || addressText(url) || 'New tab',
					address: addressText(url),
					loading: tab.loading,
					...(tab.restored?.dormant ? { dormant: true } : {}),
					canGoBack: contents.navigationHistory.canGoBack(),
					canGoForward: contents.navigationHistory.canGoForward(),
					owner: tab.owner,
					...(tab.agentSiteRules ? { agentRules: true } : {}),
					...zoomOf(contents),
					...(tab.device ? { device: tab.device } : {}),
					...(tab.find ? { found: { ...tab.find } } : {}),
					...(tab.error ? { error: { ...tab.error } } : {}),
					...(tab.icon ? { favicon: tab.icon.data } : {}),
					...(tab.audible ? { audible: true } : {}),
					...(contents.isAudioMuted() ? { muted: true } : {}),
					...(tab.refused ? { refused: tab.refused } : {}),
					...(tab.owner === 'agent'
						? { control: tab.control, ...(tab.working ? { working: true } : {}) }
						: {}),
				}
			}),
			...(browser.active ? { active: browser.active } : {}),
			...(browser.notice ? { notice: browser.notice } : {}),
			// A picture of a page never lies over the card that says there is none.
			...(browser.still && !browser.tabs.some((tab) => tab.id === browser.active && tab.error)
				? { still: browser.still }
				: {}),
			...(browser.downloads?.length
				? { downloads: browser.downloads.map((download) => ({ ...download.view })) }
				: {}),
		}
	}

	private emit(sessionId: string): void {
		if (!this.disposed && this.browsers.has(sessionId)) this.deps.send(this.view(sessionId))
	}

	private refuse(sessionId: string, reason: string): void {
		this.browser(sessionId).notice = reason
		this.emit(sessionId)
	}

	private watch(sessionId: string, tab: Tab): void {
		const contents: WebContents = tab.view.webContents
		contents.on('before-input-event', (event, input) => {
			// While Namzu holds the tab every key is the page's: its own calls press keys too, and none
			// of them may work the pane.
			if (this.attached?.tab !== tab || input.isComposing || agentHolds(tab)) return
			const pressed = {
				key: input.key,
				code: input.code,
				ctrlKey: input.control,
				metaKey: input.meta,
				shiftKey: input.shift,
				altKey: input.alt,
				getModifierState: () => input.modifiers.includes('altGr'),
			}
			const mac = process.platform === 'darwin'
			const action = paneFocusChord(pressed, mac)
			const shortcuts = this.deps.shortcuts?.()
			const chord = action ? undefined : pageChord(pressed, mac, shortcuts)
			if (!action && !chord) {
				// A letter put on a command still types in the page.
				if (!keyIsForTyping(pressed))
					this.browserKey(event, input, sessionId, tab, browserChord(pressed, mac, shortcuts))
				return
			}
			// A tab of Namzu's space keeps its size, and the keys stay the page's.
			if (chord && 'zoom' in chord && !tabTakesViewSize(sizedAs(tab))) return
			event.preventDefault()
			const window = this.deps.window
			if (input.type !== 'keyDown' || window.isDestroyed()) return
			if (chord && 'zoom' in chord) {
				this.zoom(sessionId, tab, chord.zoom)
				return
			}
			const renderer = window.webContents
			// Send the matched action to the app page. The guest supplies no script or event data.
			renderer.focus()
			void renderer
				.executeJavaScript(
					`window.dispatchEvent(new CustomEvent(${JSON.stringify(chord ? BROWSER_PANE_FIND_EVENT : BROWSER_PANE_FOCUS_EVENT)}, { detail: ${JSON.stringify(chord ? chord.find : action)} }))`,
				)
				.catch(() => undefined)
		})
		const changed = () => this.emit(sessionId)
		contents.on('context-menu', (_event, params) => {
			// A click Namzu makes opens no menu in front of the person.
			if (agentHolds(tab) || this.attached?.tab !== tab) return
			this.pageMenu(sessionId, tab, params)
		})
		let icons = 0
		contents.on('page-favicon-updated', (_event, urls) => {
			const asked = ++icons
			const origin = originOf(contents.getURL())
			void pageIcon(contents, urls).then((data) => {
				if (asked !== icons || !data || contents.isDestroyed()) return
				// The page has moved to another site while the picture was fetched.
				if (originOf(contents.getURL()) !== origin) return
				tab.icon = { data, origin }
				changed()
			})
		})
		contents.on('audio-state-changed', (event) => {
			tab.audible = event.audible
			changed()
		})
		const save = () => {
			const browser = this.browsers.get(sessionId)
			if (tab.owner === 'person' && browser?.tabs.includes(tab)) this.saveTabs(sessionId, browser)
			changed()
		}
		contents.on('page-title-updated', (_event, title) => {
			tab.title = title
			save()
		})
		contents.on('did-start-loading', () => {
			tab.loading = true
			changed()
		})
		contents.on('did-stop-loading', () => {
			tab.loading = false
			changed()
		})
		// A page read again is looked through again for the same words.
		contents.on('did-finish-load', () => {
			if (tab.find) contents.findInPage(tab.find.text, { findNext: true })
		})
		// A new document starts at the pane's own size; the chosen one is put back on it.
		contents.on('dom-ready', () => this.emulate(tab))
		contents.on('found-in-page', (_event, result) => {
			if (!tab.find || !result.finalUpdate) return
			tab.find = { ...tab.find, count: result.matches, at: result.activeMatchOrdinal }
			changed()
		})
		// Counts what was committed or failed, so a late answer about one page does not land on the next.
		let commits = 0
		let status = 0
		// The address last shown: reading it again keeps its title, which the engine does not repeat.
		let committed = ''
		contents.on('did-navigate', (_event, _url, code) => {
			commits++
			status = code
			const url = contents.getURL()
			if (url !== committed && tab.restored?.url !== url) tab.title = ''
			committed = url
			tab.restored = undefined
			tab.refused = undefined
			tab.awaitsPage = false
			if (tab.icon && tab.icon.origin !== originOf(contents.getURL())) tab.icon = undefined
			if (tab.find) tab.find = { ...tab.find, count: 0, at: 0 }
			this.emulate(tab)
			if (tab.error) {
				tab.error = undefined
				this.refreshPlacement(sessionId)
			}
			save()
		})
		contents.on('did-navigate-in-page', () => {
			committed = contents.getURL()
			save()
		})
		contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
			// -3 is a load that was called off: another address, a download, staying on the page.
			if (!isMainFrame || code === -3) return
			commits++
			status = 0
			// The title and picture are still the previous page's: the address says what this tab is now.
			tab.title = ''
			tab.icon = undefined
			icons++
			committed = ''
			tab.awaitsPage = false
			this.fail(sessionId, tab, {
				kind: failureKind(code, url),
				host: hostOf(url),
				code: description,
			})
			save()
		})
		// An error status with nothing in the page would show as a blank rectangle.
		contents.on('did-finish-load', () => {
			if (status < 400) return
			const asked = commits
			const code = `HTTP ${status}`
			void contents
				.executeJavaScriptInIsolatedWorld(PANE_WORLD, [{ code: EMPTY_PAGE }])
				.then((empty) => {
					if (empty !== true || asked !== commits || contents.isDestroyed()) return
					this.fail(sessionId, tab, { kind: 'empty', host: hostOf(contents.getURL()), code })
				})
				.catch(() => undefined)
		})
		// preventDefault here means leave: the page's own wish to stay is set aside.
		contents.on('will-prevent-unload', (event) => {
			if (this.mayLeave(sessionId, tab)) event.preventDefault()
		})
		const guardNavigation = (event: { preventDefault: () => void }, url: string) => {
			if (url === 'about:blank') return
			const found = resolveAddress(url, this.rules(sessionId))
			if (!found.ok) {
				event.preventDefault()
				this.refuse(sessionId, found.reason)
			} else if (
				(tab.owner === 'agent' || tab.agentSiteRules) &&
				!siteAllowed(found.url, this.browser(sessionId).agentSites)
			) {
				event.preventDefault()
				this.refuse(sessionId, 'This site is not open to Namzu here.')
			}
		}
		contents.on('will-navigate', (event, url) => guardNavigation(event, url))
		contents.on('will-redirect', (event, url) => guardNavigation(event, url))
		// A page that asks for a window gets a tab in this pane, never a window.
		// A popup follows whoever controls its opener when it is created.
		contents.setWindowOpenHandler(({ url }) => {
			if (tab.owner === 'agent' && tab.control === 'agent') {
				this.createAgent(sessionId, url, tab.id)
				return { action: 'deny' }
			}
			// A sign-in popup is opened empty and pointed at its provider by the page afterwards, or
			// reports back to the page that opened it. Opening the address as a fresh tab loses both
			// (the tab stays blank), so the new tab is the popup itself: it keeps its opener and any
			// posted form. The address is still judged first.
			const blank = url === '' || url === 'about:blank'
			if (!blank) {
				const found = resolveAddress(url, this.rules(sessionId))
				if (!found.ok) {
					this.refuse(sessionId, found.reason)
					return { action: 'deny' }
				}
				if (
					(tab.owner === 'agent' || tab.agentSiteRules) &&
					!siteAllowed(found.url, this.browser(sessionId).agentSites)
				) {
					this.refuse(sessionId, 'This site is not open to Namzu here.')
					return { action: 'deny' }
				}
			}
			const own = this.browser(sessionId).tabs.filter((other) => other.owner === 'person')
			if (own.length >= MAX_TABS) {
				this.refuse(sessionId, 'Close a tab before opening another.')
				return { action: 'deny' }
			}
			const space = tab.owner === 'agent' || tab.agentSiteRules === true
			return {
				action: 'allow',
				// Electron has made the popup's page by now and takes no other in its place.
				createWindow: (options) => {
					const made = (options as { webContents?: WebContents }).webContents
					const popup = this.create(sessionId, undefined, space, made) as Tab
					popup.awaitsPage = !blank
					popup.opener = tab.id
					// The popup is in front now: it takes the opener's place on screen.
					this.refreshPlacement(sessionId)
					const shown = popup.view.webContents
					// A page that closes its own window takes its tab with it.
					shown.once('destroyed', () => {
						if (this.browsers.get(sessionId)?.tabs.includes(popup))
							this.closeTab(sessionId, popup.id)
					})
					return shown
				},
			}
		})
		contents.on('render-process-gone', (_event, details) => {
			tab.loading = false
			if (details?.reason === 'clean-exit') return changed()
			commits++
			status = 0
			this.fail(sessionId, tab, { kind: 'crash', host: hostOf(tabUrl(tab)) })
		})
	}

	/** A browser key pressed while a page has the keyboard. */
	private browserKey(
		event: { preventDefault(): void },
		input: { type: string; isAutoRepeat?: boolean },
		sessionId: string,
		tab: Tab,
		chord: BrowserChord | undefined,
	): void {
		if (!chord) return
		event.preventDefault()
		if (input.type !== 'keyDown' || this.deps.window.isDestroyed()) return
		if (input.isAutoRepeat && ['close', 'new-tab', 'reopen'].includes(chord.do)) return
		this.runChord(sessionId, chord)
		this.refreshPlacement(sessionId)
		this.emit(sessionId)
		if (chord.do === 'reload' || chord.do === 'hard-reload') return
		// The keyboard stays in the pane: in the page now in front, else in the address bar.
		const next = this.activeTab(sessionId)
		const toBar =
			chord.do === 'address' || chord.do === 'new-tab' || !next || this.attached?.tab !== next
		if (!toBar && !agentHolds(next)) next.view.webContents.focus()
		else this.tellWindow(BROWSER_PANE_ADDRESS_EVENT)
	}

	/** Gives the app page the keyboard and an event of ours. The guest supplies no script or data. */
	private tellWindow(name: string, detail?: string): void {
		const renderer = this.deps.window.webContents
		renderer.focus()
		void renderer
			.executeJavaScript(
				`window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, { detail: ${JSON.stringify(detail ?? null)} }))`,
			)
			.catch(() => undefined)
	}

	private runChord(sessionId: string, chord: BrowserChord): void {
		const browser = this.browser(sessionId)
		const active = this.activeTab(sessionId)
		const at = active ? browser.tabs.indexOf(active) : -1
		const count = browser.tabs.length
		switch (chord.do) {
			case 'address':
				break
			case 'new-tab':
				this.create(sessionId)
				break
			case 'reopen':
				this.reopen(sessionId)
				break
			case 'close':
				if (active) this.closeByPerson(sessionId, active.id)
				break
			case 'reload':
			case 'hard-reload':
				if (active) this.reload(sessionId, active, chord.do === 'hard-reload')
				break
			case 'next':
			case 'previous': {
				const step = chord.do === 'next' ? 1 : -1
				const target = browser.tabs[(Math.max(at, 0) + step + count) % count]
				if (target) this.choose(sessionId, target)
				break
			}
			case 'select': {
				const target = browser.tabs[chord.number >= 9 ? count - 1 : chord.number - 1]
				if (target) this.choose(sessionId, target)
				break
			}
		}
	}

	private choose(sessionId: string, tab: Tab): void {
		const browser = this.browser(sessionId)
		browser.active = tab.id
		this.activateRestored(sessionId, tab)
		if (tab.owner === 'person') this.saveTabs(sessionId, browser)
	}

	private move(sessionId: string, tabId: string, to: number): void {
		const browser = this.browser(sessionId)
		const from = browser.tabs.findIndex((tab) => tab.id === tabId)
		if (from < 0 || to < 0 || to >= browser.tabs.length || to === from) return
		const [tab] = browser.tabs.splice(from, 1)
		if (tab) browser.tabs.splice(to, 0, tab)
		this.saveTabs(sessionId, browser)
	}

	/** Closes a tab the person asked to close, keeping the address of one of their own. */
	private closeByPerson(sessionId: string, tabId: string): void {
		const browser = this.browser(sessionId)
		const tab = browser.tabs.find((candidate) => candidate.id === tabId)
		if (!tab) return
		if (personsSpace(tab) && !tab.view.webContents.isDestroyed()) {
			const url = tabUrl(tab)
			if (restorableAddress(url, this.rules(sessionId))) {
				// Kept in memory only, so with its search words; what goes to disk is stripped.
				const address = new URL(url)
				address.username = ''
				address.password = ''
				browser.closed = [...(browser.closed ?? []), address.href].slice(-MAX_CLOSED_TABS)
			}
		}
		this.closeTab(sessionId, tabId)
	}

	private reopen(sessionId: string): void {
		const browser = this.browser(sessionId)
		const url = browser.closed?.at(-1)
		if (url && this.create(sessionId, url)) browser.closed?.pop()
	}

	private reload(sessionId: string, tab: Tab, hard: boolean): void {
		if (this.activateRestored(sessionId, tab)) return
		if (hard) tab.view.webContents.reloadIgnoringCache()
		else tab.view.webContents.reload()
	}

	/** The menu of a right click in a page. Every line is the person's own act on their own page. */
	private pageMenu(sessionId: string, tab: Tab, params: ContextMenuParams): void {
		const contents = tab.view.webContents
		const items = buildPageMenu(params, {
			mac: process.platform === 'darwin',
			spellcheck: contents.session.spellCheckerEnabled,
			saves: personsSpace(tab) && this.deps.saving !== undefined,
			openInTab: (url) => {
				const space = tab.owner === 'agent' || tab.agentSiteRules === true
				const found = resolveAddress(url, this.rules(sessionId))
				if (space && found.ok && !siteAllowed(found.url, this.browser(sessionId).agentSites)) {
					this.refuse(sessionId, 'This site is not open to Namzu here.')
					return
				}
				const front = this.browser(sessionId).active
				const opened = this.create(sessionId, url, space)
				if (!opened) return
				// A link to a file leaves nothing to show: the tab goes once the file is dealt with.
				opened.awaitsPage = true
				// Behind the page being read, as a browser opens a link from its menu.
				this.browser(sessionId).active = front
				this.emit(sessionId)
			},
			...(this.deps.openOutside ? { openOutside: this.deps.openOutside } : {}),
			...(this.deps.copyText ? { copyText: this.deps.copyText } : {}),
			contents,
		})
		if (!items.length) return
		this.deps.popupMenu?.(
			items.map((item) =>
				'type' in item
					? item
					: {
							...item,
							// The menu can outlast its page, as when a popup closes under it.
							click: () => {
								if (!contents.isDestroyed()) item.click()
							},
						},
			),
		)
	}

	/** A picture of the page as the person sees it, saved where they say. */
	private async savePicture(sessionId: string): Promise<void> {
		const tab = this.activeTab(sessionId)
		const saving = this.deps.saving
		if (!tab || !saving) return
		try {
			const frozen = this.browser(sessionId).frozen
			// A menu over the pane has the page off the screen; the picture taken then is the page.
			const image =
				this.attached?.tab !== tab && frozen?.tabId === tab.id
					? frozen.image
					: await tab.view.webContents.capturePage()
			if (image.isEmpty()) throw new Error('empty')
			const path = await saving.picture('screenshot.png', image.toPNG())
			if (!path || this.disposed || !this.browsers.has(sessionId)) return
			saving.finished?.(path)
			this.addDownload(sessionId, {
				view: {
					id: randomUUID(),
					name: basename(path),
					state: 'done',
					received: 0,
					total: 0,
					...(dirname(path) === saving.folder() ? { inDownloads: true } : {}),
				},
				path,
			})
		} catch {
			if (this.browsers.has(sessionId)) this.refuse(sessionId, CANNOT_SAVE_PICTURE)
		}
	}

	private fail(sessionId: string, tab: Tab, error: BrowserPageError): void {
		if (!this.browsers.get(sessionId)?.tabs.includes(tab)) return
		tab.error = error
		this.refreshPlacement(sessionId)
		this.emit(sessionId)
	}

	/**
	 * Whether a page that says it has unsaved changes is left. A tab Namzu drives leaves at once: a
	 * question nobody is watching would hold the turn. A page in the pane asks the person. Any other
	 * page stays, since there is nobody to ask about it.
	 */
	private mayLeave(sessionId: string, tab: Tab): boolean {
		if (tab.owner === 'agent' && tab.control === 'agent') return true
		// A menu over the pane takes the page off the screen; its picture stands in.
		const covered =
			this.browsers.get(sessionId)?.still !== undefined && this.activeTab(sessionId) === tab
		if (this.attached?.tab !== tab && !covered) return false
		return this.deps.askToLeave?.() ?? false
	}

	private create(
		sessionId: string,
		address?: string,
		agentSiteRules = false,
		popup?: WebContents,
	): Tab | undefined {
		const browser = this.browser(sessionId)
		const found = address ? resolveAddress(address, this.rules(sessionId)) : undefined
		if (found && !found.ok) {
			this.refuse(sessionId, found.reason)
			return undefined
		}
		if (browser.tabs.filter((tab) => tab.owner === 'person').length >= MAX_TABS) {
			this.refuse(sessionId, 'Close a tab before opening another.')
			return undefined
		}
		const tab = this.personTab(sessionId, agentSiteRules, popup)
		browser.tabs.push(tab)
		browser.active = tab.id
		browser.notice = undefined
		if (found?.ok) void tab.view.webContents.loadURL(found.url).catch(() => undefined)
		this.saveTabs(sessionId, browser)
		this.emit(sessionId)
		return tab
	}

	private personTab(sessionId: string, agentSiteRules = false, popup?: WebContents): Tab {
		const tab: Tab = {
			id: randomUUID(),
			view: this.deps.createView(this.guard(sessionId, agentSiteRules ? 'agent' : 'person'), popup),
			title: '',
			loading: false,
			owner: 'person',
			control: 'agent',
			...(agentSiteRules ? { agentSiteRules } : {}),
		}
		this.watch(sessionId, tab)
		return tab
	}

	/**
	 * Makes a tab for the agent. The page is put in the window at once, hidden, because a page that is
	 * not in the window cannot be captured; background throttling is off so it keeps running while
	 * nobody looks at it. Whoever drives it hears of the tab before the first address loads, so
	 * nothing the page does first is missed.
	 */
	private createAgent(sessionId: string, address?: string, opener?: string): Tab | undefined {
		const browser = this.browser(sessionId)
		const found = address ? resolveAddress(address, this.rules(sessionId)) : undefined
		if (found && !found.ok) {
			this.refuse(sessionId, found.reason)
			return undefined
		}
		if (found?.ok && !siteAllowed(found.url, browser.agentSites)) {
			this.refuse(sessionId, 'This site is not open to Namzu here.')
			return undefined
		}
		if (browser.tabs.filter((tab) => tab.owner === 'agent').length >= MAX_AGENT_BROWSER_TABS) {
			this.refuse(sessionId, 'Close one of the tabs Namzu opened before it opens another.')
			return undefined
		}
		const view = this.deps.createView(this.guard(sessionId, 'agent'))
		const tab: Tab = {
			id: randomUUID(),
			view,
			title: '',
			loading: false,
			owner: 'agent',
			control: 'agent',
			...(opener ? { opener } : {}),
		}
		view.webContents.setBackgroundThrottling(false)
		view.setVisible(false)
		view.setBounds({ ...HIDDEN_SIZE })
		if (!this.deps.window.isDestroyed()) this.deps.window.contentView.addChildView(view)
		browser.tabs.push(tab)
		// A tab Namzu opens stays behind the one in the pane, where the person may be typing. It comes
		// forward when it is asked to be shown; a popup of the page in the pane does at once.
		if (!browser.active || opener === browser.active) browser.active = tab.id
		browser.notice = undefined
		this.watch(sessionId, tab)
		this.refreshPlacement(sessionId)
		// A view with no page has nothing for a debugger to talk to, so every tab first holds a blank
		// page; whoever drives the tab is told after that and before the real address loads.
		tab.ready = view.webContents.loadURL('about:blank').catch(() => undefined)
		const heard = tab.ready.then(() =>
			this.tell({
				kind: 'added',
				sessionId,
				tabId: tab.id,
				...(opener ? { openerTabId: opener } : {}),
			}),
		)
		if (found?.ok) {
			const url = found.url
			void heard.then(() => {
				if (browser.tabs.includes(tab)) return view.webContents.loadURL(url).catch(() => undefined)
			})
		}
		this.emit(sessionId)
		return tab
	}

	/** Tells every listener; the returned promise settles when each has answered. */
	private tell(event: AgentTabEvent): Promise<void> {
		const answers: Promise<unknown>[] = []
		for (const listener of this.agentListeners) {
			try {
				answers.push(Promise.resolve(listener(event)))
			} catch {
				// A listener that fails does not stop the others or the tab.
			}
		}
		return Promise.allSettled(answers).then(() => undefined)
	}

	/** Puts the active tab where the renderer last asked for the page, after a change not made through `handle`. */
	private refreshPlacement(sessionId: string): void {
		if (this.placed?.sessionId === sessionId) this.place(sessionId, this.placed.bounds)
	}

	private activeTab(sessionId: string): Tab | undefined {
		const browser = this.browser(sessionId)
		return browser.tabs.find((tab) => tab.id === browser.active)
	}

	/** Takes whatever page is on screen off it. */
	private detach(): void {
		if (!this.attached) return
		const { tab } = this.attached
		this.attached = undefined
		// An agent's tab only hides: taking its view out of the window would stop it being captured.
		if (tab.owner === 'agent') {
			tab.view.setVisible(false)
			return
		}
		if (!this.deps.window.isDestroyed()) this.deps.window.contentView.removeChildView(tab.view)
	}

	/**
	 * A menu or dialog lies over the pane. The page is a view above the app's own page, so it would
	 * hide that menu: a picture of it is taken and sent to stand in, and the page steps aside until it
	 * is placed again.
	 */
	private async freeze(sessionId: string): Promise<void> {
		const browser = this.browser(sessionId)
		const tab = this.activeTab(sessionId)
		if (!tab || this.attached?.tab !== tab) return
		const token = ++this.stillToken
		let still: string | undefined
		let picture: NativeImage | undefined
		try {
			const image = await tab.view.webContents.capturePage()
			if (!image.isEmpty()) {
				picture = image
				still = `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`
			}
		} catch {
			// No picture: the area stays blank while the menu is open.
		}
		// A placing that arrived while the picture was taken says the page is wanted again.
		if (this.disposed || token !== this.stillToken) return
		// The conversation or the tab may have gone too.
		if (this.browsers.get(sessionId) !== browser || !browser.tabs.includes(tab)) return
		if (still) browser.still = still
		browser.frozen = picture ? { tabId: tab.id, image: picture } : undefined
		this.placed = undefined
		this.detach()
		this.emit(sessionId)
	}

	private place(sessionId: string, bounds: BrowserBounds | null): void {
		this.stillToken++
		const browser = this.browser(sessionId)
		const stale = browser.still !== undefined
		browser.still = undefined
		browser.frozen = undefined
		this.placed = bounds ? { sessionId, bounds } : undefined
		const tab = this.activeTab(sessionId)
		if (
			!bounds ||
			!tab ||
			tab.restored?.dormant ||
			tab.error ||
			bounds.width < 2 ||
			bounds.height < 2
		) {
			this.detach()
			// The window drops the picture only when it is told: a place request gets no answer.
			if (stale) this.emit(sessionId)
			return
		}
		if (this.attached?.tab !== tab) {
			this.detach()
			if (tab.owner === 'agent') tab.view.setVisible(true)
			else this.deps.window.contentView.addChildView(tab.view)
			this.attached = { sessionId, tab }
		}
		tab.view.setBounds({
			x: Math.round(bounds.x),
			y: Math.round(bounds.y),
			width: Math.round(bounds.width),
			height: Math.round(bounds.height),
		})
		this.emulate(tab)
		// The page is back where it was: the picture that stood in for it goes.
		if (stale) this.emit(sessionId)
		for (const waiting of [...this.showing]) waiting.look()
	}

	/**
	 * Whether the person would lose a page by this tab coming up: the one selected in this
	 * conversation that they took over, or the one on screen, of any conversation (the window has one),
	 * that they took over or have their cursor in.
	 */
	private personKeeps(sessionId: string, coming: Tab): boolean {
		return [this.activeTab(sessionId), this.attached?.tab].some(
			(tab) =>
				tab !== undefined &&
				tab !== coming &&
				(tab.control === 'person' ||
					(this.attached?.tab === tab && tab.view.webContents.isFocused())),
		)
	}

	/** Whether the person can see this tab's page: it is laid in a window that is up. */
	private onScreen(tab: Tab): boolean {
		const { window } = this.deps
		if (
			this.attached?.tab !== tab ||
			window.isDestroyed() ||
			!window.isVisible() ||
			window.isMinimized()
		)
			return false
		// A pane scrolled past the window's edge holds the page where nobody sees it.
		const { x, y, width, height } = tab.view.getBounds()
		const [across = 0, down = 0] = window.getContentSize()
		return x < across && y < down && x + width > 0 && y + height > 0
	}

	/**
	 * Asks for an agent's tab to be put in front of the person, and says whether it is. The window is
	 * never raised or focused. A person in the pane keeps it. Where the conversation's pane is not
	 * laid out, the tab is selected, so it is the one there when they look; where it is, the window
	 * decides, since only it knows where the person's cursor is.
	 */
	async presentAgentTab(sessionId: string, tabId: string): Promise<boolean> {
		const browser = this.browsers.get(sessionId)
		const tab = browser?.tabs.find((tab) => tab.id === tabId && tab.owner === 'agent')
		if (this.disposed || !browser || !tab) return false
		if (this.onScreen(tab)) return true
		// A pane that is not laid out is set to the tab for when they look, unless they took its own.
		if (this.placed?.sessionId !== sessionId && this.activeTab(sessionId)?.control !== 'person')
			browser.active = tab.id
		if (this.personKeeps(sessionId, tab)) return false
		const laid = new Promise<void>((resolve) => {
			const done = () => {
				clearTimeout(timer)
				this.showing.delete(waiting)
				resolve()
			}
			const waiting = {
				tab,
				look: () => {
					if (this.attached?.tab === tab) done()
				},
			}
			const timer = setTimeout(done, SHOW_WAIT_MS)
			this.showing.add(waiting)
		})
		this.deps.send({ ...this.view(sessionId), show: tab.id })
		await laid
		return this.onScreen(tab)
	}

	/**
	 * Lays the page out at the size the person chose, drawn to fit the rectangle it has on screen (the
	 * renderer gives the view a rectangle of that shape).
	 */
	private emulate(tab: Tab): void {
		const { device } = tab
		if (!device || tab.view.webContents.isDestroyed()) return
		const size = { width: device.width, height: device.height }
		tab.view.webContents.enableDeviceEmulation({
			screenPosition: device.mobile ? 'mobile' : 'desktop',
			screenSize: size,
			viewSize: size,
			viewPosition: { x: 0, y: 0 },
			deviceScaleFactor: 0,
			scale: Math.min(1, tab.view.getBounds().width / device.width),
		})
	}

	/** Lays the tab out as `device`, or at the pane's own size again. */
	private size(tab: Tab, device: Tab['device']): void {
		// The view takes the chosen size's shape from here on: what it had before is kept to go back to.
		if (device && !tab.device) tab.unsized = tab.view.getBounds()
		tab.device = device
		if (device) this.emulate(tab)
		else if (!tab.view.webContents.isDestroyed()) tab.view.webContents.disableDeviceEmulation()
	}

	/**
	 * Gives the view back the rectangle it had before a size was chosen, without waiting for the
	 * renderer, which places it again once it has drawn the pane.
	 */
	private unshape(tab: Tab): void {
		const bounds = tab.unsized
		if (!bounds || tab.view.webContents.isDestroyed()) return
		tab.view.setBounds(bounds)
		if (this.attached?.tab === tab && this.placed) this.placed = { ...this.placed, bounds }
	}

	private zoom(sessionId: string, tab: Tab, step: 'in' | 'out' | 'reset'): void {
		const contents = tab.view.webContents
		contents.setZoomFactor(zoomStep(contents.getZoomFactor(), step))
		this.emit(sessionId)
	}

	private find(tab: Tab, text: string, back: boolean): void {
		const contents = tab.view.webContents
		if (!text) {
			tab.find = undefined
			contents.stopFindInPage('clearSelection')
			return
		}
		if (tab.find?.text !== text) {
			tab.find = { text, count: 0, at: 0 }
			contents.findInPage(text, { findNext: true })
		} else contents.findInPage(text, { forward: !back, findNext: false })
	}

	private closeTab(sessionId: string, tabId: string): void {
		const browser = this.browser(sessionId)
		const at = browser.tabs.findIndex((tab) => tab.id === tabId)
		const tab = browser.tabs[at]
		if (!tab) return
		if (tab.workingTimer) clearTimeout(tab.workingTimer)
		if (this.attached?.tab === tab) this.detach()
		browser.tabs.splice(at, 1)
		if (browser.frozen?.tabId === tabId) {
			browser.frozen = undefined
			browser.still = undefined
		}
		if (browser.active === tabId) {
			const opener = browser.tabs.find((other) => other.id === tab.opener)
			browser.active = (opener ?? browser.tabs[at] ?? browser.tabs[at - 1])?.id
		}
		if (tab.owner === 'agent') {
			if (!this.deps.window.isDestroyed()) this.deps.window.contentView.removeChildView(tab.view)
			void this.tell({ kind: 'closed', sessionId, tabId })
		}
		// A page that closed its own window has no contents left here.
		if (tab.view.webContents?.isDestroyed() === false) tab.view.webContents.close()
		if (tab.owner === 'person') this.saveTabs(sessionId, browser)
		// A tab can close on its own: the one now in front is put where it was.
		this.refreshPlacement(sessionId)
		this.emit(sessionId)
	}

	/** Subscribes to what happens to the agent's tabs. Returns the way to stop. */
	subscribeAgent(listener: (event: AgentTabEvent) => void | Promise<void>): () => void {
		this.agentListeners.add(listener)
		return () => this.agentListeners.delete(listener)
	}

	/** Whether this window holds any tab of the conversation. */
	holds(sessionId: string): boolean {
		return (this.browsers.get(sessionId)?.tabs.length ?? 0) > 0
	}

	/** Whether this window has had the conversation's pane, with or without a tab in it. */
	knows(sessionId: string): boolean {
		return this.browsers.has(sessionId)
	}

	/** The conversations that have an agent tab in this window. */
	conversations(): string[] {
		return [...this.browsers]
			.filter(([, browser]) => browser.tabs.some((tab) => tab.owner === 'agent'))
			.map(([sessionId]) => sessionId)
	}

	/** The address rules of a conversation, for the one who checks an address before it is loaded. */
	addressRules(sessionId: string): AddressRules {
		return this.rules(sessionId)
	}

	/** The site rules that bind the agent's tabs in this conversation, if the agent set any. */
	agentSites(sessionId: string): SiteRules | undefined {
		return this.browsers.get(sessionId)?.agentSites
	}

	/** An agent's tab of this conversation. A tab of the person's, or of another conversation, is not found. */
	agentTab(sessionId: string, tabId: string): AgentTabHandle | undefined {
		const tab = this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
		return tab?.owner === 'agent' ? this.handleOf(tab) : undefined
	}

	agentTabs(sessionId: string): AgentTabHandle[] {
		return (this.browsers.get(sessionId)?.tabs ?? [])
			.filter((tab) => tab.owner === 'agent')
			.map((tab) => this.handleOf(tab))
	}

	private handleOf(tab: Tab): AgentTabHandle {
		return {
			id: tab.id,
			contents: tab.view.webContents,
			ready: tab.ready ?? Promise.resolve(),
			revealInCorner: () => this.revealInCorner(tab),
		}
	}

	/**
	 * Shows a tab's view at its own size with only its top-left pixel inside the window's content area, in
	 * the bottom-right corner. Chromium makes no frame for a view that is never drawn, and a view wholly
	 * outside the window is not drawn (nor is one hidden); one with a pixel inside is drawn at its full size
	 * and the window clips the rest, so what a person can see of it is that one pixel for the length of a
	 * capture. The window's children keep their order, focus and the active tab do not move. The undo puts
	 * the view back hidden at the size and place it had, unless the person has since put the tab on screen.
	 * Calls overlap: the view is put back when the last one is undone.
	 */
	private revealInCorner(tab: Tab): (() => void) | undefined {
		const { view } = tab
		const { window } = this.deps
		if (this.attached?.tab === tab || view.webContents.isDestroyed() || window.isDestroyed())
			return undefined
		if (!tab.revealed) {
			tab.revealed = { count: 0, bounds: view.getBounds() }
			const { width, height } = tab.revealed.bounds
			const [windowWidth, windowHeight] = window.getContentSize()
			view.setBounds({
				x: Math.max(0, (windowWidth ?? 1) - 1),
				y: Math.max(0, (windowHeight ?? 1) - 1),
				width,
				height,
			})
			view.setVisible(true)
		}
		tab.revealed.count++
		let undone = false
		return () => {
			if (undone) return
			undone = true
			const shown = tab.revealed
			if (!shown || --shown.count > 0) return
			tab.revealed = undefined
			// A tab that was put on screen meanwhile has its own place and is left where it was put.
			if (this.attached?.tab === tab || view.webContents.isDestroyed() || window.isDestroyed())
				return
			view.setVisible(false)
			view.setBounds(shown.bounds)
		}
	}

	/**
	 * Opens a tab for the agent, or reuses the one it has. `sites` binds every agent tab of the
	 * conversation from now on (left alone when not given). A refused open names why.
	 */
	openAgentTab(
		sessionId: string,
		sites?: SiteRules,
	): { ok: true; tab: AgentTabHandle; reused: boolean } | { ok: false; reason: AgentTabRefusal } {
		if (this.disposed) return { ok: false, reason: 'tab-cap' }
		const browser = this.browser(sessionId)
		// Rules bind from the first open that gives them. While the same engine holds the tabs a
		// later open may only tighten them: rules that would reach a site the first set shut are
		// ignored. They start again when the engine lets go, goes away, or the conversation ends.
		if (
			sites !== undefined &&
			(browser.agentSites === undefined || siteRulesTighten(browser.agentSites, sites))
		)
			browser.agentSites = sites
		const have = this.agentTabs(sessionId)
		const first = have[0]
		if (first) return { ok: true, tab: first, reused: true }
		const tab = this.createAgent(sessionId)
		return tab
			? {
					ok: true,
					tab: this.handleOf(tab),
					reused: false,
				}
			: { ok: false, reason: 'tab-cap' }
	}

	/** Creates another agent tab under the same conversation's rules and cap. */
	newAgentTab(sessionId: string, address?: string): AgentTabHandle | undefined {
		if (this.disposed) return undefined
		const tab = this.createAgent(sessionId, address)
		return tab ? this.handleOf(tab) : undefined
	}

	closeAgentTab(sessionId: string, tabId: string): void {
		if (this.agentTab(sessionId, tabId)) this.closeTab(sessionId, tabId)
	}

	/** The engine let go, or the conversation ended, or a setting that changes the agent's tabs did: its site rules start again. */
	forgetAgentSites(sessionId: string): void {
		const browser = this.browsers.get(sessionId)
		if (browser) browser.agentSites = undefined
	}

	closeAgentTabs(sessionId: string): void {
		for (const tab of this.agentTabs(sessionId)) this.closeTab(sessionId, tab.id)
	}

	/** Who holds the tab; undefined for a tab that is not the agent's. */
	control(sessionId: string, tabId: string): BrowserTabControl | undefined {
		const tab = this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
		return tab?.owner === 'agent' ? tab.control : undefined
	}

	/**
	 * The person takes an agent's tab (`person`: the agent's calls are refused) or hands it back
	 * (`agent`). The renderer's controls for it call this.
	 */
	setControl(sessionId: string, tabId: string, control: BrowserTabControl): boolean {
		const tab = this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
		if (!tab || tab.owner !== 'agent') return false
		if (tab.control !== control) {
			tab.control = control
			// Namzu drives its page at its own size again before it is told it may.
			if (control === 'agent' && tab.device) {
				this.size(tab, undefined)
				this.unshape(tab)
			}
			void this.tell({ kind: 'control', sessionId, tabId, control })
			this.emit(sessionId)
		}
		return true
	}

	/**
	 * The agent has a call on the tab (`true`) or its last call ended (`false`; the mark stays a moment
	 * longer). The renderer shows it beside the agent's marker. Nothing about the call is kept.
	 */
	setWorking(sessionId: string, tabId: string, working: boolean): void {
		if (this.disposed) return
		const tab = this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
		if (!tab || tab.owner !== 'agent') return
		if (tab.workingTimer) clearTimeout(tab.workingTimer)
		tab.workingTimer = undefined
		if (working) {
			if (!tab.working) {
				tab.working = true
				this.emit(sessionId)
			}
			return
		}
		if (!tab.working) return
		tab.workingTimer = setTimeout(() => {
			tab.workingTimer = undefined
			tab.working = false
			this.emit(sessionId)
		}, WORKING_LINGER_MS)
	}

	handle(sessionId: string, request: BrowserPaneRequest): BrowserPaneState {
		if (this.disposed) return { sessionId, tabs: [] }
		const browser = this.browser(sessionId)
		switch (request.kind) {
			case 'state':
				break
			case 'open': {
				const found = resolveAddress(request.path, this.rules(sessionId), { relative: true })
				if (!found.ok) {
					this.refuse(sessionId, found.reason)
					break
				}
				// A page that is already open is read again; a new page takes the tab that has none, else a new tab.
				const same = browser.tabs.find((tab) => tab.owner === 'person' && tabUrl(tab) === found.url)
				const active = this.activeTab(sessionId)
				const blank = active && active.owner === 'person' && !tabUrl(active) ? active : undefined
				const target = same ?? blank
				if (same) {
					browser.active = same.id
					if (!this.activateRestored(sessionId, same)) same.view.webContents.reloadIgnoringCache()
					this.saveTabs(sessionId, browser)
				} else if (target) {
					void target.view.webContents.loadURL(found.url).catch(() => undefined)
				} else this.create(sessionId, found.url)
				browser.notice = undefined
				break
			}
			case 'new':
				this.create(sessionId, request.address)
				break
			case 'go': {
				// Only what is typed into the bar is ever searched for.
				const found = resolveAddress(request.address, this.rules(sessionId), { search: true })
				if (!found.ok) {
					this.refuse(sessionId, found.reason)
					break
				}
				const tab = this.activeTab(sessionId) ?? this.create(sessionId)
				if (tab) {
					browser.notice = undefined
					if (tab.restored) {
						tab.restored = undefined
						tab.title = ''
					}
					void tab.view.webContents.loadURL(found.url).catch(() => undefined)
				}
				break
			}
			case 'switch':
			case 'select': {
				const tab = browser.tabs.find((tab) => tab.id === request.tabId)
				if (tab && (request.kind === 'select' || tab.owner === 'person')) {
					browser.active = tab.id
					this.activateRestored(sessionId, tab)
					if (tab.owner === 'person') this.saveTabs(sessionId, browser)
				}
				break
			}
			case 'present': {
				// The window takes up a request to show a tab. It counts only while the request still
				// waits and the person has not taken the pane since it was made.
				const tab = browser.tabs.find((tab) => tab.id === request.tabId)
				const asked = [...this.showing].some((waiting) => waiting.tab === tab)
				if (tab && asked && !this.personKeeps(sessionId, tab)) browser.active = tab.id
				break
			}
			case 'takeover':
			case 'handback': {
				// The same call the relay's own take-over makes; asking twice changes nothing.
				const control = request.kind === 'takeover' ? 'person' : 'agent'
				if (this.setControl(sessionId, request.tabId, control)) browser.notice = undefined
				else this.refuse(sessionId, 'Could not change control. The tab is no longer available.')
				break
			}
			case 'close':
				this.closeByPerson(sessionId, request.tabId)
				break
			case 'close-others': {
				const kept = browser.tabs.find((tab) => tab.id === request.tabId)
				if (!kept) break
				this.choose(sessionId, kept)
				for (const tab of [...browser.tabs]) if (tab !== kept) this.closeByPerson(sessionId, tab.id)
				break
			}
			case 'move':
				this.move(sessionId, request.tabId, request.to)
				break
			case 'key':
				this.runChord(sessionId, request.chord)
				break
			case 'reopen':
				this.reopen(sessionId)
				break
			case 'mute': {
				const tab = browser.tabs.find((tab) => tab.id === request.tabId)
				tab?.view.webContents.setAudioMuted(request.muted)
				this.emit(sessionId)
				break
			}
			case 'open-outside': {
				const tab = browser.tabs.find((tab) => tab.id === request.tabId)
				const url = tab ? tabUrl(tab) : ''
				if (isWeb(url)) this.deps.openOutside?.(url)
				break
			}
			case 'copy-link': {
				const tab = this.activeTab(sessionId)
				const address = tab ? addressText(tabUrl(tab)) : ''
				if (address) this.deps.copyText?.(address)
				break
			}
			case 'screenshot':
				void this.savePicture(sessionId)
				break
			case 'print': {
				const tab = this.activeTab(sessionId)
				if (tab && !tab.restored?.dormant && !tab.error) tab.view.webContents.print()
				break
			}
			case 'download':
				this.actOnDownload(sessionId, request.id, request.action)
				this.emit(sessionId)
				break
			case 'stop':
				this.activeTab(sessionId)?.view.webContents.stop()
				break
			case 'back':
				this.activeTab(sessionId)?.view.webContents.navigationHistory.goBack()
				break
			case 'forward':
				this.activeTab(sessionId)?.view.webContents.navigationHistory.goForward()
				break
			case 'reload': {
				const tab = this.activeTab(sessionId)
				if (tab) this.reload(sessionId, tab, request.hard === true)
				break
			}
			case 'zoom': {
				const tab = this.activeTab(sessionId)
				if (tab && tabTakesViewSize(sizedAs(tab))) this.zoom(sessionId, tab, request.step)
				break
			}
			case 'find': {
				const tab = this.activeTab(sessionId)
				if (tab && !tab.restored?.dormant) this.find(tab, request.text, request.back === true)
				break
			}
			case 'device': {
				const tab = this.activeTab(sessionId)
				const held = tab?.owner === 'agent' ? tab.control : undefined
				if (tab && tabTakesPageSize({ ...sizedAs(tab), control: held }))
					this.size(tab, request.device ?? undefined)
				break
			}
			case 'place':
				this.place(sessionId, request.bounds)
				break
			case 'freeze':
				void this.freeze(sessionId)
				break
		}
		// A change of tab changes which page is on screen: put the new one where the old one was.
		if (
			request.kind !== 'place' &&
			request.kind !== 'freeze' &&
			this.placed?.sessionId === sessionId
		)
			this.place(sessionId, this.placed.bounds)
		return this.view(sessionId)
	}

	/** Takes every page off the screen, such as while the app's own page reloads. */
	hide(): void {
		this.detach()
	}

	forgetConversation(sessionId: string): void {
		const browser = this.browsers.get(sessionId)
		if (!browser) return
		if (this.placed?.sessionId === sessionId) this.placed = undefined
		if (this.attached?.sessionId === sessionId) this.detach()
		this.browsers.delete(sessionId)
		for (const tab of browser.tabs) {
			if (tab.workingTimer) clearTimeout(tab.workingTimer)
			if (tab.owner === 'agent' && !this.deps.window.isDestroyed())
				this.deps.window.contentView.removeChildView(tab.view)
			if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
		}
	}

	dispose(): void {
		if (this.disposed) return
		this.detach()
		this.disposed = true
		for (const peers of hostsOfSessions()) peers.delete(this)
		for (const [sessionId, browser] of this.browsers)
			for (const tab of browser.tabs) {
				if (tab.workingTimer) clearTimeout(tab.workingTimer)
				if (tab.owner === 'agent') void this.tell({ kind: 'closed', sessionId, tabId: tab.id })
				try {
					tab.view.webContents.close()
				} catch {
					// The page is already gone.
				}
			}
		this.browsers.clear()
	}
}
