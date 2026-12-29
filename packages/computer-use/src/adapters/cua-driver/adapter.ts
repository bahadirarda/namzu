import { randomUUID } from 'node:crypto'
import type {
	ActionDelivery,
	ActionRetrySafety,
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseResult,
	ComputerUseSettleRequest,
	ComputerUseSettleResult,
	DisplayGeometry,
	DisplayInfo,
	FocusWindowResult,
	ScreenArea,
	ScreenshotResult,
	UiActFailureCode,
	UiActResult,
	UiElement,
	UiElementAction,
	UiSnapshot,
	UiSnapshotOptions,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'
import { A11yError, screenAreasOf } from '../../a11y/interface.js'
import type { A11ySeq, A11yWindow, AccessibilityBackend } from '../../a11y/interface.js'
import { waitForRest } from '../../a11y/rest.js'
import { droppedInputNote, foregroundNote, interferenceNote } from '../../foreground/guard.js'
import {
	type ForegroundLadder,
	type LadderRequest,
	blockDetailWithRefAdvice,
	uiActBlockDetail,
} from '../../foreground/ladder.js'
import {
	type BurstContext,
	BurstInterrupted,
	type ForegroundOutcome,
	type ForegroundSubject,
} from '../../foreground/types.js'
import { nativeActorOf } from '../../native/a11y.js'
import { helperRouteFor, judgeHelperAct } from '../../native/act-route.js'
import { joinHelperNode } from '../../native/join.js'
import type { NativeNode } from '../../native/protocol.js'
import type { Presence } from '../../presence/presence.js'
import { CallAbortedError, currentCallSignal, markSent } from '../../util/call-scope.js'
import { timeStage } from '../../util/stage-timing.js'
import type { Adapter } from '../types.js'
import { SPARSE_TREE, withSecureStates } from '../win32-secure.js'
import {
	type McpProcessCallOptions,
	McpStdioClient,
	type McpStdioClientOptions,
	type McpToolCaller,
	McpToolError,
	type McpToolResult,
} from './client.js'
import { type EditStill, canBeJudgedByStillness, judgeStillness } from './escalation.js'
import { menuAcceleratorOf, translateKeyForCuaDriver } from './keys.js'
import {
	type Observation,
	type ObservedVerdict,
	changeBetween,
	judgeEdit,
	judgeEditBetween,
	judgeObserved,
	observationOf,
	sameObservation,
} from './observe.js'
import { type DriverSignal, driverSignalOf, escalationAdvice } from './signal.js'
import {
	PASTE_FROM,
	isSecretField,
	isTextRole,
	judgeTyped,
	linesOf,
	looksLikeHint,
	sameWindow,
	showsText,
	typedNothing,
} from './text-field.js'
import {
	type ParsedUiTree,
	type UiEvidence,
	type UiNode,
	type UiRefFacts,
	locate,
	toUiTree,
} from './ui-tree.js'
import { assertDriverVersion } from './version.js'

/**
 * The Windows desktop through cua-driver (github.com/trycua/cua, MIT): one
 * `cua-driver.exe mcp` process for the adapter's lifetime, spoken to as an
 * MCP server over its standard streams.
 *
 * Display input uses `desktop` scope. A capture explicitly addressed to a
 * window enables `window` scope, whose pixels are relative to that PNG and
 * whose actions carry the captured PID and HWND.
 *
 * What the adapter adds on top:
 * - the animated agent cursor is switched off for its session: with it, a
 *   click took 0.9–3.8 s (the cursor glides to the target) instead of about
 *   0.12 s, and a full-screen overlay window joined the window list;
 * - a single printable key is typed as text (see `./keys.ts`);
 * - a pointer action whose only failure is cua-driver's after-the-fact
 *   foreground check is reported as done (see {@link isDeliveredPointerAction});
 * - the window list drops cua-driver's own overlay, the shell's desktop and
 *   1-pixel windows, and orders it front to back;
 * - a window's UI Automation tree (`get_window_state`) becomes a `UiSnapshot`
 *   with adapter-owned refs; `uiAct` translates them to driver element tokens:
 *   UIA Invoke for a button, ValuePattern for a field, falling back
 *   to typing into a field that is empty and has no settable value (classic
 *   Notepad's editor is one).
 */

export interface CuaDriverAdapterOptions {
	/** `cua-driver.exe`, as this process starts it (a Linux path under WSL). */
	readonly executable: string
	/** The environment for it; see `cuaDriverEnvironment` in `../win32.ts`. */
	readonly env: NodeJS.ProcessEnv
	readonly cwd?: string
	/** For the backend label; the pinned version when it is the pinned build. */
	readonly version?: string
	/** The oldest driver version to drive. Default {@link CUA_DRIVER_MIN_VERSION}. */
	readonly minimumVersion?: string
	/**
	 * Where a window action that cannot be delivered in the background is
	 * retried in the foreground: through the idle gate, the screen lease and a
	 * restore. Absent, such an action is reported as not delivered.
	 */
	readonly foreground?: ForegroundLadder
	/**
	 * The agent cursor and window border shown while a window is operated.
	 * Absent, nothing is drawn.
	 */
	readonly presence?: Presence
	/**
	 * A resident accessibility host. While it is up, the window list is served
	 * from it (a fraction of a millisecond, with no driver call), and a window
	 * input is followed by waiting for the window to stop changing instead of
	 * a fixed pause. Absent, or on any failure of it, the driver answers as it
	 * always did.
	 */
	readonly a11y?: AccessibilityBackend
	/**
	 * Starts what captures and clicks the displays the driver does not show: it pictures the
	 * primary one only. Absent, the adapter offers that one display.
	 */
	readonly otherDisplays?: () => Promise<Adapter>
	/** For tests: the clock the freshness of a read is judged by. */
	readonly now?: () => number
	/** For tests: how the adapter waits for a window to show an input's effect. */
	readonly settle?: (ms: number) => Promise<void>
	/** For tests. */
	readonly spawnProcess?: McpStdioClientOptions['spawnProcess']
	readonly requestTimeoutMs?: number
	readonly startTimeoutMs?: number
}

const CAPTURE_TIMEOUT_MS = 30_000
const LIST_TIMEOUT_MS = 20_000
/** How old a list of displays may be before it is read again behind the call that asks for it. */
const DISPLAY_LIST_AGE_MS = 30_000
/** A browser window's tree takes 2–3 s; a huge one is cut by `UI_MAX_ELEMENTS` first. */
const UI_TREE_TIMEOUT_MS = 30_000
/** The most nodes one read walks. The model is shown an outline of a large one, never all of it. */
const UI_MAX_ELEMENTS = 5_000
/**
 * The driver cuts a walk at its cap without saying so (the answer carries no
 * flag), so a walk this close to the cap is treated as cut.
 */
const UI_WALK_CUT_AT = Math.floor(UI_MAX_ELEMENTS * 0.95)
/** A window with more shown controls than this is returned as an outline. */
const OUTLINE_THRESHOLD = 400
/** The most controls an outline shows; the rest are counted, not listed. */
const OUTLINE_BUDGET = 300
/** The most children of one element an outline lists; a long list is opened as a region. */
const OUTLINE_PER_PARENT = 20
/** The children of a region opened by itself that one page lists. */
const OUTLINE_PAGE = 60
/** Controls that offer a choice among options, which the keyboard can make when the driver cannot. */
const CHOICE_ROLES = /^(ComboBox|List|ListBox)$/i
/** Waits (ms) before each read that looks for an input's effect: at once, then a little later. */
const OBSERVE_WAITS_MS = [0, 80, 200, 450] as const
/** expand and collapse: a first read after the click, and a second one this much later that must agree. */
const EXPAND_WAITS_MS = [150, 450] as const

/** Pauses (ms) before each re-read of a box after a paste key, while the text has not shown yet. */
const PASTE_READ_WAITS_MS = [100, 250, 500, 1000] as const

/** Why a typed fill is reported unverified where the driver does not say which control holds the focus. */
const UNREAD_FOCUS =
	'The driver does not report which control holds the focus, so it could not be confirmed that the box does.'
/** Said of a toggle the control does not show: a repeat could turn it back. */
const LATE_TOGGLE =
	'It may show the change late, and a second toggle would undo it: look before pressing again.'
/** Whether a switch already stands as a toggle's value says it should. */
function standsAsWanted(stands: string | undefined, value: string | undefined): boolean {
	const wanted = value?.trim().toLowerCase()
	if (stands === 'on') return wanted === 'on' || wanted === 'checked'
	return stands === 'off' && (wanted === 'off' || wanted === 'unchecked')
}

/** Pauses (ms) before each read of a toggled control's own state: at once, then after a settle. */
const TOGGLE_WAITS_MS = [0, 150, 450, 600] as const
/**
 * How old (ms) the window list read just before an input may be and still
 * stand for the check that the window has not moved. A list takes over a
 * second on a real desktop, so reading it again for the same input only
 * moves the check by that much later, not closer to the send.
 */
const WINDOW_LIST_FRESH_MS = 1_000
/** After the accessibility host failed once, the driver answers alone for this long (ms), doubled for each further failure. */
const A11Y_BACKOFF_MS = 30_000
/** The accessibility host is given up on for the session after this many failures. */
const A11Y_MAX_FAILURES = 3
/** Controls the helper reads of a window to find the one the driver named. */
const HELPER_JOIN_NODES = 1_500
/** The helper's refusals that come before anything is sent: the driver may then do the press itself. */
const HELPER_REFUSED_BEFORE_SENDING: ReadonlySet<string> = new Set([
	'background_unavailable',
	'not_found',
	'stale_snapshot',
	'ambiguous',
	'bad_request',
	'chromium_not_activated',
	// The request never left: the helper is off.
	'unavailable',
])

/** The window list as the driver gave it, and when it was read. */
interface WindowListing {
	readonly windows: readonly WindowInfo[]
	readonly at: number
}

/** How one window input was routed, filled in as it runs. */
interface InputRoute {
	/** The input used the screen (through the foreground ladder). */
	onScreen?: boolean
	/** A person used the keyboard or mouse during the burst: what the window shows proves nothing. */
	interfered?: boolean
}
/** How many times a burst that a person's input stopped before anything was sent waits for the next pause and goes again. */
const PAUSE_RETRIES = 3
const BROWSER_APP = /chrome|msedge|edge|brave|vivaldi|opera|firefox|chromium/i
/**
 * A ref read longer ago than this is checked against a new read before it
 * is acted on. Within it, the driver's own handle check (it refuses a handle
 * a newer read of the window replaced) guards the write.
 */
/** Driver tools that only read; every other tool may change the desktop. */
const READ_ONLY_TOOL = /^(get_|list_|start_session|set_agent_cursor|check_|describe)/

/** Whether a driver tool call can change the desktop (so a lost one is an unknown outcome). */
export function changesDesktop(tool: string): boolean {
	return !READ_ONLY_TOOL.test(tool)
}

const IDENTITY_FRESH_MS = 3_000
/** The most controls an AMBIGUOUS_TARGET answer lists, each with a ref to use next. */
const MAX_CANDIDATES = 4
/** Refs the adapter keeps; the model is shown far fewer. */
const MAX_REFS = 4_000
/** The most refs one read creates; a quarter of the budget, so one read cannot evict the rest. */
const NEW_REFS_PER_READ = 1_000
/** The driver's click count, sent only above 1 so a single click is the call it always was. */
function clickCount(action: { readonly count?: 1 | 2 | 3 }): { count?: number } {
	return action.count !== undefined && action.count > 1 ? { count: action.count } : {}
}

/** cua-driver refuses more than 50 ticks in one scroll call. */
const MAX_SCROLL_TICKS = 50
/** A drag glides through intermediate moves; many targets ignore one that teleports. */
const DRAG = { durationMs: 250, steps: 12 } as const

/**
 * Switches the driver's own animated cursor off for the session (Namzu draws
 * its own, and two cursors are never shown). The driver keeps an empty,
 * fully transparent, click-through overlay window either way; with the cursor off it draws nothing into it. Returns whether
 * the driver confirmed it: a build without the tool still works, only slower,
 * and then Namzu shows no cursor of its own (see `tryPresence`).
 */
async function disableAgentCursor(call: McpToolCaller): Promise<boolean> {
	try {
		const result = await call('set_agent_cursor_enabled', { enabled: false })
		return result.structuredContent?.enabled === false
	} catch {
		return false
	}
}

interface UiRefEntry extends UiRefFacts {
	readonly token: string
	readonly pid: number
	readonly hwnd: number
	readonly generation: number
	readonly processStarts: number
	/** The adapter's number for the read of the window this handle came from. */
	readonly readSeq: number
	readonly readAt: number
	/** A container the model can open with a root snapshot; it has no driver handle. */
	readonly region: boolean
	/** Where the control was when it was read, in virtual-desktop pixels; shows where the agent cursor goes. */
	readonly bounds?: {
		readonly x: number
		readonly y: number
		readonly width: number
		readonly height: number
	}
}

interface WindowCaptureFrame {
	readonly id: string
	readonly window: WindowInfo
	readonly width: number
	readonly height: number
	readonly processStarts: number
	readonly generation: number
}

const pathKey = (path: readonly number[]): string => path.join('.')

/** Evidence as words, for a message: `Button "Save"`. App text, so cut and without quotes or line breaks. */
function describeEvidence(evidence: UiEvidence): string {
	const name = evidence.name.replace(/["\r\n]+/g, ' ').trim()
	const role = /^[A-Za-z][\w-]{0,39}$/.test(evidence.role) ? evidence.role : 'Element'
	return name ? `${role} "${name.length > 60 ? `${name.slice(0, 59)}…` : name}"` : role
}

/** How many controls fit a ref; one means it was one of several identical controls and the window has changed since. */
function fitText(count: number, reason: 'tie' | 'changed' = 'tie'): string {
	if (reason === 'changed')
		return 'the window changed (identical controls came or went) and which of them it was cannot be told for'
	return count > 1 ? `${count} controls fit` : 'several identical controls fit'
}

/** The container a candidate sits in, as the model reads it: `in "Side bar"`. */
function placeText(node: UiNode): string {
	const near = node.ancestors[0]?.split('\u0000')[1]
	return near ? ` in "${near.replace(/["\r\n]+/g, ' ').slice(0, 40)}"` : ''
}

function refFailure(code: UiActFailureCode, detail: string): UiActResult {
	return {
		ok: false,
		delivery: 'not_delivered',
		retrySafety: 'safe',
		code,
		detail,
	}
}

function factsOfNode(node: UiNode): UiRefFacts {
	return {
		role: node.role,
		name: node.name,
		...(node.automationId !== undefined ? { automationId: node.automationId } : {}),
		selected: false,
		actions: [],
		path: node.path,
	}
}

/** Whether the model would be shown this element: a nameless control nobody can act on is passed through. */
function isSilent(element: UiElement): boolean {
	return element.ref === '' && element.name.trim().length === 0 && element.value === undefined
}

function visibleCount(element: UiElement): number {
	let count = isSilent(element) ? 0 : 1
	for (const child of element.children ?? []) count += visibleCount(child)
	return count
}

/**
 * The top of a big tree: breadth first, shallow levels before deep ones, so
 * the whole window's layout is shown before any one region's detail. What is
 * left out is counted on the element that holds it, and that element is a
 * region the model can open.
 */
function outlineOf(
	root: UiElement,
	basePath: readonly number[],
	budget: number,
	page?: { readonly offset: number },
): { root: UiElement; regions: Set<string>; next: number | undefined } {
	const keep = new Set<UiElement>([root])
	const queue: UiElement[] = [root]
	let used = isSilent(root) ? 0 : 1
	let next: number | undefined
	while (queue.length > 0) {
		const element = queue.shift() as UiElement
		const isRoot = element === root
		// A region opened by itself lists a page of its own children; the page
		// after it is asked for with the offset it reports.
		const children = element.children ?? []
		const first = isRoot && page ? Math.min(page.offset, children.length) : 0
		const cap = isRoot && page ? OUTLINE_PAGE : OUTLINE_PER_PARENT
		let listed = 0
		let cut = false
		for (let index = first; index < children.length; index++) {
			const child = children[index] as UiElement
			const cost = isSilent(child) ? 0 : 1
			// One long list must not use the budget its siblings' regions need.
			// Once the list is cut, nothing after the cut is listed, nameless or
			// not: the next page begins at the cut and would repeat it.
			if (cut || used + cost > budget || listed + cost > cap || keep.size > budget * 4) {
				cut = true
				if (isRoot && page && next === undefined) next = index
				continue
			}
			used += cost
			listed += cost
			keep.add(child)
			queue.push(child)
		}
	}
	// The control in focus is listed wherever it is: what may be typed is judged by it.
	const keepFocused = (element: UiElement): boolean => {
		let held = element.states?.includes('focused') === true
		for (const child of element.children ?? []) if (keepFocused(child)) held = true
		if (held) keep.add(element)
		return held
	}
	keepFocused(root)
	const regions = new Set<string>()
	const build = (element: UiElement, path: readonly number[]): UiElement => {
		const children = element.children ?? []
		const kept: UiElement[] = []
		children.forEach((child, index) => {
			if (!keep.has(child)) return
			const built = build(child, [...path, index])
			ORIGINAL_INDEX.set(built, index)
			kept.push(built)
		})
		const hidden = children.length - kept.length
		if (hidden > 0) regions.add(pathKey(path))
		const { children: _children, ...rest } = element
		return Object.freeze({
			...rest,
			...(kept.length > 0 ? { children: Object.freeze(kept) } : {}),
			...(hidden > 0 ? { hiddenChildren: hidden } : {}),
		}) as UiElement
	}
	return { root: build(root, basePath), regions, next }
}

/**
 * The controls whose role is one of `roles`, with every element above them.
 * Kept children carry their index in the full tree, as an outline's do, so
 * refs bind to the right places.
 */
function pruneByRole(root: UiElement, roles: ReadonlySet<string>): UiElement {
	const walk = (element: UiElement): UiElement | undefined => {
		const kept: UiElement[] = []
		;(element.children ?? []).forEach((child, index) => {
			const built = walk(child)
			if (!built) return
			ORIGINAL_INDEX.set(built, index)
			kept.push(built)
		})
		const matches = roles.has(element.role.toLowerCase())
		if (!matches && kept.length === 0) return undefined
		const { children: _children, ...rest } = element
		return Object.freeze({
			...rest,
			...(kept.length > 0 ? { children: Object.freeze(kept) } : {}),
		}) as UiElement
	}
	const { children: _children, ...bare } = root
	return walk(root) ?? (Object.freeze(bare) as UiElement)
}

/** The paths of the elements a view contains. */
function collectShown(element: UiElement, path: readonly number[], into: Set<string>): void {
	into.add(pathKey(path))
	const children = element.children ?? []
	// A pruned view lists the kept children in order, but their indexes in the
	// full tree are not 0..n; the view carries them by identity (see withRefs).
	children.forEach((child, index) => {
		collectShown(child, [...path, pathIndex(element, child, index)], into)
	})
}

const ORIGINAL_INDEX = new WeakMap<UiElement, number>()
function pathIndex(_parent: UiElement, child: UiElement, fallback: number): number {
	return ORIGINAL_INDEX.get(child) ?? fallback
}

interface WindowTreeRead {
	state: Record<string, unknown>
	tree: ParsedUiTree
	processStarts: number
	generation: number
}

interface VerifiedTreeRead {
	sequence: number
	read: WindowTreeRead
}

/** The elements of a view with the adapter's refs in place of driver handles. */
function withRefs(
	element: UiElement,
	path: readonly number[],
	refAt: (path: readonly number[]) => string,
): UiElement {
	const children = (element.children ?? []).map((child, index) =>
		withRefs(child, [...path, pathIndex(element, child, index)], refAt),
	)
	const { children: _children, ...rest } = element
	return Object.freeze({
		...rest,
		ref: refAt(path),
		...(children.length > 0 ? { children: Object.freeze(children) } : {}),
	}) as UiElement
}

/** What the driver path offers; `otherDisplays` where something else serves the other displays. */
export function cuaDriverCapabilities(otherDisplays: boolean): ComputerUseCapabilities {
	return Object.freeze({
		displayServer: 'win32',
		screenshot: true,
		mouse: true,
		keyboard: true,
		cursorPosition: true,
		// cua-driver has clipboard tools; this adapter offers no clipboard action.
		clipboard: false,
		supportedActions: Object.freeze([
			'screenshot' as const,
			'cursor_position' as const,
			'mouse_move' as const,
			'mouse_click' as const,
			'mouse_drag' as const,
			'scroll' as const,
			'type_text' as const,
			'key' as const,
		]),
		mouseClickButtons: Object.freeze(['left' as const, 'right' as const, 'middle' as const]),
		mouseDragButtons: Object.freeze(['left' as const, 'right' as const, 'middle' as const]),
		// The driver's click takes a count of 1 to 3.
		maxClickCount: 3,
		...(otherDisplays ? { displays: true } : {}),
		windows: true,
		windowCapture: true,
		windowScroll: true,
		// No display-relative region capture in cua-driver (its zoom is
		// per-window and pads the region); the tool crops a full capture.
		regionCapture: false,
		uiTree: true,
	})
}

export class CuaDriverAdapter implements Adapter {
	readonly cancelsInFlight = true
	readonly capabilities: ComputerUseCapabilities
	get backend(): string {
		const version = this.options.version ?? this.client.serverVersion
		return version ? `cua-driver ${version}` : 'cua-driver'
	}
	private readonly client: McpStdioClient
	/** Window id → owning pid, from the latest list; `bring_to_front` needs both. */
	private readonly windowPids = new Map<string, number>()
	/** Window id → application name, for naming the program a foreground burst is for. */
	private readonly windowApps = new Map<string, string>()
	private readonly foreground: ForegroundLadder | undefined
	private readonly presence: Presence | undefined
	private readonly a11y: AccessibilityBackend | undefined
	private a11yFailures = 0
	private a11yRetryAt = 0
	/** Whether the latest window list came from the accessibility host (its bounds are then its own, not the driver's). */
	private listedByHost = false
	/** Per window: the change marker taken before the first input since its last capture. */
	private readonly settleMarks = new Map<number, A11ySeq>()
	/** False once the driver would not switch its own cursor off: Namzu's is then not shown, so there is never a second one. */
	private driverCursorOff: boolean | undefined
	/** cua-driver's screenshot resize registry is per PID, so only this capture may drive input. */
	private windowFrame: WindowCaptureFrame | undefined
	/** The process count at the last idle release, for a screenshot taken from that process. */
	private releasedStarts: number | undefined
	/** Capture and scoped input must not race over cua-driver's per-PID resize ratio. */
	private windowOperation: Promise<void> = Promise.resolve()
	/** The size of the display the latest desktop capture showed: the only screen the model has seen. */
	private shownDisplay: { readonly width: number; readonly height: number } | undefined
	/** What this adapter's own captures call the primary display. */
	private primaryId = 'primary'
	private other: Promise<Adapter> | undefined
	/** Refs the model holds, by the adapter's ref. A handle is usable only in its window's latest read; otherwise the ref is found again. */
	private uiRefs = new Map<string, UiRefEntry>()
	/** Per window: the latest read of its tree, which is the only one its driver handles belong to. */
	private readonly windowReads = new Map<number, { seq: number; at: number }>()
	private readonly uiRefNamespace = randomUUID()
	private nextRead = 0
	private inputGeneration = 0
	private activeInputs = 0
	private verifiedTree: (VerifiedTreeRead & { target: { hwnd: number; pid: number } }) | undefined
	private nextRef = 0
	private readonly now: () => number
	private readonly settle: (ms: number) => Promise<void>
	/** A successful revival invalidates refusals from the previous lifecycle episode. */
	private sessionGeneration = 0
	/** Share one revival among calls refused by the same expired implicit session. */
	private sessionRevival: Promise<void> | undefined

	constructor(private readonly options: CuaDriverAdapterOptions) {
		this.foreground = options.foreground
		this.presence = options.presence
		this.a11y = options.a11y
		// Compiling the helper takes a moment; start it now so the first window list can already use it.
		options.a11y?.warm()
		this.now = options.now ?? Date.now
		this.settle = options.settle ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
		this.client = new McpStdioClient({
			command: options.executable,
			args: ['mcp'],
			env: options.env,
			cwd: options.cwd,
			clientName: 'namzu-computer-use',
			requestTimeoutMs: options.requestTimeoutMs ?? 15_000,
			startTimeoutMs: options.startTimeoutMs ?? 30_000,
			spawnProcess: options.spawnProcess,
			afterStart: async (call) => {
				assertDriverVersion(this.client.serverVersion, options.minimumVersion)
				this.driverCursorOff = await disableAgentCursor(call)
			},
		})
		this.capabilities = cuaDriverCapabilities(options.otherDisplays !== undefined)
	}

	/** How many driver processes this adapter has started (a restart after a crash counts). */
	get processStarts(): number {
		return this.client.starts
	}

	async getDisplayGeometry(): Promise<DisplayGeometry> {
		const size = structured(await this.callTool('get_screen_size'), 'get_screen_size')
		return {
			width: requireNumber(size, 'width', 'get_screen_size'),
			height: requireNumber(size, 'height', 'get_screen_size'),
			scaleFactor: optionalNumber(size, 'scale_factor') ?? 1,
		}
	}

	private otherDisplays(): Promise<Adapter> {
		const start = this.options.otherDisplays
		if (!start) throw new Error('computer-use: this backend shows the primary display only')
		this.other ??= start().catch((error: unknown) => {
			this.other = undefined
			throw error
		})
		return this.other
	}

	/**
	 * Every window on screen, for leaving applications out of a picture: the untitled and floating
	 * ones that {@link listWindows} does not offer. The accessibility host has them all; without it
	 * the driver's own records answer.
	 */
	async listScreenAreas(): Promise<readonly ScreenArea[]> {
		if (this.a11y) {
			try {
				return screenAreasOf(
					await this.a11y.listWindows({ includeOwned: true, surfaces: true }, currentCallSignal()),
				)
			} catch {
				// The driver answers below.
			}
		}
		const listed = structured(
			await this.callTool('list_windows', {}, LIST_TIMEOUT_MS),
			'list_windows',
		).windows
		return screenAreasOf(driverWindows(listed))
	}

	/** The displays as last read, and when. */
	private displayList: { readonly at: number; readonly list: readonly DisplayInfo[] } | undefined
	private displayRead: Promise<readonly DisplayInfo[]> | undefined

	/**
	 * The driver knows the primary display only, so the list comes from what shows the others, which
	 * takes a moment to start. A list already read is answered at once and read again behind the call.
	 */
	async listDisplays(): Promise<readonly DisplayInfo[]> {
		const kept = this.displayList
		if (!kept) return this.readDisplays()
		if (this.now() - kept.at >= DISPLAY_LIST_AGE_MS) void this.readDisplays().catch(() => undefined)
		return kept.list
	}

	private readDisplays(): Promise<readonly DisplayInfo[]> {
		this.displayRead ??= (async () => {
			const listed = (await (await this.otherDisplays()).listDisplays?.()) ?? []
			const list = listed.map((display) =>
				display.primary ? { ...display, id: this.primaryId } : display,
			)
			this.displayList = { at: this.now(), list }
			return list
		})().finally(() => {
			this.displayRead = undefined
		})
		return this.displayRead
	}

	async execute(action: ComputerUseAction): Promise<ComputerUseResult> {
		// Only the primary display is the driver's.
		const display = 'display' in action ? action.display : undefined
		if (display !== undefined && display !== this.primaryId && this.options.otherDisplays)
			return (await this.otherDisplays()).execute(action)
		if (action.type === 'cursor_position') return this.executeDisplay(action)
		return this.withInput(() => this.executeDisplay(action))
	}

	private async executeDisplay(action: ComputerUseAction): Promise<ComputerUseResult> {
		switch (action.type) {
			case 'screenshot':
				return { type: 'screenshot', result: await this.capture() }
			case 'cursor_position': {
				const point = structured(await this.callTool('get_cursor_position'), 'get_cursor_position')
				return {
					type: 'cursor_position',
					point: {
						x: requireNumber(point, 'x', 'get_cursor_position'),
						y: requireNumber(point, 'y', 'get_cursor_position'),
					},
				}
			}
			case 'mouse_move': {
				const off = this.offShownDisplay([action.to])
				if (off) return okResult(off)
				await this.callTool('move_cursor', {
					scope: 'desktop',
					x: action.to.x,
					y: action.to.y,
				})
				return { type: 'ok' }
			}
			case 'mouse_click':
				return this.pointer('click', {
					scope: 'desktop',
					x: action.at.x,
					y: action.at.y,
					button: action.button,
					...clickCount(action),
				})
			case 'mouse_drag':
				return this.pointer('drag', {
					scope: 'desktop',
					from_x: action.from.x,
					from_y: action.from.y,
					to_x: action.to.x,
					to_y: action.to.y,
					button: action.button,
					duration_ms: DRAG.durationMs,
					steps: DRAG.steps,
				})
			case 'scroll': {
				let remaining = Math.max(1, Math.trunc(action.amount))
				let last: ComputerUseResult = { type: 'ok' }
				while (remaining > 0) {
					const ticks = Math.min(remaining, MAX_SCROLL_TICKS)
					last = await this.pointer('scroll', {
						scope: 'desktop',
						x: action.at.x,
						y: action.at.y,
						direction: action.direction,
						amount: ticks,
					})
					remaining -= ticks
				}
				return last
			}
			case 'type_text':
				if (action.text.length === 0) return { type: 'ok' }
				return this.keyboard('type_text', {
					scope: 'desktop',
					text: action.text,
				})
			case 'key': {
				const plan = translateKeyForCuaDriver(action.keys)
				if (plan.tool === 'type_text')
					return this.keyboard('type_text', {
						scope: 'desktop',
						text: plan.text,
					})
				if (plan.tool === 'press_key')
					return this.keyboard('press_key', {
						scope: 'desktop',
						key: plan.key,
					})
				return this.keyboard('hotkey', {
					scope: 'desktop',
					keys: [...plan.keys],
				})
			}
		}
	}

	async listWindows(): Promise<readonly WindowInfo[]> {
		return timeStage('list_windows', () => this.readWindows())
	}

	private async readWindows(): Promise<readonly WindowInfo[]> {
		// The model is about to work in a window: have the overlay ready for its first action.
		this.tryPresence((presence) => presence.warm())
		const fromHost = await this.windowsFromHost()
		this.listedByHost = fromHost !== undefined
		const windows =
			fromHost ??
			toWindowInfos(
				structured(await this.callTool('list_windows', {}, LIST_TIMEOUT_MS), 'list_windows')
					.windows,
			)
		this.windowPids.clear()
		this.windowApps.clear()
		for (const window of windows) {
			this.windowPids.set(window.id, window.pid)
			this.windowApps.set(window.id, window.app)
		}
		return windows
	}

	/**
	 * The window list from the accessibility host, or undefined when it is not
	 * up yet (it is started now and used from the next call), was given up
	 * on, or failed this time. A failure is never retried within the call:
	 * the driver answers it, and the host is left alone for a while.
	 */
	private async windowsFromHost(): Promise<WindowInfo[] | undefined> {
		const a11y = this.a11y
		if (!a11y || this.a11yFailures >= A11Y_MAX_FAILURES) return undefined
		if (!a11y.isReady) {
			a11y.warm()
			return undefined
		}
		if (this.now() < this.a11yRetryAt) return undefined
		try {
			const windows = windowInfosFromHost(
				await a11y.listWindows({ includeOwned: true }, currentCallSignal()),
			)
			this.a11yFailures = 0
			return windows
		} catch {
			this.a11yFailures++
			this.a11yRetryAt = this.now() + A11Y_BACKOFF_MS * 2 ** (this.a11yFailures - 1)
			return undefined
		}
	}

	/**
	 * Called by the tool instead of its fixed pause after a batch: waits for
	 * the window the batch acted in to stop changing, as the window reports it.
	 * Undefined when there is nothing to wait on (the host is not up, the
	 * batch did not act in a window through this adapter, the host failed):
	 * the tool then pauses as it always did.
	 */
	async settleAfterInput(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined> {
		const a11y = this.a11y
		if (!a11y || !a11y.isReady || request.windowId === undefined) return undefined
		const hwnd = parseWindowId(request.windowId)
		const since = hwnd === undefined ? undefined : this.settleMarks.get(hwnd)
		if (hwnd === undefined || since === undefined) return undefined
		this.settleMarks.delete(hwnd)
		try {
			return await waitForRest(a11y, { ...request, windowId: windowIdOf(hwnd), since }, signal)
		} catch {
			return undefined
		}
	}

	/** Takes (and, for a window not watched yet, starts) the change marker an input's settle counts from. Never fails the input. */
	private async markForSettle(hwnd: number): Promise<void> {
		const a11y = this.a11y
		if (!a11y?.isReady || this.settleMarks.has(hwnd)) return
		try {
			this.settleMarks.set(hwnd, await a11y.seq(windowIdOf(hwnd)))
		} catch {
			this.settleMarks.delete(hwnd)
		}
	}

	async focusWindow(id: string): Promise<FocusWindowResult> {
		return this.withInput(() => this.focusWindowInternal(id))
	}

	private async focusWindowInternal(id: string): Promise<FocusWindowResult> {
		const hwnd = parseWindowId(id)
		if (hwnd === undefined)
			throw new Error(`computer-use: "${id}" is not a window id from list_windows.`)
		let pid = this.windowPids.get(windowIdOf(hwnd))
		if (pid === undefined) {
			await this.listWindows()
			pid = this.windowPids.get(windowIdOf(hwnd))
		}
		if (pid === undefined) {
			throw new Error(`computer-use: no window ${id} is open now. List the windows again.`)
		}
		// cua-driver restores a minimized window, uses the AttachThreadInput
		// route past Windows' foreground lock, and reads the foreground back.
		const result = structured(
			await this.callTool('bring_to_front', { pid, window_id: hwnd }),
			'bring_to_front',
		)
		const now = parseWindowId(result.now_fg_hwnd)
		const focusedId = now === undefined ? null : windowIdOf(now)
		return { ok: focusedId === windowIdOf(hwnd), focusedId }
	}

	async captureWindow(id: string): Promise<WindowScreenshotResult> {
		return this.serializeWindowOperation(() => this.withInput(() => this.captureWindowInternal(id)))
	}

	/**
	 * Read the window again with a screenshot, so the driver can place pixels of `frame` on it.
	 * True when that read has the size of the screenshot the model is looking at.
	 */
	private async restoreDriverFrame(frame: WindowCaptureFrame): Promise<boolean> {
		const hwnd = parseWindowId(frame.window.id)
		if (hwnd === undefined) return false
		try {
			const result = await this.callTool('get_window_state', {
				pid: frame.window.pid,
				window_id: hwnd,
				include_accessibility_tree: false,
				include_screenshot: true,
			})
			const facts = structured(result, 'get_window_state')
			return facts.screenshot_width === frame.width && facts.screenshot_height === frame.height
		} catch {
			return false
		}
	}

	private async captureWindowInternal(id: string): Promise<WindowScreenshotResult> {
		const target = await this.resolveWindow(id)
		// A failed or overlapping capture invalidates the old resize ratio even
		// if the driver returned no image. Never let it address a later action.
		this.windowFrame = undefined
		// What an earlier input changed was seen by the screenshot being taken now; and the window
		// starts being watched while it is captured, so the first input after it loses no event.
		this.settleMarks.delete(target.hwnd)
		const armed = this.a11y?.isReady
			? this.a11y.seq(windowIdOf(target.hwnd)).catch(() => undefined)
			: undefined
		// The window where the host says it is before the capture: the host's rectangle is its own,
		// so "did not move during the capture" is judged against it, not against the driver's.
		const hostBefore = this.listedByHost
			? (await this.windowsFromHost())?.find((window) => window.id === windowIdOf(target.hwnd))
			: undefined
		let captureStarts = 0
		let captureGeneration = this.sessionGeneration
		const result = await this.callTool(
			'get_window_state',
			{
				pid: target.pid,
				window_id: target.hwnd,
				include_accessibility_tree: false,
				include_screenshot: true,
			},
			CAPTURE_TIMEOUT_MS,
			undefined,
			(starts) => {
				captureStarts = starts
				captureGeneration = this.sessionGeneration
			},
		)
		const facts = structured(result, 'get_window_state')
		if (facts.pid !== target.pid || parseWindowId(facts.window_id) !== target.hwnd)
			throw new Error(
				'cua-driver: the window capture identity did not match the requested PID and HWND.',
			)
		const image = result.content.find(
			(part): part is { type: 'image'; data: string; mimeType: string } =>
				part.type === 'image' && typeof (part as { data?: unknown }).data === 'string',
		)
		if (!image || image.mimeType !== 'image/png')
			throw new Error(
				`cua-driver: window ${id} returned no PNG${typeof facts.screenshot_error === 'string' ? `: ${facts.screenshot_error}` : ''}.`,
			)
		const data = Buffer.from(image.data, 'base64')
		const { width, height } = decodePngDims(data)
		if (
			width < 1 ||
			height < 1 ||
			facts.screenshot_width !== width ||
			facts.screenshot_height !== height
		)
			throw new Error('cua-driver: window PNG dimensions did not match its capture metadata.')
		const bounds = windowBounds(facts.window_bounds)
		if (!bounds) throw new Error('cua-driver: window capture returned no valid window bounds.')
		const windows = await this.listWindows()
		if (
			captureStarts === 0 ||
			this.client.starts !== captureStarts ||
			this.sessionGeneration !== captureGeneration
		)
			throw new Error(
				'cua-driver: the driver session changed after the window capture; take a new screenshot.',
			)
		await armed
		const listed = windows.find((window) => window.id === windowIdOf(target.hwnd))
		if (
			!listed ||
			listed.pid !== target.pid ||
			listed.minimized ||
			!sameBounds(listed.bounds, this.listedByHost && hostBefore ? hostBefore.bounds : bounds)
		)
			throw new Error(
				`cua-driver: window ${id} moved, closed or was minimized during capture; take a new screenshot.`,
			)
		const frame: WindowCaptureFrame = {
			id: randomUUID(),
			window: listed,
			width,
			height,
			processStarts: captureStarts,
			generation: captureGeneration,
		}
		this.windowFrame = frame
		const coverage = facts.capture_coverage
		const browserChrome =
			typeof coverage === 'object' && coverage !== null && 'browser_chrome' in coverage
				? coverage.browser_chrome
				: undefined
		const captureCoverage =
			typeof browserChrome === 'object' &&
			browserChrome !== null &&
			'status' in browserChrome &&
			typeof browserChrome.status === 'string'
				? browserChrome.status
				: undefined
		return {
			data,
			mimeType: 'image/png',
			width,
			height,
			window: listed,
			captureId: frame.id,
			...(captureCoverage ? { captureCoverage } : {}),
		}
	}

	/**
	 * One window input, sent once, then a check of what the window shows. The
	 * driver cannot confirm a background input, so one it left unconfirmed is
	 * judged by reading the window before and after (see `observe.ts`). A window
	 * that shows no change does not show that nothing was taken, so no input is
	 * sent a second time (see `escalation.ts`).
	 */
	async executeWindow(
		captureId: string,
		action: WindowInputAction,
	): Promise<WindowInputResult | undefined> {
		return this.serializeWindowOperation(() =>
			this.withInput(() => this.attemptWindowInput(captureId, action)),
		)
	}

	private async withInput<T>(run: () => Promise<T>): Promise<T> {
		this.inputGeneration += 1
		this.verifiedTree = undefined
		this.activeInputs += 1
		try {
			return await run()
		} finally {
			this.activeInputs -= 1
		}
	}

	private async attemptWindowInput(
		captureId: string,
		action: WindowInputAction,
	): Promise<WindowInputResult | undefined> {
		const route: InputRoute = {}
		const inputGeneration = this.activeInputs === 1 ? this.inputGeneration : undefined
		await this.carryFrameOver(captureId)
		const frame = this.windowFrame
		const watched =
			action.type === 'type_text' || action.type === 'key' || action.type === 'mouse_click'
		const hwnd = frame && frame.id === captureId ? parseWindowId(frame.window.id) : undefined
		const target = hwnd !== undefined && frame ? { hwnd, pid: frame.window.pid } : undefined
		// A background input never lands in the middle of what the person is doing in that window.
		if (target && !watchedOnScreen(action)) {
			const held = await this.holdForPerson(windowIdOf(target.hwnd))
			if (held) return { delivery: 'not_delivered', retrySafety: 'safe', detail: held }
		}
		const typed =
			action.type === 'type_text'
				? action.text
				: action.type === 'key' && translateKeyForCuaDriver(action.keys).tool === 'type_text'
					? (translateKeyForCuaDriver(action.keys) as { text: string }).text
					: undefined
		// Text for a classic edit control goes by window message: it needs neither focus nor the screen.
		if (
			action.type === 'type_text' &&
			action.text.length > 0 &&
			frame &&
			target &&
			action.delivery_mode !== 'foreground'
		) {
			const byMessage = await this.typeByMessages(frame, action.text)
			if (byMessage) return byMessage
		}
		// A keyboard delivery that asked for the screen is judged by the edit control's own text, where there is one.
		const editBefore =
			typed !== undefined && frame && target && this.foreground
				? await this.foreground.editText({
						hwnd: frame.window.id,
						op: 'get',
						pick: 'focus',
					})
				: undefined
		let before: Observation | undefined
		let earlier: Observation | undefined
		let windows: ReadonlySet<string> | undefined
		let listing: WindowListing | undefined
		if (watched && target) {
			// A press or a key has no text to look for, so it is attributed only if the window was still before it.
			if (typed === undefined) earlier = await this.observe(target)
			before = await this.observe(target)
			// A new window of the program is an effect of a press and the sign of one for a text.
			listing = await this.windowListing()
			windows = listing ? windowIdsOfProgram(listing.windows, target.pid) : undefined
		}
		// A shortcut that stands for a command of the window's classic menu is that command, sent as the message
		// the menu item sends: no key is pressed and the screen is not used.
		const byMenu =
			action.type === 'key' && frame && target && action.delivery_mode !== 'foreground'
				? await this.shortcutByMenu(frame, action.keys)
				: undefined
		// The list just read also answers the check that the window is where it was captured, for this input.
		const sent = byMenu ?? (await this.deliverWindowInput(captureId, action, route, listing))
		let edit: EditStill | undefined
		if (
			sent?.delivery === 'delivered_unverified' &&
			// Two texts are compared only where both were read: a read that failed reads as empty.
			editBefore?.found &&
			!editBefore.reason &&
			typed !== undefined &&
			frame
		) {
			const editAfter = await timeStage('verify_reads', async () =>
				this.foreground?.editText({ hwnd: frame.window.id, op: 'get', pick: 'focus' }),
			)
			const read = editAfter?.found && !editAfter.reason && editAfter.hwnd === editBefore.hwnd
			const verdict = read ? judgeEditBetween(typed, editBefore, editAfter) : undefined
			if (verdict)
				return {
					delivery: verdict.delivery,
					retrySafety: verdict.retrySafety,
					detail: verdict.detail,
					...(verdict.observed !== undefined ? { readBack: { observed: verdict.observed } } : {}),
				}
			edit = !read
				? 'unknown'
				: editAfter.len === editBefore.len && editAfter.text === editBefore.text
					? 'unchanged'
					: 'changed'
		}
		// A reply that was lost ends the batch as it stands: no later read says the rest may go on.
		if (!sent || sent.interrupted || sent.delivery !== 'delivered_unverified' || !target || !before)
			return sent
		let verifiedTree: VerifiedTreeRead | undefined
		const seen = await this.verifyByReading(target, {
			typed,
			before,
			earlier,
			windows,
			edit,
			// A command the app was handed by message is delivered; a window that did not change shows no missing effect.
			stillness: byMenu === undefined && canBeJudgedByStillness(action),
			onRead: (read) => {
				verifiedTree = read
			},
		})
		if (!seen) return sent
		// A person at the keyboard or mouse during a burst can change the window: it proves nothing.
		if (seen.outcome && route.interfered) return sent
		// An input that stayed in the background has a route left that the model may choose once it has looked.
		const otherRoute =
			seen.outcome === 'no_effect' &&
			this.foreground !== undefined &&
			!route.onScreen &&
			(!('delivery_mode' in action) || action.delivery_mode === undefined)
				? 'If a new look shows it was not taken, delivery_mode "foreground" sends it on the screen.'
				: undefined
		const reusable =
			seen.delivery === 'delivered_verified' &&
			!route.interfered &&
			(!('delivery_mode' in action) || action.delivery_mode !== 'foreground') &&
			inputGeneration === this.inputGeneration &&
			this.activeInputs === 1
				? verifiedTree
				: undefined
		if (reusable) this.verifiedTree = { ...reusable, target }
		return {
			...(reusable
				? {
						observedTree: {
							sequence: reusable.sequence,
							windowId: windowIdOf(target.hwnd),
						},
					}
				: {}),
			delivery: seen.delivery,
			retrySafety: seen.retrySafety,
			detail: seen.outcome
				? [seen.detail, otherRoute, sent.detail].filter(Boolean).join(' ')
				: seen.detail,
			...(seen.observed !== undefined ? { readBack: { observed: seen.observed } } : {}),
		}
	}

	/**
	 * Read the window again until it shows an effect of the input, a few
	 * times with a short wait between (the effect of an input arrives after it
	 * returns), then once more to see that it held still.
	 */
	private async verifyByReading(
		target: { hwnd: number; pid: number },
		reads: {
			typed: string | undefined
			before: Observation
			earlier: Observation | undefined
			/** The program's windows before the input: a new one afterwards (a dialog) is its effect. */
			windows: ReadonlySet<string> | undefined
			/** What the text control the text went to reads now against before, where one was read. */
			edit?: EditStill | undefined
			/** Say, when no effect shows, whether the window held still (a window input) or leave it unsaid (a control's own action). */
			stillness?: boolean
			onRead?: (read: VerifiedTreeRead) => void
		},
	): Promise<ObservedVerdict | undefined> {
		const afters: Observation[] = []
		// Every read of the window list is a global walk of the desktop; the window's own tree is read at every
		// wait, the list only where a new window can be told: at the first wait, at the last, and whenever the
		// tree itself changed (a dialog that stays open is found at the last wait at the latest).
		const openedAfter = async (): Promise<ObservedVerdict | undefined> => {
			const known = reads.windows
			const opened = known
				? await timeStage('verify_reads', () => this.newWindowOf(target.pid, known))
				: undefined
			if (!opened) return undefined
			return {
				delivery: 'delivered_verified',
				retrySafety: 'unsafe',
				...(opened.title.trim() !== '' ? { observed: opened.title.trim() } : {}),
				detail: 'A new window of the same program opened after the input.',
			}
		}
		for (const [index, wait] of OBSERVE_WAITS_MS.entries()) {
			if (wait > 0) await timeStage('settle_wait', () => this.settle(wait))
			const listedNow = index === 0 || index === OBSERVE_WAITS_MS.length - 1
			if (listedNow) {
				const opened = await openedAfter()
				if (opened) return opened
			}
			let lastRead: VerifiedTreeRead | undefined
			const remember = (read: VerifiedTreeRead) => {
				lastRead = read
			}
			const after = await timeStage('verify_reads', () => this.observe(target, remember))
			if (!after) return undefined
			afters.push(after)
			if (sameObservation(reads.before, after)) continue
			if (!listedNow) {
				const opened = await openedAfter()
				if (opened) return opened
			}
			if (reads.typed === undefined) lastRead = undefined
			const later =
				reads.typed === undefined
					? await timeStage('verify_reads', () => this.observe(target, remember))
					: undefined
			const verdict = judgeObserved(reads.typed !== undefined ? { typed: reads.typed } : {}, {
				before: reads.before,
				after,
				...(later ? { later } : {}),
				...(reads.earlier ? { earlier: reads.earlier } : {}),
			})
			if (verdict) {
				if (lastRead) reads.onRead?.(lastRead)
				return verdict
			}
		}
		if (!reads.stillness) return undefined
		return judgeStillness({
			before: reads.before,
			...(reads.earlier ? { earlier: reads.earlier } : {}),
			afters,
			opened: false,
			...(reads.edit ? { edit: reads.edit } : {}),
		})
	}

	private async windowIdsOf(pid: number): Promise<ReadonlySet<string> | undefined> {
		const listing = await this.windowListing()
		return listing ? windowIdsOfProgram(listing.windows, pid) : undefined
	}

	/** The window list as it is now, with when it was read; undefined when the driver could not give it. */
	private async windowListing(): Promise<WindowListing | undefined> {
		try {
			const windows = await this.listWindows()
			return { windows, at: this.now() }
		} catch {
			return undefined
		}
	}

	private async newWindowOf(
		pid: number,
		known: ReadonlySet<string>,
	): Promise<WindowInfo | undefined> {
		try {
			return (await this.readWindows()).find((w) => w.pid === pid && !known.has(w.id))
		} catch {
			return undefined
		}
	}

	/** A fresh read of a window, as the texts it shows; undefined when the read failed. Refs the model holds are kept pointing at their controls. */
	private async observe(
		target: { hwnd: number; pid: number },
		onRead?: (read: VerifiedTreeRead) => void,
	): Promise<Observation | undefined> {
		try {
			const read = await this.readWindowTree(target, {})
			this.bindRead(target, read, { shown: new Set(), regions: new Set() })
			onRead?.({ read, sequence: this.nextRead })
			return observationOf(read.tree, {
				walkCut: read.state.truncated === true || read.tree.count >= UI_WALK_CUT_AT,
			})
		} catch {
			return undefined
		}
	}

	private async deliverWindowInput(
		captureId: string,
		action: WindowInputAction,
		route: InputRoute,
		listing?: WindowListing,
	): Promise<WindowInputResult | undefined> {
		await this.carryFrameOver(captureId)
		const frame = this.windowFrame
		if (!frame || frame.id !== captureId)
			throw new Error(
				'computer-use: this window screenshot is stale; capture the window again before acting.',
			)
		const point = (value: { x: number; y: number }): void => {
			if (
				!Number.isInteger(value.x) ||
				!Number.isInteger(value.y) ||
				value.x < 0 ||
				value.y < 0 ||
				value.x >= frame.width ||
				value.y >= frame.height
			)
				throw new Error('computer-use: window action coordinates are outside the captured PNG.')
		}
		if (action.type === 'mouse_click' || action.type === 'scroll') point(action.at)
		if (action.type === 'mouse_drag') {
			point(action.from)
			point(action.to)
		}
		const target = {
			scope: 'window',
			pid: frame.window.pid,
			window_id: parseWindowId(frame.window.id),
		} as const
		// Only the first send may use the list read before it; a send after a refusal reads the window again.
		let unused = listing
		const call = async (name: string, args: Record<string, unknown>): Promise<McpToolResult> => {
			const prior = unused
			unused = undefined
			const windows =
				prior && this.now() - prior.at <= WINDOW_LIST_FRESH_MS
					? prior.windows
					: await this.listWindows()
			const current = windows.find((window) => window.id === frame.window.id)
			if (
				!current ||
				current.pid !== frame.window.pid ||
				current.minimized ||
				!sameBounds(current.bounds, frame.window.bounds) ||
				this.windowFrame !== frame ||
				this.sessionGeneration !== frame.generation ||
				this.client.starts !== frame.processStarts
			)
				throw new Error(
					'computer-use: the captured window changed or its driver restarted; take a new window screenshot.',
				)
			this.showPresence(frame, current.bounds, name, args)
			await this.markForSettle(target.window_id as number)
			const sendOnce = () =>
				this.callTool(name, { ...target, ...args }, undefined, undefined, undefined, frame)
			try {
				return await sendOnce()
			} catch (error) {
				// The driver keeps one latest read per window, and a read of the controls (made just before
				// an input to judge it) replaces a screenshot with one that has none. It then refuses a
				// pixel input and sends nothing. The window is unchanged (checked above), so the same
				// screenshot is taken again for the driver and the input goes once more.
				if (!isNoDriverFrame(error) || !(await this.restoreDriverFrame(frame))) throw error
				return await sendOnce()
			}
		}
		// The driver's hotkey finds a shortcut only through an accelerator the window names, and refuses (sending
		// nothing) when there is none; the same combination as a key with modifiers is real input.
		const dispatch = async (
			name: string,
			args: Record<string, unknown>,
		): Promise<McpToolResult> => {
			try {
				return await call(name, args)
			} catch (error) {
				const keys = args.keys
				if (
					name === 'hotkey' &&
					Array.isArray(keys) &&
					keys.length > 1 &&
					error instanceof McpToolError &&
					/AcceleratorKey/i.test(error.message)
				) {
					const { keys: _keys, ...rest } = args
					return await call('press_key', {
						...rest,
						key: keys[keys.length - 1],
						modifiers: keys.slice(0, -1),
					})
				}
				throw error
			}
		}
		// One window input: in the background first. A refusal that foreground
		// delivery can cure (the window cannot take background input, or it is
		// covered) is retried through the ladder; an explicit foreground request
		// goes through it too. The result says which happened.
		const send = async (
			name: string,
			args: Record<string, unknown>,
			onScreenArgs: Record<string, unknown> = {},
		): Promise<WindowInputResult> => {
			const subject = {
				app: this.windowApps.get(frame.window.id) ?? frame.window.app,
				pid: frame.window.pid,
				hwnd: frame.window.id,
			}
			const inForeground = async (why: string, tries = 0): Promise<WindowInputResult> => {
				const ladder = this.foreground as ForegroundLadder
				const outcome = await ladder
					.run(this.burstRequest(subject, true), async (burst) => {
						await burst.checkpoint()
						try {
							return inputDelivery(
								await dispatch(name, { ...args, ...onScreenArgs, delivery_mode: 'foreground' }),
							)
						} catch (error) {
							if (isDeliveredPointerAction(error)) return foregroundLostDelivery()
							if (error instanceof McpToolError) return failureDelivery(error)
							throw error
						}
					})
					.catch((error: unknown) => {
						if (error instanceof BurstInterrupted) return error
						throw error
					})
				// A person's input just before the send stopped the burst with nothing sent: the next pause is waited
				// for by the ladder's own gate, and the input goes then. Bounded; after it the result says so.
				if (
					outcome instanceof BurstInterrupted &&
					outcome.reason === 'person' &&
					tries < PAUSE_RETRIES
				)
					return inForeground(why, tries + 1)
				if (outcome instanceof BurstInterrupted) {
					return verdict(
						'not_delivered',
						'safe',
						outcome.reason === 'person'
							? 'a person used the keyboard or mouse just before the input was sent, so nothing was sent. Try again in a moment.'
							: 'an administrator window came to the front just before the input was sent, so nothing was sent. Namzu cannot type into it; try again once it is gone.',
					)
				}
				if (outcome.kind === 'blocked')
					return verdict('not_delivered', 'safe', blockDetailWithRefAdvice(outcome.block))
				route.onScreen = true
				const dropped = droppedInputNote(outcome)
				if (dropped) return verdict('not_delivered', 'safe', dropped)
				const note = interferenceNote(outcome)
				const base = outcome.value
				if (note) route.interfered = true
				if (note)
					return verdict(
						base.delivery === 'not_delivered' ? 'not_delivered' : 'delivered_unverified',
						base.delivery === 'not_delivered' ? base.retrySafety : 'unsafe',
						[base.detail, note].filter(Boolean).join(' '),
					)
				return {
					...base,
					detail: [base.detail, why === '' ? undefined : foregroundNote(outcome)]
						.filter(Boolean)
						.join(' '),
				}
			}
			if (args.delivery_mode === 'foreground' && this.foreground) return inForeground('')
			try {
				return inputDelivery(await dispatch(name, args))
			} catch (error) {
				if (error instanceof McpToolError && this.foreground && foregroundCures(error))
					return inForeground('refused')
				throw error
			}
		}
		try {
			switch (action.type) {
				case 'mouse_click':
					try {
						return await send('click', {
							x: action.at.x,
							y: action.at.y,
							button: action.button,
							...clickCount(action),
						})
					} catch (error) {
						if (isDeliveredPointerAction(error)) return foregroundLostDelivery()
						throw error
					}
				case 'mouse_drag':
					return await send('drag', {
						from_x: action.from.x,
						from_y: action.from.y,
						to_x: action.to.x,
						to_y: action.to.y,
						button: action.button,
						duration_ms: DRAG.durationMs,
						steps: DRAG.steps,
					})
				case 'scroll': {
					// The driver posts the scroll to the window itself. It takes a point only in the
					// foreground (to pick a nested scrolling surface), so the point rides on that route alone.
					const onScreen = { x: action.at.x, y: action.at.y }
					let remaining = Math.max(1, Math.trunc(action.amount))
					let last: WindowInputResult | undefined
					while (remaining > 0) {
						const ticks = Math.min(remaining, MAX_SCROLL_TICKS)
						try {
							last = await send('scroll', { direction: action.direction, amount: ticks }, onScreen)
						} catch (error) {
							if (isDeliveredPointerAction(error)) return foregroundLostDelivery()
							throw error
						}
						// A part that was not delivered ends the scroll: the rest would land on a different view.
						if (last.delivery === 'not_delivered') return last
						remaining -= ticks
					}
					return last
				}
				case 'type_text': {
					if (action.text.length === 0) return undefined
					return await send('type_text', {
						text: action.text,
						...(action.delivery_mode ? { delivery_mode: action.delivery_mode } : {}),
					})
				}
				case 'key': {
					const plan = translateKeyForCuaDriver(action.keys)
					const delivery = action.delivery_mode ? { delivery_mode: action.delivery_mode } : {}
					if (plan.tool === 'type_text')
						return await send('type_text', { text: plan.text, ...delivery })
					if (plan.tool === 'press_key')
						return await send('press_key', { key: plan.key, ...delivery })
					return await send('hotkey', { keys: [...plan.keys], ...delivery })
				}
			}
		} catch (error) {
			// The driver answered with a refusal or a tool error: it says what it
			// did not do, and that is a typed result, not a crash.
			if (error instanceof McpToolError) return failureDelivery(error)
			throw error
		}
	}

	/**
	 * One window's controls. Without an id, the window in front — which,
	 * for an agent run from a terminal, is usually that terminal.
	 *
	 * A window with many controls comes back as an outline: the top levels,
	 * with each unexpanded region marked by how many children it hides and
	 * given a ref. `options.root` opens one such region; refs outside it stay
	 * valid. `options.query` keeps only the controls whose text matches.
	 */
	async uiSnapshot(requested?: string, options: UiSnapshotOptions = {}): Promise<UiSnapshot> {
		let windowId = requested
		let rootEntry: UiRefEntry | undefined
		if (options.root !== undefined) {
			rootEntry = this.uiRefs.get(options.root)
			if (!rootEntry)
				throw new Error(
					`STALE_REF: ${options.root} is not a region or control this session was shown. Take a ui_snapshot of the window and use a ref from it.`,
				)
			const own = windowIdOf(rootEntry.hwnd)
			if (windowId !== undefined && parseWindowId(windowId) !== rootEntry.hwnd)
				throw new Error(
					`${options.root} belongs to window ${own}, not ${windowId}. Pass the window it came from, or leave window_id out.`,
				)
			windowId = own
		}
		const cached = this.verifiedTree
		const sequence = options.observedTreeSequence
		const latest = cached && this.windowReads.get(cached.target.hwnd)
		if (
			sequence !== undefined &&
			(!cached ||
				cached.sequence !== sequence ||
				parseWindowId(requested ?? '') !== cached.target.hwnd ||
				options.query !== undefined ||
				this.activeInputs > 0 ||
				latest?.seq !== sequence ||
				this.now() - latest.at > IDENTITY_FRESH_MS ||
				this.windowPids.get(windowIdOf(cached.target.hwnd)) !== cached.target.pid ||
				cached.read.processStarts !== this.client.starts ||
				cached.read.generation !== this.sessionGeneration)
		)
			throw new Error('computer-use: the input observation is no longer current.')
		const reuse = sequence === undefined ? undefined : cached
		const target = reuse?.target ?? (await this.resolveWindow(windowId))
		if (rootEntry && rootEntry.pid !== target.pid)
			throw new Error(
				`STALE_REF: window ${windowIdOf(target.hwnd)} now belongs to a different program than ${options.root} was read from. Take a new ui_snapshot.`,
			)
		const query = options.query?.trim() ? options.query.trim() : undefined
		let read = reuse?.read ?? (await this.readWindowTree(target, { query }))
		const state0 = read.state
		const app0 = typeof state0.app_name === 'string' ? state0.app_name : ''
		// A browser builds its page tree when it is first asked: the first walk can
		// show only the window frame. One more walk shows the page.
		if (!query && !rootEntry && BROWSER_APP.test(app0) && read.tree.count < SPARSE_TREE) {
			if (reuse) throw new Error('computer-use: the input observation needs another tree read.')
			read = await this.readWindowTree(target, { query })
		}
		const { state, tree } = read

		let located: UiNode | undefined
		if (rootEntry) {
			const found = locate(rootEntry, tree, { actionable: !rootEntry.region })
			if (found.kind === 'ambiguous')
				throw new Error(
					`AMBIGUOUS_TARGET: ${fitText(found.count, found.reason)} ${options.root} (${describeEvidence(rootEntry)}). Take a ui_snapshot of the whole window and pick the region from it.`,
				)
			if (found.kind === 'gone')
				throw new Error(
					`STALE_REF: ${options.root} (${describeEvidence(rootEntry)}) is no longer in the window. Take a ui_snapshot of the whole window.`,
				)
			located = found.node
		}
		const viewRoot = located?.element ?? tree.root
		const basePath = located?.path ?? []
		const roles = new Set(
			(options.role ?? '')
				.split(',')
				.map((role) => role.trim().toLowerCase())
				.filter((role) => role.length > 0),
		)
		const view =
			roles.size > 0
				? {
						root: pruneByRole(viewRoot, roles),
						regions: new Set<string>(),
						next: undefined,
					}
				: !query && visibleCount(viewRoot) > OUTLINE_THRESHOLD
					? outlineOf(
							viewRoot,
							basePath,
							OUTLINE_BUDGET,
							located ? { offset: options.offset ?? 0 } : undefined,
						)
					: { root: viewRoot, regions: new Set<string>(), next: undefined }
		const shownKeys = new Set<string>()
		collectShown(view.root, basePath, shownKeys)
		const refs = this.bindRead(target, read, {
			shown: shownKeys,
			regions: view.regions,
			partial: query !== undefined,
		})
		const refAt = (path: readonly number[]): string => refs.get(pathKey(path)) ?? ''
		const root = await withSecureStates(
			withRefs(view.root, basePath, refAt),
			windowIdOf(target.hwnd),
			this.a11y,
		)
		if (reuse) {
			this.verifiedTree = undefined
			this.settleMarks.delete(target.hwnd)
		}

		const title = typeof state.window_title === 'string' ? state.window_title : undefined
		const app =
			typeof state.app_name === 'string' ? state.app_name.replace(/\.exe$/i, '') : undefined
		const selectedText =
			typeof state.selected_text === 'string' && state.selected_text.trim().length > 0
				? state.selected_text.slice(0, 2_000)
				: undefined
		return {
			windowId: windowIdOf(target.hwnd),
			...(selectedText !== undefined ? { selectedText } : {}),
			...(title !== undefined ? { title } : {}),
			...(app !== undefined ? { app } : {}),
			root,
			...(state.truncated === true || tree.count >= UI_WALK_CUT_AT ? { truncated: true } : {}),
			...(view.regions.size > 0 ? { outline: true } : {}),
			total: tree.count,
			...(rootEntry ? { region: true } : {}),
			...(view.next !== undefined ? { next: view.next } : {}),
		}
	}

	/** One `get_window_state` walk, with the process and session it was read from. */
	private async readWindowTree(
		target: { hwnd: number; pid: number },
		options: { query?: string | undefined } = {},
	): Promise<WindowTreeRead> {
		let processStarts = 0
		let generation = this.sessionGeneration
		const state = structured(
			await this.callTool(
				'get_window_state',
				{
					pid: target.pid,
					window_id: target.hwnd,
					include_screenshot: false,
					max_elements: UI_MAX_ELEMENTS,
					// Since 0.35 the structured `elements` array is left out unless
					// asked for; the tree is built from both it and the markdown.
					full_output: true,
					...(options.query ? { query: options.query } : {}),
				},
				UI_TREE_TIMEOUT_MS,
				undefined,
				(starts) => {
					processStarts = starts
					generation = this.sessionGeneration
				},
			),
			'get_window_state',
		)
		if (generation !== this.sessionGeneration || processStarts === 0)
			throw new McpToolError('get_window_state', 'stale UI snapshot; take a new one')
		if (typeof state.pid === 'number' && state.pid !== target.pid)
			throw new McpToolError('get_window_state', 'window changed owner; take a new UI snapshot')
		return { state, tree: toUiTree(state), processStarts, generation }
	}

	/**
	 * Record a read of a window: every ref the model already holds for it is
	 * pointed at the control it named in this read (found by its evidence),
	 * and the controls the model is being shown, and the regions it can open,
	 * get refs. A ref whose control is not found keeps its old, now dead,
	 * read, so using it re-resolves and reports why. Returns ref by path.
	 */
	private bindRead(
		target: { hwnd: number; pid: number },
		read: { tree: ParsedUiTree; processStarts: number; generation: number },
		scope: {
			shown: ReadonlySet<string>
			regions: ReadonlySet<string>
			/** A filtered (query) read: its places are not the window's, so it records no places. */
			partial?: boolean
		},
	): Map<string, string> {
		const seq = ++this.nextRead
		const at = this.now()
		this.windowReads.set(target.hwnd, { seq, at })
		const byPath = new Map<string, string>()
		const claimed = new Set<string>()
		const named = new Map<string, number>()
		for (const node of read.tree.nodes) {
			const key = `${node.role}\u0000${node.name.trim()}`
			named.set(key, (named.get(key) ?? 0) + 1)
		}
		const bound = (node: UiNode, entry: UiRefEntry, ref: string, alias = false): void => {
			const key = pathKey(node.path)
			// A second ref to a control another ref already named is an alias: it
			// points at the same control, and the snapshot still shows the first.
			if (!alias) {
				claimed.add(key)
				byPath.set(key, ref)
			}
			const twin =
				node.automationId === undefined &&
				node.name.trim() !== '' &&
				(named.get(`${node.role}\u0000${node.name.trim()}`) ?? 0) > 1
			this.uiRefs.set(ref, {
				...(node.facts ?? factsOfNode(node)),
				twin,
				...(scope.partial
					? {}
					: { ordinal: node.ordinal, twinCount: node.twinCount, ancestors: node.ancestors }),
				...(scope.partial
					? {}
					: {
							childCount: node.element.children?.length ?? 0,
							treeSig: read.tree.signature,
						}),
				token: node.token,
				pid: target.pid,
				hwnd: target.hwnd,
				region: entry.region,
				...(node.element.bounds ? { bounds: node.element.bounds } : {}),
				generation: read.generation,
				processStarts: read.processStarts,
				readSeq: seq,
				readAt: at,
			})
		}
		// A filtered read has other places than the window; it only adds refs.
		// A handle another program reuses is not the window the ref came from.
		if (!scope.partial) {
			for (const [ref, entry] of [...this.uiRefs]) {
				if (entry.hwnd !== target.hwnd || entry.pid !== target.pid) continue
				const found = locate(entry, read.tree, { actionable: !entry.region })
				if (found.kind !== 'found') continue
				bound(found.node, entry, ref, claimed.has(pathKey(found.node.path)))
			}
		}
		let created = 0
		for (const node of read.tree.nodes) {
			const key = pathKey(node.path)
			if (claimed.has(key)) continue
			const region = scope.regions.has(key)
			const actionable = node.token !== '' && scope.shown.has(key)
			if (!region && !actionable) continue
			// A match set larger than the ref budget would evict its own refs.
			if (created >= NEW_REFS_PER_READ) break
			created++
			const ref = `cua-ui:${this.uiRefNamespace}:${++this.nextRef}`
			const entry = { region: !actionable } as UiRefEntry
			bound(node, entry, ref)
		}
		this.trimRefs(seq)
		return byPath
	}

	/** The model holds only so many refs; the oldest reads go first. */
	private trimRefs(keepSeq: number): void {
		if (this.uiRefs.size <= MAX_REFS) return
		// The read that just answered keeps every ref it handed out.
		const oldest = [...this.uiRefs]
			.filter(([, entry]) => entry.readSeq !== keepSeq)
			.sort((a, b) => a[1].readSeq - b[1].readSeq)
		for (const [ref] of oldest.slice(0, this.uiRefs.size - MAX_REFS)) this.uiRefs.delete(ref)
	}

	/**
	 * The ref's control as it is now: the entry itself when it was read
	 * recently in the window's latest read, else found again in a fresh read
	 * by its evidence (id, then place, then role and name). Never a guess:
	 * several fits is AMBIGUOUS_TARGET, none is STALE_REF, and nothing has been
	 * sent in either case.
	 */
	private async resolveRef(
		ref: string,
		entry: UiRefEntry,
	): Promise<{ entry: UiRefEntry } | { fail: UiActResult }> {
		const latest = this.windowReads.get(entry.hwnd)
		if (
			latest &&
			entry.readSeq === latest.seq &&
			entry.generation === this.sessionGeneration &&
			this.now() - entry.readAt <= IDENTITY_FRESH_MS
		)
			return { entry }
		const target = { hwnd: entry.hwnd, pid: entry.pid }
		let read: Awaited<ReturnType<CuaDriverAdapter['readWindowTree']>>
		try {
			read = await this.readWindowTree(target, {})
		} catch (error) {
			const gone = await this.windowIsGone(entry)
			if (gone)
				return {
					fail: refFailure(
						'STALE_REF',
						`the window of ${describeEvidence(entry)} is closed. Nothing was sent. List the windows again.`,
					),
				}
			return {
				fail: {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: `the window could not be read to confirm ${describeEvidence(entry)} is still there, so nothing was sent${error instanceof Error ? ` (${trimText(error.message, 160)})` : ''}. Try again.`,
				},
			}
		}
		const found = locate(entry, read.tree, { actionable: true })
		// The candidates of a tie get refs now, so the answer can name them.
		const shown = new Set<string>()
		if (found.kind === 'ambiguous')
			for (const node of found.candidates.slice(0, MAX_CANDIDATES)) shown.add(pathKey(node.path))
		const byPath = this.bindRead(target, read, { shown, regions: new Set() })
		const next = this.uiRefs.get(ref)
		if (found.kind === 'found' && next && next.readSeq === this.windowReads.get(entry.hwnd)?.seq)
			return { entry: next }
		if (found.kind === 'ambiguous') {
			const named = found.candidates
				.slice(0, MAX_CANDIDATES)
				.map((node) => {
					const own = byPath.get(pathKey(node.path))
					return own ? `${describeEvidence(node)}${placeText(node)} = ${own}` : undefined
				})
				.filter((text): text is string => text !== undefined)
			const list = named.length > 0 ? ` They are: ${named.join('; ')}.` : ''
			const next =
				named.length > 0
					? 'Use the ref of the one you mean.'
					: 'Take a ui_snapshot and use the ref of the one you mean.'
			return {
				fail: refFailure(
					'AMBIGUOUS_TARGET',
					`${fitText(found.count, found.reason)} ${describeEvidence(entry)}, so nothing was sent.${list} ${next}`,
				),
			}
		}
		return {
			fail: refFailure(
				'STALE_REF',
				`${describeEvidence(entry)} is no longer in the window, or can no longer be acted on. Nothing was sent. Take a ui_snapshot and choose from what it shows.`,
			),
		}
	}

	/** Whether the ref's window has closed (or changed owner). Costs a window list, so only asked after a failure. */
	private async windowIsGone(entry: UiRefEntry): Promise<boolean> {
		try {
			const windows = await this.listWindows()
			const id = windowIdOf(entry.hwnd)
			const found = windows.find((window) => window.id === id)
			return !found || found.pid !== entry.pid
		} catch {
			return false
		}
	}

	/**
	 * Why a background action must not go now: the person is working in that
	 * window (or Escape stopped the run while it waited). Undefined when it may
	 * go, including where the person's input cannot be seen.
	 */
	private async holdForPerson(windowId: string): Promise<string | undefined> {
		const ladder = this.foreground
		if (!ladder) return undefined
		const outcome = await ladder.quietFor(
			{ hwnd: windowId, app: this.windowApps.get(windowId) ?? 'that window' },
			currentCallSignal(),
		)
		return outcome.kind === 'go' ? undefined : outcome.text
	}

	async uiAct(ref: string, action: UiElementAction, value?: string): Promise<UiActResult> {
		return this.withInput(() => this.actOn(ref, action, value, true))
	}

	private async actOn(
		ref: string,
		action: UiElementAction,
		value: string | undefined,
		retry: boolean,
	): Promise<UiActResult> {
		const held = this.uiRefs.get(ref)
		if (!held)
			return refFailure(
				'STALE_REF',
				`${ref} is not a control this session was shown, so nothing was sent. Take a ui_snapshot and use a ref from it.`,
			)
		if (held.region)
			return {
				ok: false,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: `${ref} is a region of the window (${describeEvidence(held)}), not a control, so nothing was sent. Read it with ui_snapshot {root: ${ref}} and act on a control inside it.`,
			}
		const resolved = await this.resolveRef(ref, held)
		if ('fail' in resolved) return resolved.fail
		const facts = resolved.entry
		// A press or a value never lands in the window the person is working in.
		const yielded = await this.holdForPerson(windowIdOf(facts.hwnd))
		if (yielded)
			return { ok: false, delivery: 'not_delivered', retrySafety: 'safe', detail: yielded }
		const { pid, token } = facts
		const uiRef = { ref, facts }
		// The window's change marker is taken before the control is acted on, so the wait that follows
		// counts what this action changed rather than the quiet before it.
		await this.markForSettle(facts.hwnd)
		this.tryPresence((presence) =>
			presence.mark({
				hwnd: facts.hwnd,
				kind: action === 'set_value' ? 'type' : 'click',
				...(facts.bounds
					? {
							at: {
								x: facts.bounds.x + facts.bounds.width / 2,
								y: facts.bounds.y + facts.bounds.height / 2,
							},
						}
					: {}),
			}),
		)
		try {
			// Toggle, expand and select go through the control's own pattern when the native helper is
			// there and names this control; the helper reads the state before and after, which the driver
			// cannot. Anything it cannot place or does not offer falls through to the driver's route.
			const byHelper = await this.actByHelper(facts, ref, action, value)
			if (byHelper) return byHelper
			switch (action) {
				case 'expand':
				case 'collapse':
					return await this.expandAndWatch(facts, uiRef, action)
				case 'invoke':
					// cua-driver's click on an element token performs the control's
					// own pattern in the background (Invoke, or a posted click at its
					// centre), with no pointer move and no change of foreground.
					return await this.clickAndWatch(facts, uiRef)
				case 'select': {
					// A row that can also be invoked is selected by its selection pattern: the driver's click on it invokes, and a file row would open.
					if (ITEM_ROLES.test(facts.role) && facts.actions.includes('invoke'))
						return await this.selectWithoutOpening(facts)
					let signal: DriverSignal | undefined
					const sent = await this.clickRef(facts, uiRef, (read) => {
						signal = read
					})
					if (!sent.ok) return sent
					return judgeSelect(facts, await this.readBack(facts), signal)
				}
				case 'toggle':
					return await this.toggleAndWatch(facts, uiRef, value)
				case 'set_value': {
					const text = value ?? ''
					let sent: UiActResult
					try {
						sent = actResult(
							await this.callTool(
								'set_value',
								{ pid, element_token: token, value: text },
								undefined,
								uiRef,
							),
						)
					} catch (error) {
						if (
							error instanceof McpToolError &&
							/does not implement ValuePattern/i.test(error.message)
						) {
							// A classic edit control takes its text by window message, never by focus or keys.
							const edited = await this.setByMessages(facts, text)
							if (edited) return edited
							// A rich or web text box has no value pattern: it is filled by typing into it.
							if (this.canFillByKeyboard(facts)) return await this.fillByKeyboard(ref, facts, text)
							// Typing instead would equal setting only while the field is
							// empty, and the driver's own report of it is not trustworthy.
							return {
								ok: false,
								delivery: 'not_delivered',
								retrySafety: 'safe',
								detail:
									'this field has no settable value, and nothing was typed. A classic edit control takes text through the keyboard: click it in a window screenshot, then type_text (add delivery_mode:"foreground" when background typing is not delivered).',
							}
						}
						throw error
					}
					if (!sent.ok) return sent
					const judged = judgeSetValue(facts, text, await this.readBack(facts))
					// A choice in a list that ignored the driver is made with the keyboard, in the foreground.
					if (judged.delivery === 'not_delivered' && CHOICE_ROLES.test(facts.role))
						return await this.chooseByKeyboard(ref, facts, text, judged)
					// A text box that took the call without changing keeps its own state: it is typed into.
					if (judged.delivery === 'not_delivered' && this.canFillByKeyboard(facts))
						return await this.fillByKeyboard(ref, facts, text, judged)
					return judged
				}
				case 'focus':
				case 'scroll_into_view':
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: `this host cannot ${action === 'focus' ? 'focus' : 'scroll to'} a control by itself; invoke it or click it instead`,
					}
			}
		} catch (error) {
			if (error instanceof McpToolError && isStaleHandle(error)) {
				// The driver refused before acting: a newer read of the window replaced
				// the handle. Read again and find the control by what it is, once.
				this.windowReads.delete(facts.hwnd)
				if (retry) return this.actOn(ref, action, value, false)
				return refFailure(
					'STALE_REF',
					`${describeEvidence(facts)} changed while it was being acted on. Nothing was sent. Take a ui_snapshot and try again.`,
				)
			}
			if (error instanceof McpToolError) return failureResult(error)
			throw error
		}
	}

	/**
	 * Choose an option by the keyboard, for a list the driver's value call did
	 * not change (a web page's select element ignores it in the background).
	 * One foreground burst focuses the control, types the option and confirms
	 * it; the control is then read back. Where that does not work either, the
	 * model is told which route to use instead.
	 */
	private async chooseByKeyboard(
		ref: string,
		stale: UiRefEntry,
		option: string,
		unchanged: UiActResult,
	): Promise<UiActResult> {
		const instead =
			'The driver and the keyboard could not change this list. If this is a web page, use the browser tool for it; otherwise choose the option in a window screenshot with the pointer.'
		if (!this.foreground) return unchanged
		const ran = await this.inForeground(ref, stale, instead, async (burst, at) => {
			await burst.checkpoint()
			await this.callTool(
				'click',
				{ pid: at.pid, element_token: at.facts.token, delivery_mode: 'foreground' },
				undefined,
				at.uiRef,
			)
			await burst.checkpoint()
			if (await this.focusLeftList(at.facts))
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail:
						"another control in the box's window holds the focus after clicking the box, so nothing was typed. Click the box in a window screenshot and use type_text.",
				}
			// set_value was accepted and can show late. Typed again into a box that takes text, the option
			// would then stand there twice, so the box is read once more first.
			// A box that can no longer be read is not typed into either.
			const since = judgeSetValue(stale, option, await this.readBack(at.facts))
			if (since.delivery !== 'not_delivered') return since
			at.writing()
			await this.callTool('type_text', { ...at.scope, text: option })
			await burst.checkpoint()
			if (await this.focusLeftList(at.facts))
				return {
					ok: false,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					detail:
						'the focus left the box part-way, so typing stopped and only part of the text may have been entered. Look at the window before trying again.',
				}
			await this.callTool('press_key', { ...at.scope, key: 'return' })
			return undefined
		})
		if ('failed' in ran) return ran.failed
		const { facts, outcome, note } = ran
		const judged = judgeSetValue(facts, option, await this.readBack(facts))
		if (note)
			return {
				...judged,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail: note,
			}
		if (judged.delivery === 'delivered_verified')
			return { ...judged, detail: foregroundNote(outcome) }
		return { ...judged, detail: `${judged.detail ?? ''} ${instead}`.trim() }
	}

	/** One foreground burst on a control's window, with every refusal and interruption already worded. */
	private async inForeground(
		ref: string,
		stale: UiRefEntry,
		instead: string,
		steps: (
			burst: BurstContext,
			at: {
				readonly pid: number
				readonly facts: UiRefEntry
				readonly uiRef: { readonly ref: string; readonly facts: UiRefEntry }
				readonly scope: Record<string, unknown>
				/** Said before the first key that writes: from there on a stop is not "nothing was sent". */
				readonly writing: () => void
			},
		) => Promise<UiActResult | undefined>,
	): Promise<
		| { readonly failed: UiActResult }
		| {
				readonly facts: UiRefEntry
				readonly outcome: Extract<ForegroundOutcome<unknown>, { kind: 'ran' }>
				readonly note: string | undefined
		  }
	> {
		const ladder = this.foreground
		const notDelivered = (detail: string): { failed: UiActResult } => ({
			failed: { ok: false, delivery: 'not_delivered', retrySafety: 'safe', detail },
		})
		if (!ladder) return notDelivered(instead)
		// The read-back that judged the value replaced the driver's handle: click through the new one.
		const facts = this.uiRefs.get(ref) ?? stale
		const uiRef = { ref, facts }
		const { pid } = facts
		const hwnd = windowIdOf(facts.hwnd)
		const subject = {
			app: this.windowApps.get(hwnd) ?? `process ${pid}`,
			pid,
			hwnd,
		}
		const scope = {
			scope: 'window',
			pid,
			window_id: facts.hwnd,
			delivery_mode: 'foreground',
		}
		let wrote = false
		const writing = (): void => {
			wrote = true
		}
		const partWay: UiActResult = {
			ok: false,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail:
				'typing stopped part-way, so some of the text may have been entered. Look at the window before trying again.',
		}
		const outcome = await ladder
			.run(this.burstRequest(subject, true), async (burst) => {
				try {
					return await steps(burst, { pid, facts, uiRef, scope, writing })
				} catch (error) {
					if (error instanceof McpToolError) return wrote ? partWay : failureResult(error)
					throw error
				}
			})
			.catch((error: unknown) => {
				if (error instanceof BurstInterrupted) return error
				throw error
			})
		if (outcome instanceof BurstInterrupted && wrote) return { failed: partWay }
		if (outcome instanceof BurstInterrupted)
			return notDelivered(
				outcome.reason === 'person'
					? 'a person used the keyboard or mouse just before the input was sent, so it may not have been. Try again in a moment.'
					: 'an administrator window came to the front just before the input was sent; Namzu cannot type into it. Try again once it is gone.',
			)
		if (outcome.kind === 'blocked')
			return notDelivered(`${uiActBlockDetail(outcome.block)} ${instead}`)
		const dropped = droppedInputNote(outcome)
		if (dropped) return notDelivered(`${dropped} ${instead}`)
		if (outcome.value && !outcome.value.ok) return { failed: outcome.value }
		return { facts, outcome, note: interferenceNote(outcome) }
	}

	/** A text box that can be filled by typing: a text role, not a secret, and the screen is there to use. */
	private canFillByKeyboard(facts: UiRefEntry): boolean {
		return this.foreground !== undefined && isTextRole(facts.role) && !isSecretField(facts)
	}

	/**
	 * Fill a text box by typing into it, for one that took set_value without
	 * changing (rich and web composers own their state) or has no value
	 * pattern. One foreground burst: click the box, confirm the screen's focus
	 * is still the box's window, select what is there, then type the text (a
	 * long text is pasted, the clipboard put back). Line breaks are Shift+Enter,
	 * never Enter, so a chat box does not send; sending is a separate step. The
	 * box is read back, and a hint it shows while empty is not counted as text.
	 */
	private async fillByKeyboard(
		ref: string,
		stale: UiRefEntry,
		text: string,
		unchanged?: UiActResult,
	): Promise<UiActResult> {
		const instead =
			'The box could not be filled by typing either. Click it in a window screenshot and use type_text, or use the browser tool for a web page.'
		let how = 'Typed into the box.'
		let restored = true
		// Whether the box itself holds the focus: 'box', or 'unknown' where the driver does not say.
		let focus: 'box' | 'unknown' | undefined
		const ran = await this.inForeground(ref, stale, instead, async (burst, at) => {
			await burst.checkpoint()
			await this.callTool(
				'click',
				{ pid: at.pid, element_token: at.facts.token, delivery_mode: 'foreground' },
				undefined,
				at.uiRef,
			)
			await burst.checkpoint()
			// Keys go only to the window the box is in, and to the box itself: both are checked before every
			// send. An unreadable front window counts as not confirmed. If focus is elsewhere, nothing more is typed.
			const mine = windowIdOf(at.facts.hwnd)
			let sent = false
			const stopped = (detail: string, partial: string): UiActResult => ({
				ok: false,
				delivery: sent ? 'delivered_unverified' : 'not_delivered',
				retrySafety: sent ? 'unsafe' : 'safe',
				detail: sent ? partial : detail,
			})
			const away = async (): Promise<UiActResult | undefined> => {
				if (burst.front) {
					const front = await burst.front()
					if (front === undefined || !sameWindow(front, mine))
						return stopped(
							"the focus is not in the box's window after clicking it, so nothing was typed. Bring the window to the front and try again.",
							"the focus left the box's window part-way, so typing stopped and only part of the text may have been entered. Look at the window before trying again.",
						)
				}
				const now = await this.focusOn(at.facts)
				if (focus === undefined && now !== 'elsewhere') focus = now
				if (now === 'elsewhere' || (focus === 'box' && now !== 'box'))
					return stopped(
						"another control in the box's window holds the focus after clicking the box, so nothing was typed. Click the box in a window screenshot and use type_text.",
						'the focus left the box part-way, so typing stopped and only part of the text may have been entered. Look at the window before trying again.',
					)
				return undefined
			}
			const stray = await away()
			if (stray) return stray
			if (focus !== 'box' && unchanged && text.length > 0) {
				// set_value was accepted and may still show up: typing at a caret that cannot be
				// read, with nothing selected to be replaced, could then enter the text twice.
				return {
					ok: false,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					detail: `The box took set_value and has not shown the text. ${UNREAD_FOCUS} It was not typed as well, because it could then be entered twice. Look at the window before trying again.`,
				}
			}
			if (focus === 'box') {
				// What is there is replaced, as set_value would.
				await this.callTool('hotkey', { ...at.scope, keys: ['ctrl', 'a'] })
			} else if (text.length === 0) {
				// Select-all and delete need the focus to be the box's own, and it cannot be read.
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: `${UNREAD_FOCUS} It was not cleared, because select-all and delete would go to whatever holds the focus. Clear it yourself in the window.`,
				}
			}
			sent = true
			await burst.checkpoint()
			at.writing()
			if (text.length === 0) {
				const gone = await away()
				if (gone) return gone
				await this.callTool('press_key', { ...at.scope, key: 'delete' })
				how = 'Cleared the box.'
				return undefined
			}
			let pasted = false
			const kept =
				text.length >= PASTE_FROM || /[\r\n]/.test(text) ? await this.stashClipboard() : undefined
			if (kept) {
				let landed = false
				try {
					await this.callTool('clipboard_write', { text })
					pasted = true
					await burst.checkpoint()
					const gone = await away()
					if (gone) return gone
					await this.callTool('hotkey', { ...at.scope, keys: ['ctrl', 'v'] })
					how = 'Pasted into the box.'
					// A rich editor may read the clipboard after the key: it is put back only once the text shows.
					landed = await this.pasteShows(at.facts, text)
				} catch (error) {
					// A clipboard the driver may not write is not a reason to give up: the text is typed.
					if (!(error instanceof McpToolError) || pasted) throw error
				} finally {
					if (pasted) restored = await this.putClipboardBack(kept.text)
				}
				if (pasted) {
					if (landed) return undefined
					// The paste went out and may still show up, so the text is not typed as well.
					const now = await this.readBack(at.facts)
					const other =
						now && !typedNothing(now.value, at.facts.value)
							? ', and it now holds something else'
							: ''
					return {
						ok: false,
						delivery: 'delivered_unverified',
						retrySafety: 'unsafe',
						detail: `The text was pasted but the box did not show it${other}, so it was not typed again.${restored ? '' : ' The clipboard could not be put back.'} Look at the window before trying again.`,
					}
				}
			}
			const lines = linesOf(text)
			for (const [index, line] of lines.entries()) {
				if (index > 0) {
					await burst.checkpoint()
					const gone = await away()
					if (gone) return gone
					await this.callTool('hotkey', { ...at.scope, keys: ['shift', 'return'] })
				}
				if (line.length === 0) continue
				await burst.checkpoint()
				const gone = await away()
				if (gone) return gone
				await this.callTool('type_text', { ...at.scope, text: line })
			}
			if (lines.length > 1) how = 'Typed into the box; line breaks were entered with Shift+Enter.'
			return undefined
		})
		if ('failed' in ran)
			return unchanged ? { ...ran.failed, readBack: unchanged.readBack } : ran.failed
		const { facts, outcome, note } = ran
		const cause = unchanged
			? 'The box ignored set_value, so it was filled by typing instead.'
			: 'The box has no value to set, so it was filled by typing instead.'
		const said = `${cause} ${how}${restored ? '' : ' The clipboard could not be put back.'}`
		const judged = judgeTyped(facts, text, await this.readBack(facts), said)
		if (focus === 'unknown')
			return {
				...judged,
				ok: true,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail:
					`${judged.detail ?? ''} ${UNREAD_FOCUS} The text was typed at the caret after clicking the box, not replacing what was there, so it is not verified.`.trim(),
			}
		if (note)
			return {
				...judged,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail: `${note} ${said}`,
			}
		return judged.delivery === 'delivered_verified'
			? { ...judged, detail: `${judged.detail ?? ''} ${foregroundNote(outcome)}`.trim() }
			: judged
	}

	/**
	 * Which control holds the focus in the box's window, from a fresh read: 'box' when it is the box, 'elsewhere'
	 * when another control is flagged focused, or one is and the box is gone, 'unknown' when the driver flags
	 * none or cannot tell the box from another.
	 */
	private async focusOn(box: UiRefEntry): Promise<'box' | 'elsewhere' | 'unknown'> {
		try {
			const target = { hwnd: box.hwnd, pid: box.pid }
			const read = await this.readWindowTree(target, {})
			const found = locate(box, read.tree, { actionable: false })
			this.bindRead(target, read, { shown: new Set(), regions: new Set() })
			const focused = read.tree.nodes.filter((node) => node.element.states?.includes('focused'))
			if (focused.length === 0) return 'unknown'
			if (found.kind !== 'found')
				return found.kind === 'gone' || focused.some(isSecretField) ? 'elsewhere' : 'unknown'
			return focused.some((node) => pathKey(node.path) === pathKey(found.node.path))
				? 'box'
				: 'elsewhere'
		} catch {
			return 'unknown'
		}
	}

	/**
	 * Whether a list's keyboard has gone to a field it must not type into: a password field, or a text box
	 * that is neither inside the list nor holds it. An option of the list in focus is not one.
	 */
	private async focusLeftList(list: UiRefEntry): Promise<boolean> {
		try {
			const target = { hwnd: list.hwnd, pid: list.pid }
			const read = await this.readWindowTree(target, {})
			const found = locate(list, read.tree, { actionable: false })
			this.bindRead(target, read, { shown: new Set(), regions: new Set() })
			const own = found.kind === 'found' ? found.node.path : undefined
			const within = (path: readonly number[], holder: readonly number[]): boolean =>
				holder.every((step, depth) => path[depth] === step)
			return read.tree.nodes.some(
				(node) =>
					node.element.states?.includes('focused') === true &&
					(isSecretField(node) ||
						(isTextRole(node.role) &&
							!(own && (within(node.path, own) || within(own, node.path))))),
			)
		} catch {
			return false
		}
	}

	/** After a paste key: re-read the box a bounded number of times, each after a pause, until it shows the text. */
	private async pasteShows(box: UiRefEntry, text: string): Promise<boolean> {
		for (const wait of PASTE_READ_WAITS_MS) {
			await this.settle(wait)
			const now = await this.readBack(box)
			if (now && showsText(box, now.value, text)) return true
		}
		return false
	}

	/** The clipboard's text, so a paste can put it back; undefined where it is not text or the driver cannot read it. */
	private async stashClipboard(): Promise<{ readonly text: string } | undefined> {
		try {
			const read = await this.callTool('clipboard_read', {})
			const content = read.structuredContent
			const kind = content?.content_kind ?? content?.kind
			if (typeof kind === 'string' && kind !== 'text') return undefined
			if (typeof content?.text === 'string') return { text: content.text }
			return undefined
		} catch (error) {
			if (error instanceof McpToolError) return undefined
			throw error
		}
	}

	private async putClipboardBack(text: string): Promise<boolean> {
		try {
			await this.callTool('clipboard_write', { text })
			return true
		} catch (error) {
			if (error instanceof McpToolError) return false
			throw error
		}
	}

	/**
	 * Select a list or tree row that can also be invoked, through its selection
	 * pattern, so that a file row is chosen and not opened. Where that cannot be
	 * reached nothing is sent: the click that is left would open the item.
	 */
	private async selectWithoutOpening(facts: UiRefEntry): Promise<UiActResult> {
		const result = await this.foreground?.selectItem({
			hwnd: windowIdOf(facts.hwnd),
			role: facts.role,
			name: facts.name,
			...(facts.automationId ? { automationId: facts.automationId } : {}),
			...(facts.bounds ? { bounds: facts.bounds } : {}),
		})
		if (!result?.found) {
			const why = result
				? (SELECT_REFUSALS[result.reason] ?? 'the row could not be selected')
				: 'this host cannot select a row without opening it'
			return {
				ok: false,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: `${why}, and nothing was sent. Clicking the row would open it; use invoke to open it, or take a new ui_snapshot and try again.`,
			}
		}
		const back = await this.readBack(facts)
		if (back?.selected === true || (back === undefined && result.selected))
			return {
				ok: true,
				delivery: 'delivered_verified',
				retrySafety: 'unsafe',
				readBack: { expected: 'selected', observed: 'selected' },
				detail: 'The row is selected; it was not opened.',
			}
		if (result.reason === 'lost')
			return {
				ok: false,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail:
					'the helper did not answer, so whether the row was selected is not known. Look at the window before repeating it.',
			}
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			readBack: { expected: 'selected', observed: 'not selected' },
			detail: 'the row was selected by its selection pattern, but it does not read as selected.',
		}
	}

	/** Replace a classic edit control's text by window message; undefined where the control is not one this reaches. */
	private async setByMessages(facts: UiRefEntry, text: string): Promise<UiActResult | undefined> {
		const ladder = this.foreground
		if (!ladder) return undefined
		const result = await ladder.editText({
			hwnd: windowIdOf(facts.hwnd),
			op: 'set',
			text,
			pick: 'bounds',
			...(facts.bounds
				? {
						at: {
							x: facts.bounds.x + facts.bounds.width / 2,
							y: facts.bounds.y + facts.bounds.height / 2,
						},
					}
				: {}),
		})
		if (!result) return undefined
		if (!result.found) {
			if (result.reason === 'uipi' || result.reason === 'gone')
				return { ...judgeEdit('set', text, result), ok: false }
			return undefined
		}
		// A write the program did not answer for may still land, so nothing that follows in a batch builds on it.
		const judged = judgeEdit('set', text, result)
		return result.reason === 'hung' || result.reason === 'refused'
			? { ...judged, ok: false }
			: judged
	}

	/**
	 * A shortcut with a modifier, carried out as the window's own menu command. Undefined where the window has no
	 * classic menu item for it (the usual case for a modern window), so the key goes the ordinary way.
	 */
	private async shortcutByMenu(
		frame: WindowCaptureFrame,
		keys: string,
	): Promise<WindowInputResult | undefined> {
		const ladder = this.foreground
		if (!ladder) return undefined
		const accelerator = menuAcceleratorOf(keys)
		if (accelerator === undefined) return undefined
		const result = await ladder.menuCommand({ hwnd: frame.window.id, accelerator })
		if (!result?.found) return undefined
		if (result.reason === 'lost')
			return {
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				interrupted: true,
				detail:
					'the helper did not answer after it was asked for the shortcut’s menu command, so whether it ran is not known and the keys were not pressed as well. Look at the window before repeating it.',
			}
		this.showPresence(frame, frame.window.bounds, 'hotkey', {})
		return {
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: `Carried out as the window's menu command "${result.label ?? accelerator}" (no key pressed, the screen not used).`,
		}
	}

	/** Type into the window's focused classic edit control by window message; undefined where there is none. */
	private async typeByMessages(
		frame: WindowCaptureFrame,
		text: string,
	): Promise<WindowInputResult | undefined> {
		const ladder = this.foreground
		if (!ladder) return undefined
		const result = await ladder.editText({
			hwnd: frame.window.id,
			op: 'type',
			text,
			pick: 'focus',
		})
		if (!result) return undefined
		if (!result.found) {
			if (result.reason !== 'uipi') return undefined
			return judgeEdit('type', text, result)
		}
		this.showPresence(frame, frame.window.bounds, 'type_text', {})
		const { ok: _ok, ...verdict } = judgeEdit('type', text, result)
		// Nothing that follows may be typed where this may not have arrived.
		return ['lost', 'hung', 'refused'].includes(result.reason)
			? { ...verdict, interrupted: true }
			: verdict
	}

	/**
	 * A click on a control that the control's own state does not answer for
	 * (a button): when the driver cannot confirm it, the window is read before
	 * and after, and the click is verified by what it changed.
	 */
	private async clickAndWatch(
		facts: UiRefEntry,
		uiRef: { readonly ref: string; readonly facts: UiRefEntry },
	): Promise<UiActResult> {
		const target = { hwnd: facts.hwnd, pid: facts.pid }
		const earlier = await timeStage('ui_snapshot', () => this.observe(target))
		const before = await timeStage('ui_snapshot', () => this.observe(target))
		const windows = await this.windowIdsOf(target.pid)
		// Each read of the window replaces the driver's handles: click through the refreshed one.
		const current = this.uiRefs.get(uiRef.ref) ?? facts
		const sent = await this.clickRef(current, { ref: uiRef.ref, facts: current })
		if (!sent.ok || sent.delivery !== 'delivered_unverified' || !before) return sent
		const seen = await this.verifyByReading(target, {
			typed: undefined,
			before,
			earlier,
			windows,
		})
		if (!seen) return sent
		return {
			ok: true,
			delivery: seen.delivery,
			retrySafety: seen.retrySafety,
			detail: seen.detail,
			...(seen.observed !== undefined ? { readBack: { observed: seen.observed } } : {}),
		}
	}

	/**
	 * The helper's pattern route for toggle, expand, collapse and select, or undefined when the driver
	 * should do it: no helper that can act, a window it cannot read, a control it cannot place with
	 * certainty (see `joinHelperNode`), or one that offers no such pattern. Each of those is decided
	 * before anything is sent, so falling through never doubles a press. Once the pattern call itself
	 * was made and did not answer, nothing falls through: the press may have landed.
	 */
	private async actByHelper(
		facts: UiRefEntry,
		ref: string,
		action: UiElementAction,
		value?: string,
	): Promise<UiActResult | undefined> {
		const route = helperRouteFor(action)
		const helper = nativeActorOf(this.a11y)
		if (!route || !helper) return undefined
		const windowId = windowIdOf(facts.hwnd)
		const signal = currentCallSignal()
		let node: NativeNode
		try {
			const read = await helper.snapshot({ windowId, maxNodes: HELPER_JOIN_NODES }, signal)
			// A cut-short read cannot prove a control is the only one of its kind: a twin may sit past the cut.
			if (read.truncated) return undefined
			const joined = joinHelperNode(facts, read.nodes as readonly NativeNode[])
			if (joined.kind !== 'found' || !joined.node.actions.includes(route.needs)) return undefined
			node = joined.node
		} catch {
			return undefined
		}
		const what = describeEvidence(facts)
		// A toggle that says how the switch should stand is not sent when it already does.
		if (action === 'toggle' && standsAsWanted(node.toggle, value))
			return {
				ok: true,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: `${what} already stands ${node.toggle}; nothing was sent.`,
			}
		let still: 'on' | 'off' | 'mixed' | undefined
		let verdict: UiActResult
		try {
			const reply = await helper.act({ windowId, ref: node.ref, action: route.kind }, signal)
			markSent()
			verdict = judgeHelperAct(action, what, reply)
			if (action === 'toggle' && reply.verified === false) still = reply.after?.toggle
		} catch (error) {
			if (error instanceof A11yError) {
				if (error.code === 'disabled')
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: `${ref} (${what}) is turned off, so nothing was sent.`,
					}
				// The system turned the call away: it did not run, and a click would be turned away too.
				if (error.code === 'elevated_target')
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: `${ref} (${what}) belongs to a program with more rights than this one, so nothing was sent.`,
					}
				if (HELPER_REFUSED_BEFORE_SENDING.has(error.code)) return undefined
			}
			markSent()
			return {
				ok: false,
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail: `the helper did not answer after ${what} was pressed through its own pattern, so it may or may not have taken effect. Look at the window before repeating it.`,
			}
		}
		if (still === undefined) return verdict
		return (await this.lateToggle(helper, facts, what, still, signal)) ?? verdict
	}

	/**
	 * A switch the helper still read as it stood: the helper reads it again, never pressing it again,
	 * until it stands otherwise, for about a second. Undefined where it did not change or could not be
	 * read.
	 */
	private async lateToggle(
		helper: NonNullable<ReturnType<typeof nativeActorOf>>,
		facts: UiRefEntry,
		what: string,
		still: 'on' | 'off' | 'mixed',
		signal: AbortSignal | undefined,
	): Promise<UiActResult | undefined> {
		for (const wait of TOGGLE_WAITS_MS.slice(1)) {
			await this.settle(wait)
			let now: 'on' | 'off' | 'mixed' | undefined
			try {
				const read = await helper.snapshot(
					{ windowId: windowIdOf(facts.hwnd), maxNodes: HELPER_JOIN_NODES },
					signal,
				)
				const joined = joinHelperNode(facts, read.nodes as readonly NativeNode[])
				now = joined.kind === 'found' ? joined.node.toggle : undefined
			} catch {
				return undefined
			}
			if (now === undefined) return undefined
			if (now !== still)
				return {
					ok: true,
					delivery: 'delivered_verified',
					retrySafety: 'unsafe',
					readBack: { observed: now },
					detail: `${what}: the control's own state changed (${now}).`,
				}
		}
		return undefined
	}

	/**
	 * toggle: judged by the control's own state where it has one, read after a short settle (a toggle
	 * often takes a moment to show). A control that reports no state is judged by what the window shows
	 * afterwards, as for a button, so a navigation toggle whose own state never changes but whose panel
	 * appears is still confirmed. Only a control that gives nothing to judge by stays unconfirmed.
	 */
	private async toggleAndWatch(
		facts: UiRefEntry,
		uiRef: { readonly ref: string; readonly facts: UiRefEntry },
		value?: string,
	): Promise<UiActResult> {
		const target = { hwnd: facts.hwnd, pid: facts.pid }
		const earlier = await timeStage('ui_snapshot', () => this.observe(target))
		let justBefore = undefined as VerifiedTreeRead | undefined
		const before = await timeStage('ui_snapshot', () =>
			this.observe(target, (read) => {
				justBefore = read
			}),
		)
		const windows = await this.windowIdsOf(target.pid)
		const current = this.uiRefs.get(uiRef.ref) ?? facts
		// The state to compare with is the one just before the click, not the one at snapshot time: a
		// control the app changed since would otherwise read as "nothing changed" and invite a second press.
		const foundBefore = justBefore
			? locate(current, justBefore.read.tree, { actionable: true })
			: undefined
		const baseline = (foundBefore?.kind === 'found' ? foundBefore.node.facts : undefined) ?? facts
		// A check box can say it is on by being selected; one not selected says nothing either way.
		const stands =
			baseline.toggled ??
			(baseline.selected && /check ?box/i.test(baseline.role) ? 'on' : undefined)
		if (standsAsWanted(stands, value))
			return {
				ok: true,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: `${describeEvidence(current)} already stands ${stands}; nothing was sent.`,
			}
		let signal: DriverSignal | undefined
		const sent = await this.clickRef(current, { ref: uiRef.ref, facts: current }, (read) => {
			signal = read
		})
		if (!sent.ok || sent.delivery === 'not_delivered') return sent
		let verdict: UiActResult | undefined
		for (const wait of TOGGLE_WAITS_MS) {
			await this.settle(wait)
			verdict = judgeToggle(baseline, await this.readBack(current), signal)
			if (verdict.delivery === 'delivered_verified') return verdict
			// A control that reports its state and still shows the old one is waited on once more.
			if (baseline.toggled === undefined) break
		}
		if (baseline.toggled !== undefined && verdict) return verdict
		if (before) {
			const seen = await this.verifyByReading(target, {
				typed: undefined,
				before,
				earlier,
				windows,
			})
			if (seen)
				return {
					ok: true,
					delivery: seen.delivery,
					retrySafety: seen.retrySafety,
					detail: seen.detail,
					...(seen.observed !== undefined ? { readBack: { observed: seen.observed } } : {}),
				}
		}
		return verdict ?? sent
	}

	/**
	 * expand or collapse, which the driver sends as a click and cannot read back: the control reports no
	 * expanded state. What counts is what the window shows afterwards, and it has to still be there a
	 * moment later. A menu that opened and closed again is not an expanded menu.
	 */
	private async expandAndWatch(
		facts: UiRefEntry,
		uiRef: { readonly ref: string; readonly facts: UiRefEntry },
		want: 'expand' | 'collapse',
	): Promise<UiActResult> {
		const target = { hwnd: facts.hwnd, pid: facts.pid }
		const before = await timeStage('ui_snapshot', () => this.observe(target))
		const windows = await this.windowIdsOf(target.pid)
		// Each read of the window replaces the driver's handles: click through the refreshed one.
		const current = this.uiRefs.get(uiRef.ref) ?? facts
		const sent = await this.clickRef(current, { ref: uiRef.ref, facts: current })
		if (!sent.ok || sent.delivery === 'not_delivered') return sent
		const what = describeEvidence(current)
		const unverified = (detail: string): UiActResult => ({
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail,
		})
		if (facts.expanded !== undefined) {
			for (const wait of EXPAND_WAITS_MS) {
				await this.settle(wait)
				const own = judgeExpandState(facts, await this.readBack(current), want)
				if (own?.delivery === 'delivered_verified') return own
			}
		}
		if (!before)
			return unverified(
				`the click on ${what} was sent, but the window could not be read to see whether it ${want === 'expand' ? 'opened' : 'closed'}. Look at the window before repeating it.`,
			)
		const readState = async (): Promise<
			{ shown: string | undefined; held: boolean } | undefined
		> => {
			const newWindow = windows ? await this.newWindowOf(target.pid, windows) : undefined
			const after = await timeStage('verify_reads', () => this.observe(target))
			if (!after) return undefined
			const change = changeBetween(before, after)
			const gone = windows ? await this.windowGone(target.pid, windows) : false
			if (want === 'expand') {
				const shown = newWindow?.title.trim() || change.added[0]
				return { shown, held: newWindow !== undefined || change.added.length > 0 }
			}
			return { shown: change.removed[0], held: gone || change.removed.length > 0 }
		}
		await this.settle(EXPAND_WAITS_MS[0])
		const first = await readState()
		if (!first)
			return unverified(
				`the click on ${what} was sent, but the window could not be read afterwards. Look at the window before repeating it.`,
			)
		await this.settle(EXPAND_WAITS_MS[1])
		const second = await readState()
		if (first.held && second?.held)
			return {
				ok: true,
				delivery: 'delivered_verified',
				retrySafety: 'unsafe',
				...(second.shown !== undefined ? { readBack: { observed: trimText(second.shown) } } : {}),
				detail:
					want === 'expand'
						? `${what} is open: the window shows what it opened, and still did a moment later.`
						: `${what} is closed: what it showed is gone, and stayed gone a moment later.`,
			}
		if (first.held && second && !second.held)
			return unverified(
				want === 'expand'
					? `${what} opened and closed again, so it is not open now. Look at the window; a menu that closes on its own may need the keyboard (alt+letter) or a click in the foreground.`
					: `${what} looked closed, but what it showed is back. Look at the window before repeating it.`,
			)
		return unverified(
			want === 'expand'
				? `the click on ${what} was sent, but no menu or new control showed in the window afterwards, so it may not be open. Look at the window (a window screenshot) before repeating it.`
				: `the click on ${what} was sent, but nothing in the window changed, so it may still be open. Look at the window before repeating it.`,
		)
	}

	/** Whether a window the program had before (a popup that was open) is no longer listed. */
	private async windowGone(pid: number, known: ReadonlySet<string>): Promise<boolean> {
		try {
			const now = new Set((await this.listWindows()).filter((w) => w.pid === pid).map((w) => w.id))
			for (const id of known) if (!now.has(id)) return true
			return false
		} catch {
			return false
		}
	}

	/**
	 * A click on a control by its driver token, in the background. Where the
	 * driver says the window cannot take background input (or is covered) the
	 * same click is retried in the foreground through the ladder.
	 */
	private async clickRef(
		facts: UiRefEntry,
		uiRef: { readonly ref: string; readonly facts: UiRefEntry },
		onSignal?: (signal: DriverSignal) => void,
	): Promise<UiActResult> {
		const { pid, token } = facts
		try {
			const answer = await this.callTool('click', { pid, element_token: token }, undefined, uiRef)
			onSignal?.(driverSignalOf(answer))
			return actResult(answer)
		} catch (error) {
			const ladder = this.foreground
			if (!(error instanceof McpToolError) || !ladder || !foregroundCures(error)) throw error
			const subject = {
				app: this.windowApps.get(windowIdOf(facts.hwnd)) ?? `process ${pid}`,
				pid,
				hwnd: windowIdOf(facts.hwnd),
			}
			const outcome = await ladder
				.run(this.burstRequest(subject, true), async (burst) => {
					await burst.checkpoint()
					try {
						const answer = await this.callTool(
							'click',
							{ pid, element_token: token, delivery_mode: 'foreground' },
							undefined,
							uiRef,
						)
						onSignal?.(driverSignalOf(answer))
						return actResult(answer)
					} catch (inner) {
						if (inner instanceof McpToolError) return failureResult(inner)
						throw inner
					}
				})
				.catch((inner: unknown) => {
					if (inner instanceof BurstInterrupted) return inner
					throw inner
				})
			if (outcome instanceof BurstInterrupted)
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail:
						outcome.reason === 'person'
							? 'a person used the keyboard or mouse just before the click was sent, so nothing was sent. Try again in a moment.'
							: 'an administrator window came to the front just before the click was sent, so nothing was sent. Namzu cannot type into it; try again once it is gone.',
				}
			if (outcome.kind === 'blocked')
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: uiActBlockDetail(outcome.block),
				}
			const dropped = droppedInputNote(outcome)
			if (dropped)
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: dropped,
				}
			const note = interferenceNote(outcome)
			const base = outcome.value
			const detail = [base.detail, note ?? foregroundNote(outcome)].filter(Boolean).join(' ')
			if (note && base.delivery !== 'not_delivered')
				return {
					...base,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					detail,
				}
			return { ...base, detail }
		}
	}

	/**
	 * The control as a fresh read of its window shows it, or undefined when
	 * that read failed or the control is gone. A failed read says nothing
	 * about the action, so callers treat undefined as "unverified".
	 */
	private async readBack(facts: UiRefEntry): Promise<UiRefFacts | undefined> {
		try {
			const target = { hwnd: facts.hwnd, pid: facts.pid }
			const read = await this.readWindowTree(target, {})
			const found = locate(facts, read.tree, { actionable: true })
			this.bindRead(target, read, { shown: new Set(), regions: new Set() })
			return found.kind === 'found' ? found.node.facts : undefined
		} catch {
			return undefined
		}
	}

	async dispose(): Promise<void> {
		await (await this.other?.catch(() => undefined))?.dispose?.()
		await this.client.dispose()
	}

	/**
	 * Let go of the driver process (and the agent cursor it draws) while nobody is using it. The next
	 * call starts it again; every screenshot and ref taken from the old process is then stale, which
	 * the process counter already says.
	 */
	async release(stillIdle: () => boolean = () => true): Promise<void> {
		await (await this.other?.catch(() => undefined))?.release?.(stillIdle)
		const before = this.client.starts
		const ended = await this.client.release()
		// Nothing below runs unless the process really ended and no call began while it wound down;
		// a call that did started its own process, and its frame and helpers are not ours to clear.
		if (!ended || this.client.starts !== before || !stillIdle()) return
		// The refs read from the old process are dead. The window screenshot is kept: the model may
		// still be looking at it, and the first input on it reads the window again for the new process.
		this.windowReads.clear()
		this.releasedStarts = before
		// The helpers started beside it (the overlay, the accessibility host) are processes too; the
		// next window list starts them again.
		this.presence?.release?.()
		this.a11y?.release?.()
	}

	/**
	 * After an idle release the screenshot the model took is still the one it acts on. Read the window
	 * again for the new process (the same size is required) and carry the screenshot over to it.
	 */
	private async carryFrameOver(captureId: string): Promise<void> {
		const frame = this.windowFrame
		if (
			!frame ||
			frame.id !== captureId ||
			this.releasedStarts !== frame.processStarts ||
			frame.generation !== this.sessionGeneration
		)
			return
		if (!(await this.restoreDriverFrame(frame))) return
		if (this.windowFrame !== frame) return
		this.windowFrame = { ...frame, processStarts: this.client.starts }
		this.releasedStarts = undefined
	}

	/** Tells the overlay where the agent is about to act in a window; never waits and never fails the action. */
	private showPresence(
		frame: WindowCaptureFrame,
		bounds: WindowInfo['bounds'],
		tool: string,
		args: Record<string, unknown>,
	): void {
		const presence = this.presence
		if (!presence) return
		const hwnd = parseWindowId(frame.window.id)
		if (hwnd === undefined) return
		const scale = frame.width > 0 ? bounds.width / frame.width : 1
		const screen = (x: unknown, y: unknown): { x: number; y: number } | undefined =>
			typeof x === 'number' && typeof y === 'number'
				? { x: bounds.x + x * scale, y: bounds.y + y * scale }
				: undefined
		const at = screen(args.x ?? args.to_x, args.y ?? args.to_y)
		const typing = tool === 'type_text' || tool === 'press_key' || tool === 'hotkey'
		this.tryPresence((overlay) =>
			overlay.mark({
				hwnd,
				kind: typing ? 'type' : 'click',
				...(at && !typing ? { at } : {}),
			}),
		)
	}

	/** The overlay is decoration: whatever it does, the action goes on. */
	private tryPresence(use: (presence: Presence) => void): void {
		if (!this.presence || this.driverCursorOff === false) return
		try {
			use(this.presence)
		} catch {
			// Nothing is shown; nothing else changes.
		}
	}

	private async serializeWindowOperation<T>(operation: () => Promise<T>): Promise<T> {
		const previous = this.windowOperation
		let release: () => void = () => undefined
		this.windowOperation = new Promise<void>((resolve) => {
			release = resolve
		})
		await previous
		try {
			return await operation()
		} finally {
			release()
		}
	}

	/**
	 * cua-driver refuses an expired implicit session before dispatch, with a
	 * structured `session_ended` code. Only that exact refusal is safe to replay.
	 * A lost response or transport failure still has an unknown action outcome.
	 */
	private async callTool(
		name: string,
		args: Record<string, unknown> = {},
		timeoutMs?: number,
		uiRef?: { readonly ref: string; readonly facts: UiRefEntry },
		onProcess?: McpProcessCallOptions['onProcess'],
		windowFrame?: WindowCaptureFrame,
	): Promise<McpToolResult> {
		await this.sessionRevival
		if (
			windowFrame &&
			(this.windowFrame !== windowFrame ||
				windowFrame.generation !== this.sessionGeneration ||
				windowFrame.processStarts !== this.client.starts)
		)
			throw new McpToolError(name, 'stale window screenshot; capture the window again')
		if (
			uiRef &&
			(this.uiRefs.get(uiRef.ref) !== uiRef.facts ||
				uiRef.facts.generation !== this.sessionGeneration ||
				this.windowReads.get(uiRef.facts.hwnd)?.seq !== uiRef.facts.readSeq)
		)
			throw new McpToolError(name, 'stale UI snapshot; take a new one')
		const generation = this.sessionGeneration
		const signal = currentCallSignal()
		const changes = changesDesktop(name)
		try {
			const result = await this.client.callTool(name, args, timeoutMs, {
				...(signal ? { signal } : {}),
				...(uiRef || windowFrame
					? {
							expectedStarts: uiRef?.facts.processStarts ?? windowFrame?.processStarts,
						}
					: {}),
				...(onProcess ? { onProcess } : {}),
			})
			if (changes) markSent()
			return result
		} catch (error) {
			if (error instanceof CallAbortedError && error.sent && changes) markSent()
			if (!isEndedSessionRefusal(error)) throw error
			// The refusal proves the old session's element tokens are invalid,
			// even if start_session fails and there is no successful revival.
			if (this.sessionGeneration === generation) this.windowReads.clear()
			this.windowFrame = undefined
			await this.reviveSession(generation)
			// Element tokens belong to the old snapshot. A new lifecycle session
			// needs a new tree before a control can be addressed again.
			if (uiRef) throw new McpToolError(name, 'stale UI snapshot; take a new one')
			if (windowFrame)
				throw new McpToolError(name, 'stale window screenshot; capture the window again')
			// One retry only. A second refusal or an unacknowledged action is
			// returned to the host without any further automatic replay.
			const retried = await this.client.callTool(name, args, timeoutMs, {
				...(signal ? { signal } : {}),
				...(onProcess ? { onProcess } : {}),
			})
			if (changes) markSent()
			return retried
		}
	}

	/**
	 * What a foreground burst asks of the ladder: the call's cancellation, and
	 * the wait for calls a cancelled burst left in flight before the window and
	 * cursor are put back.
	 */
	private burstRequest(subject: ForegroundSubject, sendsInput: boolean): LadderRequest {
		const signal = currentCallSignal()
		return {
			subject,
			sendsInput,
			...(signal ? { signal } : {}),
			settle: () => this.client.settled(),
		}
	}

	private async reviveSession(generation: number): Promise<void> {
		if (this.sessionGeneration !== generation) return
		if (!this.sessionRevival) {
			this.sessionRevival = (async () => {
				await this.client.callTool('start_session')
				this.driverCursorOff = await disableAgentCursor((name, args) =>
					this.client.callTool(name, args),
				)
				this.windowReads.clear()
				this.windowFrame = undefined
				this.sessionGeneration++
			})().finally(() => {
				this.sessionRevival = undefined
			})
		}
		await this.sessionRevival
	}

	/** A window id (or the window in front) → its handle and owning process. */
	private async resolveWindow(
		windowId: string | undefined,
	): Promise<{ hwnd: number; pid: number }> {
		if (windowId === undefined) {
			const front = (await this.listWindows()).find((window) => window.focused)
			if (!front)
				throw new Error('computer-use: no window is in front; pass a window id from list_windows.')
			return { hwnd: parseWindowId(front.id) as number, pid: front.pid }
		}
		const hwnd = parseWindowId(windowId)
		if (hwnd === undefined)
			throw new Error(`computer-use: "${windowId}" is not a window id from list_windows.`)
		let pid = this.windowPids.get(windowIdOf(hwnd))
		if (pid === undefined) {
			await this.listWindows()
			pid = this.windowPids.get(windowIdOf(hwnd))
		}
		if (pid === undefined)
			throw new Error(`computer-use: no window ${windowId} is open now. List the windows again.`)
		return { hwnd, pid }
	}

	/**
	 * A display pointer action. A click that ends with another window in front
	 * is reported as sent but unverified: it may have closed its own window,
	 * or it may have missed. Neither is "done".
	 */
	private async pointer(tool: string, args: Record<string, unknown>): Promise<ComputerUseResult> {
		const points: { x: number; y: number }[] = []
		for (const [x, y] of [
			['x', 'y'],
			['from_x', 'from_y'],
			['to_x', 'to_y'],
		] as const) {
			const px = args[x]
			const py = args[y]
			if (typeof px === 'number' && typeof py === 'number') points.push({ x: px, y: py })
		}
		const off = this.offShownDisplay(points)
		if (off) return okResult(off)
		try {
			return okResult(inputDelivery(await this.callTool(tool, args)))
		} catch (error) {
			if (isDeliveredPointerAction(error)) return okResult(foregroundLostDelivery())
			throw error
		}
	}

	/**
	 * A desktop point outside the display the last screenshot showed. The driver captures and
	 * addresses the primary display only; on a desktop with several monitors a point beyond it
	 * lands on a monitor the model never saw, so nothing is sent.
	 */
	private offShownDisplay(
		points: readonly { readonly x: number; readonly y: number }[],
	): WindowInputResult | undefined {
		const shown = this.shownDisplay
		if (!shown) return undefined
		const outside = points.find(
			(p) => p.x < 0 || p.y < 0 || p.x >= shown.width || p.y >= shown.height,
		)
		if (!outside) return undefined
		return verdict(
			'not_delivered',
			'safe',
			`nothing was sent: (${Math.round(outside.x)}, ${Math.round(outside.y)}) is outside the ${shown.width}x${shown.height} display the screenshot showed. Another monitor is not in the picture; take a window screenshot of the program there, or move it onto the shown display.`,
		)
	}

	private async keyboard(tool: string, args: Record<string, unknown>): Promise<ComputerUseResult> {
		return okResult(inputDelivery(await this.callTool(tool, args)))
	}

	private async capture(): Promise<ScreenshotResult> {
		const result = await this.callTool('get_desktop_state', {}, CAPTURE_TIMEOUT_MS)
		const image = result.content.find(
			(part): part is { type: 'image'; data: string; mimeType: string } =>
				part.type === 'image' && typeof (part as { data?: unknown }).data === 'string',
		)
		if (!image) throw new Error('cua-driver: get_desktop_state returned no image.')
		const data = Buffer.from(image.data, 'base64')
		const { width, height } = decodePngDims(data)
		const facts = result.structuredContent ?? {}
		const screenWidth = optionalNumber(facts, 'screen_width') ?? width
		const screenHeight = optionalNumber(facts, 'screen_height') ?? height
		if (width !== screenWidth || height !== screenHeight) {
			// The host contract is physical pixels; a scaled capture would put
			// every click somewhere else.
			throw new Error(
				`cua-driver: the capture is ${width}x${height} but the display is ${screenWidth}x${screenHeight}; refusing a scaled screenshot.`,
			)
		}
		this.shownDisplay = { width: screenWidth, height: screenHeight }
		this.primaryId = typeof facts.display === 'string' ? facts.display : 'primary'
		const display: DisplayInfo = {
			id: this.primaryId,
			x: 0,
			y: 0,
			width: screenWidth,
			height: screenHeight,
			scaleFactor: optionalNumber(facts, 'scale_factor') ?? 1,
			primary: true,
		}
		return { data, mimeType: 'image/png', width, height, display }
	}
}

