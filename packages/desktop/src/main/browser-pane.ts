import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
	BrowserWindow,
	ContextMenuParams,
	DownloadItem,
	Input,
	NativeImage,
	Rectangle,
	Session,
	WebContents,
	WebContentsView,
	WebPreferences,
} from 'electron'
import { imageMediaType } from '../shared/attachment-limits.js'
import {
	BROWSER_ZOOM_STEPS,
	type BrowserBounds,
	type BrowserChord,
	type BrowserDevice,
	type BrowserDownload,
	type BrowserHistoryItem,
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
	pagePointChord,
	paneFocusChord,
} from '../shared/pane-keys.js'
import type { BrowserCookieScope } from '../shared/settings-protocol.js'
import { browserTabsKey } from '../shared/state-registry.js'
import {
	type AddressRules,
	type SiteRules,
	addressText,
	fileAllowed,
	historyAddress,
	isThisComputer,
	resolveAddress,
	restorableAddress,
	siteAllowed,
} from './browser-address.js'
import type { BrowsingHistory } from './browser-history.js'
import { LocalPages, fileKey, reachesWeb, worthSaying } from './browser-offline.js'
import { CHOSEN_TAB_KEPT_MS, pagesToSleep } from './browser-tab-budget.js'
import { type TabHistory, historyItems, readHistory, savedHistory } from './browser-tab-history.js'
import { type PageMenuItem, buildPageMenu, localPage } from './context-menu.js'
import { PagePick } from './page-pick.js'
import { type ImageMaker, PANE_WORLD, pagePicture } from './page-read.js'
import { PanePointer, type PointerAction } from './pane-pointer.js'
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
 * A local file that has no web access (see `browser-offline.ts`) is shown, in a tab of the person's,
 * from a view in a space of its own: every request to a server is refused there, and every
 * connection goes through a proxy that is not there, which also stops what no request rule sees. A
 * name lookup is not a connection and is not stopped: a `dns-prefetch` link or a peer connection's
 * TURN server has its host name looked up all the same. A view's space cannot be changed, so a tab
 * that goes into or out of it takes a new view. In a tab Namzu opened such a file keeps its view and
 * the space Namzu browses in, so that whoever drives the tab stays on it: the request rules hold it,
 * and each of its documents is answered with a header under which no window of it makes a peer
 * connection (`shutDocument`).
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
/** How many sites' pictures are remembered for the lists that name them. */
const MAX_REMEMBERED_ICONS = 100
/** The most bytes a conversation's saved tabs may take with their Back and Forward lists. */
const MAX_SAVED_BYTES = 120 * 1024
/** The largest page picture that is kept, in bytes. */
const MAX_ICON_BYTES = 128 * 1024
const CANNOT_SAVE_PICTURE = 'Couldn’t save the screenshot. Try again.'
const CANNOT_PICTURE_PAGE = 'Couldn’t take a picture of the page. Try again.'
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
	/** `whole`: put to sleep in this run, so its addresses and page states are as they were. */
	restored?: {
		url: string
		dormant: boolean
		history?: TabHistory
		whole?: boolean
		/** Its last load did not work: showing it does not try again by itself. */
		failed?: boolean
	}
	/** The session its view was made in; a view made again keeps the sign-ins it had. */
	partition?: string
	/** The session of its view while that is one without web access. */
	shut?: string
	/** The view a move to another space is under way from. */
	moving?: WebContents
	/** A page asked to close so that the tab can move to the other space, and the move that waits. */
	leaving?: { contents: WebContents; move: () => void }
	/** The zoom the next page of a new view takes. */
	zoomNext?: number
	/** When it was last on screen, or made. */
	seenAt?: number
	/** Whether the navigation now under way is Namzu's, noted when it started. */
	headingByNamzu?: boolean
	/**
	 * `used` when Namzu last sent the page somewhere. While the person has done nothing since, where
	 * the page goes by itself is still Namzu's doing.
	 */
	namzuSent?: number
	/** Downloads from this tab that have not finished. */
	saving?: number
	/** The page it shows and the one it is on the way to, for what has no web access. */
	doc?: string
	heading?: string
	/** The shown page has no web access and asked for something from it. */
	webRefused?: boolean
	webNoticeHidden?: boolean
	owner: BrowserTabOwner
	control: BrowserTabControl
	agentSiteRules?: boolean
	/** A tab Namzu opened that keeps the person's sign-ins: its engine reads and uses their tabs. */
	shared?: boolean
	/** Presses, keys and touches the person made on this page, counted. Namzu's own are not. */
	used?: number
	/** When they last pressed, typed or scrolled on this page. */
	usedAt?: number
	/** `used` as it was when the page it shows loaded. */
	usedAtLoad?: number
	/** How often the person took back a choice that allowed the site this tab showed. */
	revoked?: number
	/** Input Namzu is sending to this page, by kind, so it is not counted as the person's. */
	expected?: string[]
	/** A call of Namzu's that presses, types or opens is on this tab. */
	acting?: Acting
	/** The tab whose page asked for this one: closing this one goes back to it. */
	opener?: string
	/** Settles when a page is in the view that a debugger can talk to. */
	ready?: Promise<void>
	/** True while a call of the agent's is on the page, and for a moment after so the mark does not flicker. */
	working?: boolean
	/** Clears `working` a moment after the last call ended. */
	workingTimer?: ReturnType<typeof setTimeout>
	/** A tab of the person's that was taken up for reading. */
	read?: boolean
	/**
	 * A tab put outside the window for a picture: how many pictures wait on it, where it was, and
	 * whether it was not among the window's views.
	 */
	revealed?: { count: number; bounds: Rectangle; absent?: boolean }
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
	/**
	 * An agent's tab that is not closed with the reply that opened it: the person worked it from the
	 * pane, or Namzu acted on it or asked to show it.
	 */
	stays?: boolean
}

/**
 * What the person asks of the pane that is a hand on a tab: the one it names, else the one in front.
 */
const USES_A_TAB: ReadonlySet<BrowserPaneRequest['kind']> = new Set([
	'go',
	'select',
	'switch',
	'takeover',
	'handback',
	'close-others',
	'duplicate',
	'mute',
	'move',
	'open-outside',
	'copy-link',
	'screenshot',
	'print',
	'stop',
	'back',
	'forward',
	'jump',
	'allow-web',
	'hide-web-notice',
	'reload',
	'zoom',
	'find',
	'device',
	'pick',
	'page-picture',
])
/** The origin a tab is listed by: a web page's, `file://` for a local one, empty for none. */
function listedOrigin(url: string): string {
	if (url.startsWith('file:')) return 'file://'
	return isWeb(url) ? originOf(url) : ''
}

/** How long a tab restored for reading is waited for before it is read as it stands. */
const RESTORE_WAIT_MS = 15_000

/** The tabs of one conversation as the agent may list them. */
export interface PaneListing {
	showing: boolean
	tabs: {
		tabId: string
		owner: BrowserTabOwner
		front: boolean
		loaded: boolean
		origin: string
	}[]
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
	/** The tab's Back and Forward list, when it has more than the shown page. */
	history?: TabHistory['entries']
	at?: number
}

interface SavedTabs {
	tabs: SavedTab[]
	active: number
	/** Local files that have no web access. */
	closed?: string[]
}

function readSavedTabs(raw: string | undefined): SavedTabs | undefined {
	if (!raw) return undefined
	try {
		const record = JSON.parse(raw)
		if (!Array.isArray(record?.tabs) || !Number.isInteger(record.active)) return undefined
		const tabs = record.tabs.slice(0, MAX_TABS) as SavedTab[]
		if (!tabs.every((tab) => typeof tab?.url === 'string' && typeof tab.title === 'string'))
			return undefined
		return { tabs, active: record.active, closed: record.closed }
	} catch {
		return undefined
	}
}

function sizedAs(tab: Tab): { owner: BrowserTabOwner; agentRules?: boolean } {
	return {
		owner: tab.owner,
		...(tab.agentSiteRules ? { agentRules: true } : {}),
	}
}

/**
 * A tab whose space is the person's own: theirs, and not one a page of Namzu's opened. Only such a
 * tab saves files, and only such a tab is remembered when it closes.
 */
/** The kinds of input that are a person pressing or typing. A key down has two names. */
const PERSON_PRESSES = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'char', 'touchStart'])
const inputKind = (type: string): string => (type === 'rawKeyDown' ? 'keyDown' : type)

/** What happened on a tab while a call of Namzu's was on it. */
export interface ActEvents {
	/** Tabs the page opened. */
	popups: string[]
	/** Files it offered; the person is asked where to save one from their own tab. */
	downloads: string[]
	/** Sites it was kept from going to. */
	blocked: string[]
}

interface Acting extends ActEvents {
	sites?: SiteRules
	/** `Tab.used` when the call took the tab up. */
	used: number
	/** Namzu has sent the page a press or a key of its own. */
	pressed?: boolean
	/** Among them a right press, whose menu is the page's to answer and not the person's to see. */
	rightPressed?: boolean
}

function personsSpace(tab: Tab): boolean {
	return tab.owner === 'person' && !tab.agentSiteRules
}

/**
 * Whether a window the person's tab asks for now is Namzu's: a call of its own is on the tab and has
 * pressed there, and the person has not pressed since the call took the tab up.
 */
function namzuOpens(tab: Tab): boolean {
	const act = tab.owner === 'person' ? tab.acting : undefined
	return act?.pressed === true && (tab.used ?? 0) === act.used
}

const WORDS_AGENT_TABS_FULL = 'Close one of the tabs Namzu opened before it opens another.'

/**
 * Whether where a tab goes now is Namzu's doing: a tab it holds, or a call of its own on the
 * person's tab that they have not taken over since.
 */
function agentDrives(tab: Tab): boolean {
	if (agentHolds(tab)) return true
	return tab.acting !== undefined && (tab.used ?? 0) === tab.acting.used
}

