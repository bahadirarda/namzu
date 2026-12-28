import { createHash, randomBytes } from 'node:crypto'
import type {
	BrowserActAction,
	BrowserActField,
	BrowserActSubject,
	BrowserCallOptions,
	BrowserCapabilities,
	BrowserConsoleEntry,
	BrowserEffect,
	BrowserHost,
	BrowserObserveAction,
	BrowserPageInfo,
	BrowserPoint,
	BrowserRefDescription,
	BrowserRequestEntry,
	BrowserResult,
	BrowserSessionInfo,
	BrowserSnapshot,
	BrowserSnapshotView,
	BrowserTabInfo,
	BrowserTarget,
	BrowserValue,
} from '@namzu/sdk'
import {
	BROWSER_FIND_MAX_MATCHES,
	canonicalizeBrowserOrigin,
	canonicalizeBrowserUrl,
	resolveNamzuHome,
} from '@namzu/sdk'
import * as sdk from '@namzu/sdk'
import type {
	BrowserContext,
	CDPSession,
	Dialog,
	ElementHandle,
	Locator,
	Page,
	Request,
	Route,
} from 'playwright-core'
import { installPlaywrightChromium } from './chromium-install.js'
import {
	type BrowserHumanClassifierOptions,
	type BrowserPageSignals,
	asksForCredential,
	classifyHumanRequired,
	isCredentialField,
	signInNotice,
} from './classifier.js'
import {
	type BrowserContextProvider,
	type ExternalConnection,
	LocalProvider,
	type OpenedBrowserContext,
	type PaneAccess,
	WindowsCdpProvider,
	firstLine,
	quoteShort,
} from './context-providers.js'
import {
	type BrowserEnginePlan,
	type BrowserEngineSetting,
	type BrowserHeadlessSetting,
	type BrowserRunMode,
	detectBrowserEnvironment,
	runnableBrowserPlan,
} from './detect.js'
import {
	BrowserHumanRequiredError,
	BrowserNoEffectError,
	BrowserOriginMismatchError,
	BrowserOutcomeUnknownError,
	BrowserRefusedStepError,
	BrowserSiteDeniedError,
	BrowserStaleRefError,
	BrowserTargetUnclearError,
	BrowserUnavailableError,
} from './errors.js'
import {
	type ElementFieldFacts,
	chooseOptions,
	controlAround,
	controlFacts,
	countCredentialFields,
	elementAtPoint,
	fieldFacts,
	formControls,
	frameContentStart,
	hasVisibleContent,
	heldValue,
	holdsBoth,
	holdsTypedInput,
	installMutationClock,
	leavesPage,
	msSinceLastChange,
	notePersonInput,
	offersOptions,
	personUsedPage,
	rememberSecretFields,
	selectionOf,
	sendsTo,
	submissionState,
	valueFacts,
} from './page-scripts.js'
import {
	PANE_ACT,
	PANE_ACT_END,
	PANE_ACT_STOP,
	PANE_TAB_CLOSE,
	PANE_TAB_DONE,
	PANE_TAB_STATE,
	PANE_VIEWPORT,
	PERSON_USE_YIELD_MS,
	type PaneActEvents,
	type PaneTabState,
	blankedAddress,
	isLoopbackOrigin,
	sendsForm,
} from './pane-acts.js'
import type { PaneListedTab } from './pane-channel.js'
import { paneReusesTabs } from './pane-provider.js'
import {
	HIDDEN_FIELD_SELECTOR,
	isHiddenPersonField,
	pageOrigin,
	personTree,
} from './person-tabs.js'
import { BrowserSitePolicy, type BrowserSiteRules, DEFAULT_BROWSER_SITE_RULES } from './policy.js'
import { type BrowserLease, DEFAULT_BROWSER_PROFILE } from './profiles.js'
import {
	type Aim,
	CANDIDATES_MAX,
	KEY_DELAY_MS,
	NAMED_KEYS,
	type NamedKey,
	aimInside,
	deepFocus,
	describeCandidate,
	failedBeforeActing,
	focusIsOpaque,
	keyCanCommit,
	namedKey,
	noEffectReason,
} from './reach.js'
import { type SettleOutcome, type SettleProbe, waitUntilQuiet } from './settle.js'
import {
	EFFECT_REQUESTS_SHOWN,
	SnapshotPager,
	buildEffect,
	captureAriaTree,
	diffLines,
	findInTree,
	locateRef,
	renderAriaTree,
	renderInteractive,
	renderReading,
	subtreeOf,
} from './snapshot.js'

export interface PlaywrightBrowserHostOptions {
	/** Diagnostic reporting for a switch from the preferred pane to the plan's browser. */
	readonly onPaneFallback?: (detail: {
		stage: 'open'
		category: string
	}) => void
	/** Profile to run under. Default `default`. Chosen by the operator, never by the model. */
	readonly profile?: string
	/** `NAMZU_HOME`. Default: resolved from the environment when the browser first starts. */
	readonly home?: string
	/** Names this host's lease on the profile. Default: random. */
	readonly sessionId?: string
	/** The engine plan. Default: {@link detectBrowserEnvironment} over `env` and `platform`. */
	readonly plan?: BrowserEnginePlan
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	readonly engine?: BrowserEngineSetting
	readonly headless?: BrowserHeadlessSetting
	readonly mode?: BrowserRunMode
	/** Site rules for the checks after the fact. Default `{ '*': 'ask' }`. */
	readonly sites?: BrowserSiteRules
	/**
	 * Leave the browser running when this host is disposed. For the Windows
	 * engine this also leaves it running if this process dies.
	 */
	readonly keepOpen?: boolean
	/** Default 30 000. */
	readonly navigationTimeoutMs?: number
	/** Default 10 000. */
	readonly actionTimeoutMs?: number
	/** Snapshot page size in characters. Default and ceiling 20 000. */
	readonly snapshotMaxChars?: number
	/** A browser binary to launch instead of the plan's. */
	readonly executablePath?: string
	/**
	 * Download Playwright's Chromium by itself the first time it is needed and absent (no Chrome or Edge
	 * on the machine). Default true; `NAMZU_BROWSER_AUTO_INSTALL=off` or `false` here turns it off.
	 */
	readonly autoInstallChromium?: boolean
	/** More sign-in addresses for the classifier. */
	readonly signInAddresses?: BrowserHumanClassifierOptions['signInAddresses']
	/** What makes a page a sign-in page: `page` (default) or `address`. See {@link BrowserHumanClassifierOptions.signInDetection}. */
	readonly signInDetection?: BrowserHumanClassifierOptions['signInDetection']
	/**
	 * A person is present in the conversation and can answer a question. When the browser also has a
	 * window, the notice for a page with a password field tells the model to ask them to sign in
	 * there and wait, instead of naming `namzu browser login`. Unattended runs leave it off.
	 */
	readonly askPersonToSignIn?: boolean | (() => boolean)
	/** The command that opens a visible window for signing in. Default `namzu browser login <profile> <url>`. */
	readonly loginCommand?: (profile: string, url: string) => string
	/** Windows engine: how long starting and connecting to the browser may take. Default 60 000. */
	readonly windowsLaunchTimeoutMs?: number
	/**
	 * Where the browser context comes from. Default: the one the plan names (local Chromium or the
	 * Windows browser). A Desktop pane passes a {@link PaneProvider}, which drives the app's own tab.
	 */
	readonly provider?: BrowserContextProvider
	/**
	 * A provider to try before the plan's own browser, with the plan as the way back. A Desktop
	 * app passes a {@link PaneProvider} here: if its pane cannot be driven (the app has no window,
	 * another tool holds the page), the host says so in one line and opens its own browser as it
	 * would have without it. Unlike `provider`, the plan stays real, so a machine with no browser
	 * of its own can still use the pane and only fails when both are out.
	 */
	readonly preferredProvider?: BrowserContextProvider
}

interface Tab {
	/** A person's tab keeps the id it was listed under, which is set as it is taken up. */
	id: string
	/** The person opened this tab: its title and address are kept back, and more of what it holds. */
	person?: boolean
	/**
	 * The document the site was allowed for, over a pane: a read or a press of it needs no question
	 * of its own. Another document, or another address in this one, ends it.
	 */
	grant?: { commits: number; origin: string }
	/** How often the person had pressed or typed on the tab when it was last shown to the model. */
	readUse?: number
	readCommits?: number
	/** The same when the agent last opened an address in a tab of its own. */
	loadedUse?: number
	/** How often the person had taken a site's choice back when the tab was last asked about it. */
	revoked?: number
	/** The document of the agent's own tab the person took a choice back on. */
	takenBack?: Set<string>
	/** A call of the agent's that presses, types or opens is on the tab. */
	acting?: boolean
	/** A window a press of the agent's opened from the person's page: the site it was let load. */
	pressedFrom?: string
	/** The last step may or may not have happened: the tab is read before it is changed again. */
	unsettled?: boolean
	/** Opened by a page and not yet selected: it does not become the tab a call is on by itself. */
	unseen?: boolean
	/**
	 * The turn that opened this tab for its own work. Only such a tab is closed when that turn
	 * ends ({@link PlaywrightBrowserHost.endTurn}); any other stays.
	 */
	openedIn?: string
	/** The blank page a browser of the host's own started with, which no turn has used yet. */
	startPage?: boolean
	/** An act reached the tab's page. */
	acted?: boolean
	/** The agent asked for the tab to be shown to the person. */
	shown?: boolean
	/** The page asks for something only the person can do, so it is there for them to do it. */
	needsPerson?: boolean
	/** In a window of the host's own, the document the host last left the tab on. */
	leftDocument?: string
	/** There too, the person had a hand on a page of the tab that a later load has replaced. */
	personUsed?: boolean
	readonly page: Page
	onDialogOpened?: (() => void) | undefined
	seen: RefSnapshot | undefined
	/** Main-frame navigation events, including same-document history moves. */
	mainFrameCommits: number
	mainDocumentResponses: number
	cdp?: CDPSession
	readonly responsesByLoader: Map<string, DocumentResponse>
	/** Requests that can still change the page: documents, scripts, styles, fetch and XHR. */
	readonly inflight: Set<Request>
	/** Requests the page started since an action began; undefined outside an action. */
	sent?: { count: number; list: { method: string; url: string }[] }
	/** Every request since the main document was last asked for, for `read_network`. */
	readonly log: Map<Request, BrowserRequestEntry>
	/** How many times the log was started again for another document. */
	documents: number
	/** Chromium's ID of the document the log is of, once it has been read. */
	logDocument?: string
	/** The request for a new document that was heard and whose document is not yet on screen. */
	asked?: Request
	/** What was logged when a change of document could not be read. */
	unread?: Request[]
	/** The tab is being cleared to `about:blank`, which keeps the log. */
	clearing?: boolean
	/** Requests a full log gave up, which may still fail. */
	evicted: WeakSet<Request>
	/** When a request of that kind last started or ended. */
	lastNetworkAt: number
	/** The whole-page tree the model was last shown for this tab, for `delta` and effects. */
	lastSeen?: string
	/** HTTP status of the main document's last response. */
	status?: number
	wwwAuthenticate?: string
	proxyAuthenticate?: string
	/** The address the sign-in notice was last given for, so it is said once. */
	signInNoticeFor?: string
	/** The last screenshot of the tab, which a point is read off. */
	shot?: Shot
	/** The size the page had before `resize` gave it another, to go back to. */
	ownSize?: { width: number; height: number } | null
}

/** What a screenshot showed: the page, and the sizes a point of the picture is turned by. */
interface Shot {
	readonly url: string
	readonly commits: number
	/** The visible page: its size in its own pixels and where it was scrolled. */
	readonly view?: VisibleView
	/** The picture's size, where it was of the visible page. */
	readonly picture?: { readonly width: number; readonly height: number }
}

interface VisibleView {
	readonly width: number
	readonly height: number
	readonly x: number
	readonly y: number
}

/** What a point of a screenshot is on now, and the point in the page's own pixels. */
interface AtPoint {
	readonly element: ElementHandle
	/** The button, field or link a press there reaches, or the element itself. */
	readonly control: ElementHandle
	readonly x: number
	readonly y: number
}

/** One end of a drag: a ref, or a point of the screenshot. */
interface DragEnd {
	readonly probe: Probe
	readonly locator?: Locator
	readonly at?: AtPoint
}

/** A page laid out narrower than this is laid out as a phone lays it out. */
const PHONE_BELOW = 768
/** How many frames inside one another a point is followed into. */
const FRAME_DEPTH_MAX = 8
/** Moves of the pointer between the two ends of a drag made by points. */
const DRAG_STEPS = 10

interface RefSnapshot {
	readonly tabId: string
	readonly url: string
	readonly commits: number
	readonly refs: ReadonlyMap<string, BrowserRefDescription>
}

type DocumentResponse = Pick<Tab, 'status' | 'wwwAuthenticate' | 'proxyAuthenticate'>

interface DocumentResponseCheckpoint {
	readonly previous: DocumentResponse
	readonly loaderId?: string
	readonly responsesBefore: number
	readonly commitsBefore: number
}

interface PendingDialog {
	readonly tab: Tab
	readonly dialog: Dialog
	checkpoint?: DocumentResponseCheckpoint
	/** The press that opened it said what it was for, so the person was already asked. */
	carded?: boolean
}

const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000
const DEFAULT_ACTION_TIMEOUT_MS = 10_000
/** How long the end of a turn waits on one tab before it leaves it open. */
const CLOSE_WAIT_MS = 5_000
/** What a call is told when the end of a turn left the host no page of its own to be on. */
const PAGES_CLOSED =
	'The pages your last reply only read were closed; open the one you need again with navigate.'
/** How long a history move waits for the document after it committed. */
const HISTORY_LOAD_WAIT_MS = 5_000
const SNAPSHOT_PAGE_MAX = 20_000
/**
 * A page is quiet after this long with no change to the document and no
 * request in flight. It also bounds how long an event the browser has not
 * announced yet (a popup, a download, a dialog) has to arrive.
 */
const QUIET_MS = 250
/** The most an action waits for quiet. A page that never settles is reported, not waited on. */
const ACT_SETTLE_CAP_MS = 2_000
/** The same for a navigation, which loads more. */
const NAVIGATE_SETTLE_CAP_MS = 5_000
/** The wait before an action, for events left over from the last one. */
const PRE_ACT_QUIET_MS = 100
const PRE_ACT_CAP_MS = 500
/** How long a look at the page before a question is put may take. */
const ASKED_MAX = 32
const OPTIONS_WAIT_MS = 5000
const OPTIONS_POLL_MS = 100
const CHECK_WAIT_MS = 3_000
/** Most fields, and the longest value and dialog message, a person is shown of one act. */
const SUBJECT_FIELDS_MAX = 12
const SUBJECT_VALUE_MAX = 500
const SUBJECT_MESSAGE_MAX = 1_000
/** Why a list on the person's page was left as it was. */
const UNSETTLED_REFUSAL =
	'The last step on this tab may or may not have happened, so nothing was done. Read the tab before changing it, and do not make a press that sends, deletes or pays again unless the page shows that it did not happen.'
const CHOICE_LEFT = {
	changed: 'the list was changed meanwhile, so what they chose is left',
	missing: 'the list has no such option; read it again',
	unfit: 'it is not a list that can be chosen from',
} as const

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		return await Promise.race([
			work,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('The page did not answer in time.')), ms)
			}),
		])
	} finally {
		if (timer) clearTimeout(timer)
	}
}
/** `wait_for` with `stable` and no time: how long it waits. */
const STABLE_DEFAULT_WAIT_MS = 5_000

// Read off the whole module: an engine of an earlier release has no fitting to import by name, and
// offers no click at a point that would need it.
const { fitScreenshot } = sdk as Partial<typeof sdk>

/** The call a question was about: what names its target and what it does there. */
function askedKey(action: BrowserActAction): string {
	const call = action as unknown as Record<string, unknown>
	const parts = [
		'action',
		'tab',
		'origin',
		'effect',
		'ref',
		'role',
		'name',
		'text',
		'key',
		'accept',
	]
	// What a point or a drag names, so one question never answers for another point.
	const points = ['button', 'coordinate', 'toRef', 'toCoordinate']
	return JSON.stringify([...parts, ...points].map((part) => call[part] ?? null))
}

/** What a question showed: what is on the card, and everything the press would send. */
interface Asked {
	readonly card: string
	readonly whole: string
	/** The same without the control typed into, which the act itself changes. */
	readonly rest: string
}

function cardPayload(
	subject: Pick<BrowserActSubject, 'element' | 'fields' | 'destination' | 'message'>,
): string {
	return JSON.stringify([
		subject.element ?? null,
		subject.fields ?? [],
		subject.destination ?? '',
		subject.message ?? '',
	])
}

/** The actions of `browser_act`, told from those of `browser`. */
const ACT_ACTION_NAMES: ReadonlySet<string> = new Set([
	'click',
	'hover',
	'type',
	'fill_form',
	'select',
	'press',
	'upload',
	'dialog',
	'drag',
])
const isActAction = (action: BrowserObserveAction | BrowserActAction): action is BrowserActAction =>
	ACT_ACTION_NAMES.has(action.action)

/** Request kinds that can change what the page shows. */
const PAGE_REQUEST_KINDS = new Set(['document', 'script', 'stylesheet', 'fetch', 'xhr'])
/** Request kinds an effect counts: a script's call or a navigation, never a beacon or a resource. */
const SENT_REQUEST_KINDS = new Set(['document', 'fetch', 'xhr'])
/** Lines of a `delta` snapshot that are listed in full. */
const DELTA_LINES_SHOWN = 80
/** Lines of an effect the model is shown. */
const EFFECT_LINES_SHOWN = 10
/** Smallest frame that can hold a CAPTCHA a person is meant to solve. */
const CAPTCHA_FRAME_MIN_PX = 30
const REMEMBERED_DOCUMENTS_MAX = 64
/** Most requests kept per tab. The oldest that succeeded goes first. */
const LOGGED_REQUESTS_MAX = 200
/** Most characters of one console message or address the host passes on. */
const LOG_TEXT_MAX = 2000

/** One act as it runs: what stops it, and what it has sent. */
interface ActCall {
	readonly signal?: AbortSignal
	/** Input has gone to the page, so a stop from here leaves the outcome unknown. */
	sent?: boolean
	/** The tab the act is on, once it is known. */
	tab?: Tab
	/** The step was made: what fails from here leaves it made. */
	acted?: boolean
}

/** Which press of a control a key is: Enter sends a form's field or button, Space only a button. */
function sendingKey(key: string): 'click' | 'key' | undefined {
	if (/(?:enter|return|[\r\n])$/i.test(key)) return 'key'
	return /(?:^|\+)(?: |space)$/i.test(key) ? 'click' : undefined
}

/** Something the credential guards can ask about: a located element or a handle to one. */
type Probe = Locator | ElementHandle

function evaluateOn<R>(target: Probe, fn: (element: Element) => R): Promise<R> {
	return 'asElement' in target
		? (target as ElementHandle).evaluate(fn)
		: (target as Locator).evaluate(fn)
}
const SCREENSHOT_INPUT_MASK_COLOR = '#666666'
/** Most inputs one screenshot checks for a credential. */
const MASK_CANDIDATES_MAX = 200

/** Why the pane was given up for the browser behind it. */
type PaneRefusal = { readonly reason: string; readonly message: string }

/** The pane's code for a refusal it made, or undefined where the failure is not one of its own. */
function paneCode(error: unknown): string | undefined {
	const code = (error as { data?: { code?: unknown } } | null | undefined)?.data?.code
	return typeof code === 'string' && /^[a-z][a-z-]{0,39}$/.test(code) ? code : undefined
}

/** The pane could not open the first page of its context, so nothing was done on one. */
class FirstPageRefused extends Error {
	constructor(
		readonly context: BrowserContext,
		readonly refusal: PaneRefusal,
		cause: unknown,
	) {
		super(cause instanceof Error ? cause.message : String(cause), { cause })
	}
}

/** The page's origin as the header shows it: canonical, or `null` for anything that is not a web page. */
function originOf(url: string): string {
	if (url === 'about:blank' || url === '') return 'null'
	const verdict = canonicalizeBrowserUrl(url)
	if (verdict.ok) return verdict.url === 'about:blank' ? 'null' : verdict.origin
	return 'null'
}

function withoutQuery(url: string): string {
	try {
		const parsed = new URL(url)
		return `${parsed.origin}${parsed.pathname}`
	} catch {
		return url
	}
}

/** Whether a request starts the document a tab is about to show (not a redirect on the way). */
function startsDocument(page: Page, request: Request): boolean {
	try {
		return (
			request.isNavigationRequest() &&
			request.frame() === page.mainFrame() &&
			!request.redirectedFrom()
		)
	} catch {
		// A request without a frame (a service worker's) replaces no document.
		return false
	}
}

function requestEntry(request: Request): BrowserRequestEntry {
	const status = request.existingResponse()?.status()
	const failure = request.failure()?.errorText
	return {
		method: request.method(),
		url: request.url().slice(0, LOG_TEXT_MAX),
		kind: request.resourceType(),
		...(status !== undefined ? { status } : {}),
		...(failure ? { failure } : {}),
	}
}

/** What a full log gives up first: a success, then a request still unanswered, then a failure. */
function worth(entry: BrowserRequestEntry): number {
	if (entry.failure !== undefined || (entry.status ?? 0) >= 400) return 2
	return entry.status === undefined ? 1 : 0
}

function logRequest(tab: Tab, request: Request, entry: BrowserRequestEntry): void {
	tab.evicted.delete(request)
	tab.log.set(request, entry)
	if (tab.log.size <= LOGGED_REQUESTS_MAX) return
	let spare: Request | undefined
	let least = Number.POSITIVE_INFINITY
	for (const [old, seen] of tab.log) {
		if (worth(seen) >= least) continue
		spare = old
		least = worth(seen)
		if (least === 0) break
	}
	if (spare === undefined) return
	tab.log.delete(spare)
	tab.evicted.add(spare)
}

function startLog(tab: Tab): void {
	tab.log.clear()
	tab.evicted = new WeakSet()
	tab.unread = undefined
	tab.documents += 1
}

/**
 * A popup asks for its document before the page is announced, so no listener hears of it: the engine
 * kept those requests. Nothing is added once the tab has gone on to another document.
 */
async function seedLog(tab: Tab): Promise<void> {
	const earlier = await tab.page.requests()
	if (tab.documents > 0) return
	const heard = new Map(tab.log)
	tab.log.clear()
	for (const request of earlier) {
		if (startsDocument(tab.page, request)) tab.log.clear()
		logRequest(tab, request, heard.get(request) ?? requestEntry(request))
	}
	for (const [request, entry] of heard) if (!tab.log.has(request)) logRequest(tab, request, entry)
}

/** What the page wrote since it loaded; uncaught errors first. The engine keeps the last 200 of each. */
async function consoleEntries(page: Page): Promise<BrowserConsoleEntry[]> {
	const errors = await page.pageErrors({ filter: 'since-navigation' })
	const messages = await page.consoleMessages({ filter: 'since-navigation' })
	return [
		...errors.map((error) => ({
			level: 'error',
			text: `Uncaught ${error.stack || `${error.name}: ${error.message}`}`.slice(0, LOG_TEXT_MAX),
		})),
		...messages.map((message) => {
			const { url, lineNumber } = message.location()
			return {
				level: message.type(),
				text: message.text().slice(0, LOG_TEXT_MAX),
				...(url ? { source: url.slice(0, LOG_TEXT_MAX), line: lineNumber } : {}),
			}
		}),
	]
}