/** This cua-driver refusal is emitted before a tool reaches desktop dispatch. */
function isEndedSessionRefusal(error: unknown): error is McpToolError {
	if (!(error instanceof McpToolError) || error.structuredContent?.status !== 'refused')
		return false
	const refusal = error.structuredContent.refusal
	return (
		typeof refusal === 'object' &&
		refusal !== null &&
		'code' in refusal &&
		refusal.code === 'session_ended'
	)
}

/**
 * cua-driver activates the window under a desktop click, clicks, and then
 * checks that the window — or another of its process — is still in front. A
 * click that closes its own window (a dialog's "Don't Save", a close button)
 * or starts another program leaves someone else in front, and the check
 * fails although the click happened: "…was not foreground after the click".
 * Reporting that as a failure would invite the model to click again, so it
 * counts as done. The refusals that come before any input say "no input was
 * sent" / "no mouse input was sent" and stay failures.
 */
export function isDeliveredPointerAction(error: unknown): boolean {
	return (
		error instanceof McpToolError &&
		/foreground_unavailable/.test(error.message) &&
		/not foreground after the/.test(error.message) &&
		!/no (mouse )?input was sent/.test(error.message)
	)
}

const trimText = (value: string, max = 80): string =>
	value.length > max ? `${value.slice(0, max - 1)}…` : value