/** Whether the page is still where Namzu sent it, or going on from there by itself. */
function sentByNamzu(tab: Tab): boolean {
	return agentDrives(tab) || (tab.namzuSent !== undefined && tab.namzuSent === (tab.used ?? 0))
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

/** The name a picture of a page goes to the message with: the file's own, where the address has one. */
function pictureName(url: string, type: string): string {
	const extension = type.slice(type.indexOf('/') + 1)
	try {
		const { protocol, pathname } = new URL(url)
		if (protocol !== 'data:') {
			const last = decodeURIComponent(pathname.slice(pathname.lastIndexOf('/') + 1))
			if (/^[^/\\]+\.(png|jpe?g|gif|webp)$/i.test(last)) return last
		}
	} catch {
		// An address that does not read as one names no file.
	}
	return `browser-image.${extension}`
}

/** How many of the view's points one of the page's pixels takes: its zoom, and its drawn size. */
function pointsPerPagePixel(tab: Tab): number {
	return (tab.view.webContents.getZoomFactor?.() || 1) * drawnScale(tab)
}

/** A page laid out at a set size wider than its view is drawn smaller, to fit. */
function drawnScale(tab: Tab): number {
	return tab.device ? Math.min(1, tab.view.getBounds().width / tab.device.width) : 1
}

/** A view's page as it is left behind, with what the next view takes from it. */
interface PageLeft {
	contents: WebContents
	zoom: number | undefined
	muted: boolean
}

/** Read while the page is there: once it has closed, it says nothing. */
function pageLeft(tab: Tab): PageLeft {
	const contents = tab.view.webContents
	return { contents, zoom: contents.getZoomFactor?.(), muted: contents.isAudioMuted() }
}

function tabUrl(tab: Tab): string {
	return tab.restored?.url ?? tab.view.webContents.getURL()
}

/** The settings of every page's view, the person's and the agent's alike. */
export function pageViewPreferences(partition: string): WebPreferences {
	return {
		partition,
		preload: join(dirname(fileURLToPath(import.meta.url)), '../page-preload.cjs'),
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
/**
 * Marks each field that is or was a password box, from the moment its page loads, so a page's "show
 * password" control does not turn it into an ordinary field for what reads the page later.
 * `@namzu/browser` keeps the same mark (`rememberSecretFields`) on the pages it reads.
 */
const SECRET_FIELDS = `(() => {
	if (window.__namzuSecretFields) return
	window.__namzuSecretFields = true
	const mark = (input) => input.setAttribute('data-namzu-secret', '')
	const note = (element) => {
		if (element && element.tagName === 'INPUT' && element.type === 'password') mark(element)
	}
	const watched = new WeakSet()
	const scan = (root) => {
		for (const element of root.querySelectorAll('*')) {
			note(element)
			if (element.shadowRoot) {
				observe(element.shadowRoot)
				scan(element.shadowRoot)
			}
		}
	}
	const changed = (records) => {
		for (const record of records) {
			if (record.type === 'attributes') {
				const was = (record.oldValue || '').toLowerCase()
				if (was === 'password' && record.target.tagName === 'INPUT') mark(record.target)
				continue
			}
			for (const node of record.addedNodes) {
				if (node.nodeType !== 1) continue
				note(node)
				if (node.shadowRoot) {
					observe(node.shadowRoot)
					scan(node.shadowRoot)
				}
				scan(node)
			}
		}
	}
	function observe(root) {
		if (watched.has(root)) return
		watched.add(root)
		new MutationObserver(changed).observe(root, { subtree: true, childList: true, attributeFilter: ['type'], attributeOldValue: true })
	}
	const seek = () => {
		observe(document)
		scan(document)
	}
	const use = (event) => {
		const target = event.composedPath()[0]
		note(target)
		if (event.type === 'pointerdown' || event.key === 'Enter' || event.key === ' ') seek()
		if (event.isTrusted && (event.type === 'input' || event.type === 'change') && target.setAttribute) {
			target.setAttribute('data-namzu-edited', '')
		}
	}
	for (const type of ['pointerdown', 'keydown', 'focusin', 'input', 'change']) {
		window.addEventListener(type, use, true)
	}
	const settled = (event) => {
		const form = event.target
		setTimeout(() => {
			const kept = event.defaultPrevented
			for (const control of form.elements || []) {
				const searched = event.type === 'submit' && control.type === 'search'
				if (!kept || searched) control.removeAttribute('data-namzu-edited')
			}
		})
	}
	window.addEventListener('submit', settled, true)
	window.addEventListener('reset', settled, true)
	seek()
})()`

function markSecretFields(contents: WebContents): void {
	if (typeof contents.executeJavaScriptInIsolatedWorld !== 'function') return
	void Promise.resolve(
		contents.executeJavaScriptInIsolatedWorld(PANE_WORLD, [{ code: SECRET_FIELDS }]),
	).catch(() => undefined)
}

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
	/** Something lies over the laid-out pane: its page is off the screen until the next placing. */
	covered?: boolean
	/** The same picture as it was taken, for a screenshot asked for from a menu over the page. */
	frozen?: { tabId: string; image: NativeImage }
	/** The addresses of the person's closed tabs, newest last. */
	closed?: string[]
	downloads?: Download[]
	/** Which local files have no web access. */
	localPages: LocalPages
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
	| {
			kind: 'control'
			sessionId: string
			tabId: string
			control: BrowserTabControl
	  }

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
	/** How much smaller than its own pixels the page is drawn now: 1 unless a set size does not fit. */
	drawnScale?: () => number
}

export type AgentTabRefusal = 'tab-cap' | 'address'

export interface BrowserPaneDeps {
	window: BrowserWindow
	/** Builds a view from web preferences; Electron's `WebContentsView`. */
	/** `popup` is the page Electron already made for a window a page opened; the view takes it. */
	createView: (partition: string, popup?: WebContents) => View
	sessionOf: (partition: string) => Session
	/**
	 * What pointing at a page needs: clear views of our own that lie over it, one while the person
	 * picks and a small one where Namzu presses, and Electron's `nativeImage`. Without it none of
	 * the three is offered.
	 */
	pointing?: {
		overlay: () => View
		pointer: () => View
		images: ImageMaker
		reducedMotion?: () => boolean
	}
	/** A frame of a page by its ids; Electron's `webFrameMain`. */
	frameOf?: (
		processId: number,
		routingId: number,
	) => { executeJavaScript(code: string): Promise<unknown> } | undefined
	/** The conversation's work folder, from the host's own record; undefined when it has none. */
	workFolder: (sessionId: string) => string | undefined
	caseless: boolean
	send: (state: BrowserPaneState) => void
	/** How long sign-ins last, read each time a tab is made so a change reaches new tabs. */
	cookieScope: () => BrowserCookieScope
	tabState?: Pick<StateStore, 'get' | 'set' | 'remove'>
	/** Where the person's visits are written down; absent, nothing is. */
	history?: Pick<BrowsingHistory, 'record' | 'retitle'>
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

/** The space without web access that goes with a partition; held in memory only. */
function shutPartitionOf(partition: string): string {
	return `namzu-shut-${partition.replace(/^persist:/, '')}`
}

/**
 * A proxy nothing listens on, for loopback addresses too: what a page sends around the request rules,
 * a peer connection or a connection made ahead of a request, arrives nowhere.
 */
const NO_WAY_OUT = {
	mode: 'fixed_servers',
	proxyRules: 'http://127.0.0.1:1',
	proxyBypassRules: '<-loopback>',
} as const

/** The spaces without web access whose proxy is not yet in place; nothing loads in one before it is. */
const settingUp = new Map<string, Promise<void>>()

/**
 * The list of addresses a document may connect to, as its response says it: every one, so nothing
 * it loads changes. The engine lets a document that has such a list make no peer connection, from
 * any window of it, since no list can name where one goes.
 */
const CONNECTIONS_LISTED = '("*://*:*/*")'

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

/** Every partition a page was opened in since the app started. */
const openedPartitions = new Set<string>()

/** Where the built-in browser may hold data: what it keeps over restarts, and what was opened now. */
export function browserPartitions(): string[] {
	return [
		...new Set([partitionOf('restarts', ''), AGENT_PERSISTENT_PARTITION, ...openedPartitions]),
	]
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
	/** Sites' pictures by origin, for the lists that name pages not on screen. */
	private readonly icons = new Map<string, string>()
	/** Counts every placing and every freezing, so a picture that arrives late can tell it is stale. */
	private stillToken = 0
	/** Each request to show a tab that waits for the window to put it on screen. */
	private readonly showing = new Set<{ tab: Tab; look: () => void }>()

	/** Every window's pane: the pages they keep alive are counted together. */
	private static readonly panes = new Set<BrowserPaneHost>()
	private static sleeping = false
	private static askedAgain = false

	/** Picking an element of the page on screen; made when the host can. */
	private readonly pick: PagePick | undefined

	/** Where Namzu presses, shown over the page on screen. */
	private readonly pointer: PanePointer | undefined

	constructor(private readonly deps: BrowserPaneDeps) {
		BrowserPaneHost.panes.add(this)
		const { pointing } = deps
		this.pointer =
			pointing &&
			new PanePointer({
				window: deps.window,
				view: pointing.pointer,
				...(pointing.reducedMotion ? { reducedMotion: pointing.reducedMotion } : {}),
			})
		this.pick =
			pointing &&
			new PagePick({
				window: deps.window,
				overlay: pointing.overlay,
				images: pointing.images,
				picked: (sessionId, image) => {
					if (!this.disposed && this.browsers.has(sessionId))
						this.deps.send({ ...this.view(sessionId), image })
				},
				// After whatever ended it has finished: a tab that is closing is still in the list now.
				ended: (sessionId) => queueMicrotask(() => this.emit(sessionId)),
				key: (sessionId, event, input) => {
					const tab = this.activeTab(sessionId)
					if (tab) this.pressed(sessionId, tab, event, input)
				},
			})
	}

	/**
	 * Shows the person what Namzu is about to do on a tab they can see. Nothing is returned when
	 * there is nothing to show; the promise settles when the arrow is at the place.
	 */
	agentPoint(sessionId: string, tabId: string, action: PointerAction): Promise<void> | undefined {
		const tab = this.tabOfSession(sessionId, tabId)
		if (!this.pointer || !tab || !this.onScreen(tab)) return undefined
		// Namzu acting on the page ends the person's picking on it, so its first move shows too.
		if (this.pick?.on(sessionId, tabId)) this.pick.end()
		return this.pointer.act(
			{
				contents: tab.view.webContents,
				bounds: tab.view.getBounds(),
				factor: pointsPerPagePixel(tab),
			},
			action,
		)
	}

	private startPick(sessionId: string): void {
		const tab = this.activeTab(sessionId)
		if (!tab || tab.error || this.attached?.tab !== tab) return
		tab.stays = true
		this.pointer?.hide()
		this.pick?.start({
			sessionId,
			tabId: tab.id,
			view: tab.view,
			factor: () => pointsPerPagePixel(tab),
		})
		this.emit(sessionId)
	}

	/** A picture of the active page for the person to draw on; the page itself is left as it is. */
	private async picturePage(sessionId: string): Promise<void> {
		const { pointing } = this.deps
		const tab = this.activeTab(sessionId)
		// Only a page on the screen: what must not show is found on the page as it is now, which is
		// not the page of a picture taken earlier.
		if (!pointing || !tab || tab.error || this.attached?.tab !== tab) return
		tab.stays = true
		this.pick?.end()
		try {
			const bytes = await pagePicture(
				tab.view.webContents,
				pointing.images,
				tab.view.getBounds(),
				pointsPerPagePixel(tab),
			)
			if (!bytes) throw new Error('empty')
			if (this.disposed || this.browsers.get(sessionId)?.active !== tab.id) return
			this.deps.send({
				...this.view(sessionId),
				drawOn: { name: 'page-screenshot.png', bytes },
			})
		} catch {
			if (this.browsers.has(sessionId)) this.refuse(sessionId, CANNOT_PICTURE_PAGE)
		}
	}

	private rules(sessionId: string): AddressRules {
		return {
			workFolder: this.deps.workFolder(sessionId),
			caseless: this.deps.caseless,
		}
	}

	private browser(sessionId: string): Browser {
		let browser = this.browsers.get(sessionId)
		if (!browser) {
			browser = { tabs: [], localPages: new LocalPages() }
			this.browsers.set(sessionId, browser)
			this.restoreTabs(sessionId, browser)
		}
		return browser
	}

	private restoreTabs(sessionId: string, browser: Browser): void {
		const saved = readSavedTabs(this.deps.tabState?.get(browserTabsKey(sessionId)))
		browser.localPages.restore(saved?.closed)
		saved?.tabs.forEach((entry, index) => {
			const url = restorableAddress(entry.url, this.rules(sessionId))
			if (!url) return
			const tab = this.personTab(sessionId, false, undefined, browser.localPages.offline(url))
			tab.title = entry.title.slice(0, 512)
			const history = readHistory(entry.history, entry.at, this.rules(sessionId))
			tab.restored = { url, dormant: true, ...(history ? { history } : {}) }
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
			const history = this.historyOf(sessionId, tab)
			tabs.push({
				url,
				title: tab.title.slice(0, 512),
				...(history ? { history: history.entries, at: history.index } : {}),
			})
		}
		// Only the files a tab still leads to need remembering across a restart.
		const referred = new Set(
			tabs
				.flatMap((tab) => [tab.url, ...(tab.history ?? []).map((entry) => entry.url)])
				.map(fileKey),
		)
		const closed = browser.localPages.saved().filter((url) => referred.has(url))
		const written = (kept: SavedTab[]) =>
			JSON.stringify({
				tabs: kept,
				active: Math.max(0, active),
				...(closed.length ? { closed } : {}),
			})
		let saved = tabs.length ? written(tabs) : ''
		// The store refuses a value past its size whole: the far ends of the lists go first, then the
		// lists, and only then anything of the tabs.
		for (const side of [24, 12, 6, 3]) {
			if (Buffer.byteLength(saved) <= MAX_SAVED_BYTES) break
			for (const tab of tabs) {
				if (!tab.history || tab.at === undefined) continue
				const from = Math.max(0, tab.at - side)
				tab.history = tab.history.slice(from, tab.at + side + 1)
				tab.at -= from
			}
			saved = written(tabs)
		}
		for (let at = 0; at < tabs.length && Buffer.byteLength(saved) > MAX_SAVED_BYTES; at++) {
			if (at === active) continue
			delete tabs[at]?.history
			delete tabs[at]?.at
			saved = written(tabs)
		}
		if (Buffer.byteLength(saved) > MAX_SAVED_BYTES)
			saved = written(tabs.map(({ url, title }) => ({ url, title })))
		if (saved === browser.saved) return
		browser.saved = saved
		const key = browserTabsKey(sessionId)
		if (saved) store.set(key, saved)
		else store.remove(key)
	}

	/**
	 * Writes a page down as visited: one the person's own tab went to. The caller knows that Namzu
	 * did not send it there.
	 */
	private visited(tab: Tab, url: string): void {
		if (!personsSpace(tab)) return
		const address = historyAddress(url)
		if (address) this.deps.history?.record(address, tab.title)
	}

	/** The person's pages this window keeps alive off the screen. */
	private hiddenPages(): { seenAt: number; free: boolean; sleep: () => Promise<boolean> }[] {
		const now = Date.now()
		const pages: { seenAt: number; free: boolean; sleep: () => Promise<boolean> }[] = []
		for (const [sessionId, browser] of this.browsers)
			for (const tab of browser.tabs) {
				if (tab.restored || this.attached?.tab === tab) continue
				// Under a menu its picture stands where it was: it is still the page on screen.
				if (browser.frozen?.tabId === tab.id) continue
				const url = tab.view.webContents.getURL()
				if (!url || url === 'about:blank') continue
				pages.push({
					seenAt: tab.seenAt ?? 0,
					free: this.maySleep(sessionId, browser, tab, now),
					sleep: () => this.sleep(sessionId, tab),
				})
			}
		return pages
	}

	/**
	 * A page is left alive while anything would be lost or interrupted by closing it: it is chosen
	 * and was on screen lately, Namzu uses it, it plays, loads or downloads, or another page is
	 * tied to it.
	 */
	private maySleep(sessionId: string, browser: Browser, tab: Tab, now: number): boolean {
		if (tab.owner !== 'person' || tab.agentSiteRules || tab.restored) return false
		if (browser.frozen?.tabId === tab.id) return false
		if (browser.active === tab.id) {
			if (this.placed?.sessionId === sessionId) return false
			if (now - (tab.seenAt ?? 0) < CHOSEN_TAB_KEPT_MS) return false
		}
		if (tab.acting || tab.working || tab.shared) return false
		// Read once and let go is not in use: in use while something is attached to it.
		if (tab.read && tab.view.webContents.debugger?.isAttached?.()) return false
		if (tab.loading || tab.audible || tab.saving || tab.error) return false
		// A window and the one it opened are tied while both are there.
		if (browser.tabs.some((other) => other.id === tab.opener || other.opener === tab.id))
			return false
		// One whose address could not be typed again would be closed instead of woken.
		if (!resolveAddress(tab.view.webContents.getURL(), this.rules(sessionId)).ok) return false
		return tab.view.webContents.isDevToolsOpened?.() !== true
	}

	/** Whether somebody typed or chose something in the page that it has not sent. */
	private async holdsInput(tab: Tab): Promise<boolean> {
		// A field inside a component's open shadow tree is looked for there too.
		// A frame is marked only once it has loaded: there, a value that is no longer the one the page
		// gave may have been typed before that.
		const marked = `(() => {
			const changed = (node) =>
				window !== window.top &&
				(node.tagName === 'TEXTAREA' ||
					(node.tagName === 'INPUT' && /^(text|email|url|tel|number|password)$/.test(node.type))) &&
				node.value !== '' &&
				node.value !== node.defaultValue
			const seek = (root) =>
				root.querySelector('[data-namzu-edited]') !== null ||
				[...root.querySelectorAll('*')].some(
					(node) => changed(node) || (node.shadowRoot && seek(node.shadowRoot)),
				)
			return seek(document)
		})()`
		const contents = tab.view.webContents
		try {
			if (await contents.executeJavaScriptInIsolatedWorld(PANE_WORLD, [{ code: marked }]))
				return true
			for (const frame of contents.mainFrame?.framesInSubtree ?? [])
				if (frame !== contents.mainFrame && (await frame.executeJavaScript(marked))) return true
			return false
		} catch {
			// A page that cannot be asked keeps what it has.
			return true
		}
	}

	private async sleep(sessionId: string, tab: Tab): Promise<boolean> {
		if (await this.holdsInput(tab)) return false
		const browser = this.browsers.get(sessionId)
		// Asked again: the person may have gone to it while the page was answering.
		if (this.disposed || !browser?.tabs.includes(tab) || this.attached?.tab === tab) return false
		if (!this.maySleep(sessionId, browser, tab, Date.now())) return false
		const old = tab.view.webContents
		const list = old.navigationHistory
		const entries = list.getAllEntries?.()
		const index = list.getActiveIndex?.()
		const current = index === undefined ? undefined : entries?.[index]
		if (!entries || index === undefined || !current) return false
		tab.restored = { url: current.url, dormant: true, whole: true, history: { entries, index } }
		tab.view = this.deps.createView(tab.shut ?? tab.partition ?? this.guard(sessionId, 'person'))
		tab.doc = undefined
		tab.heading = undefined
		tab.find = undefined
		tab.ready = undefined
		if (old.isAudioMuted()) tab.view.webContents.setAudioMuted(true)
		old.close()
		this.watch(sessionId, tab)
		this.fenceWeb(sessionId, tab)
		this.emit(sessionId)
		return true
	}

	/** Whether this file, as it reads now, has no web access. */
	private shutFor(sessionId: string, url: string): boolean {
		const pages = this.browser(sessionId).localPages
		pages.recheck(url)
		return pages.offline(url)
	}

	/** Whether `url` belongs in another space than the tab's view is in. Only the person's tabs move. */
	private moves(sessionId: string, tab: Tab, url: string): boolean {
		return tab.owner === 'person' && this.shutFor(sessionId, url) !== (tab.shut !== undefined)
	}

	/**
	 * Gives a tab a view in the space `url` belongs in. The new view has no page yet, and whoever
	 * calls this loads one. What the page left behind sends goes where the old view was: refused, when
	 * that had no web access.
	 */
	private rehouse(sessionId: string, tab: Tab, url: string, left = pageLeft(tab)): void {
		const old = left.contents
		if (this.attached?.tab === tab) this.detach()
		// Whoever read the page is told it is gone, as when the tab closes.
		if (tab.read) {
			tab.read = false
			void this.tell({ kind: 'closed', sessionId, tabId: tab.id })
		}
		tab.shut = this.shutFor(sessionId, url)
			? this.guard(sessionId, tab.agentSiteRules ? 'agent' : 'person', true)
			: undefined
		tab.view = this.deps.createView(tab.shut ?? tab.partition ?? this.guard(sessionId, 'person'))
		tab.zoomNext = left.zoom
		tab.doc = undefined
		tab.heading = undefined
		tab.find = undefined
		tab.ready = undefined
		tab.error = undefined
		tab.audible = undefined
		tab.loading = false
		if (left.muted) tab.view.webContents.setAudioMuted(true)
		if (!old.isDestroyed()) old.close()
		this.watch(sessionId, tab)
		this.fenceWeb(sessionId, tab)
		this.refreshPlacement(sessionId)
		this.emit(sessionId)
	}

	/**
	 * A move to the other space that replaces a page on show. That page is asked first, as before any
	 * other move away from it, so the move is made only once it has really closed; a page that stays
	 * keeps its tab as it was.
	 */
	private leave(sessionId: string, tab: Tab, move: (left: PageLeft) => void): void {
		const view = tab.view
		const left = pageLeft(tab)
		const old = left.contents
		// Nothing loaded, nothing to ask about.
		if (!old.getURL()) {
			move(left)
			return
		}
		const waiting = tab.leaving?.contents === old
		tab.leaving = { contents: old, move: () => move(left) }
		if (!waiting)
			old.once('destroyed', () => {
				const leaving = tab.leaving
				if (leaving?.contents !== old) return
				tab.leaving = undefined
				if (this.disposed || tab.view !== view) return
				if (this.browsers.get(sessionId)?.tabs.includes(tab)) leaving.move()
			})
		old.close({ waitForBeforeUnload: true })
	}

	/** Loads in a tab's view, once a space without web access has its proxy. */
	private load(tab: Tab, run: (contents: WebContents) => Promise<unknown>): Promise<unknown> {
		const contents = tab.view.webContents
		const waiting = tab.shut ? settingUp.get(tab.shut) : undefined
		if (!waiting) return run(contents)
		return waiting.then(() =>
			tab.view.webContents === contents && !contents.isDestroyed() ? run(contents) : undefined,
		)
	}

	/** The page a tab is at with its Back and Forward list, to be shown again in another view. */
	private standing(tab: Tab): Tab['restored'] {
		if (tab.restored?.dormant) return tab.restored
		const history = tab.view.webContents.navigationHistory
		const entries = history.getAllEntries?.()
		const index = history.getActiveIndex?.()
		const url = tabUrl(tab)
		if (!url) return undefined
		return {
			url,
			dormant: true,
			whole: true,
			...(entries && index !== undefined && entries[index] ? { history: { entries, index } } : {}),
		}
	}

	/** Reads the page a tab is at again, in the space it now belongs in. */
	private reshow(sessionId: string, tab: Tab): void {
		const standing = this.standing(tab)
		if (!standing) return
		this.leave(sessionId, tab, (left) => {
			tab.restored = standing
			this.activateRestored(sessionId, tab, left)
		})
	}

	/**
	 * A view with web access was sent to a file that has none, and the request was refused: the tab
	 * takes a view without it and goes there.
	 */
	private moveShut(sessionId: string, tab: Tab, requested: string): void {
		const contents = tab.view.webContents
		if (tab.moving === contents) return
		tab.moving = contents
		// The request drops what stands after `#`.
		const url = tab.heading && fileKey(tab.heading) === fileKey(requested) ? tab.heading : requested
		// Not from inside the request's own answer.
		setImmediate(() => {
			if (this.disposed || tab.view.webContents !== contents) return
			if (!this.browsers.get(sessionId)?.tabs.includes(tab)) return
			tab.moving = undefined
			const history = contents.navigationHistory
			const entries = history.getAllEntries?.()
			const index = history.getActiveIndex?.()
			const current = index === undefined ? undefined : entries?.[index]
			const kept =
				entries && index !== undefined && current
					? { url: current.url, dormant: true, whole: true, history: { entries, index } }
					: undefined
			tab.restored = undefined
			// The page read again, as one that changed since it was allowed does to itself.
			if (kept && kept.url === url) {
				tab.restored = kept
				this.activateRestored(sessionId, tab)
				return
			}
			this.rehouse(sessionId, tab, url)
			void this.load(tab, () => this.goOn(tab, url, kept, this.rules(sessionId))).catch(
				() => undefined,
			)
		})
	}

	/** Puts the pages looked at longest ago to sleep while too many are alive off the screen. */
	async restPages(): Promise<void> {
		// Asked while a pass is waiting for a page to answer: one more pass follows it.
		BrowserPaneHost.askedAgain = BrowserPaneHost.sleeping
		if (BrowserPaneHost.sleeping) return
		BrowserPaneHost.sleeping = true
		try {
			do {
				BrowserPaneHost.askedAgain = false
				const hidden = [...BrowserPaneHost.panes].flatMap((pane) => pane.hiddenPages())
				let { over, candidates } = pagesToSleep(hidden)
				for (const page of candidates) {
					if (over <= 0) break
					if (await page.sleep()) over--
				}
			} while (BrowserPaneHost.askedAgain)
		} finally {
			BrowserPaneHost.sleeping = false
		}
	}

	/** A tab's Back and Forward list as it is written down. */
	private historyOf(sessionId: string, tab: Tab): TabHistory | undefined {
		const restored = tab.restored
		if (restored) {
			const kept = restored.history
			// What a sleeping tab holds in memory is cleaned before it is written.
			return restored.whole && kept
				? savedHistory(kept.entries, kept.index, this.rules(sessionId))
				: kept
		}
		const history = tab.view.webContents.navigationHistory
		const entries = history.getAllEntries?.()
		if (!entries) return undefined
		return savedHistory(entries, history.getActiveIndex(), this.rules(sessionId))
	}

	/** What a held Back or Forward button lists. */
	private entries(tab: Tab, direction: 'back' | 'forward'): BrowserHistoryItem[] {
		const history = tab.view.webContents.navigationHistory
		const saved = tab.restored?.history
		const list = saved ?? (tab.restored ? undefined : history)
		if (!list) return []
		const all = 'entries' in list ? list.entries : list.getAllEntries?.()
		const at = 'entries' in list ? list.index : list.getActiveIndex?.()
		if (!all || at === undefined) return []
		return historyItems(all, at, direction).map(({ index, title, url }) => {
			const favicon = this.icons.get(originOf(url))
			return { index, title, address: addressText(url), ...(favicon ? { favicon } : {}) }
		})
	}

	/** Goes to one entry of a tab's list; one waiting since a restart loads at that entry. */
	private jump(sessionId: string, tab: Tab, index: number): void {
		const restored = tab.restored
		if (restored?.dormant && restored.history) {
			const entry = restored.history.entries[index]
			if (!entry) return
			// After a wake that did not work the view has the list already: it moves within it.
			if (
				restored.failed &&
				tab.view.webContents.getURL() &&
				!this.moves(sessionId, tab, entry.url)
			) {
				restored.history = { ...restored.history, index }
				restored.url = entry.url
				restored.dormant = false
				restored.failed = false
				tab.view.webContents.navigationHistory.goToIndex(index)
				return
			}
			restored.history = { ...restored.history, index }
			restored.url = entry.url
			tab.title = entry.title
			this.activateRestored(sessionId, tab)
			this.saveTabs(sessionId, this.browser(sessionId))
			return
		}
		const history = tab.view.webContents.navigationHistory
		const entries = history.getAllEntries?.()
		const entry = entries?.[index]
		if (entries && entry && this.moves(sessionId, tab, entry.url)) {
			this.leave(sessionId, tab, (left) => {
				tab.restored = {
					url: entry.url,
					dormant: true,
					whole: true,
					history: { entries, index },
				}
				tab.title = entry.title
				this.activateRestored(sessionId, tab, left)
			})
			return
		}
		if (index < (history.length?.() ?? 0)) history.goToIndex(index)
	}

	/**
	 * Loads an address in a tab. One whose page is not loaded has its list only here: the address
	 * goes on top of the entries up to the shown one, so that Back still leads to them.
	 */
	private goOn(
		tab: Tab,
		url: string,
		unloaded: Tab['restored'],
		rules: AddressRules,
	): Promise<void> {
		const contents = tab.view.webContents
		// One saved with its shown page only has a list of that one.
		const list =
			unloaded?.history ??
			(unloaded && restorableAddress(unloaded.url, rules)
				? { entries: [{ url: unloaded.url, title: '' }], index: 0 }
				: undefined)
		if (!list || contents.getURL() || !contents.navigationHistory.restore)
			return contents.loadURL(url)
		const behind = list.entries.slice(0, list.index + 1)
		return contents.navigationHistory.restore({
			entries: [
				...(unloaded?.whole ? behind : behind.map(({ url, title }) => ({ url, title }))),
				{ url, title: '' },
			],
			index: behind.length,
		})
	}

	/** One step back or ahead, also in a tab not loaded since a restart. */
	private step(sessionId: string, tab: Tab, by: 1 | -1): void {
		const saved = tab.restored?.dormant ? tab.restored.history : undefined
		if (saved) {
			this.jump(sessionId, tab, saved.index + by)
			return
		}
		const history = tab.view.webContents.navigationHistory
		const index = history.getActiveIndex?.()
		const entry = index === undefined ? undefined : history.getAllEntries?.()[index + by]
		if (index !== undefined && entry && this.moves(sessionId, tab, entry.url))
			this.jump(sessionId, tab, index + by)
		else if (by < 0) history.goBack()
		else history.goForward()
	}

	private activateRestored(sessionId: string, tab: Tab, left?: PageLeft): boolean {
		const restored = tab.restored
		if (!restored?.dormant) return false
		const url = restored.whole
			? resolveAddress(restored.url, this.rules(sessionId)).ok
				? restored.url
				: undefined
			: restorableAddress(restored.url, this.rules(sessionId))
		if (!url) {
			this.closeTab(sessionId, tab.id)
			return true
		}
		restored.dormant = false
		restored.failed = false
		const history = restored.history
		if (this.moves(sessionId, tab, url)) this.rehouse(sessionId, tab, url, left)
		// A list is put back only into a view that has loaded nothing; one whose wake did not work
		// has the list already, and loads the address again.
		const loaded = this.load(tab, (contents) =>
			history && !contents.getURL() && contents.navigationHistory.restore
				? contents.navigationHistory.restore({
						// A sleeping tab's entries carry each page's state, such as where it was scrolled to.
						entries: restored.whole
							? history.entries
							: history.entries.map(({ url, title }) => ({ url, title })),
						index: history.index,
					})
				: contents.loadURL(url),
		)
		void loaded.catch(() => {
			if (tab.restored !== restored || !this.browsers.get(sessionId)?.tabs.includes(tab)) return
			restored.dormant = true
			restored.failed = true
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
		const taken = details.resourceType === 'mainFrame' && this.keptFrom(asked.tab, details.url)
		if (blocked || shut || taken) return true
		if (
			details.resourceType === 'mainFrame' &&
			asked.tab.owner === 'person' &&
			asked.tab.shut === undefined &&
			this.shutFor(asked.sessionId, details.url)
		) {
			this.moveShut(asked.sessionId, asked.tab, details.url)
			return true
		}
		// Going somewhere else is judged where it is asked (will-navigate); this is what a page loads.
		if (details.resourceType === 'mainFrame' || !reachesWeb(details.url)) return false
		if (!this.offline(asked.sessionId, asked.tab)) return false
		if (worthSaying(details.url, details.resourceType))
			this.webWasRefused(asked.sessionId, asked.tab)
		return true
	}

	/**
	 * Whether a response is a document of a local page without web access, in a tab Namzu opened.
	 * Such a tab keeps its view, so that whoever drives it stays on it, and has no proxy of its own.
	 */
	shutDocument(details: { url: string; webContentsId?: number; resourceType?: string }): boolean {
		if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') return false
		const asked = this.tabOfContents(details.webContentsId)
		// Namzu's own tabs, and those opened out of them, which browse in the same space.
		if (!asked || !(asked.tab.owner === 'agent' || asked.tab.agentSiteRules === true)) return false
		if (!details.url.startsWith('file:')) return false
		return details.resourceType === 'mainFrame'
			? this.browser(asked.sessionId).localPages.offline(details.url)
			: this.offline(asked.sessionId, asked.tab)
	}

	/** Whether the page a tab shows, or is on the way to, has no web access. */
	private offline(sessionId: string, tab: Tab): boolean {
		const pages = this.browser(sessionId).localPages
		return (
			tab.shut !== undefined || pages.offline(tab.doc ?? '') || pages.offline(tab.heading ?? '')
		)
	}

	private webWasRefused(sessionId: string, tab: Tab): void {
		if (tab.webRefused) return
		tab.webRefused = true
		this.emit(sessionId)
	}

	/** Without web access a page may not reach a server around the request rules either. */
	private fenceWeb(sessionId: string, tab: Tab): void {
		tab.view.webContents.setWebRTCIPHandlingPolicy?.(
			this.offline(sessionId, tab) ? 'disable_non_proxied_udp' : 'default',
		)
	}

	private allowWeb(sessionId: string, tab: Tab): void {
		const pages = this.browser(sessionId).localPages
		pages.allow(tab.doc ?? '')
		pages.allow(tab.heading ?? '')
		tab.webRefused = false
		this.fenceWeb(sessionId, tab)
		this.saveTabs(sessionId, this.browser(sessionId))
		this.reload(sessionId, tab, false)
		this.emit(sessionId)
	}

	/**
	 * Whether a press of Namzu's on the person's tab may not take it to `url`. Their own browsing is
	 * not bound by the site rules; it is so only while the call is on the tab.
	 */
	private keptFrom(tab: Tab, url: string): boolean {
		const acting = tab.owner === 'person' ? tab.acting : undefined
		if (!acting || siteAllowed(url, acting.sites)) return false
		const origin = listedOrigin(url)
		if (origin && !acting.blocked.includes(origin)) acting.blocked.push(origin)
		return true
	}

	/**
	 * The sessions Namzu is browsing with right now: a tab of the person's it is acting on, or one of
	 * its own, or one it took up to read, in a conversation that is working. Clearing under them would break that step.
	 */
	sessionsInUse(working: (sessionId: string) => boolean): Set<Session> {
		const used = new Set<Session>()
		for (const [sessionId, browser] of this.browsers)
			for (const tab of browser.tabs) {
				const contents = tab.view.webContents
				if (contents.isDestroyed()) continue
				const namzus = tab.owner === 'agent' || tab.read === true
				if (tab.acting || (namzus && (tab.working || working(sessionId))))
					used.add(contents.session)
			}
		return used
	}

	/** A file is still arriving in one of this window's browsers: a restart would cut it off. */
	downloading(): boolean {
		return [...this.browsers.values()].some((browser) =>
			browser.downloads?.some((download) => download.view.state === 'progressing'),
		)
	}

	/** Shuts a partition's doors once: permissions, downloads and files outside the work folder. */
	private guard(sessionId: string, owner: BrowserTabOwner = 'person', shut = false): string {
		const scope = this.deps.cookieScope()
		const usual =
			owner === 'agent' ? agentPartitionOf(scope, sessionId) : partitionOf(scope, sessionId)
		const partition = shut ? shutPartitionOf(usual) : usual
		if (this.guarded.has(partition)) return partition
		this.guarded.add(partition)
		openedPartitions.add(partition)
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
		if (shut) {
			const set = ses.setProxy(NO_WAY_OUT)
			if (set) {
				const done = () => {
					settingUp.delete(partition)
				}
				settingUp.set(partition, set.then(done, done))
			}
		}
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
			// A request from no known tab may load no file. A space without web access reaches no server,
			// whoever asks: a shared worker is no tab, and a page that was left has none any more.
			callback({
				cancel: (shut && reachesWeb(details.url)) || (verdict ?? details.url.startsWith('file:')),
			})
		})
		// A space without web access has its proxy for this; this one is the space Namzu browses in.
		if (!shut)
			ses.webRequest.onHeadersReceived((details, callback) => {
				const listed = [...hosts].some((host) => host.shutDocument(details))
				callback(
					listed
						? {
								responseHeaders: {
									...details.responseHeaders,
									'Connection-Allowlist': [CONNECTIONS_LISTED],
								},
							}
						: {},
				)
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
		if (tab.owner === 'person') tab.acting?.downloads.push(name.slice(0, 200))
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
		tab.saving = (tab.saving ?? 0) + 1
		item.once?.('done', () => {
			tab.saving = Math.max(0, (tab.saving ?? 0) - 1)
			void this.restPages().catch(() => undefined)
		})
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
					// A tab put to sleep is not offered to be loaded: showing it loads it.
					...(tab.restored?.dormant && (!tab.restored.whole || tab.restored.failed)
						? { dormant: true }
						: {}),
					...(tab.restored?.dormant && tab.restored.history
						? {
								canGoBack: tab.restored.history.index > 0,
								canGoForward: tab.restored.history.index < tab.restored.history.entries.length - 1,
							}
						: {
								canGoBack: contents.navigationHistory.canGoBack(),
								canGoForward: contents.navigationHistory.canGoForward(),
							}),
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
					...(tab.webRefused && !tab.webNoticeHidden && this.offline(sessionId, tab)
						? { webRefused: true }
						: {}),
					...(tab.owner === 'agent' ? { control: tab.control } : {}),
					...(tab.working ? { working: true } : {}),
				}
			}),
			...(browser.active ? { active: browser.active } : {}),
			...(this.pick?.on(sessionId) ? { picking: true } : {}),
			...(browser.notice ? { notice: browser.notice } : {}),
			// A picture of a page never lies over the card that says there is none.
			...(browser.still && !browser.tabs.some((tab) => tab.id === browser.active && tab.error)
				? { still: browser.still }
				: {}),
			...(browser.downloads?.length
				? {
						downloads: browser.downloads.map((download) => ({
							...download.view,
						})),
					}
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
		// A view the tab has left, or is leaving, says nothing about it any more.
		const left = () => tab.view.webContents !== contents || tab.moving === contents
		contents.on('before-input-event', (event, input) => this.pressed(sessionId, tab, event, input))
		const changed = () => this.emit(sessionId)
		// Asked by the page's own script before anything in a local file runs.
		contents.ipc?.on('namzu:page-offline', (event, url: unknown) => {
			event.returnValue =
				tab.shut !== undefined ||
				(typeof url === 'string' && this.browser(sessionId).localPages.offline(url))
		})
		contents.ipc?.on('namzu:page-refused', (_event, url: unknown) => {
			if (typeof url !== 'string' || !isWeb(url) || !this.offline(sessionId, tab)) return
			if (worthSaying(url, undefined)) this.webWasRefused(sessionId, tab)
		})
		contents.ipc?.on('namzu:page-mouse-navigation', (_event, direction: unknown) => {
			// Not while Namzu is on the page: what it drives is moved by its own calls.
			if (agentHolds(tab) || left()) return
			if (direction === 'back') this.step(sessionId, tab, -1)
			else if (direction === 'forward') this.step(sessionId, tab, 1)
		})
		contents.on('context-menu', (_event, params) => {
			// A click Namzu makes opens no menu in front of the person.
			// A menu of the app's own for a right press of Namzu's would open over the person's window.
			if (agentHolds(tab) || this.attached?.tab !== tab) return
			// One right press of Namzu's, one menu held back: the next one is the person's.
			if (tab.acting?.rightPressed) {
				tab.acting.rightPressed = false
				return
			}
			this.pageMenu(sessionId, tab, params)
		})
		let icons = 0
		contents.on('page-favicon-updated', (_event, urls) => {
			const asked = ++icons
			const origin = originOf(contents.getURL())
			// The picture is asked for by the app, past the page's rules: a page without web access
			// shows only one it carries.
			const offered = this.offline(sessionId, tab)
				? urls.filter((url) => url.startsWith('data:'))
				: urls
			void pageIcon(contents, offered).then((data) => {
				if (asked !== icons || !data || contents.isDestroyed()) return
				// The page has moved to another site while the picture was fetched.
				if (originOf(contents.getURL()) !== origin) return
				tab.icon = { data, origin }
				this.icons.delete(origin)
				this.icons.set(origin, data)
				for (const oldest of this.icons.keys()) {
					if (this.icons.size <= MAX_REMEMBERED_ICONS) break
					this.icons.delete(oldest)
				}
				changed()
			})
		})
		contents.on('audio-state-changed', (event) => {
			tab.audible = event.audible
			changed()
			if (!event.audible) void this.restPages().catch(() => undefined)
		})
		const save = () => {
			const browser = this.browsers.get(sessionId)
			if (tab.owner === 'person' && browser?.tabs.includes(tab)) this.saveTabs(sessionId, browser)
			changed()
		}
		contents.on('page-title-updated', (_event, title) => {
			if (left()) return
			tab.title = title
			const address = historyAddress(contents.getURL())
			if (address && personsSpace(tab) && !sentByNamzu(tab))
				this.deps.history?.retitle(address, title)
			save()
		})
		contents.on('did-start-loading', () => {
			if (left()) return
			tab.loading = true
			changed()
		})
		contents.on('did-stop-loading', () => {
			if (left()) return
			tab.loading = false
			changed()
		})
		// A page read again is looked through again for the same words.
		contents.on('did-finish-load', () => {
			if (tab.find) contents.findInPage(tab.find.text, { findNext: true })
		})
		// A new document starts at the pane's own size; the chosen one is put back on it.
		contents.on('dom-ready', () => {
			if (tab.zoomNext) contents.setZoomFactor(tab.zoomNext)
			tab.zoomNext = undefined
			this.emulate(tab)
			markSecretFields(contents)
		})
		// A frame's own document is marked too.
		contents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) => {
			if (isMainFrame) return
			void this.deps
				.frameOf?.(processId, routingId)
				?.executeJavaScript(SECRET_FIELDS)
				.catch(() => undefined)
		})
		contents.on('found-in-page', (_event, result) => {
			if (!tab.find || !result.finalUpdate) return
			tab.find = {
				...tab.find,
				count: result.matches,
				at: result.activeMatchOrdinal,
			}
			changed()
		})
		// Counts what was committed or failed, so a late answer about one page does not land on the next.
		let commits = 0
		let status = 0
		// The address last shown: reading it again keeps its title, which the engine does not repeat.
		let committed = ''
		contents.on('did-navigate', (_event, _url, code) => {
			if (left()) return
			commits++
			status = code
			const url = contents.getURL()
			tab.doc = url
			tab.heading = undefined
			this.fenceWeb(sessionId, tab)
			if (url !== committed && tab.restored?.url !== url) tab.title = ''
			// A page read again, or read back after a restart, is not a visit.
			const visit = url !== committed && !tab.restored && !(code >= 400)
			committed = url
			if (visit && !tab.headingByNamzu) this.visited(tab, url)
			tab.headingByNamzu = undefined
			tab.restored = undefined
			tab.refused = undefined
			tab.awaitsPage = false
			tab.usedAtLoad = tab.used ?? 0
			if (tab.icon && tab.icon.origin !== originOf(contents.getURL())) tab.icon = undefined
			if (tab.find) tab.find = { ...tab.find, count: 0, at: 0 }
			this.emulate(tab)
			// What was being picked from is gone with its document.
			if (this.pick?.on(sessionId, tab.id)) this.pick.end()
			if (tab.error) {
				tab.error = undefined
				this.refreshPlacement(sessionId)
			}
			save()
		})
		contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
			const url = contents.getURL()
			// A part of the page named after `#` is the same address in the history.
			const visit =
				isMainFrame !== false && !tab.restored && historyAddress(url) !== historyAddress(committed)
			committed = url
			if (agentDrives(tab)) tab.namzuSent = tab.used ?? 0
			if (visit && !sentByNamzu(tab)) this.visited(tab, url)
			save()
		})
		contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
			// -3 is a load that was called off: another address, a download, staying on the page.
			if (!isMainFrame || code === -3 || left()) return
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
					this.fail(sessionId, tab, {
						kind: 'empty',
						host: hostOf(contents.getURL()),
						code,
					})
				})
				.catch(() => undefined)
		})
		// preventDefault here means leave: the page's own wish to stay is set aside.
		contents.on('will-prevent-unload', (event) => {
			if (this.mayLeave(sessionId, tab)) event.preventDefault()
			// It stays: a move that waited for it to close is off.
			else if (tab.leaving?.contents === contents) tab.leaving = undefined
		})
		contents.on('did-start-navigation', (event) => {
			if (!event?.isMainFrame || event.isSameDocument || left()) return
			const pages = this.browser(sessionId).localPages
			// A file Namzu goes to by itself, as one it opens for the person.
			tab.headingByNamzu = sentByNamzu(tab)
			tab.namzuSent = tab.headingByNamzu ? (tab.used ?? 0) : undefined
			if (agentDrives(tab)) pages.follow(event.url)
			else pages.recheck(event.url)
			tab.heading = event.url
			// A new document, the same address read again too, has been refused nothing yet.
			tab.webRefused = false
			tab.webNoticeHidden = false
			this.fenceWeb(sessionId, tab)
		})
		contents.on('did-stop-loading', () => {
			if (left()) return
			tab.heading = undefined
			// A page that finished off the screen may be one too many.
			void this.restPages().catch(() => undefined)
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
			} else if (this.keptFrom(tab, found.url)) event.preventDefault()
		}
		contents.on('input-event', (_event, input) => this.noteInput(tab, input.type))
		contents.on('will-navigate', (event, url) => {
			// A page without web access leads nowhere but to other local files, which have none either.
			const pages = this.browser(sessionId).localPages
			if (tab.shut !== undefined || pages.offline(tab.doc ?? '')) {
				if (!/^file:/i.test(url)) {
					event.preventDefault()
					this.webWasRefused(sessionId, tab)
					return
				}
				pages.follow(url)
			}
			guardNavigation(event, url)
		})
		contents.on('will-redirect', (event, url) => guardNavigation(event, url))
		// A page that asks for a window gets a tab in this pane, never a window.
		// A popup follows whoever controls its opener when it is created.
		contents.setWindowOpenHandler(({ url }) => {
			// A window of its own would be a way out: only another local file, which has no web either.
			if (tab.shut !== undefined || this.browser(sessionId).localPages.offline(tab.doc ?? '')) {
				if (!/^file:/i.test(url)) {
					this.webWasRefused(sessionId, tab)
					return { action: 'deny' }
				}
				this.browser(sessionId).localPages.follow(url)
			}
			if (tab.owner === 'agent' && tab.control === 'agent') {
				const opened = this.createAgent(sessionId, url, tab.id, tab.shared)
				if (opened) tab.acting?.popups.push(opened.id)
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
				if (this.keptFrom(tab, found.url)) return { action: 'deny' }
			}
			// What Namzu's own press opens is Namzu's; what cannot be tied to it is the person's.
			const namzus = namzuOpens(tab)
			const held = this.browser(sessionId).tabs.filter(
				(other) => other.owner === (namzus ? 'agent' : 'person'),
			)
			if (held.length >= (namzus ? MAX_AGENT_BROWSER_TABS : MAX_TABS)) {
				this.refuse(
					sessionId,
					namzus ? WORDS_AGENT_TABS_FULL : 'Close a tab before opening another.',
				)
				return { action: 'deny' }
			}
			const space = tab.owner === 'agent' || tab.agentSiteRules === true
			// The rules of the act bind the tab it becomes, before anything loads in it.
			if (namzus) this.bindAgentSites(this.browser(sessionId), tab.acting?.sites)
			return {
				action: 'allow',
				// Electron has made the popup's page by now and takes no other in its place.
				createWindow: (options) => {
					const made = (options as { webContents?: WebContents }).webContents
					const popup = (
						namzus
							? this.createAgent(sessionId, undefined, tab.id, !space, made)
							: this.create(sessionId, undefined, space, made)
					) as Tab
					popup.awaitsPage = !blank
					// Electron made it in its opener's space.
					popup.shut = tab.shut
					this.fenceWeb(sessionId, popup)
					if (fileKey(url)) popup.heading = url
					popup.opener = tab.id
					tab.acting?.popups.push(popup.id)
					// The popup is in front now: it takes the opener's place on screen.
					this.refreshPlacement(sessionId)
					const shown = popup.view.webContents
					// A page that closes its own window takes its tab with it.
					shown.once('destroyed', () => {
						// A view replaced while its tab sleeps is not the page closing its window.
						if (popup.view.webContents !== shown) return
						// Nor is one closing so that its tab can move to the other space.
						if (popup.leaving?.contents === shown) return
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

	/** A key pressed on the page, or on the clear view over it while the person picks. */
	private pressed(
		sessionId: string,
		tab: Tab,
		event: { preventDefault(): void },
		input: Input,
	): void {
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
		const shortcuts = this.deps.shortcuts?.()
		const point = this.pick ? pagePointChord(pressed, mac, shortcuts) : undefined
		if (point) {
			event.preventDefault()
			if (input.type !== 'keyDown' || input.isAutoRepeat) return
			if (point === 'pick' && !this.pick?.on(sessionId)) {
				this.startPick(sessionId)
				return
			}
			// The keyboard goes back to the app, from the page or the view over it.
			if (!this.deps.window.isDestroyed()) this.deps.window.webContents.focus()
			if (point === 'draw') void this.picturePage(sessionId)
			else this.pick?.end()
			return
		}
		const action = paneFocusChord(pressed, mac)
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
				if (!active) break
				active.stays = true
				this.reload(sessionId, active, chord.do === 'hard-reload')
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
		tab.stays = true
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
		const url = tabUrl(tab)
		if (url && this.moves(sessionId, tab, url)) {
			this.reshow(sessionId, tab)
			return
		}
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
			addImage: (url) => void this.addImage(sessionId, contents, url).catch(() => undefined),
			...(localPage(contents.getURL())
				? { inspect: () => contents.inspectElement(params.x, params.y) }
				: {}),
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

	/** Reads a picture of the page as the page's own session does, and sends it to the message. */
	private async addImage(sessionId: string, contents: WebContents, url: string): Promise<void> {
		const page = contents.getURL()
		if (this.browser(sessionId).localPages.offline(page) && reachesWeb(url)) return
		const answer = await contents.session.fetch(url, {
			credentials: 'include',
			...(/^https?:/i.test(page) ? { referrer: page } : {}),
		})
		if (!answer.ok) return
		const bytes = new Uint8Array(await answer.arrayBuffer())
		const type = imageMediaType(bytes)
		if (!type || this.disposed || !this.browsers.has(sessionId)) return
		this.deps.send({
			...this.view(sessionId),
			image: { name: pictureName(url, type), bytes },
		})
	}

	/** Opens a tab's address again beside it, under the rules the tab itself is held to. */
	private duplicate(sessionId: string, tab: Tab): void {
		if (tab.view.webContents.isDestroyed()) return
		const browser = this.browser(sessionId)
		const url = tabUrl(tab)
		const address = url && url !== 'about:blank' ? url : undefined
		const space = tab.owner === 'agent' || tab.agentSiteRules === true
		const found = address ? resolveAddress(address, this.rules(sessionId)) : undefined
		if (space && found?.ok && !siteAllowed(found.url, browser.agentSites)) {
			this.refuse(sessionId, 'This site is not open to Namzu here.')
			return
		}
		// A local file is opened by its path, which drops what stands after it: the view it was at.
		const view = address?.startsWith('file:') ? new URL(address) : undefined
		const copy = this.create(sessionId, address, space, undefined, view && view.search + view.hash)
		if (!copy) return
		this.move(sessionId, copy.id, browser.tabs.indexOf(tab) + 1)
		this.emit(sessionId)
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
		tail = '',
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
		const shut = !popup && found?.ok === true && this.shutFor(sessionId, found.url)
		const tab = this.personTab(sessionId, agentSiteRules, popup, shut)
		browser.tabs.push(tab)
		browser.active = tab.id
		browser.notice = undefined
		if (found?.ok)
			void this.load(tab, (contents) => contents.loadURL(found.url + tail)).catch(() => undefined)
		this.saveTabs(sessionId, browser)
		this.emit(sessionId)
		return tab
	}

	private personTab(
		sessionId: string,
		agentSiteRules = false,
		popup?: WebContents,
		withoutWeb = false,
	): Tab {
		const space = agentSiteRules ? 'agent' : 'person'
		const partition = this.guard(sessionId, space)
		const shut = withoutWeb ? this.guard(sessionId, space, true) : undefined
		const tab: Tab = {
			id: randomUUID(),
			view: this.deps.createView(shut ?? partition, popup),
			partition,
			...(shut ? { shut } : {}),
			title: '',
			loading: false,
			owner: 'person',
			control: 'agent',
			seenAt: Date.now(),
			...(agentSiteRules ? { agentSiteRules } : {}),
		}
		this.watch(sessionId, tab)
		if (shut) this.fenceWeb(sessionId, tab)
		return tab
	}

	/**
	 * Makes a tab for the agent. The page is put in the window at once, hidden, because a page that is
	 * not in the window cannot be captured; background throttling is off so it keeps running while
	 * nobody looks at it. Whoever drives it hears of the tab before the first address loads, so
	 * nothing the page does first is missed.
	 */
	private createAgent(
		sessionId: string,
		address?: string,
		opener?: string,
		shared = false,
		popup?: WebContents,
	): Tab | undefined {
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
			this.refuse(sessionId, WORDS_AGENT_TABS_FULL)
			return undefined
		}
		const view = this.deps.createView(this.guard(sessionId, shared ? 'person' : 'agent'), popup)
		const tab: Tab = {
			id: randomUUID(),
			view,
			title: '',
			loading: false,
			owner: 'agent',
			control: 'agent',
			...(opener ? { opener } : {}),
			...(shared ? { shared } : {}),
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
		// page; whoever drives the tab is told after that and before the real address loads. A popup
		// has its page already and is loaded by the one that opened it.
		tab.ready = popup
			? Promise.resolve()
			: view.webContents.loadURL('about:blank').catch(() => undefined)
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
		// Picking and the arrow are of the page on screen.
		this.pick?.end()
		this.pointer?.hide()
		if (!this.attached) return
		const { tab } = this.attached
		this.attached = undefined
		tab.seenAt = Date.now()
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
		// The pane is still the person's to see: a menu lies over it.
		browser.covered = true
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
		browser.covered = false
		this.placed = bounds ? { sessionId, bounds } : undefined
		const tab = this.activeTab(sessionId)
		if (bounds && tab) {
			tab.seenAt = Date.now()
			// A tab put to sleep reads its page again by being shown.
			if (tab.restored?.whole && !tab.restored.failed) {
				this.activateRestored(sessionId, tab)
				// The rules of addresses may have closed it instead; closing placed the next one.
				if (!browser.tabs.includes(tab)) return
			}
		}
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
			// A page taken off the screen may be one too many.
			if (!bounds) void this.restPages().catch(() => undefined)
			return
		}
		if (this.attached?.tab !== tab) {
			this.detach()
			if (tab.owner === 'person') this.deps.window.contentView.addChildView(tab.view)
			// Either kind may have been left hidden: a picture taken out of sight hides what it showed.
			tab.view.setVisible(true)
			this.attached = { sessionId, tab }
		}
		tab.view.setBounds({
			x: Math.round(bounds.x),
			y: Math.round(bounds.y),
			width: Math.round(bounds.width),
			height: Math.round(bounds.height),
		})
		this.emulate(tab)
		this.pick?.follow()
		this.pointer?.moved(tab.view.webContents, tab.view.getBounds())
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

	/**
	 * A two-finger swipe the window was told of (macOS only; some mouse drivers send their side
	 * buttons this way). Over the page on screen it moves that tab back or ahead, as the person's own
	 * doing; anywhere else it moves nothing. `cursor` is the pointer on the screen.
	 */
	swipe(direction: string, cursor: { x: number; y: number }): void {
		if (direction !== 'left' && direction !== 'right') return
		if (!this.attached || !this.onScreen(this.attached.tab)) return
		const { sessionId, tab } = this.attached
		const content = this.deps.window.getContentBounds()
		const bounds = tab.view.getBounds()
		const x = cursor.x - content.x - bounds.x
		const y = cursor.y - content.y - bounds.y
		if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return
		// As a press of theirs would: where it leads is theirs, and what Namzu sent is over.
		tab.namzuSent = undefined
		tab.used = (tab.used ?? 0) + 1
		tab.usedAt = Date.now()
		this.step(sessionId, tab, direction === 'left' ? -1 : 1)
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
	 * Asks for a tab to be put in front of the person, and says whether it is. The window is
	 * never raised or focused. A person in the pane keeps it. Where the conversation's pane is not
	 * laid out, the tab is selected, so it is the one there when they look; where it is, the window
	 * decides, since only it knows where the person's cursor is.
	 */
	async presentAgentTab(sessionId: string, tabId: string): Promise<boolean> {
		const browser = this.browsers.get(sessionId)
		const tab = browser?.tabs.find((tab) => tab.id === tabId)
		if (this.disposed || !browser || !tab) return false
		tab.stays = true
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
			scale: drawnScale(tab),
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
	 * The agent lays a tab of its own out at `device`, or at the pane's own size again. The view takes
	 * the size's shape at once, so a picture asked for next has it: on screen the shape the window
	 * lays it in, out of sight the size itself.
	 */
	setAgentSize(sessionId: string, tabId: string, device: BrowserDevice | undefined): boolean {
		const tab = this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
		if (!tab || tab.owner !== 'agent' || tab.view.webContents.isDestroyed()) return false
		this.size(tab, device)
		if (!device) this.unshape(tab)
		else {
			this.shape(tab, device)
			this.emulate(tab)
		}
		this.emit(sessionId)
		return true
	}

	private shape(tab: Tab, device: BrowserDevice): void {
		const { x, y } = tab.view.getBounds()
		if (this.attached?.tab !== tab) {
			tab.view.setBounds({ x, y, width: device.width, height: device.height })
			return
		}
		// As the window's own style fits a size into the pane: no larger than it is, centred.
		const area = tab.unsized ?? tab.view.getBounds()
		const ratio = device.width / device.height
		const width = Math.round(Math.min(device.width, area.width, area.height * ratio))
		const bounds = {
			x: area.x + Math.round((area.width - width) / 2),
			y: area.y,
			width,
			height: Math.round(width / ratio),
		}
		tab.view.setBounds(bounds)
		if (this.placed) this.placed = { ...this.placed, bounds }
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
		this.pick?.follow()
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
		if (tab.owner === 'agent' && !this.deps.window.isDestroyed())
			this.deps.window.contentView.removeChildView(tab.view)
		// Whoever drives or reads it is told; a tab of the person's nobody took up is theirs alone.
		if (tab.owner === 'agent' || tab.read) void this.tell({ kind: 'closed', sessionId, tabId })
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

	/**
	 * Every tab of the conversation, for the agent to list: whose it is, whether it is the one in
	 * front, and the origin of its page. Nothing is attached, loaded or opened by asking.
	 */
	paneListing(sessionId: string): PaneListing {
		const browser = this.browser(sessionId)
		const { window } = this.deps
		return {
			showing:
				this.placed?.sessionId === sessionId &&
				!window.isDestroyed() &&
				window.isVisible() &&
				!window.isMinimized(),
			tabs: browser.tabs.map((tab) => ({
				tabId: tab.id,
				owner: tab.owner,
				front: tab.id === browser.active,
				loaded: !tab.restored?.dormant,
				origin: listedOrigin(
					tab.restored?.dormant ? tab.restored.url : tab.error ? '' : tabUrl(tab),
				),
			})),
		}
	}

	hasPersonTab(sessionId: string, tabId: string): boolean {
		return !!this.browsers
			.get(sessionId)
			?.tabs.some((tab) => tab.id === tabId && tab.owner === 'person')
	}

	/**
	 * Whether the person's tab is on a file outside the folder the conversation works in now. A tab
	 * opened in the project folder stays the person's once the conversation has a checkout of its
	 * own, and is not Namzu's to read.
	 */
	onShutFile(sessionId: string, tabId: string): boolean {
		const tab = this.browsers
			.get(sessionId)
			?.tabs.find((candidate) => candidate.id === tabId && candidate.owner === 'person')
		if (!tab) return false
		const url = tabUrl(tab)
		return url.startsWith('file:') && !fileAllowed(url, this.rules(sessionId))
	}

	/**
	 * Lets go of the person's tabs read at this origin, as when the choice that allowed them is taken
	 * back: whoever read one is told it is gone, and reading it again is asked about anew.
	 */
	releaseReadTabs(origin: string): void {
		for (const [sessionId, browser] of this.browsers)
			for (const tab of browser.tabs) {
				if (listedOrigin(tabUrl(tab)) === origin) tab.revoked = (tab.revoked ?? 0) + 1
				if (!tab.read || listedOrigin(tabUrl(tab)) !== origin) continue
				tab.read = false
				void this.tell({ kind: 'closed', sessionId, tabId: tab.id })
			}
	}

	/**
	 * A tab of the person's, for reading. One restored from an earlier run loads its page now, as it
	 * would if they chose it.
	 */
	readablePersonTab(sessionId: string, tabId: string): AgentTabHandle | undefined {
		const tab = this.browsers
			.get(sessionId)
			?.tabs.find((candidate) => candidate.id === tabId && candidate.owner === 'person')
		if (!tab) return undefined
		tab.read = true
		if (!this.activateRestored(sessionId, tab)) return this.handleOf(tab)
		// The rules of addresses may have closed it instead of loading it.
		if (!this.hasPersonTab(sessionId, tabId)) return undefined
		const { webContents } = tab.view
		const ready = new Promise<void>((resolve) => {
			if (!webContents.isLoading()) return resolve()
			const done = () => {
				clearTimeout(timer)
				webContents.removeListener('did-stop-loading', done)
				resolve()
			}
			const timer = setTimeout(done, RESTORE_WAIT_MS)
			webContents.on('did-stop-loading', done)
		})
		return { ...this.handleOf(tab), ready }
	}

	private handleOf(tab: Tab): AgentTabHandle {
		return {
			id: tab.id,
			contents: tab.view.webContents,
			ready: tab.ready ?? Promise.resolve(),
			revealInCorner: () => this.revealInCorner(tab),
			drawnScale: () => drawnScale(tab),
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
			// A tab of the person's that is not on screen is not among the window's views; it is put
			// there for the picture. One never laid out has no size, and is not given one.
			const absent = !window.contentView.children.includes(view)
			const size = view.getBounds()
			if (absent && (size.width === 0 || size.height === 0)) return undefined
			if (absent) window.contentView.addChildView(view)
			tab.revealed = {
				count: 0,
				bounds: view.getBounds(),
				...(absent ? { absent } : {}),
			}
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
			if (shown.absent) window.contentView.removeChildView(view)
		}
	}

	/**
	 * Rules bind from the first call that gives them. While the same engine holds the tabs a later
	 * one may only tighten them: rules that would reach a site the first set shut are ignored. They
	 * start again when the engine lets go, goes away, or the conversation ends.
	 */
	private bindAgentSites(browser: Browser, sites: SiteRules | undefined): void {
		if (
			sites !== undefined &&
			(browser.agentSites === undefined || siteRulesTighten(browser.agentSites, sites))
		)
			browser.agentSites = sites
	}

	/**
	 * Opens a tab for the agent, or reuses the one it has. `sites` binds every agent tab of the
	 * conversation from now on (left alone when not given). A refused open names why.
	 */
	openAgentTab(
		sessionId: string,
		sites?: SiteRules,
		shared = false,
	): { ok: true; tab: AgentTabHandle; reused: boolean } | { ok: false; reason: AgentTabRefusal } {
		if (this.disposed) return { ok: false, reason: 'tab-cap' }
		const browser = this.browser(sessionId)
		this.bindAgentSites(browser, sites)
		const have = this.agentTabs(sessionId)
		const first = have[0]
		if (first) return { ok: true, tab: first, reused: true }
		const tab = this.createAgent(sessionId, undefined, undefined, shared)
		return tab
			? {
					ok: true,
					tab: this.handleOf(tab),
					reused: false,
				}
			: { ok: false, reason: 'tab-cap' }
	}

	/** Creates another agent tab under the same conversation's rules and cap. */
	newAgentTab(sessionId: string, address?: string, shared = false): AgentTabHandle | undefined {
		if (this.disposed) return undefined
		const tab = this.createAgent(sessionId, address, undefined, shared)
		return tab ? this.handleOf(tab) : undefined
	}

	/**
	 * What a call of Namzu's asks before it presses or types: how often the person has pressed or
	 * typed on the page, how long ago they last used it, and whether it is loading.
	 */
	inputState(
		sessionId: string,
		tabId: string,
	):
		| {
				used: number
				usedAgo?: number
				loading: boolean
				revoked: number
				pressed: boolean
		  }
		| undefined {
		const tab = this.tabOfSession(sessionId, tabId)
		if (!tab) return undefined
		return {
			used: tab.used ?? 0,
			pressed: (tab.used ?? 0) > (tab.usedAtLoad ?? 0),
			...(tab.usedAt === undefined ? {} : { usedAgo: Math.max(0, Date.now() - tab.usedAt) }),
			loading: !tab.view.webContents.isDestroyed() && tab.view.webContents.isLoadingMainFrame(),
			revoked: tab.revoked ?? 0,
		}
	}

	/** Namzu is about to send input of this kind; the returned function drops what never arrived. */
	expectInput(sessionId: string, tabId: string, type: string, right = false): () => void {
		const tab = this.tabOfSession(sessionId, tabId)
		if (!tab) return () => {}
		// Namzu acting on the page ends the person's picking on it.
		if (this.pick?.on(sessionId, tabId)) this.pick.end()
		const kind = inputKind(type)
		tab.expected ??= []
		tab.expected.push(kind)
		if (tab.acting && PERSON_PRESSES.has(type)) tab.acting.pressed = true
		if (tab.acting && right) tab.acting.rightPressed = true
		return () => {
			const at = tab.expected?.indexOf(kind) ?? -1
			if (at >= 0) tab.expected?.splice(at, 1)
		}
	}

	private noteInput(tab: Tab, type: string): void {
		const at = tab.expected?.indexOf(inputKind(type)) ?? -1
		if (at >= 0) {
			tab.expected?.splice(at, 1)
			return
		}
		const pressed = PERSON_PRESSES.has(type)
		if (pressed) {
			tab.used = (tab.used ?? 0) + 1
			// A press of the person's brings a menu of theirs, though a page kept Namzu's to itself.
			if (tab.acting) tab.acting.rightPressed = false
		}
		if (pressed || type === 'mouseWheel') tab.usedAt = Date.now()
	}

	/**
	 * Namzu answers a dialog its own press brought up: what the page does next is still that press.
	 */
	answeringDialog(sessionId: string, tabId: string): void {
		const acting = this.tabOfSession(sessionId, tabId)?.acting
		if (acting) acting.pressed = true
	}

	/** A call of Namzu's is on the tab; what the page does from here until {@link endAct} is noted. */
	beginAct(sessionId: string, tabId: string, sites?: SiteRules): void {
		const tab = this.tabOfSession(sessionId, tabId)
		if (!tab) return
		tab.stays = true
		tab.acting = {
			popups: [],
			downloads: [],
			blocked: [],
			used: tab.used ?? 0,
			...(sites ? { sites } : {}),
		}
	}

	endAct(sessionId: string, tabId: string): ActEvents {
		const tab = this.tabOfSession(sessionId, tabId)
		const { popups = [], downloads = [], blocked = [] } = tab?.acting ?? {}
		// The site may still be on its way somewhere because of the act: that is not a visit either.
		if (tab?.acting && (tab.used ?? 0) === tab.acting.used) tab.namzuSent = tab.used ?? 0
		if (tab) tab.acting = undefined
		return { popups, downloads, blocked }
	}

	/**
	 * Closes one of the person's tabs because they asked Namzu to, as their own close button does:
	 * they can open it again the same way.
	 */
	closePersonTab(sessionId: string, tabId: string): void {
		if (this.hasPersonTab(sessionId, tabId)) this.closeByPerson(sessionId, tabId)
	}

	private tabOfSession(sessionId: string, tabId: string): Tab | undefined {
		return this.browsers.get(sessionId)?.tabs.find((candidate) => candidate.id === tabId)
	}

	closeAgentTab(sessionId: string, tabId: string): void {
		if (this.agentTab(sessionId, tabId)) this.closeTab(sessionId, tabId)
	}

	/**
	 * Whether a tab of the agent's may be closed for having only been read: the person holds nothing
	 * of it. It stays where they took it over, pressed, typed or scrolled on it, or worked it from the
	 * pane (pointing and drawing included), where Namzu acted on it or asked to show it, and where
	 * it is the one in front in a pane laid out for this conversation.
	 */
	readTabMayClose(sessionId: string, tabId: string): boolean {
		const browser = this.browsers.get(sessionId)
		const tab = this.tabOfSession(sessionId, tabId)
		if (!browser || !tab || tab.owner !== 'agent') return false
		if (tab.stays || tab.control === 'person' || tab.used || tab.usedAt !== undefined) return false
		const laid = this.placed?.sessionId === sessionId || browser.covered === true
		return !(laid && browser.active === tab.id)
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
			tab.stays = true
			// The arrow says Namzu is pressing; a tab the person took has none of that.
			if (control === 'person' && this.attached?.tab === tab) this.pointer?.hide()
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
		if (!tab) return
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
		// An empty search or a pick called off is the pane tidying up, not a use of the page.
		const idle =
			(request.kind === 'find' && !request.text) || (request.kind === 'pick' && !request.on)
		if (USES_A_TAB.has(request.kind) && !idle) {
			const used =
				'tabId' in request ? this.tabOfSession(sessionId, request.tabId) : this.activeTab(sessionId)
			if (used) used.stays = true
		}
		let entries: BrowserHistoryItem[] | undefined
		// The bar's own controls are the person's doing on the tab they work, as a press in it is.
		const worked =
			request.kind === 'jump'
				? this.tabOfSession(sessionId, request.tabId)
				: ['go', 'back', 'forward', 'reload'].includes(request.kind)
					? this.activeTab(sessionId)
					: undefined
		if (worked) worked.namzuSent = undefined
		switch (request.kind) {
			case 'state':
				break
			case 'open': {
				const found = resolveAddress(request.path, this.rules(sessionId), {
					relative: true,
				})
				if (!found.ok) {
					this.refuse(sessionId, found.reason)
					break
				}
				// A page that is already open is read again; a new page takes the tab that has none, else a new tab.
				const same = browser.tabs.find((tab) => tab.owner === 'person' && tabUrl(tab) === found.url)
				const active = this.activeTab(sessionId)
				const blank = active && active.owner === 'person' && !tabUrl(active) ? active : undefined
				const target = same ?? blank
				browser.localPages.opened(found.url, request.byNamzu === true)
				if (target && !request.byNamzu) target.namzuSent = undefined
				if (same) {
					browser.active = same.id
					this.reload(sessionId, same, true)
					this.saveTabs(sessionId, browser)
				} else if (target) {
					if (this.moves(sessionId, target, found.url)) this.rehouse(sessionId, target, found.url)
					void this.load(target, (contents) => contents.loadURL(found.url)).catch(() => undefined)
				} else this.create(sessionId, found.url)
				browser.notice = undefined
				break
			}
			case 'new':
				if (request.address) browser.localPages.opened(request.address, false)
				this.create(sessionId, request.address)
				break
			case 'allow-web': {
				const tab = this.tabOfSession(sessionId, request.tabId)
				if (tab) this.allowWeb(sessionId, tab)
				break
			}
			case 'hide-web-notice': {
				const tab = this.tabOfSession(sessionId, request.tabId)
				if (tab) tab.webNoticeHidden = true
				break
			}
			case 'go': {
				// Only what is typed into the bar is ever searched for.
				const found = resolveAddress(request.address, this.rules(sessionId), {
					search: true,
				})
				if (!found.ok) {
					this.refuse(sessionId, found.reason)
					break
				}
				const tab = this.activeTab(sessionId) ?? this.create(sessionId)
				if (tab) {
					// Typed by the person: a file they name is opened as their own.
					browser.localPages.opened(found.url, false)
					browser.notice = undefined
					const moving = this.moves(sessionId, tab, found.url)
					const unloaded = moving
						? this.standing(tab)
						: tab.restored?.dormant
							? tab.restored
							: undefined
					const go = (left?: PageLeft) => {
						if (tab.restored) {
							tab.restored = undefined
							tab.title = ''
						}
						if (left) this.rehouse(sessionId, tab, found.url, left)
						void this.load(tab, () =>
							this.goOn(tab, found.url, unloaded, this.rules(sessionId)),
						).catch(() => undefined)
					}
					if (moving) this.leave(sessionId, tab, go)
					else go()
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
			case 'duplicate': {
				const tab = browser.tabs.find((tab) => tab.id === request.tabId)
				if (tab) this.duplicate(sessionId, tab)
				break
			}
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
			case 'forward': {
				const tab = this.activeTab(sessionId)
				if (tab) this.step(sessionId, tab, request.kind === 'back' ? -1 : 1)
				break
			}
			case 'entries': {
				const tab = this.tabOfSession(sessionId, request.tabId)
				entries = tab ? this.entries(tab, request.direction) : []
				break
			}
			case 'jump': {
				const tab = this.tabOfSession(sessionId, request.tabId)
				if (tab) this.jump(sessionId, tab, request.index)
				break
			}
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
				// A tab of Namzu's it laid out at a size is put back to the pane's by the person too.
				if (tab && !request.device && tab.device && agentHolds(tab))
					this.setAgentSize(sessionId, tab.id, undefined)
				else if (tab && tabTakesPageSize({ ...sizedAs(tab), control: held }))
					this.size(tab, request.device ?? undefined)
				break
			}
			case 'place':
				this.place(sessionId, request.bounds)
				break
			case 'freeze':
				void this.freeze(sessionId)
				break
			case 'pick':
				if (request.on) this.startPick(sessionId)
				else this.pick?.end()
				break
			case 'page-picture':
				void this.picturePage(sessionId)
				break
		}
		// A change of tab changes which page is on screen: put the new one where the old one was.
		// Asking for a list changes nothing, and the menu it is for lies over the page.
		if (
			request.kind !== 'place' &&
			request.kind !== 'freeze' &&
			request.kind !== 'entries' &&
			this.placed?.sessionId === sessionId
		)
			this.place(sessionId, this.placed.bounds)
		if (request.kind !== 'place' && request.kind !== 'freeze' && request.kind !== 'entries')
			void this.restPages().catch(() => undefined)
		return entries ? { ...this.view(sessionId), entries } : this.view(sessionId)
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
		BrowserPaneHost.panes.delete(this)
		this.pick?.dispose()
		this.pointer?.dispose()
		for (const peers of hostsOfSessions()) peers.delete(this)
		for (const [sessionId, browser] of this.browsers)
			for (const tab of browser.tabs) {
				if (tab.workingTimer) clearTimeout(tab.workingTimer)
				if (tab.owner === 'agent' || tab.read)
					void this.tell({ kind: 'closed', sessionId, tabId: tab.id })
				try {
					tab.view.webContents.close()
				} catch {
					// The page is already gone.
				}
			}
		this.browsers.clear()
	}
}