function pngSize(data: Uint8Array): { width: number; height: number } {
	if (data.length < 24) return { width: 0, height: 0 }
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
	return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * A {@link BrowserHost} that runs Chromium (or an installed Chrome or Edge)
 * in this process with Playwright, on a persistent profile. Inside WSL it
 * drives the Windows Chrome or Edge instead, through the PowerShell bridge
 * (`windows-engine.ts`).
 *
 * Nothing starts at construction: the browser is launched by the first call
 * that needs it, so mounting the tools costs nothing until the model uses
 * them.
 *
 * What it enforces, whatever the gate allowed:
 *
 * - every `browser_act` call's `origin` equals the live page's, checked
 *   immediately before acting;
 * - a page that a navigation, redirect, script or popup lands on must be
 *   allowed by the site rules at `read` or `act`, or be an address the caller
 *   asked to open this session, or `about:blank`. A top-level request to
 *   anything else is blocked before it is sent; a redirect is caught when it
 *   lands, and the tab is cleared to `about:blank`;
 * - acting needs the live origin at `ask` or `act`;
 * - a sign-in, second factor, CAPTCHA, bot wall or HTTP authentication challenge
 *   stops the call with `browser_human_required`;
 * - nothing is ever typed into a password or one-time-code field;
 * - downloads are cancelled and reported; a leave-page prompt is answered so
 *   navigation proceeds; other dialogs wait for `browser_act dialog`, which accepts or dismisses them.
 */
export class PlaywrightBrowserHost implements BrowserHost {
	readonly id: string
	readonly capabilities: BrowserCapabilities
	readonly plan: BrowserEnginePlan
	readonly profile: string

	private readonly options: PlaywrightBrowserHostOptions
	private readonly policy: BrowserSitePolicy
	private readonly sessionId: string
	private readonly pager: SnapshotPager
	private readonly provider: BrowserContextProvider | undefined
	private preferredProvider: BrowserContextProvider | undefined
	private viaPreferred = false

	private context: BrowserContext | undefined
	private connection: ExternalConnection | undefined
	private launching: Promise<BrowserContext> | undefined
	private lease: BrowserLease | undefined
	private readonly tabs = new Map<string, Tab>()
	private readonly tabOf = new WeakMap<Page, Tab>()
	private tabCounter = 0
	private activeTabId: string | undefined
	/** The site of the person's page, while a press of the agent's is on it. */
	private pressedOn: string | undefined
	private ownPageOpening = false
	private pendingDialog: PendingDialog | undefined
	private readonly notes: string[] = []
	private paneFallback: BrowserResult['paneFallback']
	private tabError: (() => unknown) | undefined
	/** A page of this context was taken up, so the context is no longer left for another. */
	private pageTaken = false
	private readonly blanking = new Set<Promise<unknown>>()
	private cursorSnapshot: { tab: Tab; reading: RefSnapshot } | undefined
	/** The pane's own list, where it lets the person's tabs be read. */
	private pane: PaneAccess | undefined
	/** The ids the person's tabs are listed under, by the pane's id. */
	private readonly personIds = new Map<string, string>()
	/** A person's tab is being taken up; events of a new page wait to learn whose it is. */
	private attaching: Promise<unknown> | undefined
	/**
	 * The agent opened or moved a tab of its own, which goes behind the person's: a call of the same
	 * reply that names no tab means that one, until the person brings another tab forward.
	 */
	private ownLead: { turn: string | undefined; front: string | undefined } | undefined
	/** The reads last let through without a question, by the tab they name (or none) and origin. */
	private readonly unasked = new Set<string>()
	private readonly unaskedActs = new Set<string>()
	/** The tab whose page was shown last, over a pane: a ref without a tab is one of its page. */
	private lastReadTab: string | undefined
	/** What each open question about a send showed. */
	private readonly asked = new Map<string, Asked>()
	/** The closing of pages at the end of a turn; a call waits for it. */
	private ending: Promise<void> = Promise.resolve()
	/** The calls still running, with the turn each belongs to. */
	private readonly inFlight = new Map<Promise<unknown>, string>()
	/** The turn of the latest call that named one. */
	private lastTurn: string | undefined
	/** The turns that are over: a page opened for one that late leads for no reply of its own. */
	private readonly endedTurns = new Set<string>()
	/**
	 * The tab calls are on because the end of a turn closed the one they were on. It was kept for a
	 * reason, so no address is loaded over it until a call goes to it.
	 */
	private fellBackTo: string | undefined
	/** The end of a turn closed the last page of the agent's, and none has been opened since. */
	private closedAll = false

	constructor(options: PlaywrightBrowserHostOptions = {}) {
		this.options = options
		this.profile = options.profile ?? DEFAULT_BROWSER_PROFILE
		this.sessionId = options.sessionId ?? `s${randomBytes(6).toString('hex')}`
		this.policy = new BrowserSitePolicy(options.sites ?? DEFAULT_BROWSER_SITE_RULES)
		const detected =
			options.plan ??
			detectBrowserEnvironment(
				options.env ?? process.env,
				options.platform ?? process.platform,
				undefined,
				{
					...(options.engine ? { engine: options.engine } : {}),
					...(options.headless ? { headless: options.headless } : {}),
					...(options.mode ? { mode: options.mode } : {}),
				},
			)
		this.provider = options.provider
		this.preferredProvider = options.provider ? undefined : options.preferredProvider
		this.plan = options.provider
			? // The provider decides where the browser is; the plan only describes it.
				{
					engine: 'local',
					platform: detected.platform,
					browser: 'chromium',
					headless: false,
					display: true,
					warnings: [],
				}
			: runnableBrowserPlan(detected)
		const pageChars = Math.min(options.snapshotMaxChars ?? SNAPSHOT_PAGE_MAX, SNAPSHOT_PAGE_MAX)
		this.pager = new SnapshotPager(pageChars)
		this.id = `playwright-${options.provider?.id ?? (this.plan.engine === 'local' ? this.plan.browser : this.plan.engine)}`
		this.capabilities = {
			engine: options.provider
				? options.provider.id
				: this.plan.engine === 'local'
					? `local-${this.plan.browser}`
					: this.plan.engine,
			headless: this.plan.headless,
			screenshot: true,
			upload: true,
			pageLog: true,
			pointer: true,
			viewport: true,
			...((this.provider ?? this.preferredProvider)?.personTabs ? { personTabs: true } : {}),
			snapshotMaxChars: pageChars,
			// With a preferred provider the plan's browser is only the way back: a machine that has
			// none can still use the pane, and the refusal comes when both are out.
			...(this.plan.unavailableReason !== undefined && !this.preferredProvider
				? { unavailableReason: this.plan.unavailableReason }
				: {}),
		}
	}

	/**
	 * Where the browser runs: `pane` when it drives an app's own tabs, `own` for a browser this
	 * host opened, and `unknown` before the first call that needs one.
	 */
	get where(): 'pane' | 'own' | 'unknown' {
		if (!this.context) return 'unknown'
		return this.viaPreferred || this.provider?.id === 'pane' ? 'pane' : 'own'
	}

	/** The host was given a pane to try first and has not started yet. */
	get prefersPane(): boolean {
		return this.preferredProvider !== undefined && !this.context
	}

	/** Warnings from engine detection, for the operator. */
	get warnings(): readonly string[] {
		return this.plan.warnings
	}

	/** Whether the browser is running now. */
	get running(): boolean {
		return this.context !== undefined
	}

	// -------------------------------------------------------------------------
	// Lifecycle
	// -------------------------------------------------------------------------

	private async ensureContext(): Promise<BrowserContext> {
		if (this.context) return this.context
		if (!this.launching) {
			this.launching = this.launch().finally(() => {
				this.launching = undefined
			})
		}
		return this.launching
	}

	private async launch(refused?: PaneRefusal): Promise<BrowserContext> {
		const plan = this.plan
		const services = {
			note: (text: string) => {
				this.notes.push(text)
			},
		}
		let opened: OpenedBrowserContext | undefined
		let fallback = refused
		this.viaPreferred = false
		this.pageTaken = false
		if (!fallback && !this.provider && this.preferredProvider) {
			try {
				opened = await this.preferredProvider.open(services)
				this.viaPreferred = true
			} catch (error) {
				const cause = error instanceof Error ? (error.cause ?? error) : error
				fallback = { reason: paneCode(cause) ?? 'open-failed', message: firstLine(error) }
			}
		}
		if (!opened) {
			if (!this.provider && plan.unavailableReason !== undefined)
				throw new BrowserUnavailableError(fallback?.message ?? plan.unavailableReason)
			try {
				opened = await this.contextProvider(plan).open(services)
			} catch (error) {
				if (!fallback) throw error
				throw new BrowserUnavailableError(
					`The Browser pane could not be used (${fallback.message}). ${firstLine(error)}`,
				)
			}
			if (fallback) {
				this.notes.push(
					`The Browser pane could not be used (${fallback.message}), so Namzu opened its own browser.`,
				)
				this.paneFallback = { reason: fallback.reason }
				this.options.onPaneFallback?.({
					stage: 'open',
					category: fallback.reason,
				})
			}
		}
		const context = opened.context
		this.lease = opened.lease
		this.connection = opened.connection
		this.context = context
		this.pane = opened.pane
		this.tabError = opened.tabError
		context.setDefaultTimeout(this.options.actionTimeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS)
		context.setDefaultNavigationTimeout(
			this.options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS,
		)
		// Every new document keeps a clock of its last change, for the quiet-page wait.
		await context.addInitScript(installMutationClock).catch(() => undefined)
		await context
			.addInitScript(rememberSecretFields, this.pane !== undefined)
			.catch(() => undefined)
		// In a window of the host's own the page is the only witness of the person's hand on it.
		const ownWindow = !this.viaPreferred && !this.provider
		if (this.watchesPerson()) {
			await context.addInitScript(notePersonInput).catch(() => undefined)
		}
		context.on('page', (page) => this.adopt(page))
		context.on('close', () => this.forget(context))
		context.browser()?.on('disconnected', () => this.forget(context))
		// Before a top-level request leaves: a link, script or popup heading for
		// a site the rules do not allow is stopped here, so its address (and
		// anything a page smuggled into it) never reaches the network.
		try {
			await context.route(
				() => true,
				(route) => this.screen(route),
			)
		} catch (error) {
			// An embedder that enforces the rules itself may hand over a context that cannot
			// intercept requests; the check after the navigation lands still runs.
			if (opened.policy !== 'external') throw error
		}
		for (const page of context.pages()) {
			const tab = this.adopt(page, false)
			// A browser this host alone started holds a blank page: the turn that first loads it
			// has opened it. A browser shared with others may hold theirs.
			if (ownWindow && !opened.connection && page.url() === 'about:blank') tab.startPage = true
			if (this.watchesPerson()) {
				void page.evaluate(notePersonInput).catch(() => undefined)
			}
			// A page that was open already has loaded its document.
			if (page.url() !== 'about:blank') void this.followDocument(tab)
			void page.evaluate(installMutationClock).catch(() => undefined)
			void page.evaluate(rememberSecretFields, this.pane !== undefined).catch(() => undefined)
		}
		return context
	}

	private contextProvider(plan: BrowserEnginePlan): BrowserContextProvider {
		if (this.provider) return this.provider
		const services = {
			profile: this.profile,
			sessionId: this.sessionId,
			home: () => this.home(),
			note: (text: string) => {
				this.notes.push(text)
			},
		}
		if (plan.engine === 'local') {
			return new LocalProvider(services, {
				plan,
				...(this.options.autoInstallChromium === false ||
				/^(off|0|false|no)$/i.test(
					(this.options.env ?? process.env).NAMZU_BROWSER_AUTO_INSTALL ?? '',
				)
					? {}
					: { installChromium: installPlaywrightChromium }),
				...(this.options.executablePath ? { executablePath: this.options.executablePath } : {}),
			})
		}
		return new WindowsCdpProvider(services, {
			plan,
			env: this.options.env ?? process.env,
			...(this.options.keepOpen !== undefined ? { keepOpen: this.options.keepOpen } : {}),
			...(this.options.windowsLaunchTimeoutMs !== undefined
				? { windowsLaunchTimeoutMs: this.options.windowsLaunchTimeoutMs }
				: {}),
		})
	}

	private home(): string {
		return this.options.home ?? resolveNamzuHome({ env: this.options.env ?? process.env })
	}

	private forget(context: BrowserContext): void {
		if (this.context !== context) return
		this.context = undefined
		const connection = this.connection
		this.connection = undefined
		if (connection) void connection.detach().catch(() => undefined)
		this.tabs.clear()
		this.activeTabId = undefined
		this.pane = undefined
		this.personIds.clear()
		this.ownLead = undefined
		this.pendingDialog = undefined
		this.cursorSnapshot = undefined
		this.lease?.release()
		this.lease = undefined
	}

	async initialize(): Promise<void> {
		// Deliberately nothing: the browser starts on first use.
	}

	/**
	 * Release this host's lease. The browser closes when that was the last
	 * lease on the profile, unless `keepOpen` was set.
	 */
	async dispose(): Promise<void> {
		const lease = this.lease
		this.lease = undefined
		const last = lease ? lease.release().last : true
		if (last && !this.options.keepOpen) {
			await this.close()
			return
		}
		// The Windows browser is shared with every other holder of the
		// profile, or is to stay open: disconnect without closing it.
		const context = this.context
		const connection = this.connection
		if (!context || !connection) return
		this.connection = undefined
		this.forget(context)
		await connection.detach().catch(() => undefined)
	}

	/** Close the browser now, whatever the leases say. */
	async close(): Promise<void> {
		const context = this.context
		if (!context) return
		const connection = this.connection
		this.connection = undefined
		this.forget(context)
		if (connection) await connection.close().catch(() => undefined)
		else await context.close().catch(() => undefined)
	}

	// -------------------------------------------------------------------------
	// Tabs and events
	// -------------------------------------------------------------------------

	private adopt(page: Page, announce = true): Tab {
		const known = this.tabOf.get(page)
		if (known) return known
		this.tabCounter += 1
		const tab: Tab = {
			id: `t${this.tabCounter}`,
			page,
			seen: undefined,
			mainFrameCommits: 0,
			mainDocumentResponses: 0,
			responsesByLoader: new Map(),
			inflight: new Set(),
			log: new Map(),
			evicted: new WeakSet(),
			documents: 0,
			lastNetworkAt: Date.now(),
			...(this.pressedOn ? { pressedFrom: this.pressedOn } : {}),
		}
		this.tabs.set(tab.id, tab)
		this.tabOf.set(page, tab)
		this.pageTaken = true
		if (this.activeTabId === undefined) this.activeTabId = tab.id
		if (announce && !this.ownPageOpening && !this.attaching) {
			tab.unseen = true
			this.notes.push(
				`The page opened a new tab, ${tab.id}; it is not the active tab. Use tabs list or select to look at it.`,
			)
		}
		page.on('framenavigated', (frame) => {
			if (frame === page.mainFrame()) {
				tab.mainFrameCommits += 1
				void this.followDocument(tab)
				this.checkLanding(tab)
			}
		})
		page.on('response', (response) => {
			const answered = response.request()
			const logged = tab.log.get(answered)
			if (logged) tab.log.set(answered, { ...logged, status: response.status() })
			else if (tab.evicted.has(answered) && response.status() >= 400) {
				logRequest(tab, answered, requestEntry(answered))
			}
			try {
				if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
					const headers = response.headers()
					tab.mainDocumentResponses += 1
					tab.status = response.status()
					tab.wwwAuthenticate = headers['www-authenticate']
					tab.proxyAuthenticate = headers['proxy-authenticate']
				}
			} catch {
				// A response without a frame (a service worker's) says nothing about the page.
			}
		})
		const kind = (request: Request): boolean => PAGE_REQUEST_KINDS.has(request.resourceType())
		page.on('request', (request) => {
			if (tab.sent && SENT_REQUEST_KINDS.has(request.resourceType())) {
				tab.sent.count += 1
				if (tab.sent.list.length < EFFECT_REQUESTS_SHOWN) {
					tab.sent.list.push({ method: request.method(), url: request.url() })
				}
			}
			if (startsDocument(page, request)) {
				startLog(tab)
				tab.asked = request
			}
			logRequest(tab, request, requestEntry(request))
			if (!kind(request)) return
			tab.inflight.add(request)
			tab.lastNetworkAt = Date.now()
		})
		const ended = (request: Request): void => {
			if (tab.inflight.delete(request)) tab.lastNetworkAt = Date.now()
		}
		page.on('requestfinished', ended)
		page.on('requestfailed', (request) => {
			ended(request)
			const logged = tab.log.get(request)
			const failure = request.failure()?.errorText
			// A success the full log gave up comes back when it fails after all.
			if (failure && (logged || tab.evicted.has(request))) {
				logRequest(tab, request, {
					...(logged ?? requestEntry(request)),
					failure,
				})
			}
			// An abandoned load shows no document of its own.
			if (failure === 'net::ERR_ABORTED' && tab.asked === request) tab.asked = undefined
		})
		void seedLog(tab).catch(() => undefined)
		page.on('dialog', (dialog) => this.onDialog(tab, dialog))
		page.on('download', (download) => {
			// The person's own download is theirs to keep.
			if (tab.person) return
			const name = download.suggestedFilename()
			this.notes.push(
				`A download of ${quoteShort(name)} was cancelled: the browser does not download files.`,
			)
			void download.cancel().catch(() => undefined)
		})
		page.on('close', () => {
			this.tabs.delete(tab.id)
			if (this.pendingDialog?.tab === tab) this.pendingDialog = undefined
			if (this.activeTabId === tab.id) this.selectTab(this.lastOwnTab())
		})
		return tab
	}

	private lastOwnTab(): string | undefined {
		return [...this.tabs.values()].filter((tab) => !tab.person).at(-1)?.id
	}

	private onDialog(tab: Tab, dialog: Dialog): void {
		if (this.attaching) {
			void this.attaching.finally(() => this.onDialog(tab, dialog))
			return
		}
		// A dialog on the person's page is theirs to answer, unless an act of the agent's opened it.
		if (tab.person && (!tab.acting || dialog.type() === 'beforeunload')) return
		if (dialog.type() === 'beforeunload') {
			// The call that left the page was approved; a "leave site?" prompt
			// would otherwise hold the navigation until it timed out.
			void dialog.accept().catch(() => undefined)
			this.notes.push('The page asked before leaving; it was left.')
			return
		}
		if (this.pendingDialog) {
			void dialog.dismiss().catch(() => undefined)
			return
		}
		this.pendingDialog = { tab, dialog }
		tab.onDialogOpened?.()
		this.notes.push(
			`A ${dialog.type()} dialog is open on tab ${tab.id}. Answer it with browser_act dialog: accept it${dialog.type() === 'prompt' ? ' (with promptText for the answer)' : ''} or dismiss it. The page waits for the answer.`,
		)
	}

	/** The route handler: stop top-level navigations the policy does not allow. */
	private async screen(route: Route): Promise<void> {
		const request = route.request()
		let topLevel = false
		let person = false
		try {
			person = this.tabOf.get(request.frame().page())?.person !== undefined
		} catch {
			// A request without a frame is not one of a tab the person opened.
		}
		// The site rules bind what the agent opens, not what the person browses.
		if (!person && request.isNavigationRequest()) {
			try {
				topLevel = request.frame().parentFrame() === null
			} catch {
				// A popup's first request is issued before its frame exists; it is
				// the top-level document of the new tab.
				topLevel = true
			}
		}
		if (topLevel) {
			const verdict = this.policy.landing(request.url())
			if (!verdict.allowed && !this.pressOpened(request, verdict.origin)) {
				this.notes.push(
					`A navigation to ${verdict.origin} was blocked before it was sent: ${verdict.reason}. To go there, open it with navigate.`,
				)
				// `aborted`, not `blockedbyclient`: Chromium commits an error page
				// for the latter, which would replace the page the tab was on.
				await route.abort('aborted').catch(() => undefined)
				return
			}
		}
		await route.fallback().catch(() => undefined)
	}

	/** Whether `request` is a window a press on the person's page opened at that page's own site. */
	private pressOpened(request: Request, origin: string): boolean {
		try {
			const tab = this.tabOf.get(request.frame().page())
			if (tab) return tab.pressedFrom === origin
		} catch {
			// The window's first request is issued before its frame exists.
		}
		return this.pressedOn === origin
	}

	/** After a navigation lands: clear the tab if the policy does not allow where it is. */
	private checkLanding(tab: Tab): void {
		if (this.attaching) {
			void this.attaching.finally(() => this.checkLanding(tab))
			return
		}
		// The site rules bind what the agent opens, not what the person browses.
		if (tab.person) return
		const url = tab.page.url()
		const verdict = this.policy.landing(url)
		if (verdict.allowed || tab.pressedFrom === verdict.origin) return
		// An internal error page belongs to a failed load. Clear it without
		// leaving a policy notice for the next successful call.
		if (!url.startsWith('chrome-error:')) {
			const note = `Tab ${tab.id} ended up on ${verdict.origin}: ${verdict.reason}. It was cleared to about:blank.`
			if (!this.notes.includes(note)) this.notes.push(note)
		}
		// What a refused site loaded is not the tool's to read either.
		if (!url.startsWith('chrome-error:')) tab.log.clear()
		// Clearing the tab keeps the log, so a failed load can still be read after its error page.
		tab.clearing = true
		const blank = tab.page
			.goto('about:blank')
			.catch(() => undefined)
			.then(async () => {
				tab.logDocument = await this.loaderId(tab)
			})
			.finally(() => {
				tab.clearing = false
				tab.asked = undefined
				tab.unread = undefined
				this.blanking.delete(blank)
			})
		this.blanking.add(blank)
	}

	/**
	 * Wait until the tab's page is quiet (nothing changed in it and no request
	 * in flight for `quietMs`), or `capMs` has passed. Events the browser
	 * announces late (a popup, a download, a dialog) arrive inside the window.
	 * Then let any tab that was cleared to `about:blank` finish clearing.
	 */
	private async settle(
		tab: Tab,
		options: { readonly quietMs: number; readonly capMs: number } = {
			quietMs: QUIET_MS,
			capMs: ACT_SETTLE_CAP_MS,
		},
	): Promise<SettleOutcome> {
		const outcome = await waitUntilQuiet(
			{
				now: () => Date.now(),
				sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			},
			this.quietProbe(tab),
			options,
		)
		while (this.blanking.size > 0) await Promise.all([...this.blanking])
		return outcome
	}

	private quietProbe(tab: Tab): SettleProbe {
		return {
			stillForMs: async () => {
				// A dialog pauses the page; nothing more will happen until it is answered.
				if (this.pendingDialog?.tab === tab || tab.page.isClosed()) return Number.MAX_SAFE_INTEGER
				if (tab.inflight.size > 0) return 0
				const sinceNetwork = Date.now() - tab.lastNetworkAt
				const sincePage = await Promise.race([
					tab.page.evaluate(msSinceLastChange).catch(() => 0),
					new Promise<number>((resolve) => setTimeout(() => resolve(0), 1000)),
				])
				return Math.min(sinceNetwork, sincePage)
			},
		}
	}

	/** `act` names the act asking, which needs a page that is already there. */
	private async activeTab(turn?: string, act?: BrowserActAction['action']): Promise<Tab> {
		const context = await this.ensureContext()
		this.claimStartPage(turn)
		const current = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined
		if (current && !current.page.isClosed()) return current
		if (paneReusesTabs(context)) {
			// The pane cannot open a tab, but a tab it already has is ours to use.
			const existing = [...this.tabs.values()].find((t) => !t.page.isClosed() && !t.person)
			if (existing) {
				this.selectTab(existing.id)
				return existing
			}
			throw new BrowserUnavailableError(
				'The browser pane has no open tab and does not let the agent open one. Open a tab in the Browser pane first.',
			)
		}
		const emptied = this.closedAll
		// Nothing to act on: a blank page would only be refused, without saying why.
		if (emptied && act) throw new BrowserNoEffectError(act, PAGES_CLOSED)
		const tab = await this.openForTurn(context, turn)
		this.activeTabId = tab.id
		if (emptied) this.notes.push(PAGES_CLOSED)
		return tab
	}

	/** A tab the host opens in `turn` for its own work. */
	private async openForTurn(context: BrowserContext, turn: string | undefined): Promise<Tab> {
		// A pane may answer with a tab it already has; that one was not opened now.
		const before = new Set(context.pages())
		this.claimStartPage(turn)
		const page = await this.openOwnPage(context)
		const tab = this.adopt(page, false)
		this.closedAll = false
		if (turn !== undefined && !before.has(page)) tab.openedIn = turn
		return tab
	}

	/**
	 * The blank page a browser of the host's own started with was opened for the first call that
	 * comes, whichever it is, so it closes with that call's turn.
	 */
	private claimStartPage(turn: string | undefined): void {
		for (const tab of this.tabs.values()) {
			if (!tab.startPage) continue
			tab.startPage = false
			if (turn !== undefined && tab.page.url() === 'about:blank') tab.openedIn = turn
		}
	}

	private async openOwnPage(context: BrowserContext): Promise<Page> {
		this.ownPageOpening = true
		try {
			return await context.newPage()
		} catch (error) {
			const refusal = this.viaPreferred && !this.pageTaken ? this.tabError?.() : undefined
			const reason = paneCode(refusal)
			if (!reason) throw error
			throw new FirstPageRefused(context, { reason, message: firstLine(refusal) }, error)
		} finally {
			this.ownPageOpening = false
		}
	}

	private drainNotes(): string | undefined {
		if (this.notes.length === 0) return undefined
		const text = this.notes.join(' ')
		this.notes.length = 0
		return text
	}

	private async title(tab: Tab): Promise<string> {
		if (this.pendingDialog?.tab === tab) return ''
		return Promise.race([
			tab.page.title().catch(() => ''),
			new Promise<string>((resolve) => setTimeout(() => resolve(''), 1000)),
		])
	}

	private async pageInfo(tab: Tab): Promise<BrowserPageInfo> {
		const url = tab.page.url()
		return {
			origin: originOf(url),
			url,
			// A person's tab is named by its origin only.
			title: tab.person ? '' : await this.title(tab),
			tab: tab.id,
		}
	}

	// -------------------------------------------------------------------------
	// The person's tabs
	// -------------------------------------------------------------------------

	private personId(paneTabId: string): string {
		let id = this.personIds.get(paneTabId)
		if (id === undefined) {
			this.tabCounter += 1
			id = `t${this.tabCounter}`
			this.personIds.set(paneTabId, id)
		}
		return id
	}

	/** The person's tab, attached for reading if it is not yet. */
	private async personTab(paneTabId: string): Promise<Tab> {
		const id = this.personId(paneTabId)
		const held = this.tabs.get(id)
		if (held && !held.page.isClosed()) return held
		const pane = this.pane
		if (!pane) throw new BrowserUnavailableError('The Browser pane is not connected.')
		const activeBefore = this.activeTabId
		let done = (): void => {}
		this.attaching = new Promise<void>((resolve) => {
			done = resolve
		})
		try {
			const page = await pane.open(paneTabId)
			const tab = this.tabOf.get(page) ?? this.adopt(page, false)
			this.tabs.delete(tab.id)
			if (this.activeTabId === tab.id) this.activeTabId = activeBefore
			tab.id = id
			tab.person = true
			this.tabs.set(id, tab)
			// A page that was open already runs no script of a new document.
			void Promise.resolve()
				.then(() => page.evaluate(rememberSecretFields, true))
				.catch(() => undefined)
			await this.followDocument(tab)
			return tab
		} finally {
			this.attaching = undefined
			done()
		}
	}

	/** The adopted page of one of the pane's tabs, if the host holds it. */
	private async heldTab(paneTabId: string): Promise<Tab | undefined> {
		for (const tab of this.tabs.values()) {
			if (!tab.page.isClosed() && (await this.pane?.tabIdOf(tab.page)) === paneTabId) return tab
		}
		return undefined
	}

	/**
	 * The tab a call is on: the one it names; else the tab in front in the pane, unless the agent
	 * opened or moved a tab of its own in this reply. A person's tab is put to `gate` by its listed
	 * origin before it is taken up, so a call that would be refused attaches and loads nothing.
	 */
	private async targetTab(
		requested: string | undefined,
		turn: string | undefined,
		gate: (tabId: string, origin: string) => void,
		act?: BrowserActAction['action'],
	): Promise<Tab> {
		await this.ensureContext()
		const own = () => this.activeTab(turn, act)
		// Only a pane whose tabs can be listed has calls on a named tab; elsewhere it is the active
		// one, and a name the host no longer holds is not taken for it.
		if (!this.pane) {
			if (requested !== undefined && (this.tabs.get(requested)?.page.isClosed() ?? true)) {
				throw await this.noSuchTab(requested)
			}
			return own()
		}
		if (requested !== undefined) {
			const held = this.tabs.get(requested)
			if (held && !held.page.isClosed()) return held
			for (const [paneTabId, id] of this.personIds) {
				if (id !== requested) continue
				const entry = (await this.pane.list()).tabs.find((tab) => tab.tabId === paneTabId)
				if (!entry) break
				gate(requested, entry.origin)
				return this.personTab(paneTabId)
			}
			throw await this.noSuchTab(requested)
		}
		const front = (await this.pane.list()).tabs.find((tab) => tab.front)
		const lead = this.ownLead
		// An agent's tab in front means "this page" only where it was brought there since the agent
		// last moved: one that has been in front all along is not what a call without a tab means.
		if (!front || (lead && lead.turn === turn && lead.front === front.tabId)) return own()
		// A blank tab, or one restored and not loaded, is not a page anyone means.
		if (front.owner === 'person') {
			if (!front.loaded || front.origin === '') return own()
			gate(this.personId(front.tabId), front.origin)
			return this.personTab(front.tabId)
		}
		if (!lead || lead.front === front.tabId) return own()
		const held = await this.heldTab(front.tabId)
		if (!held || held.unseen) return own()
		this.selectTab(held.id)
		return held
	}

	/**
	 * The tab a call with no tab named would be on, taking nothing up and changing nothing.
	 * Undefined where that cannot be told before the call runs.
	 */
	private async peekTab(): Promise<Tab | undefined> {
		const active = () => this.tabs.get(this.activeTabId ?? '')
		const front = (await this.pane?.list())?.tabs.find((tab) => tab.front)
		if (!front) return active()
		// Whether the agent's own move in this reply still leads is only known when the call runs.
		if (this.ownLead?.front === front.tabId) return undefined
		if (front.owner === 'person') {
			if (!front.loaded || front.origin === '') return active()
			return this.tabs.get(this.personIds.get(front.tabId) ?? '')
		}
		const lead = this.ownLead
		if (!lead) return active()
		// An agent's tab brought forward since the agent last moved is the one meant.
		const held = await this.heldTab(front.tabId)
		return held && !held.unseen ? held : active()
	}

	private async noSuchTab(id: string): Promise<Error> {
		return new Error(
			`There is no tab ${id}; it may have been closed, and nothing is opened in its place.${await this.otherTabs()}`,
		)
	}

	/** The tabs the pane holds now, by id and origin, to say in place of one that is gone. */
	private async otherTabs(): Promise<string> {
		const listing = await this.pane?.list().catch(() => undefined)
		const named: string[] = []
		for (const entry of listing?.tabs ?? []) {
			const id =
				entry.owner === 'person'
					? this.personId(entry.tabId)
					: (await this.heldTab(entry.tabId))?.id
			if (id) named.push(`${id}${entry.origin ? ` (${entry.origin})` : ''}`)
		}
		return named.length > 0
			? ` The open tabs are ${named.join(', ')}.`
			: ' List the tabs to see their ids.'
	}

	private async leadWithOwnTab(turn: string | undefined): Promise<void> {
		if (!this.pane) return
		const listing = await this.pane.list().catch(() => undefined)
		this.ownLead = {
			// A call that names no turn moves the tab, and the reply that leads stays the one it was.
			turn: turn ?? this.ownLead?.turn,
			front: listing?.tabs.find((tab) => tab.front)?.tabId,
		}
	}

	/**
	 * Holds a read to the page it names. A person's web page is read only with its own origin named,
	 * which is what the permission question was about.
	 */
	private requireReadOf(tab: Tab, origin: string | undefined): void {
		const live = pageOrigin(tab.page.url())
		if (!tab.person) {
			// The question over a pane is put by origin, so a read that names one is held to it.
			if (this.pane && origin !== undefined && live !== origin) this.requireOrigin(tab, origin)
			return
		}
		this.requireNamedOrigin(tab.id, live, origin)
	}

	/** A person's page at `live` is read only when the call names that origin. */
	private requireNamedOrigin(tabId: string, shown: string, origin: string | undefined): void {
		const live = pageOrigin(shown) || shown
		if (live === 'file://') {
			// A file has no origin to name. Naming one means a web page was asked about.
			if (origin === undefined) return
			throw new Error(
				`Tab ${tabId} is at a local file, not ${origin}. To read it, leave origin out.`,
			)
		}
		if (live === '') throw new Error(`Tab ${tabId} holds no web page.`)
		if (this.policy.levelOf(live) === 'deny') throw new BrowserSiteDeniedError(live)
		if (origin !== live) {
			throw new Error(
				origin === undefined
					? `Tab ${tabId} is the person's, at ${live}. To read it, pass tab "${tabId}" and origin "${live}".`
					: `Tab ${tabId} is at ${live}, not ${origin}. To read it, pass origin "${live}".`,
			)
		}
	}

	/**
	 * A person's page as it was when the read began is the one that was allowed: what was read after
	 * it loaded another document, or went to another site, is not given.
	 */
	private async readAllowed(tab: Tab, run: () => Promise<BrowserResult>): Promise<BrowserResult> {
		if (!tab.person) return run()
		const grant = {
			commits: tab.mainFrameCommits,
			origin: pageOrigin(tab.page.url()),
		}
		// A page stopped on a dialog cannot say which document it shows.
		const documentNow = () =>
			Promise.race([
				this.loaderId(tab),
				new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1000)),
			])
		const before = await documentNow()
		const result = await run()
		const after = before === undefined ? undefined : await documentNow()
		// Where the document cannot be named, any navigation counts as another page.
		const replaced =
			before === undefined || after === undefined
				? tab.mainFrameCommits !== grant.commits
				: after !== before
		if (replaced || pageOrigin(tab.page.url()) !== grant.origin) {
			// Nothing of it is kept either, for a later look to compare against or page through.
			tab.lastSeen = undefined
			tab.seen = undefined
			if (this.cursorSnapshot?.tab === tab) this.cursorSnapshot = undefined
			throw new Error(
				`Tab ${tab.id} loaded another page while it was read, so nothing is given. Read it again with its origin.`,
			)
		}
		tab.grant = grant
		return result
	}

	/**
	 * Whether reading `tabId` at `origin` needs no question of its own: it is one of the agent's
	 * tabs, or a person's page that was already read since it loaded. A call that names no tab is
	 * for the one in front, known only when it runs: {@link requireStillAllowed} checks it then.
	 */
	mayReadPage(tabId: string | undefined, origin: string): boolean {
		const own = this.activeTabId === undefined ? undefined : this.tabs.get(this.activeTabId)
		const allowed =
			tabId !== undefined
				? this.holdsRead(this.tabs.get(tabId), origin)
				: (this.ownLead !== undefined && this.holdsRead(own, origin)) ||
					[...this.tabs.values()].some((tab) => tab.person && this.holdsRead(tab, origin))
		if (allowed) this.unasked.add(`${tabId ?? ''} ${origin}`)
		else this.unasked.delete(`${tabId ?? ''} ${origin}`)
		return allowed
	}

	private holdsRead(tab: Tab | undefined, origin: string): boolean {
		if (!tab || tab.page.isClosed() || pageOrigin(tab.page.url()) !== origin) return false
		return !tab.person || this.granted(tab, origin)
	}

	private granted(tab: Tab | undefined, origin: string): boolean {
		if (!tab || tab.page.isClosed() || pageOrigin(tab.page.url()) !== origin) return false
		return tab.grant?.origin === origin && tab.grant.commits === tab.mainFrameCommits
	}

	/**
	 * Whether pressing or typing on `tabId` at `origin` needs no question of its own: the page was
	 * already allowed since it loaded, the person's tab or one of the agent's. A call that names no
	 * tab is checked against the one it lands on when it runs.
	 */
	mayActPage(tabId: string | undefined, origin: string): boolean {
		if (!this.pane) return false
		const allowed =
			tabId !== undefined
				? this.granted(this.tabs.get(tabId), origin)
				: [...this.tabs.values()].some((tab) => this.granted(tab, origin))
		if (allowed) this.unaskedActs.add(`${tabId ?? ''} ${origin}`)
		else this.unaskedActs.delete(`${tabId ?? ''} ${origin}`)
		return allowed
	}

	/** Every page is asked about again, as one that has just loaded is. */
	forgetPageGrants(): void {
		for (const tab of this.tabs.values()) tab.grant = undefined
		this.unasked.clear()
		this.unaskedActs.clear()
	}

	/**
	 * A read let through without a question must still be of a page that needs none when it runs:
	 * the person may have moved on, or taken the choice back, since it was let through.
	 */
	private requireStillAllowed(
		tab: Tab,
		named: string | undefined,
		origin: string | undefined,
	): void {
		if (origin === undefined || !this.unasked.has(`${named ?? ''} ${origin}`)) return
		if (!tab.person || this.holdsRead(tab, origin)) return
		throw new Error(
			`The page in tab ${tab.id} has not been read since it loaded. To read it, pass tab "${tab.id}" and origin "${origin}" again.`,
		)
	}

	private async paneTabList(): Promise<BrowserResult> {
		const listing = await (this.pane as PaneAccess).list()
		const tabs: BrowserTabInfo[] = []
		for (const entry of listing.tabs) {
			if (entry.owner === 'person') tabs.push(this.listedPersonTab(entry))
			else {
				const held = await this.heldTab(entry.tabId)
				if (!held) continue
				tabs.push({
					...(await this.pageInfo(held)),
					active: held.id === this.activeTabId,
					owner: 'agent',
					front: entry.front,
				})
			}
		}
		return this.result({ tabs, paneShowing: listing.showing })
	}

	private listedPersonTab(entry: PaneListedTab): BrowserTabInfo {
		return {
			tab: this.personId(entry.tabId),
			origin: entry.origin,
			url: '',
			title: '',
			active: false,
			owner: 'person',
			front: entry.front,
			loaded: entry.loaded,
		}
	}

	private result(extra: Omit<BrowserResult, 'message' | 'paneFallback'>): BrowserResult {
		const message = this.drainNotes()
		const paneFallback = this.paneFallback
		this.paneFallback = undefined
		return {
			...extra,
			...(message !== undefined ? { message } : {}),
			...(paneFallback ? { paneFallback } : {}),
		}
	}

	// -------------------------------------------------------------------------
	// Human handoff
	// -------------------------------------------------------------------------

	/** Read when the notice is written, so a session can settle it after the host was built. */
	private asksPersonToSignIn(): boolean {
		const option = this.options.askPersonToSignIn
		return typeof option === 'function' ? option() === true : option === true
	}

	private loginCommandFor(url: string): string | undefined {
		// A provider's tabs have no profile to sign in to from a terminal: name a command only
		// when the embedder supplied one for them.
		if ((this.provider || this.viaPreferred) && !this.options.loginCommand) return undefined
		const target = withoutQuery(url)
		return this.options.loginCommand
			? this.options.loginCommand(this.profile, target)
			: `namzu browser login ${this.profile} ${target}`
	}

	private humanRequired(
		reason: BrowserHumanRequiredError['reason'],
		url: string,
	): BrowserHumanRequiredError {
		const loginCommand = this.loginCommandFor(url)
		return new BrowserHumanRequiredError(reason, originOf(url), {
			profile: this.profile,
			...(loginCommand !== undefined ? { loginCommand } : {}),
		})
	}

	/** What the page shows that decides whether it needs a person. Reads the page; changes nothing. */
	private async pageSignals(tab: Tab): Promise<BrowserPageSignals> {
		const page = tab.page
		const url = page.url()
		const counts = await page
			.evaluate(countCredentialFields)
			.catch(() => ({ passwordFields: 0, oneTimeCodeFields: 0 }))
		const frameUrls: string[] = []
		for (const frame of page.frames()) {
			if (frame === page.mainFrame()) continue
			try {
				const element = await frame.frameElement()
				const box = await element.boundingBox()
				if (box && box.width >= CAPTCHA_FRAME_MIN_PX && box.height >= CAPTCHA_FRAME_MIN_PX) {
					frameUrls.push(frame.url())
				}
			} catch {
				// A frame that went away while we looked is not a challenge.
			}
		}
		return {
			url,
			title: await this.title(tab),
			...(tab.status !== undefined ? { status: tab.status } : {}),
			...(tab.wwwAuthenticate !== undefined ? { wwwAuthenticate: tab.wwwAuthenticate } : {}),
			...(tab.proxyAuthenticate !== undefined ? { proxyAuthenticate: tab.proxyAuthenticate } : {}),
			...counts,
			frameUrls,
		}
	}

	/**
	 * Whether the page already open still needs a person, read without acting:
	 * it never starts the browser, navigates, types, clicks or reads cookies or
	 * storage. `unknown` when no page is open or it cannot be read.
	 */
	async peekHumanRequired(): Promise<'still-required' | 'cleared' | 'unknown'> {
		if (!this.running) return 'unknown'
		const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined
		if (!tab || tab.page.isClosed()) return 'unknown'
		try {
			if (originOf(tab.page.url()) === 'null') return 'unknown'
			const signals = await this.pageSignals(tab)
			const classifier: BrowserHumanClassifierOptions = {
				...(this.options.signInAddresses ? { signInAddresses: this.options.signInAddresses } : {}),
				...(this.options.signInDetection ? { signInDetection: this.options.signInDetection } : {}),
			}
			return classifyHumanRequired(signals, classifier) ? 'still-required' : 'cleared'
		} catch {
			return 'unknown'
		}
	}

	/** Throw `browser_human_required` if the page needs a person. */
	private async checkHuman(tab: Tab): Promise<void> {
		const page = tab.page
		const url = page.url()
		if (originOf(url) === 'null' || this.pendingDialog?.tab === tab) return
		const signals = await this.pageSignals(tab)
		const classifier: BrowserHumanClassifierOptions = {
			...(this.options.signInAddresses ? { signInAddresses: this.options.signInAddresses } : {}),
			...(this.options.signInDetection ? { signInDetection: this.options.signInDetection } : {}),
		}
		const reason = classifyHumanRequired(signals, classifier)
		// On a page the person opened the browser is already theirs: what it asks is left to them.
		if (tab.person) {
			if (reason) {
				this.notes.push(
					'The page asks the person for something only they can do (a sign-in, a check or a second factor). Tell them, and do not try it yourself.',
				)
			}
			return
		}
		tab.needsPerson = reason !== undefined
		if (reason) throw this.humanRequired(reason, url)
		// A page with a password field that did not stop the turn: say so once
		// per address, so the model reports it instead of trying to type.
		const notice = signInNotice(
			signals,
			classifier,
			this.loginCommandFor(url),
			this.asksPersonToSignIn() && (!this.plan.headless || this.viaPreferred),
			this.viaPreferred ? 'the Browser pane' : undefined,
		)
		if (notice) tab.needsPerson = true
		if (notice && tab.signInNoticeFor !== withoutQuery(url)) {
			tab.signInNoticeFor = withoutQuery(url)
			this.notes.push(notice)
		}
		if (tab.status === 401) {
			throw new Error(
				'The site returned HTTP 401 without a WWW-Authenticate challenge. Access was denied or the response is incomplete; no HTTP password prompt was identified. Tell the user the site refused this request.',
			)
		}
		if (tab.status === 407) {
			throw new Error(
				'The proxy returned HTTP 407 without a Proxy-Authenticate challenge. Access was denied or the response is incomplete; no proxy password prompt was identified. Tell the user the proxy refused this request.',
			)
		}
	}

	private documentResponse(tab: Tab): DocumentResponse {
		return {
			status: tab.status,
			wwwAuthenticate: tab.wwwAuthenticate,
			proxyAuthenticate: tab.proxyAuthenticate,
		}
	}

	private clearDocumentResponse(tab: Tab): void {
		tab.status = undefined
		tab.wwwAuthenticate = undefined
		tab.proxyAuthenticate = undefined
	}

	private setDocumentResponse(tab: Tab, response: DocumentResponse): void {
		tab.status = response.status
		tab.wwwAuthenticate = response.wwwAuthenticate
		tab.proxyAuthenticate = response.proxyAuthenticate
	}

	/**
	 * Keeps the log with the document on screen. Where another one is shown and no request for it was
	 * heard, as after a person drove the tab, what was logged before the change goes.
	 */
	private async followDocument(tab: Tab): Promise<void> {
		const before = [...tab.log.keys()]
		const asked = tab.asked
		const id = await this.loaderId(tab)
		if (id === undefined) {
			// It cannot be read while a person holds the tab: the next reading decides.
			tab.unread ??= before
			return
		}
		if (tab.clearing) return
		const earlier = tab.unread ?? before
		tab.unread = undefined
		if (id === tab.logDocument) return
		if (tab.logDocument !== undefined && !tab.asked) {
			for (const request of earlier) tab.log.delete(request)
			tab.evicted = new WeakSet()
		}
		tab.logDocument = id
		// A request heard meanwhile is for the document after this one.
		if (tab.asked === asked) tab.asked = undefined
	}

	/** Chromium's loader ID belongs to a document, and survives same-document history moves. */
	private async loaderId(tab: Tab): Promise<string | undefined> {
		try {
			tab.cdp ??= await tab.page.context().newCDPSession(tab.page)
			const tree = (await tab.cdp.send('Page.getFrameTree')) as {
				frameTree?: { frame?: { loaderId?: unknown } }
			}
			const id = tree.frameTree?.frame?.loaderId
			return typeof id === 'string' && id.length > 0 ? id : undefined
		} catch {
			tab.cdp = undefined
			return undefined
		}
	}

	private rememberDocumentResponse(tab: Tab, loaderId: string, response: DocumentResponse): void {
		tab.responsesByLoader.delete(loaderId)
		tab.responsesByLoader.set(loaderId, response)
		if (tab.responsesByLoader.size > REMEMBERED_DOCUMENTS_MAX) {
			const oldest = tab.responsesByLoader.keys().next().value
			if (oldest !== undefined) tab.responsesByLoader.delete(oldest)
		}
	}

	private async beginDocumentResponseChange(tab: Tab): Promise<DocumentResponseCheckpoint> {
		const loaderId = await this.loaderId(tab)
		const previous = this.documentResponse(tab)
		if (loaderId !== undefined) this.rememberDocumentResponse(tab, loaderId, previous)
		const checkpoint = {
			previous,
			...(loaderId !== undefined ? { loaderId } : {}),
			responsesBefore: tab.mainDocumentResponses,
			commitsBefore: tab.mainFrameCommits,
		}
		this.clearDocumentResponse(tab)
		return checkpoint
	}

	private async finishDocumentResponseChange(
		tab: Tab,
		checkpoint: DocumentResponseCheckpoint,
	): Promise<void> {
		if (this.pendingDialog?.tab === tab) {
			// CDP page queries wait behind an open JavaScript dialog. The page
			// cannot commit a navigation until the dialog is answered.
			this.pendingDialog.checkpoint = checkpoint
			this.setDocumentResponse(tab, checkpoint.previous)
			return
		}
		const currentLoader = await this.loaderId(tab)
		const freshResponse = tab.mainDocumentResponses !== checkpoint.responsesBefore
		const committed =
			(currentLoader !== undefined &&
				checkpoint.loaderId !== undefined &&
				currentLoader !== checkpoint.loaderId) ||
			tab.mainFrameCommits !== checkpoint.commitsBefore
		if (currentLoader !== undefined && currentLoader === checkpoint.loaderId) {
			// A hash change, pushState, no-op, or failed request left this document in place.
			this.setDocumentResponse(tab, checkpoint.previous)
		} else if (freshResponse && committed) {
			// A new main-document response and a committed navigation agree.
		} else if (freshResponse) {
			this.setDocumentResponse(tab, checkpoint.previous)
			throw new Error(
				'The browser received a document response but could not confirm that it replaced the current page. Its access status is unknown; do not treat this as a successful page load.',
			)
		} else if (!freshResponse && currentLoader && tab.responsesByLoader.has(currentLoader)) {
			// Back-forward cache restores a document without another response event.
			this.setDocumentResponse(tab, tab.responsesByLoader.get(currentLoader) as DocumentResponse)
		} else if (!freshResponse && !committed) {
			// CDP can be unavailable while the browser is closing; no frame moved.
			this.setDocumentResponse(tab, checkpoint.previous)
		} else if (!freshResponse && originOf(tab.page.url()) !== 'null') {
			throw new Error(
				'The browser moved to a page without a response that could be verified. Its access status is unknown; do not treat this as a successful page load.',
			)
		}
		if (currentLoader !== undefined) {
			this.rememberDocumentResponse(tab, currentLoader, this.documentResponse(tab))
		}
	}

	// -------------------------------------------------------------------------
	// Calls
	// -------------------------------------------------------------------------

	private async guarded<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
		if (signal?.aborted) throw new Error('The browser call was cancelled.')
		if (!signal) return run()
		let onAbort: (() => void) | undefined
		const aborted = new Promise<never>((_, reject) => {
			onAbort = () => reject(new Error('The browser call was cancelled.'))
			signal.addEventListener('abort', onAbort, { once: true })
		})
		try {
			return await Promise.race([run(), aborted])
		} finally {
			if (onAbort) signal.removeEventListener('abort', onAbort)
		}
	}

	async observe(
		action: BrowserObserveAction,
		options?: BrowserCallOptions,
	): Promise<BrowserResult> {
		const keep = options?.keep === true
		const named = options?.turnId
		const turn = keep && named !== undefined && this.endedTurns.has(named) ? undefined : named
		const run = () => this.runObserve(action, turn, options?.signal, keep)
		const attempt = async (): Promise<BrowserResult> => {
			try {
				return await run()
			} catch (error) {
				if (!(error instanceof FirstPageRefused) || options?.signal?.aborted) throw error
				// Nothing was done on a page of the pane, so the call is made once in Namzu's own.
				await this.leavePane(error)
				// Stopped while the other browser was starting: the call is over.
				if (options?.signal?.aborted) throw error
				return run()
			}
		}
		return this.guarded(options?.signal, () => this.counted(turn, options?.signal, attempt))
	}

	/** Runs a call once no tab is being closed, and keeps it in view until it has settled. */
	private async counted<T>(
		turn: string | undefined,
		signal: AbortSignal | undefined,
		run: () => Promise<T>,
	): Promise<T> {
		await this.ending
		if (signal?.aborted) throw new Error('The browser call was cancelled.')
		if (turn === undefined) return run()
		this.lastTurn = turn
		const call = run()
		const settled = call.then(
			() => undefined,
			() => undefined,
		)
		this.inFlight.set(settled, turn)
		void settled.then(() => this.inFlight.delete(settled))
		return call
	}

	/**
	 * The turn is over, finished, failed or stopped: the tabs it opened and only read are closed.
	 * One stays where any of this is so: an act reached its page, it was asked to be shown, it waits
	 * for the person, a dialog is open on it, or the person has had a hand on it or has it in front
	 * of them. A tab that cannot be told about stays too, as does every tab another turn or the
	 * person opened. With `keepOpen`, a browser of the host's own closes none. Call it only for a turn that has ended, not one waiting for an answer.
	 */
	endTurn(turnId: string): Promise<void> {
		this.endedTurns.add(turnId)
		this.ending = this.ending.then(() => this.closeOnlyRead(turnId)).catch(() => undefined)
		// A call the turn was stopped in the middle of may still open a tab: it is looked at again.
		const late = [...this.inFlight].filter(([, turn]) => turn === turnId).map(([call]) => call)
		if (late.length > 0) {
			void Promise.all(late).then(() => {
				// Not once another turn is at work: it may be in that tab by now.
				if (this.lastTurn === turnId) return this.endTurn(turnId)
				return undefined
			})
		}
		return this.ending
	}

	private async closeOnlyRead(turnId: string): Promise<void> {
		// An app's pane that does not say what its tabs are leaves nothing to know about them.
		if (this.where === 'pane' && !this.pane) return
		// The person asked for this browser to be kept, so its pages are not given up either.
		if (this.options.keepOpen && this.where === 'own') return
		for (const tab of [...this.tabs.values()]) {
			if (tab.openedIn !== turnId || tab.person || tab.acted || tab.shown || tab.needsPerson)
				continue
			if (tab.personUsed) continue
			if (tab.page.isClosed() || this.pendingDialog?.tab === tab) continue
			// One that cannot be asked about, or does not close, stays open: once the wait on it is
			// given up, a late answer closes nothing under the calls that follow.
			let givenUp = false
			await within(
				CLOSE_WAIT_MS,
				this.closeRead(tab, () => givenUp),
			).catch(() => {
				givenUp = true
			})
			if (!this.tabs.has(tab.id) && this.lastOwnTab() === undefined) this.closedAll = true
		}
	}

	private async closeRead(tab: Tab, givenUp: () => boolean): Promise<void> {
		const inUse = this.activeTabId === tab.id
		if (this.where === 'pane') {
			// Only the app knows what the person did with a tab, so it closes it or leaves it.
			const answer = await this.paneCall<{ closed?: boolean }>(tab, PANE_TAB_DONE)
			if (answer?.closed !== true) return
		} else {
			if (this.watchesPerson() && (await this.personMayHave(tab))) return
			// Asking took a while: the tab may have been given up on, or taken into use.
			if (givenUp() || tab.acted || tab.shown) return
			await tab.page.close()
		}
		this.tabs.delete(tab.id)
		if (this.activeTabId === tab.id) this.selectTab(this.lastOwnTab())
		if (inUse) this.fellBackTo = this.activeTabId
	}

	/** A call that goes to a tab makes it the one in use, however it came to be that. */
	private chose(id: string | undefined): void {
		if (id === this.fellBackTo) this.fellBackTo = undefined
	}

	/** Whether the person can put a hand on a page of this host's browser, with no app to say so. */
	private watchesPerson(): boolean {
		return this.where !== 'pane' && !this.plan.headless
	}

	/** Whether the person pressed, typed or scrolled on the page, or took it somewhere else. */
	private async personMayHave(tab: Tab): Promise<boolean> {
		if (tab.page.url() !== 'about:blank') {
			const document = await this.loaderId(tab)
			if (document === undefined || document !== tab.leftDocument) return true
		}
		for (const frame of tab.page.frames()) {
			// A frame that cannot be asked is taken to have been used.
			if (await frame.evaluate(personUsedPage, undefined).catch(() => true)) return true
		}
		return false
	}

	/**
	 * A load of the host's own replaces the page that alone saw the person's hand on it, so a tab
	 * that may be closed later is asked before it is loaded again.
	 */
	private async rememberPersonUse(tab: Tab): Promise<void> {
		if (!this.watchesPerson() || tab.openedIn === undefined || tab.personUsed) return
		// A page that does not answer cannot be told about.
		if (await within(CLOSE_WAIT_MS, this.personMayHave(tab)).catch(() => true))
			tab.personUsed = true
	}

	/** Takes the document the tab is on now as the one the host left there. */
	private async noteLeftDocument(tab: Tab): Promise<void> {
		if (this.watchesPerson()) tab.leftDocument = await this.loaderId(tab)
	}

	/** Lets go of a pane that could not open its first page, and starts the browser behind it. */
	private async leavePane({ context, refusal }: FirstPageRefused): Promise<void> {
		// Another call that met the same refusal may have left already.
		if (this.context === context) {
			const connection = this.connection
			this.connection = undefined
			this.forget(context)
			this.launching = Promise.resolve(connection?.detach())
				.catch(() => undefined)
				.then(() => this.launch(refusal))
				.finally(() => {
					this.launching = undefined
				})
		}
		await this.ensureContext()
	}

	async act(action: BrowserActAction, options?: BrowserCallOptions): Promise<BrowserResult> {
		const call: ActCall = {
			...(options?.signal ? { signal: options.signal } : {}),
		}
		try {
			return await this.guarded(options?.signal, () =>
				this.counted(options?.turnId, options?.signal, () =>
					this.runAct(action, options?.turnId, call),
				),
			)
		} catch (error) {
			if (this.pane && call.tab && error instanceof BrowserOutcomeUnknownError) {
				call.tab.unsettled = true
			}
			// Stopped after the input went: it may have happened, and saying only "cancelled" would
			// invite doing it again.
			if (options?.signal?.aborted && call.sent) {
				// The next act waits for a read that shows what became of this one.
				if (this.pane && call.tab) call.tab.unsettled = true
				throw new BrowserOutcomeUnknownError(action.action, 'it was stopped')
			}
			// Made, and then its result could not be read: not a step to make again.
			const told =
				error instanceof BrowserOutcomeUnknownError || error instanceof BrowserSiteDeniedError
			if (this.pane && call.acted && call.tab && !told) {
				call.tab.unsettled = true
				// A sign-in or a check the step led to is still handed to the person.
				if (!(error instanceof BrowserHumanRequiredError)) {
					throw new BrowserOutcomeUnknownError(action.action, error)
				}
			}
			throw error
		}
	}

	private async runObserve(
		action: BrowserObserveAction,
		turn: string | undefined,
		signal: AbortSignal | undefined,
		keep: boolean,
	): Promise<BrowserResult> {
		if ('tab' in action && action.tab !== undefined) this.chose(action.tab)
		// Marked before anything loads in it, so a turn that ends meanwhile leaves it too.
		const kept = (tab: Tab): Tab => {
			if (keep) tab.openedIn = undefined
			return tab
		}
		switch (action.action) {
			case 'navigate': {
				if (this.pane && action.tab !== undefined) {
					const named = await this.targetTab(action.tab, turn, () => {})
					if (named.person) {
						// What is typed there stays: the address opens in a tab of the agent's own.
						if (await this.holdsTyped(named)) {
							return this.openBeside(named, action.url, turn, kept)
						}
						return this.movePerson(named, signal, () => this.open(named, action.url))
					}
					if (await this.holdsTyped(named)) {
						return this.openBeside(named, action.url, turn, kept)
					}
					this.selectTab(named.id)
					const moved = await this.open(kept(named), action.url)
					await this.leadWithOwnTab(turn)
					return moved
				}
				const opened = await this.open(kept(await this.tabToOpenIn(turn)), action.url)
				await this.leadWithOwnTab(turn)
				return opened
			}
			case 'tabs':
				return this.tabsCall(action, turn, signal, kept)
			case 'resize': {
				const theirs = (id: string): never => {
					throw new Error(
						`Tab ${id} is the person's, and only a tab of your own is resized. Nothing was done.`,
					)
				}
				const tab = await this.targetTab(action.tab, turn, theirs)
				if (tab.person) theirs(tab.id)
				this.selectTab(tab.id)
				await this.tabState(tab)
				this.requireNotTakenBack(tab)
				await this.resize(tab, action)
				return this.result({ page: await this.pageInfo(tab) })
			}
			case 'back':
			case 'forward':
			case 'reload':
			case 'scroll': {
				const tab = await this.targetTab(action.tab, turn, () => {})
				if (tab.person) {
					if (action.action === 'scroll') {
						// What scrolls into view is read, so the page is one that may be.
						if (!this.granted(tab, pageOrigin(tab.page.url()))) {
							throw new Error(
								`Read tab ${tab.id} before scrolling it: snapshot with tab and origin "${pageOrigin(tab.page.url())}". Nothing was done.`,
							)
						}
						return this.scroll(tab, action.direction, action.ref, action.amount)
					}
					// With no tab named, the one in front may be another than was read by now.
					if (action.tab === undefined && this.lastReadTab !== tab.id) {
						throw new Error(
							`Tab ${tab.id} is the one in front now, and it has not been read, so nothing was done. Read it first.`,
						)
					}
					return this.movePerson(tab, signal, () => this.history(tab, action.action as 'back'))
				}
				this.selectTab(tab.id)
				if (action.action === 'scroll') {
					return this.scroll(tab, action.direction, action.ref, action.amount)
				}
				this.requireNotTakenBack(tab)
				await this.requireNothingTyped(tab)
				const moved = await this.history(tab, action.action)
				await this.leadWithOwnTab(turn)
				// Back or forward can land on the site the choice was taken back from.
				await this.tabState(tab)
				if (!tab.takenBack?.has(pageOrigin(tab.page.url()))) return moved
				return this.result({ page: await this.pageInfo(tab) })
			}
			default: {
				const tab = await this.targetTab(action.tab, turn, (id, origin) =>
					this.requireNamedOrigin(id, origin, action.origin),
				)
				this.requireReadOf(tab, action.origin)
				this.requireStillAllowed(tab, action.tab, action.origin)
				if (!tab.person) this.selectTab(tab.id)
				await this.forgetAnsweredDialog(tab)
				const shows = action.action !== 'read_console' && action.action !== 'read_network'
				const before = await this.tabState(tab)
				this.requireNotTakenBack(tab)
				const commits = tab.mainFrameCommits
				const result = await this.readAllowed(tab, () => this.read(tab, action))
				// Only what came back with something of the page shows it: a wait shows nothing.
				const kept = action.action === 'snapshot' && action.cursor !== undefined
				if (shows && !kept && (result.snapshot || result.screenshot)) {
					this.markRead(tab, before, commits)
				}
				return result
			}
		}
	}

	// -------------------------------------------------------------------------
	// Over the pane: two hands on one page
	// -------------------------------------------------------------------------

	/** The app's own answer about a tab, or a call to it. Only a pane that lists tabs has one. */
	private async paneCall<T>(tab: Tab, method: string, params: object = {}): Promise<T> {
		tab.cdp ??= await tab.page.context().newCDPSession(tab.page)
		const session = tab.cdp as unknown as {
			send(method: string, params: object): Promise<T>
		}
		return session.send(method, params)
	}

	private async tabState(tab: Tab): Promise<PaneTabState | undefined> {
		if (!this.pane || tab.page.isClosed()) return undefined
		const state = await this.paneCall<PaneTabState>(tab, PANE_TAB_STATE).catch(() => undefined)
		if (typeof state?.used !== 'number') return undefined
		// A choice the person took back ends what it allowed, for a page still open too.
		if ((state.revoked ?? 0) !== (tab.revoked ?? 0)) {
			// The agent's own tab is not asked about by itself, so it is held back until it loads again.
			if (!tab.person && (state.revoked ?? 0) > (tab.revoked ?? 0)) {
				tab.takenBack ??= new Set()
				tab.takenBack.add(pageOrigin(tab.page.url()))
			}
			tab.revoked = state.revoked
			tab.grant = undefined
		}
		return state
	}

	/** The page in `tab` was shown to the model as it was when the person had used it this often. */
	private markRead(tab: Tab, state: PaneTabState | undefined, commits: number): void {
		if (!this.pane) return
		if (state) tab.readUse = state.used
		tab.readCommits = commits
		tab.unsettled = false
		this.lastReadTab = tab.id
	}

	/**
	 * What leaves or closes the person's page loses what they put on it, so it waits for a read
	 * since they last pressed or typed there.
	 */
	private async requireSeen(tab: Tab): Promise<void> {
		const state = await this.tabState(tab)
		if (state && state.used !== (tab.readUse ?? 0)) {
			throw new BrowserRefusedStepError(
				`The person pressed or typed on tab ${tab.id} since it was last read, so it is left as it is and nothing was done. Read it first.`,
			)
		}
		if (tab.readCommits !== undefined && tab.mainFrameCommits !== tab.readCommits) {
			throw new BrowserRefusedStepError(
				`Tab ${tab.id} shows another page than was last read, so it is left as it is and nothing was done. Read it first.`,
			)
		}
	}

	/**
	 * Whether a page holds something typed or chosen that loading another page would lose. A page
	 * the person never pressed or typed on since it loaded holds nothing of theirs.
	 */
	private async holdsTyped(tab: Tab): Promise<boolean> {
		const state = await this.tabState(tab)
		if (!state?.pressed) return false
		// A page held up by a dialog cannot be asked, so it is taken to hold something.
		if (this.pendingDialog?.tab === tab) return true
		const main = tab.page.mainFrame()
		for (const frame of tab.page.frames()) {
			// A page that cannot be asked is taken to hold something.
			const holds = await frame.evaluate(holdsTypedInput, undefined).catch(() => frame === main)
			if (holds) return true
		}
		return false
	}

	private async requireNothingTyped(tab: Tab): Promise<void> {
		if (!(await this.holdsTyped(tab))) return
		throw new BrowserRefusedStepError(
			`Tab ${tab.id} has something typed into it that this would lose, so it is left as it is and nothing was done. Tell the person; they can reload, leave or close it themselves.`,
		)
	}

	/** Opens `url` in a new tab of the agent's own, leaving `kept` as it is. */
	private async openBeside(
		left: Tab,
		url: string,
		turn: string | undefined,
		kept: (tab: Tab) => Tab,
	): Promise<BrowserResult> {
		const fresh = kept(await this.openForTurn(await this.ensureContext(), turn))
		this.selectTab(fresh.id)
		this.notes.push(
			`Tab ${left.id} has something typed into it, which loading another page would lose, so it is left as it is and the address is opened in tab ${fresh.id}.`,
		)
		const opened = await this.open(fresh, url)
		await this.leadWithOwnTab(turn)
		return opened
	}

	private requireNotTakenBack(tab: Tab): void {
		if (tab.person || !tab.takenBack?.has(pageOrigin(tab.page.url()))) return
		throw new BrowserRefusedStepError(
			`The person took back Always allow for this site since tab ${tab.id} loaded it, so nothing was done. Open the page again with browser navigate, which asks them.`,
		)
	}

	/**
	 * Starts moving or closing the person's tab: not if they used it in the meantime, and not once
	 * the call was stopped.
	 */
	private async beginPersonStep(
		tab: Tab,
		signal: AbortSignal | undefined,
		looked?: number,
	): Promise<void> {
		const state = await this.tabState(tab)
		if (signal?.aborted) throw new Error('The browser call was cancelled.')
		const begun = await this.paneCall<{ stale?: boolean }>(
			tab,
			PANE_ACT,
			state ? { used: looked ?? state.used } : {},
		)
		if (begun?.stale) {
			throw new Error(
				`The person pressed or typed on tab ${tab.id}, so it is left as it is and nothing was done. Read it first.`,
			)
		}
		if (signal?.aborted) {
			await this.paneCall(tab, PANE_ACT_END).catch(() => undefined)
			throw new Error('The browser call was cancelled.')
		}
	}

	/** A navigation of the person's tab waits out their own use of it. */
	private async requireUnused(tab: Tab): Promise<void> {
		const state = await this.tabState(tab)
		if (state?.usedAgo !== undefined && state.usedAgo < PERSON_USE_YIELD_MS) {
			throw new Error(
				`The person used tab ${tab.id} a moment ago, so it is left as it is and nothing was done. Open the page in a tab of your own, or wait until they are done.`,
			)
		}
	}

	/**
	 * Where an address with no tab named goes: the agent's own tab, or a new one of its own where the
	 * person has pressed or typed on that one since it was opened there, or where the end of a turn
	 * left the calls on a tab it kept.
	 */
	private async tabToOpenIn(turn: string | undefined): Promise<Tab> {
		// An address is about to load, so there is nothing to say of the pages that were closed.
		this.closedAll = false
		const tab = await this.activeTab(turn)
		const context = await this.ensureContext()
		const kept =
			this.fellBackTo !== undefined &&
			tab.id === this.fellBackTo &&
			tab.page.url() !== 'about:blank' &&
			!paneReusesTabs(context)
		if (!kept) {
			if (!this.pane) return tab
			const state = await this.tabState(tab)
			// What they typed while it was still loading counts as well.
			if (!state || (state.used <= (tab.loadedUse ?? 0) && !(await this.holdsTyped(tab))))
				return tab
		}
		const fresh = await this.openForTurn(context, turn)
		this.selectTab(fresh.id)
		return fresh
	}

	/** Opens `url` in a tab. Over a pane the landed page is allowed, as the address was. */
	private async open(tab: Tab, url: string): Promise<BrowserResult> {
		const result = await this.navigate(tab, url)
		if (!this.pane) return result
		const landed = tab.person ? tab : (this.tabs.get(this.activeTabId ?? '') ?? tab)
		const asked = canonicalizeBrowserUrl(url)
		const origin = pageOrigin(landed.page.url())
		const state = await this.tabState(landed)
		// An address of another site than the one asked for is another question.
		if (asked.ok && origin !== '' && originOf(landed.page.url()) === asked.origin) {
			landed.grant = { commits: landed.mainFrameCommits, origin }
		}
		if (state) landed.loadedUse = state.used
		// Opening an address of a site asks about it, so that site is held back no longer.
		if (asked.ok && originOf(landed.page.url()) === asked.origin) landed.takenBack?.delete(origin)
		if (result.snapshot) this.markRead(landed, state, landed.mainFrameCommits)
		return result
	}

	/**
	 * A navigation of a person's tab: it yields to their own use, is marked while it runs, and what it
	 * lands on is passed on only where that page may be read.
	 */
	private async movePerson(
		tab: Tab,
		signal: AbortSignal | undefined,
		run: () => Promise<BrowserResult>,
	): Promise<BrowserResult> {
		await this.requireUnused(tab)
		await this.requireSeen(tab)
		// What they type from here on makes the step stale.
		const state = await this.tabState(tab)
		await this.requireNothingTyped(tab)
		const before = await this.loaderId(tab)
		await this.beginPersonStep(tab, signal, state?.used)
		tab.acting = true
		let result: BrowserResult
		let events: PaneActEvents | undefined
		try {
			result = await run()
		} finally {
			tab.acting = false
			events = await this.paneCall<PaneActEvents>(tab, PANE_ACT_END).catch(() => undefined)
		}
		this.noteEvents(events)
		const after = await this.loaderId(tab)
		if (!this.mayShow(tab, before === undefined || after !== before)) {
			return this.withheld(tab)
		}
		if (result.snapshot) this.markRead(tab, state, tab.mainFrameCommits)
		return this.result({
			...(result.page ? { page: result.page } : {}),
			...(result.snapshot ? { snapshot: result.snapshot } : {}),
		})
	}

	/**
	 * Whether what a person's tab shows after an act may be passed on: the same document at an allowed
	 * address, a page allowed by the address that was asked for, or one that needs no question.
	 */
	private mayShow(tab: Tab, replaced: boolean): boolean {
		const origin = pageOrigin(tab.page.url())
		if (this.granted(tab, origin)) return true
		if (origin === 'file://') return true
		const level = origin === '' ? 'ask' : this.policy.levelOf(originOf(tab.page.url()))
		if (level === 'deny') return false
		if (level === 'act' || level === 'read') return true
		// This machine's own pages need no question, unless a rule names them.
		if (isLoopbackOrigin(origin) && !this.policy.listed(originOf(tab.page.url()))) return true
		return !replaced && origin === tab.grant?.origin
	}

	/** Says a person's tab moved to a page that is read only when it is asked for. */
	private withheld(tab: Tab, effect?: BrowserResult['effect']): BrowserResult {
		const origin = pageOrigin(tab.page.url())
		tab.lastSeen = undefined
		tab.seen = undefined
		tab.readUse = undefined
		tab.readCommits = undefined
		if (this.cursorSnapshot?.tab === tab) this.cursorSnapshot = undefined
		this.notes.push(
			`Tab ${tab.id} now shows another page${origin ? ` at ${origin}` : ''}. None of it is given here: read it with snapshot, passing tab "${tab.id}"${origin ? ` and origin "${origin}"` : ''}.`,
		)
		return this.result({
			page: {
				origin: originOf(tab.page.url()),
				url: '',
				title: '',
				tab: tab.id,
			},
			...(effect ? { effect } : {}),
		})
	}

	private noteEvents(events: PaneActEvents | undefined): void {
		if (events?.popups?.length) {
			this.notes.push('The page opened another tab; tabs list shows it.')
		}
		for (const name of events?.downloads ?? []) {
			this.notes.push(
				`The page offered a download of ${quoteShort(name)}. The person is asked where to save it; it is not yet saved.`,
			)
		}
		for (const origin of events?.blocked ?? []) {
			this.notes.push(`The page was kept from going to ${origin}, which is closed to you here.`)
		}
	}

	private async read(
		tab: Tab,
		action: Extract<
			BrowserObserveAction,
			{
				action: 'snapshot' | 'screenshot' | 'wait_for' | 'value' | 'read_console' | 'read_network'
			}
		>,
	): Promise<BrowserResult> {
		switch (action.action) {
			case 'snapshot':
				return this.snapshot(tab, action)
			case 'screenshot':
				return this.screenshot(tab, action.ref, action.fullPage)
			case 'wait_for':
				return this.waitFor(tab, action)
			case 'value':
				return this.readValue(tab, action.ref)
			case 'read_console':
			case 'read_network': {
				// What the page already said: nothing is asked of it, so a paused or broken page answers too.
				// The log is checked against the document on screen. A dialog or a busy page cannot say
				// which one that is, and is answered with what is held.
				if (this.pendingDialog?.tab !== tab) {
					await Promise.race([
						this.followDocument(tab),
						new Promise<void>((resolve) => setTimeout(resolve, 1000)),
					])
				}
				const log =
					action.action === 'read_console'
						? { console: await consoleEntries(tab.page) }
						: { network: [...tab.log.values()] }
				return this.result({ page: await this.pageInfo(tab), ...log })
			}
		}
	}

	private async navigate(tab: Tab, rawUrl: string): Promise<BrowserResult> {
		const verdict = canonicalizeBrowserUrl(rawUrl)
		if (!verdict.ok)
			throw new BrowserSiteDeniedError('', `The address was refused: ${verdict.reason}`)
		if (verdict.url !== 'about:blank') {
			const level = this.policy.levelOf(verdict.origin)
			if (level === 'deny') throw new BrowserSiteDeniedError(verdict.origin)
			this.policy.approve(verdict.origin)
		}
		if (!tab.person && this.context && paneReusesTabs(this.context)) {
			const matching =
				tab.page.url() === verdict.url
					? tab
					: [...this.tabs.values()].find(
							(t) => !t.person && !t.page.isClosed() && t.page.url() === verdict.url,
						)
			if (matching) {
				if (matching !== tab) {
					this.selectTab(matching.id)
					await matching.page.bringToFront().catch(() => undefined)
				}
				return this.afterNavigation(matching)
			}
		}
		await this.dismissPendingDialog(tab)
		await this.rememberPersonUse(tab)
		const checkpoint = await this.beginDocumentResponseChange(tab)
		const notesBefore = this.notes.length
		const urlBefore = tab.page.url()
		try {
			await tab.page.goto(verdict.url, { waitUntil: 'domcontentloaded' })
		} catch (error) {
			await this.finishDocumentResponseChange(tab, checkpoint).catch(() => undefined)
			// A load that failed leaves Chromium's error page: the host's doing, not the person's.
			await this.noteLeftDocument(tab)
			const reason = firstLine(error)
			// An origin auth challenge can reject goto before the document commits.
			if (/^page\.goto: net::ERR_INVALID_AUTH_CREDENTIALS\b/.test(reason)) {
				await this.settle(tab)
				tab.needsPerson = true
				throw this.humanRequired('http-auth', verdict.url)
			}
			if (reason.includes('ERR_UNEXPECTED_PROXY_AUTH')) {
				await this.settle(tab)
				throw new Error(
					'The browser refused an HTTP 407 proxy response before the page loaded. Proxy access is unavailable or its response is invalid; no usable password prompt was identified. Tell the user the proxy refused this request.',
				)
			}
			// A download is an answer to the navigation, not a failure; its note
			// says so. An abort or block that was superseded by a redirect has
			// moved the tab to another page and is read as before. Otherwise the
			// old document is still in place and its snapshot and sign-in
			// signals do not describe the requested navigation.
			const download = reason.includes('Download is starting')
			const superseded =
				/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(reason) &&
				tab.page.url() !== urlBefore &&
				tab.page.url() !== 'about:blank'
			if (!download && !superseded) {
				const details = this.notes.splice(notesBefore).join(' ')
				throw new Error(`Could not open ${verdict.url}: ${reason}${details ? `\n${details}` : ''}`)
			}
		}
		await this.finishDocumentResponseChange(tab, checkpoint)
		return this.afterNavigation(tab)
	}

	private async afterNavigation(tab: Tab): Promise<BrowserResult> {
		// The document first (a page that has not finished loading has not
		// finished building itself), then the same quiet the actions wait for.
		await tab.page
			.waitForLoadState('load', { timeout: NAVIGATE_SETTLE_CAP_MS })
			.catch(() => undefined)
		const settled = await this.settle(tab, {
			quietMs: QUIET_MS,
			capMs: NAVIGATE_SETTLE_CAP_MS,
		})
		this.checkLanding(tab)
		while (this.blanking.size > 0) await Promise.all([...this.blanking])
		await this.noteLeftDocument(tab)
		await this.checkHuman(tab)
		if (!settled.quiet) {
			this.notes.push(
				`The page was still changing after ${settled.waitedMs} ms, so what it shows may be unfinished. Call browser with wait_for and stable, or take a snapshot.`,
			)
		}
		const populated =
			originOf(tab.page.url()) === 'null' ||
			(await tab.page.evaluate(hasVisibleContent).catch(() => true))
		if (!populated) {
			this.notes.push(
				`The page has nothing to read yet (waited ${settled.waitedMs} ms). Call browser with wait_for and stable, or reload.`,
			)
		}
		// The model's next step after opening a page is to read it, so the
		// reading comes with the open: one request fewer on every page visit.
		if (populated && originOf(tab.page.url()) !== 'null') {
			try {
				const snapshot = await this.takeSnapshot(tab)
				return this.result({ page: snapshot.page, snapshot })
			} catch {
				// An unreadable page still opened; say where we are and let the model ask again.
			}
		}
		return this.result({ page: await this.pageInfo(tab) })
	}

	private async history(tab: Tab, which: 'back' | 'forward' | 'reload'): Promise<BrowserResult> {
		await this.dismissPendingDialog(tab)
		await this.rememberPersonUse(tab)
		const checkpoint = await this.beginDocumentResponseChange(tab)
		// `commit`, then the document as a bonus: a page restored from the
		// back-forward cache fires no `domcontentloaded`, so waiting for it
		// timed out after a history move that had long finished (measured
		// with the Windows engine: 30 s, then a failure, on a page that was
		// already back).
		const options = { waitUntil: 'commit' as const }
		const before = tab.page.url()
		let response: unknown = true
		try {
			response =
				which === 'back'
					? await tab.page.goBack(options)
					: which === 'forward'
						? await tab.page.goForward(options)
						: await tab.page.reload(options)
		} catch (error) {
			await this.finishDocumentResponseChange(tab, checkpoint).catch(() => undefined)
			if (!/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(firstLine(error))) {
				await this.noteLeftDocument(tab)
				throw error
			}
		}
		await this.finishDocumentResponseChange(tab, checkpoint)
		if (response !== null) {
			await tab.page
				.waitForLoadState('domcontentloaded', { timeout: HISTORY_LOAD_WAIT_MS })
				.catch(() => undefined)
		}
		// `null` is also what a restore from the back-forward cache returns:
		// no network response. Only an unchanged address means nowhere to go.
		if (response === null && which !== 'reload' && tab.page.url() === before) {
			this.notes.push(`There is no page to go ${which} to.`)
		}
		return this.afterNavigation(tab)
	}

	private async dismissPendingDialog(tab: Tab): Promise<void> {
		const pending = this.pendingDialog
		if (!pending || pending.tab !== tab) return
		this.pendingDialog = undefined
		await pending.dialog.dismiss().catch(() => undefined)
		this.notes.push('The open dialog was dismissed.')
	}

	/** Read the live tree without changing the refs last shown to the model. */
	private async readTree(tab: Tab) {
		const url = tab.page.url()
		const commits = tab.mainFrameCommits
		const captured = await captureAriaTree(
			tab.page,
			this.options.actionTimeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS,
		)
		const { hidden, redact } = captured
		// The agent's tabs in the pane hold the person's sign-ins, so their hidden fields stay hidden.
		const nodes =
			tab.person || this.pane
				? await personTree(tab.page, captured.nodes, {
						frames: tab.person === true,
					})
				: captured.nodes
		if (url !== tab.page.url() || commits !== tab.mainFrameCommits) {
			throw new Error('The page moved while being read. Take a new snapshot.')
		}
		const whole = renderAriaTree(nodes, hidden, undefined, redact)
		if (!whole) throw new Error('The page could not be read.')
		return { nodes, hidden, redact, whole }
	}

	private async takeSnapshot(
		tab: Tab,
		request: {
			readonly ref?: string
			readonly view?: BrowserSnapshotView
			readonly query?: string
			readonly role?: string
		} = {},
	): Promise<BrowserSnapshot> {
		const pending = this.pendingDialog
		if (pending && pending.tab === tab) {
			const dialog = pending.dialog
			const lines = [
				`- dialog (${dialog.type()}) ${JSON.stringify(dialog.message().replace(/\s+/g, ' ').trim())}`,
			]
			if (dialog.type() === 'prompt')
				lines.push(`  - /default: ${JSON.stringify(dialog.defaultValue())}`)
			lines.push('  - (the page is paused until the dialog is answered)')
			return { page: await this.pageInfo(tab), text: lines.join('\n') }
		}
		const { ref, view = 'full', query, role } = request
		const url = tab.page.url()
		const commits = tab.mainFrameCommits
		const { nodes, hidden, redact, whole } = await this.readTree(tab)
		if (ref !== undefined) this.requireRef(tab, ref, whole.refs)
		// A region is cut from the whole-page tree: a snapshot of one element would replace the ref table.
		const scope = ref === undefined ? nodes : (subtreeOf(nodes, ref) ?? [])
		let text: string
		if (query !== undefined || role !== undefined) {
			const found = findInTree(
				scope,
				hidden,
				redact,
				{
					...(query !== undefined ? { query } : {}),
					...(role !== undefined ? { role } : {}),
				},
				BROWSER_FIND_MAX_MATCHES,
			)
			text = found.lines.join('\n')
			const what = [
				query !== undefined ? `text ${quoteShort(query, 60)}` : '',
				role !== undefined ? `role ${quoteShort(role, 30)}` : '',
			]
				.filter(Boolean)
				.join(' and ')
			this.notes.unshift(
				found.total === 0
					? `Nothing on the page matches ${what}.`
					: found.total > found.lines.length
						? `${found.total} elements match ${what}; the first ${found.lines.length} are listed. Narrow the search.`
						: `${found.total} element${found.total === 1 ? '' : 's'} match${found.total === 1 ? 'es' : ''} ${what}.`,
			)
		} else if (view === 'interactive') {
			text = renderInteractive(scope, hidden, redact)
			tab.lastSeen = whole.text
		} else if (view === 'reading') {
			text = renderReading(scope, hidden, redact)
			tab.lastSeen = whole.text
		} else if (view === 'delta') {
			const before = tab.lastSeen
			if (before === undefined) {
				this.notes.unshift(
					'There is no earlier snapshot of this tab to compare with; this is the whole page.',
				)
				text =
					ref === undefined ? whole.text : (renderAriaTree(nodes, hidden, ref, redact)?.text ?? '')
			} else {
				const diff = diffLines(before, whole.text, DELTA_LINES_SHOWN)
				text =
					diff.added === 0 && diff.removed === 0
						? '(no change since the last snapshot)'
						: [
								...diff.addedLines.map((l) => `+ ${l}`),
								...(diff.added > diff.addedLines.length
									? [`  (${diff.added - diff.addedLines.length} more lines added)`]
									: []),
								...diff.removedLines.map((l) => `- ${l}`),
								...(diff.removed > diff.removedLines.length
									? [`  (${diff.removed - diff.removedLines.length} more lines removed)`]
									: []),
							].join('\n')
				this.notes.unshift(
					`Changes since the last snapshot: ${diff.added} lines added, ${diff.removed} removed. Take a full snapshot to see the whole page again.`,
				)
			}
			tab.lastSeen = whole.text
		} else {
			text =
				ref === undefined ? whole.text : (renderAriaTree(nodes, hidden, ref, redact)?.text ?? '')
			if (ref === undefined) tab.lastSeen = whole.text
		}
		if (text.trim() === '') text = '(nothing readable on this page)'
		const page = await this.pageInfo(tab)
		if (url !== page.url || commits !== tab.mainFrameCommits) {
			throw new Error('The page moved while being read. Take a new snapshot.')
		}
		const reading = { tabId: tab.id, url, commits, refs: whole.refs }
		const first = this.pager.start(text)
		if (view !== 'reading' || query !== undefined || role !== undefined) {
			this.rememberRefs(tab, reading, first.text)
			this.cursorSnapshot = { tab, reading }
		} else {
			this.cursorSnapshot = { tab, reading: { ...reading, refs: new Map() } }
		}
		return {
			page,
			text: first.text,
			...(first.nextCursor !== undefined ? { nextCursor: first.nextCursor } : {}),
		}
	}

	private async snapshot(
		tab: Tab,
		request: Extract<BrowserObserveAction, { action: 'snapshot' }>,
	): Promise<BrowserResult> {
		if (request.cursor !== undefined) {
			const cursor = this.cursorSnapshot
			const next =
				cursor?.tab === tab && this.isCurrent(tab, cursor.reading)
					? this.pager.resume(request.cursor)
					: undefined
			if (!cursor || !next) {
				throw new Error(
					'That cursor belongs to an older snapshot. Take a new snapshot and page through it.',
				)
			}
			const page = await this.pageInfo(tab)
			if (!this.isCurrent(tab, cursor.reading)) {
				throw new Error('The page moved while being read. Take a new snapshot.')
			}
			this.rememberRefs(tab, cursor.reading, next.text)
			return this.result({
				snapshot: {
					page,
					text: next.text,
					...(next.nextCursor !== undefined ? { nextCursor: next.nextCursor } : {}),
				},
			})
		}
		await this.settle(tab, {
			quietMs: PRE_ACT_QUIET_MS,
			capMs: PRE_ACT_CAP_MS,
		})
		return this.result({
			snapshot: await this.takeSnapshot(tab, {
				...(request.ref !== undefined ? { ref: request.ref } : {}),
				...(request.view !== undefined ? { view: request.view } : {}),
				...(request.query !== undefined ? { query: request.query } : {}),
				...(request.role !== undefined ? { role: request.role } : {}),
			}),
		})
	}

	private isCurrent(tab: Tab, reading: RefSnapshot): boolean {
		return (
			reading.tabId === tab.id &&
			reading.url === tab.page.url() &&
			reading.commits === tab.mainFrameCommits
		)
	}

	private currentRefs(tab: Tab): ReadonlyMap<string, BrowserRefDescription> | undefined {
		const seen = tab.seen
		return seen && this.isCurrent(tab, seen) ? seen.refs : undefined
	}

	private rememberRefs(tab: Tab, reading: RefSnapshot, text: string): void {
		const refs = new Map(this.currentRefs(tab))
		for (const line of text.split('\n')) {
			// Removed delta lines describe the old page. A quoted name can itself contain "[ref=...]".
			const markup = line.replace(/"(?:[^"\\]|\\.)*"/g, '""')
			const own = /^ *(?:\+ |- )[\w-]+(?: "")?(?: \[(?!ref=)[^\]]*\])* \[ref=([\w-]+)\]/.exec(
				markup,
			)
			const context = / \(in [\w-]+(?: "")? \[ref=([\w-]+)\]\)$/.exec(markup)
			const ref = own?.[1] ?? (markup.startsWith('- ') ? context?.[1] : undefined)
			if (ref === undefined) continue
			const description = reading.refs.get(ref)
			if (description) refs.set(ref, description)
		}
		tab.seen = { ...reading, refs }
	}

	private requireRef(
		tab: Tab,
		ref: string,
		fresh?: ReadonlyMap<string, BrowserRefDescription>,
	): void {
		const seen = this.currentRefs(tab)?.get(ref)
		const live = fresh?.get(ref)
		if (!seen || (fresh && (!live || seen.role !== live.role || seen.name !== live.name))) {
			throw new BrowserStaleRefError(ref)
		}
	}

	private async resolveRef(tab: Tab, ref: string): Promise<Locator> {
		this.requireRef(tab, ref)
		const locator = locateRef(tab.page, ref)
		let count = 0
		try {
			count = await locator.count()
		} catch {
			count = 0
		}
		if (count !== 1) throw new BrowserStaleRefError(ref)
		return locator
	}

	private async screenshot(tab: Tab, ref?: string, fullPage?: boolean): Promise<BrowserResult> {
		if (this.pendingDialog?.tab === tab) {
			throw new Error(
				'A dialog is open; answer it with browser_act dialog before taking a screenshot.',
			)
		}
		// Screenshots are image blocks sent to the model. Mask the fields that
		// take a password or a one-time code, in every frame; the other inputs
		// stay visible, because a search box or an address field the model
		// cannot read cannot be checked. Closed shadow roots and page-drawn
		// text remain outside this mask.
		const mask = await this.credentialMask(tab)
		if (tab.person) mask.push(...(await this.personMask(tab)))
		else if (this.pane) {
			mask.push(...tab.page.frames().map((frame) => frame.locator(HIDDEN_FIELD_SELECTOR)))
		}
		// A point is read off a picture of the visible page only; a person's is never of more.
		const visible = ref === undefined && (tab.person === true || fullPage !== true)
		const view = visible ? await this.visibleView(tab).catch(() => undefined) : undefined
		const url = tab.page.url()
		const commits = tab.mainFrameCommits
		const data = tab.person
			? await this.personPicture(tab, mask, ref, fullPage)
			: ref !== undefined
				? await (await this.resolveRef(tab, ref)).screenshot({
						type: 'png',
						mask,
						maskColor: SCREENSHOT_INPUT_MASK_COLOR,
					})
				: await tab.page.screenshot({
						type: 'png',
						fullPage: fullPage === true,
						mask,
						maskColor: SCREENSHOT_INPUT_MASK_COLOR,
					})
		let bytes = new Uint8Array(data)
		let size = pngSize(bytes)
		if (view && fitScreenshot) {
			// No larger than a model reads whole, so the point it names is a point of this picture.
			const fitted = await fitScreenshot(bytes)
			bytes = new Uint8Array(fitted.data)
			size = { width: fitted.width, height: fitted.height }
		}
		tab.shot = { url, commits, ...(view ? { view, picture: size } : {}) }
		return this.result({
			screenshot: {
				page: await this.pageInfo(tab),
				data: bytes,
				mimeType: 'image/png',
				width: size.width,
				height: size.height,
			},
		})
	}

	/** What a picture of a person's page covers besides: every hidden field, and denied sites' frames. */
	private async personMask(tab: Tab): Promise<Locator[]> {
		const out = tab.page.frames().map((frame) => frame.locator(HIDDEN_FIELD_SELECTOR))
		for (const frame of tab.page.frames()) {
			const inner = frame.locator('iframe')
			const count = await inner.count().catch(() => 0)
			for (let index = 0; index < count; index++) {
				const element = await inner
					.nth(index)
					.elementHandle({ timeout: 2000 })
					.catch(() => null)
				const url = (await element?.contentFrame())?.url()
				const origin = url === undefined ? '' : pageOrigin(url)
				if (origin.startsWith('http') && this.policy.levelOf(origin) === 'deny') {
					out.push(inner.nth(index))
				}
			}
		}
		return out
	}

	/**
	 * A person's page is not scrolled for a picture: what is on screen, or a part of that. A picture
	 * of the whole page is answered with what is on screen, and says so.
	 */
	private async personPicture(
		tab: Tab,
		mask: Locator[],
		ref: string | undefined,
		fullPage: boolean | undefined,
	): Promise<Buffer> {
		if (fullPage === true) {
			this.notes.push(
				`Tab ${tab.id} is the person's and is not scrolled: the picture is of what is on screen.`,
			)
		}
		const options = {
			type: 'png' as const,
			mask,
			maskColor: SCREENSHOT_INPUT_MASK_COLOR,
			// The person may be typing: their caret and the page's styles stay as they are.
			caret: 'initial' as const,
		}
		if (ref === undefined) return tab.page.screenshot(options)
		const box = await (await this.resolveRef(tab, ref)).boundingBox()
		const view = await tab.page.evaluate(() => ({
			width: window.innerWidth,
			height: window.innerHeight,
		}))
		const x = Math.max(0, box?.x ?? 0)
		const y = Math.max(0, box?.y ?? 0)
		const width = Math.min(view.width, (box?.x ?? 0) + (box?.width ?? 0)) - x
		const height = Math.min(view.height, (box?.y ?? 0) + (box?.height ?? 0)) - y
		if (!box || width < 1 || height < 1) {
			throw new Error(
				`That element is not on screen in tab ${tab.id}, which is the person's and is not scrolled. Read it with snapshot or value.`,
			)
		}
		return tab.page.screenshot({ ...options, clip: { x, y, width, height } })
	}

	/** Locators of the credential fields (password, one-time code) of every frame of the tab. */
	private async credentialMask(tab: Tab): Promise<Locator[]> {
		const out: Locator[] = []
		for (const frame of tab.page.frames()) {
			const inputs = frame.locator('input, textarea')
			let count = 0
			try {
				count = Math.min(await inputs.count(), MASK_CANDIDATES_MAX)
			} catch {
				// A frame that went away while we looked has nothing to mask.
				continue
			}
			const verdicts = await Promise.all(
				Array.from({ length: count }, async (_, index) => {
					try {
						return isCredentialField(
							await inputs.nth(index).evaluate(fieldFacts, undefined, { timeout: 2000 }),
						)
					} catch {
						// A field that cannot be asked about is hidden to be safe.
						return true
					}
				}),
			)
			verdicts.forEach((hide, index) => {
				if (hide) out.push(inputs.nth(index))
			})
		}
		return out
	}

	/** Whether what a field holds is kept from the model: more on the pane, where sign-ins are shared. */
	private hidesValue(tab: Tab, facts: ElementFieldFacts): boolean {
		return tab.person || this.pane ? isHiddenPersonField(facts) : isCredentialField(facts)
	}

	/** One element's current value and state, read from the page itself. */
	private async readValue(tab: Tab, ref: string): Promise<BrowserResult> {
		if (this.pendingDialog?.tab === tab) {
			throw new Error('A dialog is open; answer it with browser_act dialog before reading a value.')
		}
		const locator = await this.resolveRef(tab, ref)
		const facts = await locator.evaluate(fieldFacts)
		const described = this.currentRefs(tab)?.get(ref)
		const page = await this.pageInfo(tab)
		const hidden = this.hidesValue(tab, facts)
		const read = hidden ? undefined : await locator.evaluate(valueFacts)
		const value: BrowserValue = {
			page,
			ref,
			...(described?.role !== undefined ? { role: described.role } : {}),
			...(described?.name !== undefined ? { name: described.name } : {}),
			...(read?.value !== undefined ? { value: read.value } : {}),
			state: read?.state ?? [],
			...(read?.options !== undefined ? { options: read.options } : {}),
			...(hidden ? { hidden: true } : {}),
		}
		return this.result({ value })
	}

	private async scroll(
		tab: Tab,
		direction: 'up' | 'down' | 'left' | 'right',
		ref?: string,
		amount?: number,
	): Promise<BrowserResult> {
		const screens = amount ?? 1
		const vector = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[direction]
		const [dx, dy] = vector as [number, number]
		// A part of the page that scrolls moves what was under a point of the last screenshot.
		tab.shot = undefined
		if (ref !== undefined) {
			const locator = await this.resolveRef(tab, ref)
			await locator.evaluate(
				(el, [x, y, n]) => {
					el.scrollBy({
						left: x * el.clientWidth * 0.9 * n,
						top: y * el.clientHeight * 0.9 * n,
					})
				},
				[dx, dy, screens] as const,
			)
		} else {
			await tab.page.evaluate(
				([x, y, n]) => {
					window.scrollBy({
						left: x * window.innerWidth * 0.9 * n,
						top: y * window.innerHeight * 0.9 * n,
					})
				},
				[dx, dy, screens] as const,
			)
		}
		this.notes.unshift(`Scrolled ${direction}.`)
		return this.result({ page: await this.pageInfo(tab) })
	}

	private async waitFor(
		tab: Tab,
		action: Extract<BrowserObserveAction, { action: 'wait_for' }>,
	): Promise<BrowserResult> {
		const timeout = Math.min(action.timeMs ?? 30_000, 30_000)
		if (this.pendingDialog?.tab === tab) {
			return this.result({ page: await this.pageInfo(tab) })
		}
		if (action.text !== undefined || action.textGone !== undefined) {
			const text = (action.text ?? action.textGone) as string
			const state = action.text !== undefined ? 'visible' : 'hidden'
			try {
				await tab.page.getByText(text).first().waitFor({ state, timeout })
				this.notes.unshift(
					action.text !== undefined
						? `${quoteShort(text)} is on the page.`
						: `${quoteShort(text)} is gone.`,
				)
			} catch {
				this.notes.unshift(
					action.text !== undefined
						? `${quoteShort(text)} did not appear within ${timeout} ms.`
						: `${quoteShort(text)} was still there after ${timeout} ms.`,
				)
			}
		} else if (action.stable !== true) {
			await tab.page.waitForTimeout(timeout)
			this.notes.unshift(`Waited ${timeout} ms.`)
		}
		if (action.stable === true) {
			const cap = action.timeMs !== undefined ? timeout : STABLE_DEFAULT_WAIT_MS
			const settled = await this.settle(tab, { quietMs: QUIET_MS, capMs: cap })
			this.notes.push(
				settled.quiet
					? `The page is quiet (nothing changed for ${QUIET_MS} ms; waited ${settled.waitedMs} ms).`
					: `The page was still changing after ${settled.waitedMs} ms.`,
			)
		}
		return this.result({ page: await this.pageInfo(tab) })
	}

	private selectTab(id: string | undefined): void {
		const selected = id === undefined ? undefined : this.tabs.get(id)
		if (selected) selected.unseen = false
		if (this.activeTabId === id) return
		this.activeTabId = id
		const tab = id ? this.tabs.get(id) : undefined
		if (tab) tab.seen = undefined
		this.cursorSnapshot = undefined
	}

	private async tabsCall(
		action: Extract<BrowserObserveAction, { action: 'tabs' }>,
		turn: string | undefined,
		signal: AbortSignal | undefined,
		kept: (tab: Tab) => Tab,
	): Promise<BrowserResult> {
		const context = await this.ensureContext()
		if (this.pane) {
			// Listing the pane opens nothing and attaches nothing.
			if (action.op === 'list') return this.paneTabList()
			const persons = [...this.personIds].find(([, id]) => id === action.tab)?.[0]
			if (action.op !== 'new' && persons !== undefined) {
				return this.personTabCall(action.op, action.tab as string, turn, signal)
			}
		}
		if (action.op === 'list') {
			await this.activeTab(turn)
			return this.result({ tabs: await this.tabList() })
		}
		switch (action.op) {
			case 'select': {
				const tab = this.tabs.get(action.tab ?? '')
				if (!tab) throw new Error(`There is no tab ${action.tab}. List the tabs to see their ids.`)
				this.selectTab(kept(tab).id)
				if (action.show) tab.shown = true
				if (action.show && this.where === 'pane') await this.showInPane(tab)
				else await tab.page.bringToFront().catch(() => undefined)
				await this.leadWithOwnTab(turn)
				return this.result({ page: await this.pageInfo(tab) })
			}
			case 'close': {
				const tab = this.tabs.get(action.tab ?? '')
				if (!tab) throw new Error(`There is no tab ${action.tab}. List the tabs to see their ids.`)
				if (this.pane) await this.requireNothingTyped(tab)
				await this.closeTabPage(tab)
				this.tabs.delete(tab.id)
				if (this.activeTabId === tab.id) this.selectTab(this.lastOwnTab())
				return this.pane ? this.paneTabList() : this.result({ tabs: await this.tabList() })
			}
			case 'new': {
				if (action.url !== undefined && paneReusesTabs(context)) {
					const opened = await this.open(kept(await this.activeTab(turn)), action.url)
					await this.leadWithOwnTab(turn)
					return opened
				}
				const tab = kept(await this.openForTurn(context, turn))
				this.selectTab(tab.id)
				if (action.url === undefined || action.url === 'about:blank') {
					await this.leadWithOwnTab(turn)
					return this.result({ page: await this.pageInfo(tab) })
				}
				const opened = await this.open(tab, action.url)
				await this.leadWithOwnTab(turn)
				return opened
			}
		}
	}

	/** Brings a tab the person opened forward, or closes it as they asked. */
	private async personTabCall(
		op: 'select' | 'close',
		id: string,
		turn: string | undefined,
		signal: AbortSignal | undefined,
	): Promise<BrowserResult> {
		// Neither gives anything of the page, so no site is asked about.
		const tab = await this.targetTab(id, turn, () => {})
		if (op === 'select') {
			await this.showInPane(tab)
			this.ownLead = undefined
			return this.result({ page: await this.pageInfo(tab) })
		}
		await this.requireSeen(tab)
		const state = await this.tabState(tab)
		await this.requireNothingTyped(tab)
		await this.beginPersonStep(tab, signal, state?.used)
		await this.paneCall(tab, PANE_TAB_CLOSE)
		this.tabs.delete(tab.id)
		for (const [paneTabId, held] of this.personIds) {
			if (held === id) this.personIds.delete(paneTabId)
		}
		return this.paneTabList()
	}

	/**
	 * Asks the app to put the tab in front of the person, and notes whether it is there. The request
	 * is the protocol's `bringToFront` with `show`, which the app answers itself. An app that only
	 * passes it to the page says nothing about the pane, and then nothing is claimed.
	 */
	private async showInPane(tab: Tab): Promise<void> {
		let inFront: unknown
		try {
			tab.cdp ??= await tab.page.context().newCDPSession(tab.page)
			const session = tab.cdp as unknown as {
				send(method: string, params: object): Promise<{ inFront?: unknown } | undefined>
			}
			inFront = (await session.send('Page.bringToFront', { show: true }))?.inFront
		} catch {
			// The person holds the tab, or the pane has gone: there is nothing to say about it.
		}
		if (inFront === true) this.notes.push('This tab is in front in the Browser pane now.')
		else if (inFront === false)
			this.notes.push(
				'This tab is not in front: the person is not seeing it now. It is open in the Browser pane for when they look.',
			)
	}

	private async closeTabPage(tab: Tab): Promise<void> {
		if (this.where !== 'pane') {
			await tab.page.close().catch(() => undefined)
			return
		}
		// Page.close waits for a detach even when the pane rejects Target.closeTarget.
		// Send the request directly so a held or primary tab returns its refusal.
		const context = tab.page.context()
		const browser = context.browser()
		if (!browser) throw new Error('The Browser pane is not connected.')
		tab.cdp ??= await context.newCDPSession(tab.page)
		const { targetInfo } = await tab.cdp.send('Target.getTargetInfo')
		const session = await browser.newBrowserCDPSession()
		try {
			await session.send('Target.closeTarget', {
				targetId: targetInfo.targetId,
			})
		} finally {
			await session.detach().catch(() => undefined)
		}
	}

	private async tabList(): Promise<BrowserTabInfo[]> {
		const out: BrowserTabInfo[] = []
		for (const tab of this.tabs.values()) {
			if (tab.page.isClosed() || tab.person) continue
			out.push({
				...(await this.pageInfo(tab)),
				active: tab.id === this.activeTabId,
			})
		}
		return out
	}

	// -------------------------------------------------------------------------
	// Acting
	// -------------------------------------------------------------------------

	private async guardField(locator: Probe): Promise<ElementFieldFacts> {
		const facts = await evaluateOn(locator, fieldFacts)
		if (isCredentialField(facts)) {
			throw new BrowserRefusedStepError(
				'This action targets a password or one-time-code control. Ask the operator to use the browser window. Do the other steps of the task that do not need it, then tell the user which step was left and why.',
			)
		}
		return facts
	}

	/** Refuse direct form submission while a form holds a password or code input. */
	private async guardCredentialForm(
		locator: Probe,
		action: 'click' | 'press' | 'type-submit',
		key?: string,
	): Promise<void> {
		const context = await evaluateOn(locator, (element) => {
			const label = element.closest('label') as HTMLLabelElement | null
			const labelledField = label?.control
				? {
						tag: label.control.tagName.toLowerCase(),
						type: label.control.hasAttribute('data-namzu-secret')
							? 'password'
							: label.control instanceof HTMLInputElement
								? label.control.type.toLowerCase()
								: '',
						autocomplete: label.control.getAttribute('autocomplete') ?? '',
						name: label.control.getAttribute('name') ?? '',
						id: label.control.id,
						label: label.textContent ?? '',
					}
				: undefined
			const button = element.closest('button, input[type="submit"], input[type="image"]')
			const associated = (button ?? element) as HTMLInputElement
			const form = associated.form ?? element.closest('form')
			const fields = form
				? Array.from(form.elements)
						.filter(
							(field) => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement,
						)
						.map((field) => ({
							tag: field.tagName.toLowerCase(),
							type: field.hasAttribute('data-namzu-secret')
								? 'password'
								: field instanceof HTMLInputElement
									? field.type.toLowerCase()
									: '',
							autocomplete: field.getAttribute('autocomplete') ?? '',
							name: field.getAttribute('name') ?? '',
							id: field.id,
							label: [
								field.getAttribute('aria-label') ?? '',
								field.getAttribute('placeholder') ?? '',
								...Array.from((field as HTMLInputElement).labels ?? []).map(
									(label) => label.textContent ?? '',
								),
							].join(' '),
						}))
				: []
			return { isFormButton: button !== null, labelledField, fields }
		})
		if (context.labelledField && isCredentialField(context.labelledField)) {
			throw new BrowserRefusedStepError('This action targets a password or one-time-code control.')
		}
		if (!context.fields.some(isCredentialField)) return
		if (
			(action === 'click' && context.isFormButton) ||
			(action === 'press' && (context.isFormButton || /enter|return/i.test(key ?? ''))) ||
			action === 'type-submit'
		) {
			throw new BrowserRefusedStepError(
				'This action could submit a form containing a password or one-time-code control. Ask the operator to use the browser window. Do the other steps of the task that do not need it, then tell the user which step was left and why.',
			)
		}
	}

	/** Lays the agent's page out at the size asked, and light or dark. Both hold across loads. */
	private async resize(
		tab: Tab,
		action: Extract<BrowserObserveAction, { action: 'resize' }>,
	): Promise<void> {
		const { size, colorScheme } = action
		if (size !== undefined) {
			const asked = size === 'own' ? undefined : size
			const phone = asked !== undefined && asked.width < PHONE_BELOW
			if (this.pane) {
				// A page in the app's window is sized by the app, which also takes its pictures.
				await this.paneCall(tab, PANE_VIEWPORT, {
					size: asked ? { width: asked.width, height: asked.height, mobile: phone } : null,
				})
			} else await this.resizeOwn(tab, asked, phone)
			this.notes.push(
				asked
					? `Viewport: emulating ${asked.width}x${asked.height}.`
					: "Viewport: the browser's own size.",
			)
		}
		if (colorScheme !== undefined) {
			await tab.page.emulateMedia({ colorScheme })
			this.notes.push(`Colour scheme: ${colorScheme}.`)
		}
		await this.settle(tab)
	}

	/** The same in a browser this host opened, or one it drives over the protocol. */
	private async resizeOwn(
		tab: Tab,
		size: { readonly width: number; readonly height: number } | undefined,
		phone: boolean,
	): Promise<void> {
		if (tab.ownSize === undefined) tab.ownSize = tab.page.viewportSize()
		tab.cdp ??= await tab.page.context().newCDPSession(tab.page)
		if (!size) {
			// A window with no set size is given back to the window; a set one goes back to its own.
			if (tab.ownSize) await tab.page.setViewportSize(tab.ownSize)
			else await tab.cdp.send('Emulation.clearDeviceMetricsOverride')
			return
		}
		if (tab.ownSize)
			await tab.page.setViewportSize({
				width: size.width,
				height: size.height,
			})
		if (phone || !tab.ownSize) {
			await tab.cdp.send('Emulation.setDeviceMetricsOverride', {
				width: size.width,
				height: size.height,
				deviceScaleFactor: 0,
				mobile: phone,
			})
		}
	}

	private visibleView(tab: Tab): Promise<VisibleView> {
		return tab.page.evaluate(() => ({
			width: window.innerWidth,
			height: window.innerHeight,
			x: window.scrollX,
			y: window.scrollY,
		}))
	}

	/**
	 * What is at a point of the latest screenshot, frames and open shadow roots included. Refused
	 * where the page is no longer as it was in that picture: the point would be on something else.
	 */
	private async atPoint(tab: Tab, action: BrowserActAction, point: BrowserPoint): Promise<AtPoint> {
		const refuse = (why: string) => new BrowserNoEffectError(action.action, why)
		const shot = tab.shot
		if (!shot?.view || !shot.picture) {
			throw refuse(
				'a point is read off a screenshot of the visible page, and the latest of this tab is not one; take one first',
			)
		}
		const view = await this.visibleView(tab)
		if (
			shot.url !== tab.page.url() ||
			shot.commits !== tab.mainFrameCommits ||
			shot.view.width !== view.width ||
			shot.view.height !== view.height ||
			shot.view.x !== view.x ||
			shot.view.y !== view.y
		) {
			throw refuse('the page has loaded, moved or scrolled since the screenshot; take a new one')
		}
		const [px, py] = point
		if (px >= shot.picture.width || py >= shot.picture.height) {
			throw refuse(
				`the point is outside the screenshot, which is ${shot.picture.width}x${shot.picture.height}`,
			)
		}
		// A picture is scaled as much down as across; one the pane cut short still reads by its width.
		const x = (px * view.width) / shot.picture.width
		const y = (py * view.width) / shot.picture.width
		return this.underPoint(tab, action, x, y)
	}

	/** What is at a place of the visible page, gone into through frames. */
	private async underPoint(
		tab: Tab,
		action: BrowserActAction,
		x: number,
		y: number,
	): Promise<AtPoint> {
		const refuse = (why: string) => new BrowserNoEffectError(action.action, why)
		let frame = tab.page.mainFrame()
		let within: [number, number] = [x, y]
		for (let depth = 0; depth < FRAME_DEPTH_MAX; depth++) {
			const found = await frame.evaluateHandle(elementAtPoint, within)
			const element = found.asElement() as ElementHandle<Element> | null
			if (!element) break
			const inner = await element.contentFrame()
			if (!inner) {
				const control = (await element.evaluateHandle(controlAround)).asElement()
				return {
					element,
					control: (control ?? element) as ElementHandle,
					x,
					y,
				}
			}
			const origin = pageOrigin(inner.url())
			if (origin.startsWith('http') && this.policy.levelOf(origin) === 'deny') {
				throw new BrowserSiteDeniedError(origin)
			}
			const start = await element.evaluate(frameContentStart)
			// A frame drawn smaller or larger than its document reads the point in its own pixels.
			within = [(within[0] - start.x) / start.scaleX, (within[1] - start.y) / start.scaleY]
			frame = inner
		}
		throw refuse('there is nothing at that point to act on')
	}

	/** Refuses the press where what was checked at the point is no longer what is there. */
	private async requireSamePoint(
		tab: Tab,
		action: BrowserActAction,
		point: BrowserPoint,
		was: AtPoint,
	): Promise<void> {
		const now = await this.atPoint(tab, action, point)
		const same = await now.element
			.evaluate((element, other) => element === other, was.element)
			.catch(() => false)
		if (!same) {
			throw new BrowserNoEffectError(
				action.action,
				'what is at that point changed before the press; take a new screenshot',
			)
		}
	}

	/** The checks of a press on what a point is on; a right click sends and follows nothing. */
	private async guardPoint(tab: Tab, action: BrowserActAction, at: AtPoint): Promise<void> {
		await this.guardField(at.element)
		await this.guardField(at.control)
		if (action.action === 'click' && action.button === 'right') return
		await this.guardCredentialForm(at.control, 'click')
		await this.requireSaid(action, at.control, 'click')
		await this.requireStays(tab, action, at.control)
	}

	private async dragEnd(
		tab: Tab,
		action: BrowserActAction,
		ref: string | undefined,
		point: BrowserPoint | undefined,
	): Promise<DragEnd> {
		if (point) {
			const at = await this.atPoint(tab, action, point)
			return { probe: at.element, at }
		}
		const locator = await this.resolveRef(tab, ref ?? '')
		return { probe: locator, locator }
	}

	/**
	 * The checks of a drag. Neither end may be a password or code field, and a press released inside
	 * the control it began on is a click on it, held to what a click is held to.
	 */
	private async guardDrag(
		tab: Tab,
		action: BrowserActAction,
		from: DragEnd,
		to: DragEnd,
	): Promise<void> {
		const pressed = await this.dragHit(tab, action, from)
		const released = await this.dragHit(tab, action, to)
		for (const end of [from, to, pressed, released]) {
			this.requireNotPersons(tab, await this.guardField(end.probe))
			if (end.at) this.requireNotPersons(tab, await this.guardField(end.at.control))
		}
		const control = await this.dragClicks(pressed, released)
		if (!control) return
		await this.guardCredentialForm(control, 'click')
		await this.requireSaid(action, control, 'click')
		await this.requireStays(tab, action, control)
	}

	/** A drag's end as the pointer meets it: what is on top in the middle of an element named by ref. */
	private async dragHit(tab: Tab, action: BrowserActAction, end: DragEnd): Promise<DragEnd> {
		if (!end.locator) return end
		const spot = await this.dragSpot(tab, action, end).catch(() => undefined)
		if (!spot) return end
		const at = await this.underPoint(tab, action, spot.x, spot.y).catch((error) => {
			if (error instanceof BrowserSiteDeniedError) throw error
			return undefined
		})
		return at ? { probe: at.element, at } : end
	}

	/** The control a drag is also a click on: the one that holds both of its ends. */
	private async dragClicks(from: DragEnd, to: DragEnd): Promise<ElementHandle | undefined> {
		const handle = async (end: DragEnd) =>
			(end.locator ? await end.locator.elementHandle() : end.probe) as ElementHandle<Element>
		const start = await handle(from)
		const release = await handle(to)
		// Ends in two frames hold no element between them, and the comparison cannot be made there.
		const both = await start
			.evaluateHandle(holdsBoth, release)
			.then((found) => found.asElement() as ElementHandle<Element> | null)
			.catch(() => null)
		if (!both) return undefined
		return (await both.evaluateHandle(controlAround)).asElement() as ElementHandle
	}

	/** Where a drag is released, and what it sends where it is a click on a form's control. */
	private async dragSubmission(
		tab: Tab,
		action: Extract<BrowserActAction, { action: 'drag' }>,
	): Promise<{ whole: string; rest: string }> {
		const from = await this.dragEnd(tab, action, action.ref, action.coordinate)
		const to = await this.dragEnd(tab, action, action.toRef, action.toCoordinate)
		const control = await this.dragClicks(
			await this.dragHit(tab, action, from),
			await this.dragHit(tab, action, to),
		)
		const release = JSON.stringify(await evaluateOn(to.probe, controlFacts))
		const digest = async (but: boolean) =>
			createHash('sha256')
				.update(release)
				.update(control ? await (control as ElementHandle).evaluate(submissionState, but) : '')
				.digest('hex')
		return { whole: await digest(false), rest: await digest(true) }
	}

	/** Escape cancels a drag the driver holds, so nothing is dropped where it stopped. */
	private async cancelDrag(tab: Tab): Promise<void> {
		await tab.page.keyboard.press('Escape').catch(() => undefined)
	}

	/** Where on screen a drag's end is, for one made with the pointer; nothing is scrolled. */
	private async dragSpot(
		tab: Tab,
		action: BrowserActAction,
		end: DragEnd,
	): Promise<{ x: number; y: number }> {
		if (end.at) return end.at
		const box = await (end.locator as Locator).boundingBox()
		const view = await this.visibleView(tab)
		const x = box ? box.x + box.width / 2 : -1
		const y = box ? box.y + box.height / 2 : -1
		if (x < 0 || y < 0 || x >= view.width || y >= view.height) {
			throw new BrowserNoEffectError(
				action.action,
				'a drag needs both of its ends on screen at once; scroll, take a new snapshot and try again',
			)
		}
		return { x, y }
	}

	/** What the action did, from the tree before and the tree now. */
	private async effectSince(
		before: string | undefined,
		urlBefore: string,
		tabsBefore: number,
		tab: Tab,
		settled: SettleOutcome,
		sent: Tab['sent'],
		showLines: boolean,
	): Promise<BrowserEffect | undefined> {
		if (before === undefined || this.pendingDialog?.tab === tab || tab.page.isClosed())
			return undefined
		const url = tab.page.url()
		const commits = tab.mainFrameCommits
		let after: Awaited<ReturnType<PlaywrightBrowserHost['readTree']>>['whole']
		try {
			after = (await this.readTree(tab)).whole
		} catch {
			return undefined
		}
		const effect = buildEffect(
			{
				beforeTree: before,
				afterTree: after.text,
				urlBefore,
				urlNow: tab.page.url(),
				tabsBefore,
				tabsNow: this.tabs.size,
				settle: {
					quiet: settled.quiet,
					waitedMs: settled.waitedMs,
					capMs: settled.capMs,
				},
				...(sent ? { sent: sent.list, sentCount: sent.count } : {}),
			},
			EFFECT_LINES_SHOWN,
		)
		const reading = { tabId: tab.id, url, commits, refs: after.refs }
		if (showLines && this.isCurrent(tab, reading)) {
			this.rememberRefs(tab, reading, effect.addedLines.map((line) => `+ ${line}`).join('\n'))
		}
		return effect
	}

	private requireOrigin(tab: Tab, origin: string): string {
		const expected = canonicalizeBrowserOrigin(origin)
		const live = originOf(tab.page.url())
		if (!expected.ok || expected.origin !== live) {
			throw new BrowserOriginMismatchError(
				expected.ok ? expected.origin : origin,
				live === 'null' ? 'about:blank' : live,
			)
		}
		return live
	}

	/** An act reaches the person's tab only where the call names the site it is listed at. */
	private requireActOn(action: BrowserActAction, id: string, listed: string): void {
		const named = canonicalizeBrowserOrigin(action.origin)
		if (listed !== '' && this.policy.levelOf(listed) === 'deny') {
			throw new BrowserSiteDeniedError(listed)
		}
		if (!named.ok || named.origin !== listed) {
			throw new BrowserNoEffectError(
				action.action,
				`tab ${id}${action.tab === undefined ? ', the one in front now,' : ''} is at ${listed || 'no web page'}, not ${action.origin}; read it before changing it`,
			)
		}
	}

	/** An act let through without a question must still be of a page that needs none. */
	private requireStillActable(tab: Tab, action: BrowserActAction): void {
		if (!this.unaskedActs.has(`${action.tab ?? ''} ${action.origin}`)) return
		if (this.granted(tab, action.origin)) return
		throw new BrowserNoEffectError(
			action.action,
			`the page in tab ${tab.id} has not been allowed since it loaded; call again with tab "${tab.id}"`,
		)
	}

	/** Refuses an act on a page that is no longer the one the model read. */
	private requireUnchangedSinceRead(tab: Tab, action: BrowserActAction, state: PaneTabState): void {
		const why = state.loading
			? 'the page is still loading; wait for it and read it again'
			: this.movedSinceRead(tab, state)
		if (why) throw new BrowserNoEffectError(action.action, why)
	}

	private movedSinceRead(tab: Tab, state: PaneTabState): string | undefined {
		return tab.readUse !== undefined && state.used !== tab.readUse
			? 'the person pressed or typed on this tab since it was last read; read it again'
			: tab.person && tab.readCommits !== undefined && tab.mainFrameCommits !== tab.readCommits
				? 'the page loaded again or moved since it was last read; read it again'
				: undefined
	}

	/**
	 * A press that sends a form says what it is for, so the person is asked first. It is refused
	 * here, on the control it would land on, when it does not.
	 */
	private async requireSaid(
		action: BrowserActAction,
		target: Probe,
		how: 'click' | 'key',
	): Promise<void> {
		if (!this.pane || action.effect !== undefined) return
		const sends =
			'asElement' in target
				? await (target as ElementHandle).evaluate(sendsForm, how)
				: await (target as Locator).evaluate(sendsForm, how)
		if (!sends) return
		throw new BrowserNoEffectError(
			action.action,
			'it sends a form, which the person confirms first: call again with effect "send", or "delete" or "pay" where that is what it does, and they are asked',
		)
	}

	/** A card number or a field drawn as dots on the person's page is theirs to fill. */
	private requireNotPersons(tab: Tab, facts: ElementFieldFacts): void {
		if (tab.person && isHiddenPersonField(facts)) {
			throw new BrowserRefusedStepError(
				"This field takes payment or other hidden details on the person's page, so they fill it in themselves. Nothing was typed.",
			)
		}
	}

	/** Why an act failed, told with what the person did meanwhile. */
	private async actFailure(
		tab: Tab,
		action: BrowserActAction,
		error: unknown,
		used: number | undefined,
	): Promise<unknown> {
		if (!this.pane) return error
		const unknown = error instanceof BrowserOutcomeUnknownError
		if (tab.page.isClosed()) {
			const why = `the tab was closed while it was worked on.${await this.otherTabs()}`
			return unknown
				? new BrowserOutcomeUnknownError(action.action, why)
				: new BrowserNoEffectError(action.action, why)
		}
		if (unknown) tab.unsettled = true
		const state = await this.tabState(tab)
		if (unknown && used !== undefined && state && state.used !== used) {
			return new BrowserOutcomeUnknownError(
				action.action,
				'the person pressed or typed on the tab meanwhile, so it stopped partway',
			)
		}
		return error
	}

	/** Starts an act the app marks and holds to the person's use of the tab as it is now. */
	private async beginAct(tab: Tab, action: BrowserActAction, used?: number): Promise<void> {
		if (!this.pane) return
		const begun = await this.paneCall<{ stale?: boolean }>(
			tab,
			PANE_ACT,
			used === undefined ? {} : { used },
		)
		if (begun?.stale) {
			throw new BrowserNoEffectError(
				action.action,
				'the person pressed or typed on this tab since it was last read; read it again',
			)
		}
		tab.acting = true
		// The call was let act on the person's page, so a window its press opens at that site may
		// load as one of Namzu's own. A pointer resting on something presses nothing.
		this.pressedOn = tab.person && action.action !== 'hover' ? originOf(tab.page.url()) : undefined
	}

	private async endAct(tab: Tab): Promise<void> {
		if (!this.pane || !tab.acting) return
		tab.acting = false
		this.pressedOn = undefined
		this.noteEvents(await this.paneCall<PaneActEvents>(tab, PANE_ACT_END).catch(() => undefined))
	}

	/** The person may have answered a dialog an act opened: it is on their screen too. */
	private async forgetAnsweredDialog(tab: Tab): Promise<void> {
		if (this.pendingDialog?.tab !== tab) return
		const state = await this.tabState(tab)
		if (state?.dialog !== false) return
		this.pendingDialog = undefined
		this.notes.push('The person has answered the dialog that was open.')
	}

	private async runAct(
		action: BrowserActAction,
		turn: string | undefined,
		call: ActCall,
	): Promise<BrowserResult> {
		const tab = await this.targetTab(
			action.tab,
			turn,
			(id, origin) => this.requireActOn(action, id, origin),
			action.action,
		)
		call.tab = tab
		if (tab.unsettled) {
			throw new BrowserRefusedStepError(UNSETTLED_REFUSAL)
		}
		// The person's tab stays where it is in the pane; only the agent's own becomes its own.
		if (!tab.person) this.selectTab(tab.id)
		await this.settle(tab, {
			quietMs: PRE_ACT_QUIET_MS,
			capMs: PRE_ACT_CAP_MS,
		})
		const live = this.requireOrigin(tab, action.origin)
		if (!this.policy.canAct(live)) {
			throw new BrowserSiteDeniedError(
				live,
				`${live} may be read but not changed under the site rules.`,
			)
		}
		// Only now is it an act on this page: one refused for where the tab is changed nothing there.
		tab.acted = true
		this.chose(tab.id)
		const state = await this.tabState(tab)
		this.requireNotTakenBack(tab)
		this.requireStillActable(tab, action)
		await this.forgetAnsweredDialog(tab)
		const asked = await this.requireAsAsked(tab, action)
		if (action.action === 'dialog') return this.answerDialog(tab, action, call)
		if (this.pendingDialog?.tab === tab) {
			throw new Error(
				'A dialog is open on this tab; answer it with browser_act dialog first (accept or dismiss).',
			)
		}
		if (state) this.requireUnchangedSinceRead(tab, action, state)
		const urlBefore = tab.page.url()
		const commitsBefore = tab.mainFrameCommits
		const tabsBefore = this.tabs.size
		const refs =
			action.action === 'fill_form'
				? action.fields.map((field) => field.ref)
				: (action.action === 'drag' ? [action.ref, action.toRef] : [action.ref]).filter(
						(ref): ref is string => ref !== undefined,
					)
		// An act with no tab named is for the page that was shown: another brought forward since is
		// another page, whatever the act names it by.
		if (this.pane && action.tab === undefined && this.lastReadTab !== tab.id) {
			throw new BrowserNoEffectError(
				action.action,
				`tab ${tab.id} is the one in front now, and it has not been read; read it first`,
			)
		}
		const baseline = await this.readTree(tab).catch(() => undefined)
		this.requireOrigin(tab, action.origin)
		const fresh = baseline?.whole.refs ?? new Map()
		for (const ref of refs) this.requireRef(tab, ref, fresh)
		const treeBefore = baseline?.whole.text
		const checkpoint = await this.beginDocumentResponseChange(tab)
		let settled: SettleOutcome | undefined
		const sent: NonNullable<Tab['sent']> = { count: 0, list: [] }
		tab.sent = sent
		const beforeDispatch = () => {
			if (call.signal?.aborted) throw new BrowserNoEffectError(action.action, 'it was stopped')
			this.requireOrigin(tab, action.origin)
			for (const ref of refs) this.requireRef(tab, ref, fresh)
			if (tab.page.url() !== urlBefore || tab.mainFrameCommits !== commitsBefore) {
				throw new BrowserNoEffectError(action.action, 'the page moved before the action')
			}
		}
		const stop = () => void this.paneCall(tab, PANE_ACT_STOP).catch(() => undefined)
		let replaced = false
		try {
			await this.beginAct(tab, action, state?.used)
			if (this.pane) call.signal?.addEventListener('abort', stop, { once: true })
			beforeDispatch()
			await this.perform(tab, action, beforeDispatch, call, state?.used, asked)
			call.acted = true
			if (this.pendingDialog?.tab !== tab) {
				settled = await this.untilDialog(tab, () => this.settle(tab)).catch((error) => {
					if (this.pendingDialog?.tab !== tab) throw error
					return undefined
				})
			}
		} catch (error) {
			await this.finishDocumentResponseChange(tab, checkpoint).catch(() => undefined)
			throw await this.actFailure(tab, action, error, state?.used)
		} finally {
			tab.sent = undefined
			call.signal?.removeEventListener('abort', stop)
			await this.endAct(tab)
		}
		if (this.pendingDialog?.tab === tab) this.pendingDialog.carded = action.effect !== undefined
		this.checkLanding(tab)
		while (this.blanking.size > 0) await Promise.all([...this.blanking])
		await this.finishDocumentResponseChange(tab, checkpoint)
		if (this.pane && tab.person && this.pendingDialog?.tab !== tab) {
			const loader = await this.loaderId(tab)
			replaced = loader === undefined || loader !== checkpoint.loaderId
		}
		const dispatch = {
			dispatched: true as const,
			navigationCommitted: tab.mainFrameCommits !== commitsBefore,
		}
		if (this.pane) {
			// A press that said what it was for was asked about on its own, which allows no more.
			// The grant names the document acted on: a page this press loads is asked about again.
			if (action.effect === undefined && !replaced && originOf(tab.page.url()) === live) {
				tab.grant = { commits: commitsBefore, origin: live }
			}
			if (state) {
				tab.readUse = state.used
				tab.readCommits = tab.mainFrameCommits
				this.lastReadTab = tab.id
			}
		}
		const dialog = this.pendingDialog
		if (dialog?.tab === tab) {
			const type = dialog.dialog.type()
			if (type === 'alert' || type === 'confirm' || type === 'prompt') {
				return this.result({
					dialog: { type, message: dialog.dialog.message() },
					effect: {
						...dispatch,
						dialogPending: true,
						added: 0,
						removed: 0,
						addedLines: [],
						removedLines: [],
					},
					...(action.snapshot && !tab.person
						? { snapshot: await this.takeSnapshot(tab) }
						: { page: await this.pageInfo(tab) }),
				})
			}
		}
		if (tab.person && !this.mayShow(tab, replaced)) {
			return this.withheld(tab, {
				...dispatch,
				added: 0,
				removed: 0,
				addedLines: [],
				removedLines: [],
			})
		}
		await this.checkHuman(tab)
		const after = this.tabs.get(tab.id) ?? tab
		const observed =
			settled &&
			(await this.effectSince(
				treeBefore,
				urlBefore,
				tabsBefore,
				after,
				settled,
				sent,
				!action.snapshot,
			))
		const effect = {
			...(observed ?? {
				added: 0,
				removed: 0,
				addedLines: [],
				removedLines: [],
			}),
			...dispatch,
			...(settled ? { settle: settled } : {}),
		}
		// The person's addresses are printed without their secrets.
		if (after.person && 'urlChanged' in effect && effect.urlChanged) {
			effect.urlChanged = {
				from: blankedAddress(effect.urlChanged.from),
				to: blankedAddress(effect.urlChanged.to),
			}
		}
		if (action.snapshot) {
			return this.result({
				snapshot: await this.takeSnapshot(after),
				effect,
			})
		}
		return this.result({ page: await this.pageInfo(after), effect })
	}

	private async answerDialog(
		tab: Tab,
		action: Extract<BrowserActAction, { action: 'dialog' }>,
		call: ActCall,
	): Promise<BrowserResult> {
		const pending = this.pendingDialog
		if (!pending || pending.tab !== tab) throw new Error('No dialog is open on this tab.')
		const dialogType = pending.dialog.type()
		if (action.accept && action.promptText !== undefined && dialogType !== 'prompt') {
			throw new Error(
				`promptText only answers a prompt dialog; this one is a ${dialogType} dialog. Nothing was typed and the dialog is still open: accept it without promptText, or dismiss it.`,
			)
		}
		if (
			action.accept &&
			dialogType === 'prompt' &&
			action.promptText !== undefined &&
			action.promptText !== '' &&
			asksForCredential(pending.dialog.message())
		) {
			throw new Error(
				'This prompt asks for a password, passcode or one-time code. Nothing was typed and the dialog is still open: credentials are only entered by the user, in the browser window. Dismiss it, or accept it without promptText.',
			)
		}
		if (
			this.pane &&
			action.accept &&
			(dialogType === 'confirm' || dialogType === 'prompt') &&
			!pending.carded &&
			action.effect === undefined
		) {
			throw new BrowserNoEffectError(
				'dialog',
				'accepting it may send, delete or pay for something, which the person confirms first: call again with effect "send", "delete" or "pay", and they are asked. The dialog is still open',
			)
		}
		// The document the dialog stands on, read before the press: the page cannot be asked now.
		const before = pending.checkpoint?.loaderId
		await this.beginAct(tab, action)
		this.pendingDialog = undefined
		const checkpoint = pending.checkpoint ?? {
			previous: this.documentResponse(tab),
			responsesBefore: tab.mainDocumentResponses,
			commitsBefore: tab.mainFrameCommits,
		}
		this.clearDocumentResponse(tab)
		try {
			if (call.signal?.aborted) {
				this.pendingDialog = pending
				throw new BrowserNoEffectError('dialog', 'it was stopped')
			}
			call.sent = true
			try {
				if (action.accept) await pending.dialog.accept(action.promptText)
				else await pending.dialog.dismiss()
			} catch (error) {
				this.setDocumentResponse(tab, checkpoint.previous)
				throw new BrowserOutcomeUnknownError('dialog', error)
			}
			call.acted = true
			this.notes.unshift(
				action.accept
					? `The dialog was accepted${dialogType === 'prompt' ? (action.promptText ? ' with the text given' : ' with an empty answer') : ''}.`
					: 'The dialog was dismissed.',
			)
			await this.settle(tab)
		} finally {
			await this.endAct(tab)
		}
		this.checkLanding(tab)
		while (this.blanking.size > 0) await Promise.all([...this.blanking])
		await this.finishDocumentResponseChange(tab, checkpoint)
		if (tab.person && !this.mayShow(tab, before !== (await this.loaderId(tab)))) {
			return this.withheld(tab)
		}
		await this.checkHuman(tab)
		if (action.snapshot) return this.result({ snapshot: await this.takeSnapshot(tab) })
		return this.result({ page: await this.pageInfo(tab) })
	}

	/**
	 * Do the action. Everything that can refuse — refs, credential fields,
	 * actionability — is checked before anything happens; a failure after
	 * the first change is `browser_outcome_unknown`.
	 */
	private async perform(
		tab: Tab,
		action: BrowserActAction,
		beforeDispatch: () => void,
		call: ActCall,
		used: number | undefined,
		asked?: Asked,
	): Promise<void> {
		const dispatch = (run: (begun: () => void) => Promise<unknown>) => {
			beforeDispatch()
			if (this.pendingDialog?.tab === tab) {
				throw new BrowserNoEffectError(action.action, 'a dialog opened before the action')
			}
			call.sent = true
			return this.unknownOnFailure(tab, action.action, run)
		}
		switch (action.action) {
			case 'click': {
				const button = action.button === 'right' ? ({ button: 'right' } as const) : {}
				if (action.coordinate) {
					const at = await this.atPoint(tab, action, action.coordinate)
					await this.guardPoint(tab, action, at)
					// The pointer goes there first: what a page shows only under it is there to be checked.
					await this.noEffectOnFailure('click', () => tab.page.mouse.move(at.x, at.y))
					await this.requireSamePoint(tab, action, action.coordinate, at)
					await dispatch(() =>
						tab.page.mouse.click(at.x, at.y, {
							...button,
							clickCount: action.doubleClick ? 2 : 1,
						}),
					)
					return
				}
				const target = await this.reach(tab, action)
				await this.guardField(target.locator)
				if (action.button !== 'right') {
					await this.guardCredentialForm(target.locator, 'click')
					await this.requireSaid(action, target.locator, 'click')
					await this.requireStays(tab, action, target.locator)
				}
				const at = {
					...button,
					...(target.position ? { position: target.position } : {}),
				}
				await this.noEffectOnFailure('click', () => target.locator.click({ trial: true, ...at }))
				await dispatch(() =>
					action.doubleClick ? target.locator.dblclick(at) : target.locator.click(at),
				)
				return
			}
			case 'drag': {
				const from = await this.dragEnd(tab, action, action.ref, action.coordinate)
				const to = await this.dragEnd(tab, action, action.toRef, action.toCoordinate)
				// An end named by ref is brought on screen and must be what the pointer reaches there. The
				// pressed end comes last, so it is the one surely in view at the press.
				for (const dragged of [to, from]) {
					const named = dragged.locator
					if (named) await this.noEffectOnFailure('drag', () => named.hover({ trial: true }))
				}
				await this.guardDrag(tab, action, from, to)
				const start = await this.dragSpot(tab, action, from)
				const end = await this.dragSpot(tab, action, to)
				// The pointer goes there first: what a page shows only under it is there to be checked.
				await this.noEffectOnFailure('drag', () => tab.page.mouse.move(start.x, start.y))
				if (action.coordinate && from.at) {
					await this.requireSamePoint(tab, action, action.coordinate, from.at)
				}
				if (action.toCoordinate && to.at) {
					await this.requireSamePoint(tab, action, action.toCoordinate, to.at)
				}
				await dispatch(async (begun) => {
					const { mouse } = tab.page
					let released = false
					let pressed = false
					try {
						// Inside: the driver counts the button as held even where the press is refused.
						await mouse.down()
						pressed = true
						begun()
						for (let step = 1; step <= DRAG_STEPS; step++) {
							if (call.signal?.aborted) throw new Error('it was stopped')
							await mouse.move(
								start.x + ((end.x - start.x) * step) / DRAG_STEPS,
								start.y + ((end.y - start.y) * step) / DRAG_STEPS,
							)
						}
						if (call.signal?.aborted) throw new Error('it was stopped')
						await mouse.up()
						released = true
					} finally {
						// The button is never left held. A drag that did not end is called off first.
						if (!released) {
							if (pressed) await this.cancelDrag(tab)
							await mouse.up().catch(() => undefined)
						}
					}
				})
				return
			}
			case 'hover': {
				const target = await this.reach(tab, action)
				await this.guardField(target.locator)
				const at = target.position ? { position: target.position } : {}
				await this.noEffectOnFailure('hover', () => target.locator.hover({ trial: true, ...at }))
				await dispatch(() => target.locator.hover(at))
				return
			}
			case 'type': {
				const locator = await this.resolveRef(tab, action.ref)
				this.requireNotPersons(tab, await this.guardField(locator))
				const text = await this.typable(locator, action.text)
				if (action.submit) {
					await this.guardCredentialForm(locator, 'type-submit')
					await this.requireSaid(action, locator, 'key')
					await this.requireStays(tab, action, locator, true)
				}
				await this.noEffectOnFailure('type', () => locator.click({ trial: true }))
				let changed = false
				await dispatch(async (begun) => {
					if (action.keys) {
						await locator.focus()
						// Clearing and typing change the field; from here a failure is not harmless.
						begun()
						if (action.append) await locator.press('Control+End')
						else await locator.fill('')
						if (this.pane) await this.typeKeys(tab, locator, text)
						else await locator.pressSequentially(text, { delay: KEY_DELAY_MS })
					} else if (action.append) {
						const held = await locator
							.inputValue()
							.catch(() => locator.evaluate((el) => el.textContent ?? ''))
						await locator.fill(held + text)
					} else {
						await locator.fill(text)
					}
					if (action.submit) {
						// Writing can change what the rest of the form holds, such as a total.
						if (asked && asked.rest !== (await this.submission(tab, action)).rest) {
							changed = true
							return
						}
						begun()
						await locator.press('Enter')
					}
				})
				if (changed) {
					throw new BrowserRefusedStepError(
						'The text was typed but not sent: what the form would send changed since the person was asked. Read the page again.',
					)
				}
				return
			}
			case 'fill_form': {
				const plan: {
					locator: Locator
					facts: ElementFieldFacts
					value: string
				}[] = []
				for (const field of action.fields) {
					const locator = await this.resolveRef(tab, field.ref)
					const facts = await this.guardField(locator)
					this.requireNotPersons(tab, facts)
					if (facts.kind === 'file') {
						throw new Error(`${field.ref} is a file input; use browser_act upload for it.`)
					}
					const value =
						facts.kind === 'select' ? field.value : await this.typable(locator, field.value)
					plan.push({ locator, facts, value })
				}
				await dispatch(async (begun) => {
					for (const [index, step] of plan.entries()) {
						// One field written: a later failure is no longer one that did nothing.
						if (index > 0) begun()
						// Over a pane the person may take the form up again between two fields.
						const state = used === undefined ? undefined : await this.tabState(tab)
						if (call.signal?.aborted || (state && state.used !== used)) {
							const filled = action.fields.slice(0, index).map((field) => field.ref)
							const left = action.fields.slice(index).map((field) => field.ref)
							throw new Error(
								`${call.signal?.aborted ? 'it was stopped' : 'the person used the page'}; filled: ${filled.join(', ') || 'none'}; not filled: ${left.join(', ')}`,
							)
						}
						// An earlier field may have changed what this one is.
						this.requireNotPersons(tab, await this.guardField(step.locator))
						if (step.facts.kind === 'checkbox' || step.facts.kind === 'radio') {
							await step.locator.setChecked(step.value === 'true')
						} else if (step.facts.kind === 'select' && this.pane) {
							await this.awaitOptions(tab, step.locator, [step.value])
							const before = await step.locator.evaluate(selectionOf)
							const now = used === undefined ? undefined : await this.tabState(tab)
							if (now && now.used !== used) throw new Error('the person used the page')
							const wanted = { values: [step.value], before }
							let outcome = await step.locator.evaluate(chooseOptions, {
								...wanted,
								labelsOnly: true,
							})
							if (outcome === 'missing') {
								outcome = await step.locator.evaluate(chooseOptions, {
									...wanted,
									labelsOnly: false,
								})
							}
							if (outcome !== 'chosen') {
								throw new Error(
									`${action.fields[index]?.ref} was not filled: ${CHOICE_LEFT[outcome]}`,
								)
							}
						} else if (step.facts.kind === 'select') {
							await step.locator.selectOption([{ label: step.value }]).catch(async (error) => {
								const now = used === undefined ? undefined : await this.tabState(tab)
								if (call.signal?.aborted || (now && now.used !== used)) throw error
								return step.locator.selectOption(step.value)
							})
						} else {
							await step.locator.fill(step.value)
						}
					}
				})
				return
			}
			case 'select': {
				const locator = await this.resolveRef(tab, action.ref)
				if (!this.pane) {
					await dispatch(() => locator.selectOption([...action.values]))
					return
				}
				this.requireNotPersons(tab, await locator.evaluate(fieldFacts))
				await this.awaitOptions(tab, locator, [...action.values])
				// On the person's page the choice is made only while the list shows what it showed, so
				// what they pick meanwhile is not written over.
				const before = await locator.evaluate(selectionOf)
				const state = used === undefined ? undefined : await this.tabState(tab)
				if (state && state.used !== used) {
					throw new BrowserNoEffectError('select', 'the person used the page; read it again')
				}
				let outcome: ReturnType<typeof chooseOptions> = 'chosen'
				await dispatch(async () => {
					outcome = await locator.evaluate(chooseOptions, {
						values: [...action.values],
						labelsOnly: false,
						before,
					})
				})
				if (outcome !== 'chosen') {
					throw new BrowserNoEffectError('select', CHOICE_LEFT[outcome])
				}
				return
			}
			case 'press': {
				if (action.ref !== undefined) {
					const locator = await this.resolveRef(tab, action.ref)
					this.requireNotPersons(tab, await this.guardField(locator))
					await this.guardCredentialForm(locator, 'press', action.key)
					const sending = sendingKey(action.key)
					if (sending) await this.requireSaid(action, locator, sending)
					if (sending) await this.requireStays(tab, action, locator, sending === 'key')
					if (this.pane) {
						// A control that takes no focus leaves the key to whatever holds it.
						await locator.focus()
						if (!(await this.holdsFocus(locator))) {
							await this.guardFocus(tab, action.key as NamedKey, action)
						}
					}
					await dispatch(() => locator.press(action.key))
					return
				}
				const key = namedKey(action.key)
				if (!key) {
					throw new Error(
						`Without a ref, press takes only ${NAMED_KEYS.join(', ')}. Any other key goes to a specific control: give its ref.`,
					)
				}
				await this.guardFocus(tab, key, action)
				await dispatch(() => tab.page.keyboard.press(key))
				return
			}
			case 'upload': {
				const locator = await this.resolveRef(tab, action.ref)
				await this.guardField(locator)
				const facts = await locator.evaluate(fieldFacts)
				if (facts.kind === 'file') {
					await dispatch(() => locator.setInputFiles(action.path))
					return
				}
				await this.guardCredentialForm(locator, 'click')
				await locator.click({ trial: true })
				await dispatch(async (begun) => {
					const [chooser] = await Promise.all([
						tab.page.waitForEvent('filechooser'),
						locator.click().then(begun),
					])
					await chooser.setFiles(action.path)
				})
				return
			}
			case 'dialog':
				return
		}
	}

	/** Waits a little for a list the page is still filling to offer what is to be chosen. */
	private async awaitOptions(tab: Tab, list: Locator, values: string[]): Promise<void> {
		for (let waited = 0; waited < OPTIONS_WAIT_MS; waited += OPTIONS_POLL_MS) {
			if ((await list.evaluate(offersOptions, values)) !== false) return
			await tab.page.waitForTimeout(OPTIONS_POLL_MS)
		}
	}

	/**
	 * The element a click or hover means, and where on it to aim. A ref names
	 * it directly; a role with a name, or visible text, is looked up and
	 * refused unless exactly one element matches. A container (a section, a
	 * list item holding a menu title) is not clicked in its middle, which is
	 * often empty: the aim goes to its first control or to its own text.
	 */
	private async reach(
		tab: Tab,
		target: BrowserTarget,
	): Promise<{ locator: Locator; position?: { x: number; y: number } }> {
		const found =
			target.ref !== undefined
				? await this.resolveRef(tab, target.ref)
				: await this.findTarget(tab, target)
		let aim: Aim = { kind: 'centre' }
		try {
			aim = await found.evaluate(aimInside)
		} catch {
			// Aim at the middle, as before.
		}
		if (aim.kind === 'descendant') return { locator: found.locator(`xpath=${aim.path}`) }
		if (aim.kind === 'text') return { locator: found, position: { x: aim.x, y: aim.y } }
		return { locator: found }
	}

	/** Find the one element a role/name or text target means, or refuse with the candidates. */
	private async findTarget(tab: Tab, target: BrowserTarget): Promise<Locator> {
		const page = tab.page
		const role = target.role
		const wanted =
			role !== undefined ? `${role} "${target.name ?? ''}"` : `text "${target.text ?? ''}"`
		const build = (exact: boolean): Locator =>
			role !== undefined
				? page.getByRole(role as Parameters<Page['getByRole']>[0], {
						name: target.name ?? '',
						exact,
					})
				: page.getByText(target.text ?? '', { exact }).filter({ visible: true })
		let locator = build(false)
		let count = await locator.count()
		if (count > 1) {
			// A short name also fits longer ones ("Save" in "Save draft"): the exact matches decide.
			const exact = build(true)
			const exactCount = await exact.count()
			if (exactCount > 0) {
				locator = exact
				count = exactCount
			}
		}
		if (count === 1) return locator
		const pool =
			count > 0 ? locator : role !== undefined ? page.getByRole(role as never) : undefined
		const candidates = []
		if (pool) {
			const total = Math.min(await pool.count(), CANDIDATES_MAX)
			for (let i = 0; i < total; i++) {
				candidates.push(await pool.nth(i).evaluate(describeCandidate))
			}
		}
		throw new BrowserTargetUnclearError(wanted, count, candidates)
	}

	/**
	 * Refuse a key sent to the page when the focus is on a credential, or
	 * when it cannot be told. Every frame is asked, because the key goes to
	 * whichever one holds the focus and a stale focus in another frame is
	 * still a reason to be careful.
	 */
	private async guardFocus(tab: Tab, key: NamedKey, action: BrowserActAction): Promise<void> {
		for (const frame of tab.page.frames()) {
			const handle = await frame.evaluateHandle(deepFocus).catch(() => undefined)
			const element = handle?.asElement() ?? null
			if (!element) continue
			if (keyCanCommit(key) && (await element.evaluate(focusIsOpaque))) {
				throw new Error(
					`The focus is on a component whose inside cannot be read, so ${key} could reach a password or code field. Use browser_act with the ref of a specific control.`,
				)
			}
			this.requireNotPersons(tab, await this.guardField(element))
			await this.guardCredentialForm(element, 'press', key)
			const sending = sendingKey(key)
			if (sending) await this.requireSaid(action, element, sending)
			if (sending) await this.requireStays(tab, action, element, sending === 'key')
		}
	}

	/** A check Playwright runs without acting (`trial`) failed: nothing on the page changed. */
	private async noEffectOnFailure(
		action: BrowserActAction['action'],
		run: () => Promise<unknown>,
	): Promise<void> {
		try {
			await run()
		} catch (error) {
			throw new BrowserNoEffectError(action, noEffectReason(error))
		}
	}

	/**
	 * The text as a field of a pane's page takes it. A single-line field holds no line break, and one
	 * written into it sends its form as Enter does.
	 */
	private async typable(locator: Locator, text: string): Promise<string> {
		if (!this.pane || !/[\r\n]/.test(text)) return text
		const single = await locator.evaluate((element) => element.tagName === 'INPUT')
		return single ? text.replace(/[\r\n]+/g, '') : text
	}

	/** Whether what is typed now goes into this control. */
	private holdsFocus(locator: Locator): Promise<boolean> {
		return locator.evaluate((element) => {
			const active = (element.getRootNode() as Document | ShadowRoot).activeElement
			if (active === element) return true
			const editing = active as HTMLElement | null
			return (
				editing?.isContentEditable === true &&
				(editing.contains(element) || element.contains(editing))
			)
		})
	}

	/**
	 * Real key presses on one control. A page that moves the focus gets no key elsewhere, and a new
	 * line in the text is put in without one, so it sends nothing.
	 */
	private async typeKeys(tab: Tab, locator: Locator, text: string): Promise<void> {
		for (const [index, character] of Array.from(text.replace(/\r\n?/g, '\n')).entries()) {
			if (!(await this.holdsFocus(locator))) {
				throw new Error(`the page moved the focus after ${index} characters; the rest is not typed`)
			}
			if (character === '\n') await tab.page.keyboard.insertText(character)
			else await tab.page.keyboard.type(character, { delay: KEY_DELAY_MS })
		}
	}

	/**
	 * Run the change. A failure once it has started is `outcome unknown`. A
	 * dialog the action opens ends the wait: the page is paused until the
	 * dialog is answered, and so is anything Playwright was still waiting for.
	 */
	private async unknownOnFailure(
		tab: Tab,
		action: BrowserActAction['action'],
		run: (begun: () => void) => Promise<unknown>,
	): Promise<void> {
		let touched = false
		try {
			await this.untilDialog(tab, () =>
				run(() => {
					touched = true
				}),
			)
		} catch (error) {
			if (this.pendingDialog?.tab === tab) return
			// A timeout whose log never reached the input step left the page alone.
			throw !touched && failedBeforeActing(error)
				? new BrowserNoEffectError(action, noEffectReason(error))
				: new BrowserOutcomeUnknownError(action, error)
		}
	}

	private async untilDialog<T>(tab: Tab, run: () => Promise<T>): Promise<T | undefined> {
		const opened = new Promise<undefined>((resolve) => {
			tab.onDialogOpened = () => resolve(undefined)
		})
		try {
			return await Promise.race([opened, run()])
		} finally {
			tab.onDialogOpened = undefined
		}
	}

	/** A press that would leave a page with what the person typed on it is not made. */
	private async requireStays(
		tab: Tab,
		action: BrowserActAction,
		target: Probe,
		key = false,
	): Promise<void> {
		const leaves = await (target as Locator).evaluate(leavesPage, key).catch(() => undefined)
		if (!leaves) return
		if (leaves === 'submit') {
			const state = await this.tabState(tab)
			if (!state?.pressed) return
			// The page is replaced by what the form's address answers: what is typed outside it is lost.
			const elsewhere =
				(await evaluateOn(target, holdsTypedInput).catch(() => true)) ||
				(await this.framesUnderHold(tab, target))
			if (!elsewhere) return
			throw new BrowserNoEffectError(
				action.action,
				'the page has something typed outside this form that sending it would lose',
			)
		}
		if (!(await this.holdsTyped(tab))) return
		throw new BrowserNoEffectError(
			action.action,
			leaves === 'reset'
				? 'it clears what is typed on the page'
				: 'the page has something typed into it that following this would lose; open the address in a tab of your own with browser navigate',
		)
	}

	/** For a form of the page itself: whether a frame it holds has something typed. */
	private async framesUnderHold(tab: Tab, target: Probe): Promise<boolean> {
		const top = await evaluateOn(
			target,
			(element) => element.ownerDocument.defaultView === window.top,
		)
		if (!top) return false
		for (const frame of tab.page.frames()) {
			if (frame === tab.page.mainFrame()) continue
			if (await frame.evaluate(holdsTypedInput, undefined).catch(() => false)) return true
		}
		return false
	}

	// -------------------------------------------------------------------------
	// Before anyone is asked
	// -------------------------------------------------------------------------

	/**
	 * Throws what the call would be refused with if it ran now, so nobody is asked about a call that
	 * cannot run. It reads and changes nothing, and every check is made again when the call runs.
	 */
	async checkBeforeReview(action: BrowserObserveAction | BrowserActAction): Promise<void> {
		if (!this.pane) return
		try {
			await within(CHECK_WAIT_MS, this.checkStep(action))
		} catch (error) {
			// Anything that is not a refusal is left for the call itself to meet.
			if (
				error instanceof BrowserRefusedStepError ||
				error instanceof BrowserNoEffectError ||
				error instanceof BrowserStaleRefError ||
				error instanceof BrowserOriginMismatchError ||
				error instanceof BrowserSiteDeniedError
			) {
				throw error
			}
		}
	}

	private async checkStep(action: BrowserObserveAction | BrowserActAction): Promise<void> {
		switch (action.action) {
			case 'click':
			case 'hover':
			case 'type':
			case 'fill_form':
			case 'select':
			case 'press':
			case 'upload':
			case 'dialog':
			case 'drag':
				return this.checkAct(action)
			case 'navigate':
			case 'back':
			case 'forward':
			case 'reload': {
				const tab =
					action.tab !== undefined
						? this.tabs.get(action.tab)
						: action.action === 'navigate'
							? undefined
							: await this.peekTab()
				// A person's tab is moved without being named only where it was the one read.
				if (action.tab === undefined && tab?.person && tab.id !== this.lastReadTab) {
					throw new BrowserRefusedStepError(
						`Tab ${tab.id} is the one in front now, and it has not been read, so nothing was done. Read it first.`,
					)
				}
				if (!tab || tab.page.isClosed()) return
				// An address for a page with something typed in it opens in another tab.
				if (action.action === 'navigate' && (await this.holdsTyped(tab))) return
				// Having used it a moment ago is not asked here: by the time of an answer that has passed.
				if (tab.person) await this.requireSeen(tab)
				await this.requireNothingTyped(tab)
				return
			}
			case 'tabs': {
				if (action.op !== 'close' || action.tab === undefined) return
				const tab = this.tabs.get(action.tab)
				if (!tab || tab.page.isClosed()) return
				if (tab.person) await this.requireSeen(tab)
				await this.requireNothingTyped(tab)
				return
			}
			default:
				return
		}
	}

	private async checkAct(action: BrowserActAction): Promise<void> {
		let tab = action.tab === undefined ? undefined : this.tabs.get(action.tab)
		if (action.tab === undefined) {
			const front = (await this.pane?.list())?.tabs.find((entry) => entry.front)
			if (
				front?.owner === 'person' &&
				front.loaded &&
				front.origin !== '' &&
				this.ownLead?.front !== front.tabId &&
				this.personIds.get(front.tabId) !== this.lastReadTab
			) {
				throw new BrowserNoEffectError(
					action.action,
					'another tab is in front now, and it has not been read; read it first',
				)
			}
			tab = this.tabs.get(this.lastReadTab ?? '')
			const meant = await this.peekTab()
			// Where the call would land on another tab than was read, it is refused when it runs.
			if (tab && meant && meant !== tab) {
				throw new BrowserNoEffectError(
					action.action,
					`tab ${meant.id} is the one in front now, and it has not been read; read it first`,
				)
			}
		}
		// A named tab that is neither held nor one of the person's is gone.
		if (!tab && action.tab !== undefined && ![...this.personIds.values()].includes(action.tab)) {
			throw new BrowserNoEffectError(action.action, 'the tab was closed')
		}
		// The tab last read is gone once closed.
		if (
			!tab &&
			this.lastReadTab !== undefined &&
			(action.tab ?? this.lastReadTab) === this.lastReadTab
		) {
			throw new BrowserNoEffectError(action.action, 'the tab was closed')
		}
		if (!tab) return
		if (tab.page.isClosed()) {
			throw new BrowserNoEffectError(action.action, 'the tab was closed')
		}
		if (tab.unsettled) {
			throw new BrowserRefusedStepError(UNSETTLED_REFUSAL)
		}
		this.requireOrigin(tab, action.origin)
		const state = await this.tabState(tab)
		this.requireNotTakenBack(tab)
		if (action.action === 'dialog') return
		if (this.pendingDialog?.tab === tab) return
		if (!state) return
		const moved = this.movedSinceRead(tab, state)
		if (moved) throw new BrowserNoEffectError(action.action, moved)
		if (state.loading) return
		switch (action.action) {
			case 'click': {
				if (action.coordinate) {
					await this.guardPoint(tab, action, await this.atPoint(tab, action, action.coordinate))
					return
				}
				const target = await this.reach(tab, action)
				await this.guardField(target.locator)
				if (action.button === 'right') return
				await this.guardCredentialForm(target.locator, 'click')
				await this.requireSaid(action, target.locator, 'click')
				await this.requireStays(tab, action, target.locator)
				return
			}
			case 'type': {
				const locator = await this.resolveRef(tab, action.ref)
				this.requireNotPersons(tab, await this.guardField(locator))
				if (action.submit) {
					await this.guardCredentialForm(locator, 'type-submit')
					await this.requireSaid(action, locator, 'key')
					await this.requireStays(tab, action, locator, true)
				}
				return
			}
			case 'fill_form': {
				for (const field of action.fields) {
					const locator = await this.resolveRef(tab, field.ref)
					this.requireNotPersons(tab, await this.guardField(locator))
				}
				return
			}
			case 'select': {
				const locator = await this.resolveRef(tab, action.ref)
				if (tab.person) this.requireNotPersons(tab, await locator.evaluate(fieldFacts))
				return
			}
			case 'press': {
				if (action.ref === undefined) {
					const key = namedKey(action.key)
					if (key) await this.guardFocus(tab, key, action)
					return
				}
				const locator = await this.resolveRef(tab, action.ref)
				this.requireNotPersons(tab, await this.guardField(locator))
				await this.guardCredentialForm(locator, 'press', action.key)
				const sending = sendingKey(action.key)
				if (sending) await this.requireSaid(action, locator, sending)
				if (sending) await this.requireStays(tab, action, locator, sending === 'key')
				return
			}
			case 'drag': {
				await this.guardDrag(
					tab,
					action,
					await this.dragEnd(tab, action, action.ref, action.coordinate),
					await this.dragEnd(tab, action, action.toRef, action.toCoordinate),
				)
				return
			}
			case 'hover':
			case 'upload': {
				const locator =
					action.action === 'upload'
						? await this.resolveRef(tab, action.ref)
						: (await this.reach(tab, action)).locator
				await this.guardField(locator)
				return
			}
		}
	}

	// -------------------------------------------------------------------------
	// What a person is shown of an act
	// -------------------------------------------------------------------------

	/** Bounded as a whole: a pane or a page that does not answer leaves the question as it is. */
	async describeAct(
		action: BrowserObserveAction | BrowserActAction,
	): Promise<BrowserActSubject | undefined> {
		return within(CHECK_WAIT_MS * 2, this.subjectOf(action)).catch(() => undefined)
	}

	private async subjectOf(
		action: BrowserObserveAction | BrowserActAction,
	): Promise<BrowserActSubject | undefined> {
		const moves =
			action.action === 'reload' || action.action === 'back' || action.action === 'forward'
		const id =
			action.action === 'tabs'
				? action.tab
				: 'tab' in action && action.tab !== undefined
					? action.tab
					: moves
						? (await this.peekTab())?.id
						: (this.lastReadTab ?? this.activeTabId)
		const tab = id === undefined ? undefined : this.tabs.get(id)
		if (!tab || tab.page.isClosed()) return undefined
		const url = tab.page.url()
		const site = pageOrigin(url)
		if (site === '') return undefined
		const page = { site, address: blankedAddress(url) }
		// A call that reads or moves a tab is said by where the tab is.
		if (!isActAction(action)) return page
		// Another site than the call names is not the page it will act on: nothing of it is shown.
		const named = canonicalizeBrowserOrigin(action.origin)
		if (named.ok && originOf(url) !== named.origin) return undefined
		const dialog = this.pendingDialog
		if (dialog?.tab === tab) {
			return action.action === 'dialog'
				? {
						...page,
						message: dialog.dialog.message().slice(0, SUBJECT_MESSAGE_MAX),
					}
				: page
		}
		try {
			const subject = {
				...page,
				...(await within(CHECK_WAIT_MS, this.actSubject(tab, action))),
			}
			if ('effect' in action && action.effect !== undefined) {
				await within(CHECK_WAIT_MS, this.rememberAsked(tab, action, subject))
			}
			return subject
		} catch {
			// The question is still put, with what is known without the page.
			return page
		}
	}

	/** Keeps what the question about a send, delete or payment showed, to compare at the press. */
	private async rememberAsked(
		tab: Tab,
		action: BrowserActAction,
		subject: BrowserActSubject,
	): Promise<void> {
		if (this.asked.size >= ASKED_MAX) {
			const oldest = this.asked.keys().next()
			if (!oldest.done) this.asked.delete(oldest.value)
		}
		this.asked.set(askedKey(action), {
			card: cardPayload(subject),
			...(await this.submission(tab, action)),
		})
	}

	/** Digests of all the press would send, where the act sends a form. */
	private async submission(
		tab: Tab,
		action: BrowserActAction,
	): Promise<{ whole: string; rest: string }> {
		if (action.action === 'drag') return this.dragSubmission(tab, action)
		const target: Probe | undefined =
			action.action === 'click'
				? await this.clicked(tab, action)
				: action.action === 'type' && action.submit
					? await this.resolveRef(tab, action.ref)
					: action.action === 'press' && sendingKey(action.key)
						? action.ref === undefined
							? await this.focused(tab)
							: await this.resolveRef(tab, action.ref)
						: undefined
		if (!target) return { whole: '', rest: '' }
		const digest = async (but: boolean) =>
			createHash('sha256')
				.update(await (target as Locator).evaluate(submissionState, but))
				.digest('hex')
		return { whole: await digest(false), rest: await digest(true) }
	}

	/** What a click lands on: the control at its point, or the element it names. */
	private async clicked(
		tab: Tab,
		action: Extract<BrowserActAction, { action: 'click' }>,
	): Promise<Probe> {
		return action.coordinate
			? (await this.atPoint(tab, action, action.coordinate)).control
			: (await this.reach(tab, action)).locator
	}

	/**
	 * A send is not made where what would go is no longer what the person was asked about. Returns
	 * what was shown, for a press that follows typing to be compared once more.
	 */
	private async requireAsAsked(tab: Tab, action: BrowserActAction): Promise<Asked | undefined> {
		const key = askedKey(action)
		const shown = this.asked.get(key)
		if (shown === undefined) return undefined
		this.asked.delete(key)
		if (this.pendingDialog?.tab === tab) return undefined
		const now = await within(
			CHECK_WAIT_MS,
			(async () => ({
				card: cardPayload(await this.actSubject(tab, action)),
				...(await this.submission(tab, action)),
			}))(),
		).catch(() => undefined)
		if (!now || now.card !== shown.card || now.whole !== shown.whole) {
			throw new BrowserNoEffectError(
				action.action,
				'what it would do is not what the person was asked about; read the page again',
			)
		}
		return shown
	}

	private async actSubject(
		tab: Tab,
		action: BrowserActAction,
	): Promise<Omit<BrowserActSubject, 'site' | 'address' | 'message'>> {
		const element = async (target: Probe) => {
			const facts = await evaluateOn(target, controlFacts)
			return { kind: facts.kind, ...(facts.name ? { name: facts.name } : {}) }
		}
		// Which values are given is decided by the stricter rule, on every tab.
		const held = async (target: Probe, name: string, value: string): Promise<BrowserActField> => {
			const facts = await evaluateOn(target, fieldFacts)
			const named = name ? { name } : {}
			return isHiddenPersonField(facts) || isCredentialField(facts)
				? { ...named, hidden: true }
				: { ...named, value: value.slice(0, SUBJECT_VALUE_MAX) }
		}
		const written = async (ref: string, value: string, append?: boolean) => {
			const locator = await this.resolveRef(tab, ref)
			const { name } = await locator.evaluate(controlFacts)
			const before = append ? await locator.evaluate(heldValue) : ''
			return held(locator, name, before + value)
		}
		// Only a press that says it sends, deletes or pays carries what its form holds, and where to.
		const sends = async (target: Probe, but?: boolean, key?: boolean) => {
			if (!('effect' in action) || action.effect === undefined) return {}
			const controls = await (target as Locator).evaluateHandle(formControls, but === true)
			const out: BrowserActField[] = []
			for (const property of (await controls.getProperties()).values()) {
				const control = property.asElement() as ElementHandle | null
				if (control && out.length < SUBJECT_FIELDS_MAX) {
					const { name } = await control.evaluate(controlFacts)
					out.push(await held(control, name, await control.evaluate(heldValue)))
				}
				await property.dispose()
			}
			await controls.dispose()
			const destination = pageOrigin(await (target as Locator).evaluate(sendsTo, key === true))
			return {
				...(out.length > 0 ? { sends: out } : {}),
				...(destination !== '' && destination !== pageOrigin(tab.page.url())
					? { destination }
					: {}),
			}
		}
		switch (action.action) {
			case 'click': {
				const target = await this.clicked(tab, action)
				return { element: await element(target), ...(await sends(target)) }
			}
			case 'drag': {
				const from = await this.dragEnd(tab, action, action.ref, action.coordinate)
				const to = await this.dragEnd(tab, action, action.toRef, action.toCoordinate)
				const control = await this.dragClicks(
					await this.dragHit(tab, action, from),
					await this.dragHit(tab, action, to),
				)
				return {
					element: await element(from.probe),
					...(control ? await sends(control) : {}),
				}
			}
			case 'hover':
				return {
					element: await element((await this.reach(tab, action)).locator),
				}
			case 'type': {
				const locator = await this.resolveRef(tab, action.ref)
				return {
					element: await element(locator),
					fields: [await written(action.ref, action.text, action.append)],
					...(action.submit ? await sends(locator, true, true) : {}),
				}
			}
			case 'fill_form': {
				const fields: BrowserActField[] = []
				for (const field of action.fields.slice(0, SUBJECT_FIELDS_MAX)) {
					fields.push(await written(field.ref, field.value))
				}
				return { fields }
			}
			case 'select': {
				const locator = await this.resolveRef(tab, action.ref)
				const chosen = await locator.evaluate(
					(select, values) =>
						values
							.map((value) => {
								const options = Array.from((select as HTMLSelectElement).options ?? [])
								return (
									options.find((one) => one.value === value || one.label === value)?.label ?? value
								)
							})
							.join(', '),
					[...action.values],
				)
				return {
					element: await element(locator),
					fields: [await written(action.ref, chosen)],
				}
			}
			case 'press': {
				const locator =
					action.ref === undefined
						? await this.focused(tab)
						: await this.resolveRef(tab, action.ref)
				if (!locator) return {}
				return {
					element: await element(locator),
					...(sendingKey(action.key)
						? await sends(locator, false, sendingKey(action.key) === 'key')
						: {}),
				}
			}
			case 'upload':
				return {
					element: await element(await this.resolveRef(tab, action.ref)),
				}
			case 'dialog':
				return {}
		}
	}

	/** The control that has the keyboard, in whichever frame it is. */
	private async focused(tab: Tab): Promise<ElementHandle | undefined> {
		for (const frame of tab.page.frames()) {
			const handle = await frame.evaluateHandle(deepFocus).catch(() => undefined)
			const element = handle?.asElement()
			if (element) return element as ElementHandle
		}
		return undefined
	}

	// -------------------------------------------------------------------------
	// Labels
	// -------------------------------------------------------------------------

	describeRef(ref: string, tabId?: string): BrowserRefDescription | undefined {
		const id = tabId ?? this.lastReadTab ?? this.activeTabId
		const tab = id ? this.tabs.get(id) : undefined
		return tab ? this.currentRefs(tab)?.get(ref) : undefined
	}

	session(): BrowserSessionInfo {
		const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined
		const origin = tab && !tab.page.isClosed() ? originOf(tab.page.url()) : 'null'
		return { profile: this.profile, ...(origin !== 'null' ? { origin } : {}) }
	}
}