/** A delivery verdict with the retry advice that goes with it. */
function verdict(
	delivery: ActionDelivery,
	retrySafety: ActionRetrySafety,
	detail?: string,
): WindowInputResult {
	return { delivery, retrySafety, ...(detail !== undefined ? { detail } : {}) }
}

/** `ok` with a delivery verdict: a call that returned is never proof that the effect happened. */
function okResult(input: WindowInputResult): ComputerUseResult {
	return { type: 'ok', ...input }
}

/** The click was sent, but the window it targeted is no longer in front afterwards. */
function foregroundLostDelivery(): WindowInputResult {
	return verdict(
		'delivered_unverified',
		'unsafe',
		'the click was sent, but another window was in front afterwards. It may have closed its own window or started another program, or it may have missed. Look at the screen before clicking again.',
	)
}

/**
 * What a driver tool call that returned says about the input it sent.
 *
 * The driver reports `effect: "unverifiable"` for nearly every background
 * action, including ones that did nothing, and its `delivery_failed`
 * escalation shows up on input that arrived as well as input that did not.
 * Neither is proof, so only a `confirmed` effect is verified, and anything
 * else says "sent, not confirmed".
 */
export function inputDelivery(result: McpToolResult): WindowInputResult {
	const facts = result.structuredContent ?? {}
	switch (facts.effect) {
		case 'refused': {
			const refusal = facts.refusal as { message?: unknown } | undefined
			return verdict(
				'not_delivered',
				'safe',
				typeof refusal?.message === 'string' ? refusal.message : 'cua-driver refused the action',
			)
		}
		case 'confirmed':
			return verdict('delivered_verified', 'unsafe')
		case 'suspected_noop':
			return verdict(
				'delivered_unverified',
				'unsafe',
				'the driver suspects the input changed nothing; it may not have reached the target. Look at the window before repeating it.',
			)
		default: {
			const escalation = facts.escalation as { reason?: unknown } | undefined
			return verdict(
				'delivered_unverified',
				'unsafe',
				escalation?.reason === 'delivery_failed'
					? 'the driver could not confirm that the input arrived. It may have; check the window before repeating it, and if nothing changed send it again with delivery_mode:"foreground".'
					: undefined,
			)
		}
	}
}

/**
 * A driver tool error → what it means for delivery. A refusal the driver
 * names means it did not send the input (safe to repeat once the cause is
 * fixed). Any other error leaves the outcome unknown: it is reported as
 * unverified and unsafe to repeat.
 */
export function failureDelivery(error: McpToolError): WindowInputResult {
	const facts = error.structuredContent ?? {}
	const code = typeof facts.code === 'string' ? facts.code : undefined
	if (
		code === 'background_unavailable' ||
		code === 'background_occluded' ||
		code === 'background_uipi_blocked'
	)
		return verdict(
			'not_delivered',
			'safe',
			code === 'background_uipi_blocked'
				? 'this window belongs to a program running with higher rights, so background input is blocked. Ask the user; do not try to get around it.'
				: code === 'background_occluded'
					? 'the target is covered by another window, so background input cannot reach it. Nothing was sent.'
					: 'this window cannot take background input here (it needs real focus). Nothing was sent. Use a control by ref (ui_act) if the window offers one, or send it again with delivery_mode:"foreground".',
		)
	if (facts.status === 'refused') {
		const refusal = facts.refusal as { message?: unknown } | undefined
		return verdict(
			'not_delivered',
			'safe',
			typeof refusal?.message === 'string' ? refusal.message : error.message,
		)
	}
	if (isNoDriverFrame(error))
		return verdict(
			'not_delivered',
			'safe',
			'the driver had no screenshot of this window to place the pixels on, so nothing was sent. Take a new window screenshot and click again.',
		)
	if (/stale (window|screenshot)/i.test(error.message))
		return verdict('not_delivered', 'safe', trimText(error.message, 300))
	if (/stale/i.test(`${error.message} ${JSON.stringify(facts)}`))
		return verdict(
			'not_delivered',
			'safe',
			'that control is from an older UI snapshot; take a new one',
		)
	// An error the driver does not classify can arrive after input was sent (a
	// foreground burst calls this too), so it never invites a blind resend.
	return verdict(
		'delivered_unverified',
		'unsafe',
		`${trimText(error.message, 300)} The input may have been sent; look at the window before repeating it.`,
	)
}

/** The driver refused a pixel input because it holds no screenshot of the window (nothing was sent). */
function isNoDriverFrame(error: unknown): boolean {
	return error instanceof McpToolError && /No screenshot frame for/i.test(error.message)
}

/** The driver refused a handle a newer read of its window replaced (nothing was sent). */
function isStaleHandle(error: McpToolError): boolean {
	if (/stale (window|screenshot)/i.test(error.message)) return false
	return /stale_element_token|stale (UI|element)/i.test(
		`${error.message} ${JSON.stringify(error.structuredContent ?? {})}`,
	)
}

/** Refusals that a foreground delivery can cure. `uipi_blocked` is not one: it blocks foreground input too. */
function foregroundCures(error: McpToolError): boolean {
	const code = error.structuredContent?.code
	return code === 'background_unavailable' || code === 'background_occluded'
}

function failureResult(error: McpToolError): UiActResult {
	const { delivery, retrySafety, detail } = failureDelivery(error)
	return {
		ok: false,
		delivery,
		retrySafety,
		...(detail !== undefined ? { detail } : {}),
	}
}

/**
 * cua-driver's action result → the host's. `unverifiable` is the driver's
 * answer to almost everything it does in the background, so a result that
 * returned is "sent", and the stateful actions are judged by reading the
 * control back.
 */
export function actResult(result: McpToolResult): UiActResult {
	const sent = inputDelivery(result)
	return {
		ok: sent.delivery !== 'not_delivered' && result.structuredContent?.effect !== 'suspected_noop',
		delivery: sent.delivery,
		retrySafety: sent.retrySafety,
		...(sent.detail !== undefined ? { detail: sent.detail } : {}),
	}
}

const same = (a: string, b: string): boolean => a.trim() === b.trim()

/** set_value, judged by the field as a fresh read shows it. */
export function judgeSetValue(
	before: UiRefFacts,
	expected: string,
	after: UiRefFacts | undefined,
): UiActResult {
	if (!after)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail:
				'the value was sent, but the field could not be read back (the window may have changed). Check it before setting it again.',
		}
	if (after.value === undefined)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail:
				'the value was sent; this control does not report its value, so it could not be checked. Look at the window.',
		}
	// A box that shows this very text as its hint proves nothing by reading it back.
	if (
		same(after.value, expected) &&
		before.value !== undefined &&
		same(before.value, after.value) &&
		looksLikeHint(before)
	)
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			readBack: { expected: trimText(expected), observed: trimText(after.value) },
			detail:
				'the box shows this text as its hint, so reading it back cannot show whether it was taken. Look at the window.',
		}
	if (same(after.value, expected))
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'safe',
			readBack: {
				expected: trimText(expected),
				observed: trimText(after.value),
			},
		}
	if (before.value !== undefined && same(before.value, after.value))
		return {
			ok: false,
			delivery: 'not_delivered',
			retrySafety: 'safe',
			readBack: {
				expected: trimText(expected),
				observed: trimText(after.value),
			},
			detail: isTextRole(before.role)
				? `the driver reported success, but the box still reads ${JSON.stringify(trimText(after.value))}, not the text sent. Look at the window first: only if the text is still not there, click the box in a window screenshot and use type_text.`
				: `the driver reported success, but the control still holds ${JSON.stringify(trimText(after.value))}, not the value sent. Nothing changed. This control may need real focus: choose the option with the keyboard or the pointer in the foreground, or use the browser tool for a web page.`,
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		readBack: { expected: trimText(expected), observed: trimText(after.value) },
		detail: `the control changed, but it now holds ${JSON.stringify(trimText(after.value))} instead of the value sent; it may have reformatted it. Check before setting it again.`,
	}
}

/** A confirmed effect settles a control's state only when its evidence is not a window change alone (a dialog opening is not a toggle). */
function confirmsState(signal: DriverSignal | undefined): boolean {
	if (signal?.effect !== 'confirmed') return false
	return signal.evidence.length === 0 || signal.evidence.includes('value_readback')
}

/** What the driver's own verdict adds to a read-back judgement: a sentence, and whether it settles the case. */
function driverNote(signal: DriverSignal | undefined): string {
	if (!signal) return ''
	const parts: string[] = []
	if (signal.effect === 'partial')
		parts.push('The driver says only part of the input was delivered.')
	const advice = escalationAdvice(signal)
	if (advice) parts.push(advice)
	return parts.length > 0 ? ` ${parts.join(' ')}` : ''
}

/**
 * toggle, judged by what the control reports. Its own toggle state decides when the driver gives one
 * (flipped: verified; unchanged: sent and not confirmed, never safe to repeat). Otherwise a flipped selected state or
 * a changed name is read as the effect, and a control that reports nothing it could be judged by stays
 * unconfirmed. The driver's own verdict counts where the read-back cannot decide: a `confirmed` effect
 * stands in for a control that could not be read, `partial` and an escalation are said in words.
 */
export function judgeToggle(
	before: UiRefFacts,
	after: UiRefFacts | undefined,
	signal?: DriverSignal,
): UiActResult {
	if (!after) {
		if (confirmsState(signal))
			return {
				ok: true,
				delivery: 'delivered_verified',
				retrySafety: 'unsafe',
				detail:
					'the driver confirmed the toggle took effect; the control itself could not be read back. A second toggle would undo it.',
			}
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: `the toggle was sent, but the control could not be read back. A second toggle would undo it; check first.${driverNote(signal)}`,
		}
	}
	if (before.toggled !== undefined && after.toggled !== undefined) {
		if (after.toggled !== before.toggled)
			return {
				ok: true,
				delivery: 'delivered_verified',
				retrySafety: 'unsafe',
				readBack: { expected: opposite(before.toggled), observed: after.toggled },
			}
		return {
			ok: true,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			readBack: { observed: after.toggled },
			detail: `pressed, nothing changed (state: ${after.toggled}). ${LATE_TOGGLE}${driverNote(signal)}`,
		}
	}
	if (after.selected !== before.selected)
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: {
				expected: String(!before.selected),
				observed: String(after.selected),
			},
		}
	if (after.name !== before.name)
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: { observed: trimText(after.name) },
			detail: 'the control now has a different name.',
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		readBack: { observed: String(after.selected) },
		detail: `${
			signal?.effect === 'confirmed'
				? 'the driver confirmed the click had an effect, but the control still reads the same. It may not report its state. A second toggle could undo it; check the window first.'
				: 'the toggle was sent, but the control still reads the same. It may not report its state, or it may not have changed. A second toggle could undo it; check the window first.'
		}${driverNote(signal)}`,
	}
}

function opposite(state: 'on' | 'off' | 'mixed'): string {
	return state === 'on' ? 'off' : 'on'
}

/** expand or collapse, judged by the control's own expand state; undefined when it reports none. */
export function judgeExpandState(
	before: UiRefFacts,
	after: UiRefFacts | undefined,
	want: 'expand' | 'collapse',
): UiActResult | undefined {
	if (before.expanded === undefined || after?.expanded === undefined) return undefined
	if (after.expanded === (want === 'expand'))
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: { observed: after.expanded ? 'expanded' : 'collapsed' },
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		readBack: { observed: after.expanded ? 'expanded' : 'collapsed' },
		detail: `pressed, nothing changed (state: ${after.expanded ? 'expanded' : 'collapsed'}). It may show the change late, and a second press could undo it: look before pressing again.`,
	}
}

const ITEM_ROLES = /^(ListItem|TreeItem|DataItem)$/

const SELECT_REFUSALS: Readonly<Record<string, string>> = {
	gone: 'the window is gone',
	not_found: 'the row is not in the window any more',
	ambiguous: 'more than one row matches',
	no_pattern: 'the row has no selection pattern',
	refused: 'the program refused the selection',
}

/** select by a click, judged by whether the control now reads as selected (a row that can also be invoked takes the selection pattern instead); the driver's own verdict is added the way {@link judgeToggle} adds it. */
export function judgeSelect(
	_before: UiRefFacts,
	after: UiRefFacts | undefined,
	signal?: DriverSignal,
): UiActResult {
	if (after?.selected === true)
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			readBack: { expected: 'selected', observed: 'selected' },
		}
	if (!after && confirmsState(signal))
		return {
			ok: true,
			delivery: 'delivered_verified',
			retrySafety: 'unsafe',
			detail:
				'the driver confirmed the click took effect; the control itself could not be read back.',
		}
	return {
		ok: true,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		...(after ? { readBack: { expected: 'selected', observed: 'not selected' } } : {}),
		detail: `the click was sent, but the control does not read as selected${after ? '' : ' (it could not be read back)'}.${driverNote(signal)}`,
	}
}

/** `0x…` hex, the form `bring_to_front` reports and `WindowInfo.id` carries. */
/** An input that asked for the screen: the foreground ladder's own idle gate covers it. */
function watchedOnScreen(action: WindowInputAction): boolean {
	return 'delivery_mode' in action && action.delivery_mode === 'foreground'
}

export function windowIdOf(hwnd: number): string {
	return `0x${hwnd.toString(16)}`
}

export function parseWindowId(value: unknown): number | undefined {
	// A handle as an object ({ hwnd }, { id }, { window_id } ...) is read by the id inside it.
	if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
		const record = value as Record<string, unknown>
		for (const key of ['window_id', 'windowId', 'hwnd', 'handle', 'id', 'value']) {
			if (record[key] === undefined || typeof record[key] === 'object') continue
			const found = parseWindowId(record[key])
			if (found !== undefined) return found
		}
		return undefined
	}
	if (typeof value === 'bigint')
		return value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined
	if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined
	if (typeof value !== 'string') return undefined
	const text = value.trim().toLowerCase()
	const parsed = /^0x[0-9a-f]+$/.test(text)
		? Number.parseInt(text.slice(2), 16)
		: /^\d+$/.test(text)
			? Number.parseInt(text, 10)
			: Number.NaN
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

interface CuaWindow {
	readonly window_id?: unknown
	readonly pid?: unknown
	readonly app_name?: unknown
	readonly title?: unknown
	readonly bounds?: {
		x?: unknown
		y?: unknown
		width?: unknown
		height?: unknown
	}
	readonly minimized?: unknown
	readonly is_on_screen?: unknown
	readonly z_index?: unknown
}

/** cua-driver's `list_windows` records as they are, the untitled ones too. */
function driverWindows(raw: unknown) {
	if (!Array.isArray(raw)) return []
	return (raw as CuaWindow[]).flatMap((entry) => {
		const { x, y, width, height } = entry.bounds ?? {}
		if (typeof width !== 'number' || typeof height !== 'number') return []
		return [
			{
				processName: typeof entry.app_name === 'string' ? entry.app_name : '',
				title: typeof entry.title === 'string' ? entry.title : '',
				bounds: {
					x: typeof x === 'number' ? x : 0,
					y: typeof y === 'number' ? y : 0,
					width,
					height,
				},
				minimized: entry.minimized === true,
			},
		]
	})
}

/**
 * cua-driver's `list_windows` records → the host's `WindowInfo`, front to back.
 *
 * Dropped: untitled windows, cua-driver's own (its cursor overlay covers the
 * whole screen), the shell's `Program Manager` desktop, and windows a pixel
 * wide or tall. `focused` is the front-most window that is not minimized —
 * cua-driver does not report the foreground window itself, and the
 * foreground window is the front of the non-topmost z-order.
 */
export function toWindowInfos(raw: unknown): WindowInfo[] {
	if (!Array.isArray(raw)) return []
	const kept: { info: Omit<WindowInfo, 'focused'>; z: number }[] = []
	for (const entry of raw as CuaWindow[]) {
		const hwnd = parseWindowId(entry.window_id)
		const title = typeof entry.title === 'string' ? entry.title : ''
		const app = typeof entry.app_name === 'string' ? entry.app_name : ''
		const pid = typeof entry.pid === 'number' ? entry.pid : undefined
		const bounds = entry.bounds
		if (hwnd === undefined || pid === undefined || !bounds) continue
		if (title.trim().length === 0) continue
		if (app.toLowerCase() === 'cua-driver.exe') continue
		if (app.toLowerCase() === 'explorer.exe' && title === 'Program Manager') continue
		const width = typeof bounds.width === 'number' ? bounds.width : 0
		const height = typeof bounds.height === 'number' ? bounds.height : 0
		if (width <= 1 || height <= 1) continue
		kept.push({
			info: {
				id: windowIdOf(hwnd),
				title,
				app: app.replace(/\.exe$/i, ''),
				pid,
				bounds: {
					x: typeof bounds.x === 'number' ? bounds.x : 0,
					y: typeof bounds.y === 'number' ? bounds.y : 0,
					width,
					height,
				},
				minimized: entry.minimized === true,
			},
			z: typeof entry.z_index === 'number' ? entry.z_index : Number.NEGATIVE_INFINITY,
		})
	}
	// Stable: records without a z-index keep cua-driver's order, after the rest.
	const ordered = kept
		.map((entry, index) => ({ ...entry, index }))
		.sort((a, b) => (b.z === a.z ? a.index - b.index : b.z - a.z))
	const front = ordered.find((entry) => !entry.info.minimized && Number.isFinite(entry.z))
	return ordered.map((entry) => ({ ...entry.info, focused: entry === front }))
}

/**
 * The accessibility host's window list → the host's `WindowInfo`, front to
 * back, with the same drops as {@link toWindowInfos} (untitled windows, the
 * driver's own, the shell's `Program Manager`, windows a pixel wide or tall).
 * `focused` is the window the system reports as the foreground one when it
 * is among those kept, else the front-most one that is not minimized.
 */
export function windowInfosFromHost(raw: readonly A11yWindow[]): WindowInfo[] {
	const kept: A11yWindow[] = []
	for (const entry of raw) {
		const hwnd = parseWindowId(entry.windowId)
		if (hwnd === undefined || entry.title.trim().length === 0) continue
		const app = entry.processName.toLowerCase()
		if (app === 'cua-driver.exe') continue
		if (app === 'explorer.exe' && entry.title === 'Program Manager') continue
		if (entry.bounds.width <= 1 || entry.bounds.height <= 1) continue
		kept.push(entry)
	}
	kept.sort((a, b) => a.z - b.z)
	const front =
		kept.find((entry) => entry.focused && !entry.minimized) ??
		kept.find((entry) => !entry.minimized)
	return kept.map((entry) => ({
		id: windowIdOf(parseWindowId(entry.windowId) as number),
		title: entry.title,
		app: entry.processName.replace(/\.exe$/i, ''),
		pid: entry.processId,
		bounds: { ...entry.bounds },
		minimized: entry.minimized,
		focused: entry === front,
	}))
}

function structured(result: McpToolResult, tool: string): Record<string, unknown> {
	if (!result.structuredContent)
		throw new Error(`cua-driver: ${tool} returned no structured result.`)
	return result.structuredContent
}

function requireNumber(source: Record<string, unknown>, key: string, tool: string): number {
	const value = source[key]
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		throw new Error(`cua-driver: ${tool} did not report ${key}.`)
	}
	return value
}

function optionalNumber(source: Record<string, unknown>, key: string): number | undefined {
	const value = source[key]
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function windowBounds(value: unknown): WindowInfo['bounds'] | undefined {
	if (typeof value !== 'object' || value === null) return undefined
	const facts = value as Record<string, unknown>
	const { x, y, width, height } = facts
	if (
		typeof x !== 'number' ||
		typeof y !== 'number' ||
		typeof width !== 'number' ||
		typeof height !== 'number' ||
		![x, y, width, height].every(Number.isFinite) ||
		width <= 0 ||
		height <= 0
	)
		return undefined
	return { x, y, width, height }
}

/** The ids of one program's windows in a list. */
function windowIdsOfProgram(windows: readonly WindowInfo[], pid: number): ReadonlySet<string> {
	return new Set(windows.filter((w) => w.pid === pid).map((w) => w.id))
}

function sameBounds(a: WindowInfo['bounds'], b: WindowInfo['bounds']): boolean {
	return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function decodePngDims(buffer: Buffer): { width: number; height: number } {
	if (buffer.length < 24 || buffer.readUInt32BE(12) !== 0x49484452) {
		throw new Error('cua-driver: the screenshot is not a PNG.')
	}
	return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}
