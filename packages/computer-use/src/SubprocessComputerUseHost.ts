import { AsyncLocalStorage } from 'node:async_hooks'
import type {
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseHost,
	ComputerUseResult,
	ComputerUseSettleRequest,
	ComputerUseSettleResult,
	DisplayGeometry,
	DisplayInfo,
	FocusWindowResult,
	Rect,
	ScreenArea,
	ScreenshotResult,
	UiActResult,
	UiElementAction,
	UiPickFileResult,
	UiSnapshot,
	UiSnapshotOptions,
	WindowBinding,
	WindowCaptureOptions,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'
import {
	A11yError,
	type AccessibilityBackend,
	type MacA11yHandle,
	type MacA11yHost,
	createMacA11yHost,
	createWindowsA11yHost,
} from './a11y/index.js'
import type { MacLiveKeyEffect, MacPresence } from './a11y/macos.js'
import { a11yDisabledByEnv } from './a11y/windows.js'
import type {
	LiveDraftTarget,
	LiveVisualTarget,
	MacPointer,
	MacPointerPreview,
} from './adapters/darwin-ax.js'
import { raiseX11Window } from './adapters/linux-atspi/raise.js'
import { AtspiSurface, atspiAvailable } from './adapters/linux-atspi/surface.js'
import { type Adapter, AdapterUnavailableError } from './adapters/types.js'
import type { Win32AdapterOptions } from './adapters/win32.js'
import { detectDisplayServer } from './detect/index.js'
import {
	ComputerUseLockedError,
	ComputerUseOffError,
	ComputerUseOutcomeUnknownError,
	ComputerUseStoppedError,
	LOCKED_TEXT,
} from './errors.js'
import {
	FOREGROUND_NEVER_TEXT,
	type ForegroundApprover,
	type ForegroundLadder,
	type ForegroundPolicy,
	type LadderTiming,
	type PauseState,
	createLinuxForegroundLadder,
	createMacProbe,
	createUnixForegroundLadder,
	createWindowsForegroundLadder,
} from './foreground/index.js'
import { markWindowPicture, resolveOcrEngine } from './grounding/engine.js'
import type { HelperOcr, OcrEngine } from './grounding/ocr.js'
import {
	LIVE_DRAG_STOPS,
	LIVE_HOTKEYS,
	type LiveButton,
	type LiveInput,
	type LiveInputOutcome,
	type LivePersonActivity,
	type LiveSurfacePress,
	liveDragShape,
	liveTextWindowShape,
	refusedBeforeSending,
	sameAppName,
} from './live-input.js'
import {
	type Presence,
	type RunEndReason,
	RunScope,
	type RunState,
	createWindowsPresence,
	screenSignalDisabledByEnv,
} from './presence/index.js'
import { PERSON_USED_TEXT } from './presence/notice.js'
import { TrailRecorder, type TrailRecorderOptions } from './trail/index.js'
import {
	CallAbortedError,
	abortable,
	currentCallSignal,
	inCallScope,
	markSent,
} from './util/call-scope.js'
import { SpawnError } from './util/spawn.js'
import { timeStage, withTiming } from './util/stage-timing.js'

const UNINITIALISED_CAPABILITIES: ComputerUseCapabilities = {
	displayServer: 'unknown',
	screenshot: false,
	mouse: false,
	keyboard: false,
	cursorPosition: false,
	clipboard: false,
}

const UNSAFE_TO_REPLAY_AFTER_START = new Set<ComputerUseAction['type']>([
	'mouse_click',
	'mouse_drag',
	'scroll',
	'type_text',
	'key',
])

/** The buttons a live click or drag can name. */
const LIVE_BUTTONS: readonly string[] = ['left', 'right', 'middle'] satisfies readonly LiveButton[]

/** A read-only question a live input needed failed: nothing was sent for it. */
class ReadFailed extends Error {
	constructor(readonly error: unknown) {
		super('A read-only question for a live input failed.')
		this.name = 'ReadFailed'
	}
}
/** How long an unused host keeps its adapter's process (see `idleReleaseMs`). */
const DEFAULT_IDLE_RELEASE_MS = 60_000
const WINDOW_SAMPLE_INTERVAL_MS = 750
/** The longest one input waits for the person before it is answered as not sent. */
const PERSON_LOOK_WAIT_MS = 15_000

interface WindowSampling {
	readonly window: WindowInfo
	readonly controller: AbortController
	timer?: NodeJS.Timeout
	frame:
		| { started: number; publish: () => WindowScreenshotResult; actions: number | undefined }
		| undefined
}

export interface ComputerUseBackendNotice {
	readonly backend: string
	readonly version?: string
	readonly fallbackReason?: string
	readonly capabilities: {
		readonly windowInput: boolean
		readonly uiTree: boolean
		readonly regionCapture: boolean
	}
}

export interface SubprocessComputerUseHostOptions {
	/**
	 * Whether the computer may be used now. Read before every look, input and lookup, and again after
	 * a wait for the person: false refuses the call. What is already held is still let go.
	 */
	readonly allowed?: () => boolean
	/** macOS only. Keep the latest verified foreground window frame in memory during a turn. */
	readonly continuousWindowCapture?: boolean
	/** Skip background samples that would invalidate this explicit frame's one-use click token. */
	readonly reserveWindowCapture?: () => boolean
	/** macOS only. Check the visible process at each foreground window pointer target. */
	readonly verifyForegroundPointer?: boolean
	readonly liveVisualTarget?: () => LiveVisualTarget | undefined
	/** One foreground insertion, bound to the same live request until the write. */
	readonly liveDraftTarget?: () => LiveDraftTarget | undefined
	/** macOS only. A surface that lets the person go on using the computer while a turn works. Their
	 * Escape stops the turn and calls this. Their keys, buttons and scrolling hold input up: an input due
	 * while they use the computer, or after they did since the last look, waits until they are done and
	 * is answered as not delivered. Moving the mouse changes nothing. */
	readonly onIntervention?: () => void
	/**
	 * Text marks for windows that have no accessibility tree: the text in a
	 * window picture is read on this machine (Windows.Media.Ocr through the
	 * native helper, Apple Vision on macOS, tesseract when it is installed) and
	 * numbered. On by default wherever an engine exists; `false` turns it off,
	 * as does `NAMZU_COMPUTER_USE_OCR=off`. A ready engine replaces the one
	 * found on this machine (for tests).
	 */
	readonly ocr?: boolean | OcrEngine
	readonly onBackend?: (notice: ComputerUseBackendNotice) => void

	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	/**
	 * Inject a pre-constructed adapter, bypassing platform detection. Primarily
	 * for tests; production usage should rely on `initialize()` to select the
	 * correct adapter automatically.
	 */
	readonly adapter?: Adapter
	/**
	 * The Windows backend (WSL included): cua-driver, pinned and downloaded on
	 * first use, with the PowerShell path as its fallback. See the README.
	 */
	readonly windows?: SubprocessComputerUseHostWindowsOptions
	/**
	 * The foreground ladder: how an action that can only be delivered in the
	 * foreground uses the user's screen. On Windows it is on by default.
	 */
	readonly foreground?: SubprocessComputerUseHostForegroundOptions
	/**
	 * The agent cursor and the border around the window being operated. On by
	 * default on Windows; `false` turns them off, as does the environment
	 * variable `NAMZU_COMPUTER_USE_PRESENCE=off`. A ready overlay replaces the
	 * one built for this machine (for tests).
	 */
	readonly presence?: boolean | Presence
	/**
	 * The glow along the edge of every monitor for the whole run, drawn where the presence can (the
	 * native helper on Windows). On by default; `false` turns it off, as does the environment variable
	 * `NAMZU_COMPUTER_USE_SCREEN_SIGNAL=off`. It is kept out of screenshots, but a screen recorder that
	 * cannot leave it out is the reason to switch it off. The cursor, the frame and the pill are not
	 * affected.
	 */
	readonly screenSignal?: boolean | (() => boolean)
	/** macOS only. Virtual moves and delivered targets in desktop points while the screen signal is enabled. */
	readonly onPointer?: (point: MacPointer) => void
	/** macOS only. Confirm that the virtual cursor reached an application icon before pressing it. */
	readonly previewApplicationIcon?: (
		point: { x: number; y: number },
		signal: AbortSignal,
	) => Promise<boolean>
	/** macOS foreground panel. Acknowledge the virtual cursor at a window target in global points. */
	readonly previewWindowTarget?: (
		point: { x: number; y: number },
		signal: AbortSignal,
	) => Promise<boolean>
	/**
	 * Told when a run begins (the first computer call of a turn), when it waits for the model between
	 * steps, and when it ends. The one source the pill, the terminal row and the Escape hint read.
	 */
	readonly onRunState?: (state: RunState, reason?: RunEndReason) => void
	/**
	 * The resident accessibility host (Windows, with the driver backend): the
	 * window list and the wait for a window to settle after an input come from
	 * it, and the driver answers whenever it cannot. On by default; `false`
	 * turns it off, as does the environment variable
	 * `NAMZU_COMPUTER_USE_A11Y=off`. A ready backend replaces the one built
	 * for this machine (for tests).
	 */
	readonly a11y?: boolean | AccessibilityBackend
	/**
	 * macOS: the accessibility helper ("Namzu Computer Use", a small app built from source on first use) that
	 * gives the host windows, window capture, the accessibility tree and scroll. On by default; `a11y:
	 * false` or `NAMZU_COMPUTER_USE_A11Y=off` turns it off. A ready handle replaces the real one (for tests).
	 */
	readonly macHelper?: MacA11yHandle
	/**
	 * Linux windows and controls through AT-SPI: on by default where python3 can bind it and the
	 * accessibility bus answers. `false` turns it off, as does `NAMZU_COMPUTER_USE_A11Y=off`. A ready
	 * surface replaces the one built for this machine (for tests).
	 */
	readonly atspi?: false | AtspiSurface
	/**
	 * How long the host may sit unused before it lets go of what its adapter keeps running (on Windows
	 * the cua-driver process and the cursor overlay it draws). The next call starts it again. Without
	 * this, every conversation of an app keeps its own driver until the conversation closes. Default 60
	 * seconds; 0 keeps it for the life of the host.
	 */
	readonly idleReleaseMs?: number
	/**
	 * The step trail: where a row goes for every action the host takes and
	 * which parts are kept (`off`, `text`, `pictures`; read at each step, so
	 * a setting changed mid-conversation applies to the next one). Absent, no
	 * trail is kept. Typed text and field values are never in a row.
	 */
	readonly trail?: TrailRecorderOptions
}

export interface SubprocessComputerUseHostForegroundOptions {
	/**
	 * Asks the person, once, whether an application may use the screen for a
	 * moment while they are busy. Absent (or answering `unavailable`), a run
	 * with nobody to ask waits and retries within a bound instead.
	 */
	readonly approve?: ForegroundApprover
	/** Names this session in the screen lease. */
	readonly session?: string
	/** Overrides for the thresholds and bounds; see `DEFAULT_TIMING`. */
	readonly timing?: Partial<LadderTiming>
	/**
	 * Told when Namzu pauses because the person is working (the state, whose
	 * words come from `pausedLine`) and when it goes on (undefined). Where the
	 * notice is shown: Desktop's working pill, the terminal's status row, a log line.
	 */
	readonly onPause?: (state: PauseState | undefined) => void
	/**
	 * A new turn is a message from the person and ends a pause. Set by hosts a
	 * person talks to (Desktop, the terminal); exec and scheduled runs leave it
	 * off and resume only when the person has been idle.
	 */
	readonly resumeOnNewTurn?: boolean
	/** A ready ladder, instead of the one built for this machine. For tests. */
	readonly ladder?: ForegroundLadder
	/**
	 * `computerUse.foreground`, read at every action. `never` refuses what needs the
	 * person's real keyboard or mouse (on this host as well as in the ladder); `allow`
	 * skips the question. Absent means `ask`.
	 */
	readonly policy?: () => ForegroundPolicy
}

export type SubprocessComputerUseHostWindowsOptions = Pick<
	Win32AdapterOptions,
	'backend' | 'cuaDriverPath' | 'cacheDir' | 'download' | 'onNotice' | 'onProgress'
>

function screenSignalEnabled(options: SubprocessComputerUseHostOptions): boolean {
	const option = options.screenSignal
	try {
		if ((typeof option === 'function' ? option() : option) === false) return false
	} catch {
		// The screen signal defaults to on if the preference is unavailable.
	}
	return !screenSignalDisabledByEnv(options.env ?? process.env)
}

/** A live input that is checked and sent. A release is neither: see `releaseLiveHolds`. */
type LiveSend = Exclude<LiveInput, { readonly kind: 'release' | 'describe' }>

/** See `SubprocessComputerUseHost.live`. */
interface LiveMemory {
	/** Ends what is still out when this stops being the session's: a drag under way has its button lifted
	 * and drops nothing, and the helper posts nothing more of any other input. */
	readonly over: AbortController
	/** The ordinary window the last live click went to, and what had the keyboard then. The click reaches the
	 * window's app only. The helper brings an app behind to the front first, as a person's click does, but with
	 * command held, or where that did not happen, another app stays in front. */
	clicked?:
		| {
				readonly windowId: string
				readonly pid: number
				readonly apps: readonly string[]
				readonly front?: string
				/** A window of the clicked one's app that kept its focus when that app came forward. */
				readonly focused?: string
				/** The person's keys, buttons and wheel at the click. Once they act, it says nothing. */
				readonly actions?: number
		  }
		| undefined
	/** Where the last live key or text went. */
	typed?: { readonly pid: number; readonly windowId?: string } | undefined
	/** The system search a live shortcut opened. */
	search?: { readonly pid: number; readonly windowId: string } | undefined
}

/** Every name an application is known by. A rule about any of them applies. */
function appNames({ app, bundle }: { readonly app: string; readonly bundle?: string }): string[] {
	return bundle ? [app, bundle] : [app]
}

/**
 * Subprocess-backed ComputerUseHost. Delegates platform-specific work to
 * adapters that spawn system CLIs (`screencapture`, `osascript`, `xdotool`,
 * `maim`, `grim`, PowerShell) or, on Windows, keep one cua-driver process.
 * The child-process model side-steps the macOS CFRunLoop pump problem that
 * blocks in-process native addons under Node/libuv — each subprocess owns
 * its own main thread.
 *
 * Lifecycle: `initialize()` probes the environment and selects the adapter.
 * Until then, `capabilities.displayServer` reflects detection but every
 * feature flag is `false`, and `execute` throws. `dispose()` stops what the
 * adapter keeps running.
 */
export class SubprocessComputerUseHost implements ComputerUseHost {
	readonly id = 'subprocess-computer-use-host'
	private _capabilities: ComputerUseCapabilities
	private adapter: Adapter | null = null
	private announcedBackend = false
	readonly withTiming: NonNullable<ComputerUseHost['withTiming']> = withTiming
	private ladder: ForegroundLadder | undefined
	private presence: Presence | undefined
	/** Whether a computer-use run is going on; the glow and the pill follow it. */
	readonly run = new RunScope()
	private a11y: AccessibilityBackend | undefined
	private ocrEngine: OcrEngine | undefined
	private macHelper: MacA11yHandle | undefined
	private readonly trailRecorder: TrailRecorder | undefined
	private idleTimer: NodeJS.Timeout | undefined
	private busy = 0
	/** Counts every call start, so a release can tell that one began while it was winding down. */
	private useEpoch = 0

	private activeTurn: string | undefined
	/** True while a live drag is out: its button is down, so no other live input may go in between. */
	private liveDragging = false
	/** The leases something may be held under through the helper, until a release of each is confirmed. */
	private readonly liveLeases = new Set<number>()
	/** A live session has read or sent through the helper, which therefore listens for the person's keys. */
	private liveListening = false
	/** What live input has clicked, typed into and opened. Another object takes its place when that stops
	 * being this session's to use: an input still out keeps the one it began with, and goes out no more. */
	private live: LiveMemory = { over: new AbortController() }
	private windowSampling: WindowSampling | undefined
	private authorizedSampleWindow: WindowInfo | undefined
	private samplingInFlight = false
	private windowSamplingEpoch = 0
	private watchedSignals = new Set<AbortSignal>()
	private unwatchIntervention: (() => void) | undefined
	private intervened = false
	/** The person's keys, buttons and wheel as of the last look of this turn, where they hold input up. */
	private seenActions: number | undefined
	/** How many of Namzu's own cards a person answered, as {@link noteAnswer} was told. */
	private handAnswers = 0
	private readonly checking = new AsyncLocalStorage<true>()
	private interventionAbort: AbortController | undefined
	private revision = 0

	constructor(private readonly options: SubprocessComputerUseHostOptions = {}) {
		const displayServer = detectDisplayServer(options.env, options.platform)
		this._capabilities = Object.freeze({
			...UNINITIALISED_CAPABILITIES,
			displayServer,
		})
		this.ladder = options.foreground?.ladder
		this.run.subscribe((state, reason) => this.followRun(state, reason))
		this.trailRecorder = options.trail ? new TrailRecorder(options.trail) : undefined
		if (options.adapter) {
			this.adapter = options.adapter
			this._capabilities = options.adapter.capabilities
		}
	}

	get capabilities(): ComputerUseCapabilities {
		return this._capabilities
	}

	/**
	 * What drives the desktop once initialised — `cua-driver 0.73.1`,
	 * `powershell`, … — for logs and diagnosis. Undefined before
	 * `initialize()` and for adapters that do not say.
	 */
	get backend(): string | undefined {
		return this.adapter?.backend
	}

	/** Why the preferred backend is not the one in use, when the adapter fell back. */
	get fallbackReason(): string | undefined {
		return this.adapter?.fallbackReason
	}

	/** The run's state to the glow and to whoever listens (the pill, the terminal row). */
	private followRun(state: RunState, reason?: RunEndReason): void {
		const signal = (
			typeof this.options.presence === 'object' ? this.options.presence : this.presence
		)?.screenSignal
		const wanted = screenSignalEnabled(this.options)
		try {
			// A glow that is up comes down with the run even when the setting went off meanwhile.
			if (state === 'idle') signal?.off()
			else if (wanted) signal?.on(state === 'waiting')
		} catch {
			// A signal that cannot be shown never fails the work.
		}
		try {
			this.options.onRunState?.(state, reason)
		} catch {
			// A listener's failure is not the run's.
		}
	}

	/**
	 * Finds the text engine this machine has and, when there is one and the adapter can capture a
	 * window, says so in the capabilities. Never fails the host: no engine is only no marks.
	 */
	private async prepareOcr(adapter: Adapter): Promise<void> {
		const option = this.options.ocr
		if (option === false || adapter.capabilities.windowCapture !== true || !adapter.captureWindow)
			return
		try {
			this.ocrEngine =
				typeof option === 'object'
					? option
					: await resolveOcrEngine({
							platform: this.options.platform ?? process.platform,
							env: this.options.env ?? process.env,
							...(isHelperOcr(this.a11y) ? { helper: this.a11y } : {}),
						})
		} catch {
			this.ocrEngine = undefined
		}
		if (this.ocrEngine)
			this._capabilities = Object.freeze({ ...adapter.capabilities, ocrMarks: true })
	}

	private announceBackend(adapter: Adapter): void {
		if (this.announcedBackend) return
		this.announcedBackend = true
		const [backend, version] = (adapter.backend ?? adapter.capabilities.displayServer).split(' ', 2)
		this.options.onBackend?.({
			backend: backend ?? 'unknown',
			...(version ? { version } : {}),
			...(adapter.fallbackReason ? { fallbackReason: adapter.fallbackReason } : {}),
			capabilities: {
				windowInput:
					adapter.capabilities.windowCapture === true &&
					!!adapter.captureWindow &&
					!!adapter.executeWindow,
				uiTree: adapter.capabilities.uiTree === true && !!adapter.uiSnapshot && !!adapter.uiAct,
				regionCapture: adapter.capabilities.regionCapture === true && !!adapter.captureRegion,
			},
		})
	}

	/**
	 * `signal` gives the start up: a download, build or launch is ended, nothing further is started or
	 * announced, and the call rejects. {@link dispose} then lets go of what was made.
	 */
	async initialize({ signal }: { readonly signal?: AbortSignal } = {}): Promise<void> {
		signal?.throwIfAborted()
		if (this.adapter) {
			await this.prepareOcr(this.adapter)
			this.announceBackend(this.adapter)
			return
		}
		const displayServer = this._capabilities.displayServer
		if (!this.ladder && displayServer === 'win32') {
			this.ladder = createWindowsForegroundLadder({
				...(this.options.env !== undefined ? { env: this.options.env } : {}),
				...(this.options.platform !== undefined ? { platform: this.options.platform } : {}),
				...(this.options.foreground?.approve ? { approve: this.options.foreground.approve } : {}),
				...(this.options.foreground?.session ? { session: this.options.foreground.session } : {}),
				...(this.options.foreground?.timing ? { timing: this.options.foreground.timing } : {}),
				...(this.options.foreground?.onPause ? { onPause: this.options.foreground.onPause } : {}),
				...(this.options.foreground?.resumeOnNewTurn ? { resumeOnNewTurn: true } : {}),
				...(this.options.foreground?.policy ? { policy: this.options.foreground.policy } : {}),
			})
		}
		if (!this.presence && displayServer === 'win32') {
			const option = this.options.presence
			this.presence =
				typeof option === 'object'
					? option
					: createWindowsPresence({
							...(this.options.env !== undefined ? { env: this.options.env } : {}),
							...(this.options.platform !== undefined ? { platform: this.options.platform } : {}),
							...(option === false ? { enabled: false } : {}),
						})
		}
		if (!this.a11y && displayServer === 'win32') {
			const option = this.options.a11y
			this.a11y =
				typeof option === 'object'
					? option
					: createWindowsA11yHost({
							...(this.options.env !== undefined ? { env: this.options.env } : {}),
							...(this.options.platform !== undefined ? { platform: this.options.platform } : {}),
							...(option === false ? { enabled: false } : {}),
						})
		}
		if (!this.macHelper && displayServer === 'darwin') {
			this.macHelper =
				this.options.macHelper ??
				createMacA11yHost({
					...(this.options.env !== undefined ? { env: this.options.env } : {}),
					...(this.options.platform !== undefined ? { platform: this.options.platform } : {}),
					...(this.options.a11y === false ? { enabled: false } : {}),
					...(this.options.windows?.onNotice ? { onNotice: this.options.windows.onNotice } : {}),
					...(this.options.windows?.onProgress
						? { onProgress: this.options.windows.onProgress }
						: {}),
					...(signal ? { signal } : {}),
				})
		}
		const watch = {
			...(this.options.env !== undefined ? { env: this.options.env } : {}),
			...(this.options.foreground?.approve ? { approve: this.options.foreground.approve } : {}),
			...(this.options.foreground?.session ? { session: this.options.foreground.session } : {}),
			...(this.options.foreground?.timing ? { timing: this.options.foreground.timing } : {}),
			...(this.options.foreground?.onPause ? { onPause: this.options.foreground.onPause } : {}),
			...(this.options.foreground?.resumeOnNewTurn ? { resumeOnNewTurn: true } : {}),
			...(this.options.foreground?.policy ? { policy: this.options.foreground.policy } : {}),
		}
		// The ladder on a Mac watches the person through the helper app; no helper, no watching.
		if (!this.ladder && displayServer === 'darwin' && this.macHelper) {
			const helper = this.macHelper
			this.ladder = createUnixForegroundLadder(() => createMacProbe(helper.host), watch)
		}
		let atspi: AtspiSurface | undefined
		if (displayServer === 'x11' || displayServer === 'wayland') {
			// The surface needs the ladder to wait for the person, and the ladder asks the surface which
			// application is in front where the display server will not say.
			const env = this.options.env ?? process.env
			if (!this.ladder)
				this.ladder = createLinuxForegroundLadder({
					...watch,
					displayServer,
					activePid: () => atspi?.activePid() ?? Promise.resolve(undefined),
				})
			if (this.options.atspi !== false && this.options.a11y !== false && !a11yDisabledByEnv(env)) {
				const surface =
					this.options.atspi ??
					new AtspiSurface({
						ladder: this.ladder,
						...(displayServer === 'x11' ? { raise: raiseX11Window } : {}),
					})
				if (this.options.atspi || (await atspiAvailable())) atspi = surface
			}
		}
		signal?.throwIfAborted()
		const adapter = await loadAdapter(
			displayServer,
			this.options,
			this.ladder,
			this.presence,
			this.a11y,
			this.macHelper,
			atspi,
			this.options.previewWindowTarget ? this.previewWindowTarget.bind(this) : undefined,
			() => (this.waitsForPerson() ? this.seenActions : undefined),
			signal,
		)
		// Loading an adapter proves its tools exist on PATH, not that a desktop
		// answers. A WSL process finds PowerShell and still may have no
		// interactive Windows session to capture; an ssh session finds xdotool
		// and no display. The host used to become "ready" on the first and let
		// every later action fail the same way — and a model that reads the
		// same error asks again. One cheap read here turns that into "computer
		// use is unavailable on this device" before any tool is mounted.
		try {
			signal?.throwIfAborted()
			await adapter.getDisplayGeometry()
			signal?.throwIfAborted()
		} catch (error) {
			await adapter.dispose?.().catch(() => undefined)
			signal?.throwIfAborted()
			const reason = error instanceof Error ? error.message : String(error)
			const fallback = adapter.fallbackReason
				? ` (cua-driver was not used: ${adapter.fallbackReason})`
				: ''
			throw new AdapterUnavailableError(
				`SubprocessComputerUseHost: the ${displayServer} adapter loaded but the desktop did not answer: ${reason}${fallback}`,
			)
		}
		this._capabilities = adapter.capabilities
		await this.prepareOcr(adapter)
		if (signal?.aborted) {
			await adapter.dispose?.().catch(() => undefined)
			signal.throwIfAborted()
		}
		this.adapter = adapter
		this.armIdleRelease()
		this.announceBackend(adapter)
		this.sayWhenPersonIsUnseen()
	}

	/**
	 * Where Namzu acts in the background beside the person (Linux, macOS) but cannot read their idle
	 * time, it cannot wait for them: the person is told once, in the plain sentence, and the reason
	 * follows for whoever has to fix it.
	 */
	private sayWhenPersonIsUnseen(): void {
		const server = this._capabilities.displayServer
		const ladder = this.ladder
		if (!ladder || (server !== 'x11' && server !== 'wayland' && server !== 'darwin')) return
		void ladder
			.canSeePerson()
			.then((seen) => {
				if (!seen.ok) this.options.windows?.onNotice?.(seen.reason)
			})
			.catch(() => undefined)
	}

	async getDisplayGeometry(): Promise<DisplayGeometry> {
		const adapter = this.requireAdapter()
		return adapter.getDisplayGeometry()
	}

	async execute(action: ComputerUseAction, signal?: AbortSignal): Promise<ComputerUseResult> {
		const adapter = this.requireAdapter()
		if (action.type === 'screenshot') this.stopWindowSampling()
		const read = action.type === 'screenshot' || action.type === 'cursor_position'
		// A picture taken for a check of the caller's own is no look: the list of what was done
		// says nothing of it.
		if (read && this.checking.getStore())
			return this.executeUntrailed(adapter, action, read, signal)
		return this.trailed(
			(result, failed) =>
				this.trailRecorder?.screen(
					action,
					failed ? undefined : result,
					// The record keeps no picture that shows an application the person put off limits.
					result?.type === 'screenshot' &&
						!(action.type === 'screenshot' && action.record === false)
						? result.result.data
						: undefined,
				),
			() => this.executeUntrailed(adapter, action, read, signal),
		)
	}

	private executeUntrailed(
		adapter: Adapter,
		action: ComputerUseAction,
		read: boolean,
		signal: AbortSignal | undefined,
	): Promise<ComputerUseResult> {
		return this.scoped(
			signal,
			async () => {
				// A display action is real input on every platform: under `never` nothing is sent, moved or raised.
				if (!read && this.neverTakeInput()) {
					return {
						type: 'ok',
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: FOREGROUND_NEVER_TEXT,
					}
				}
				if (await this.locked()) {
					if (read) throw new ComputerUseLockedError()
					return {
						type: 'ok',
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: LOCKED_TEXT,
					}
				}
				if (!read && this.interventionAbort) await this.checkDispatch()
				if (!read && this.waitsForPerson() && (await this.heldForPerson()))
					return {
						type: 'ok',
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: PERSON_USED_TEXT,
					}
				this.refuseWhenOff()
				try {
					const result =
						action.type === 'cursor_position'
							? await stoppable(adapter, action.type, false, () => adapter.execute(action))
							: await timeStage(
									action.type === 'screenshot' ? 'capture_encode' : 'input_delivery',
									() => {
										const run = () =>
											stoppable(adapter, action.type, !read, () => adapter.execute(action))
										return action.type === 'screenshot' ? this.looked(run) : run()
									},
								)
					if (action.type === 'screenshot') await this.notCapturedLocked()
					return result
				} catch (error) {
					// SpawnError is produced only after the subprocess started and then
					// timed out or closed non-zero. An unsafe action may have taken effect
					// before that terminal status (a multi-command drag is the clearest
					// example), so replaying it could duplicate or compound the change.
					// A raw spawn error means the process never established that boundary;
					// safe reads and idempotent mouse_move keep their ordinary diagnosis.
					if (error instanceof SpawnError && UNSAFE_TO_REPLAY_AFTER_START.has(action.type)) {
						throw new ComputerUseOutcomeUnknownError(action.type, error)
					}
					throw error
				}
			},
			read
				? undefined
				: (sent): ComputerUseResult => ({
						type: 'ok',
						...abortedDelivery(sent),
					}),
		)
	}

	/** Offered to the model only when `capabilities.windows` is true. */
	async listWindows(signal?: AbortSignal): Promise<readonly WindowInfo[]> {
		const adapter = this.requireAdapter()
		if (!adapter.listWindows) throw unsupported('listWindows', this._capabilities.displayServer)
		return this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			return timeStage('list_windows', () =>
				(adapter.listWindows as NonNullable<Adapter['listWindows']>)(),
			)
		})
	}

	/**
	 * Windows that are not on screen: minimised, or on another desktop. Where the system does not
	 * tell them apart from the rest of its list, {@link listWindows} has them already.
	 */
	async listAwayWindows(signal?: AbortSignal): Promise<readonly WindowInfo[]> {
		const adapter = this.requireAdapter()
		const list = adapter.listAwayWindows?.bind(adapter)
		if (!list) return []
		return this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			return timeStage('list_windows', () => list())
		})
	}

	/** Offered to the model only when `capabilities.displays` is true. */
	async listDisplays(signal?: AbortSignal): Promise<readonly DisplayInfo[]> {
		const adapter = this.requireAdapter()
		if (!adapter.listDisplays) throw unsupported('listDisplays', this._capabilities.displayServer)
		// Not a look and not an input: what the displays are called costs no reading of the person's
		// own use, which every scoped call takes while a turn is watched.
		signal?.throwIfAborted()
		return adapter.listDisplays()
	}

	/** Where every window is now, so that applications can be left out of a picture. */
	async listScreenAreas(signal?: AbortSignal): Promise<readonly ScreenArea[]> {
		const adapter = this.requireAdapter()
		const windows = adapter.listWindows?.bind(adapter)
		const read =
			adapter.listScreenAreas?.bind(adapter) ??
			(windows &&
				(async () =>
					(await windows())
						.filter((window) => !window.minimized)
						.map(({ app, bundleName, bounds }) => ({
							app,
							...(bundleName ? { bundleName } : {}),
							bounds,
						}))))
		if (!read) throw unsupported('listScreenAreas', this._capabilities.displayServer)
		return this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			return timeStage('list_windows', read)
		})
	}

	/** Check the same desktop constraints immediately before a reviewed app activation. */
	async canActivateApplication(signal: AbortSignal): Promise<boolean> {
		this.requireAdapter()
		return this.scoped(signal, async () => {
			if (this.neverTakeInput() || (await this.locked())) return false
			await this.checkDispatch()
			return !this.neverTakeInput() && !signal.aborted
		})
	}

	/**
	 * How many times the person pressed Escape on the keyboard since the first call, so that a live
	 * voice session can stop on two quick presses. Only a count: no window is read and nothing is
	 * sent, and an Escape that Namzu itself sends does not count. Undefined where it cannot be read.
	 * `onPerson` also gets the person's use of the computer, from the same reading.
	 */
	async liveEscapes(
		signal?: AbortSignal,
		onPerson?: (activity: LivePersonActivity) => void,
		/** The lease of what the session holds: this read renews it, and says whether it is still held. */
		renew?: number,
		/** No screen is shared: only Escape is read, and the helper does not listen for the person's keys. */
		escapesOnly?: boolean,
	): Promise<number | undefined> {
		const helper = this.macHelper?.host
		if (!helper || this._capabilities.displayServer !== 'darwin') return
		if (!escapesOnly) this.liveListening = true
		try {
			return await helper.liveEscapes(signal, onPerson, renew, escapesOnly)
		} catch {
			return
		}
	}

	/**
	 * One key, system shortcut, text, click, wheel input or drag that a live voice session asked for,
	 * outside any model turn. A key, text or system shortcut carries the process and window it is meant
	 * for, and the helper checks that they still have the keyboard, and the person's own input, right before
	 * each key goes down; anything else is refused with nothing sent. A click, wheel input, drag, plain key or text goes to that app only, so the
	 * person's pointer never moves. A shortcut, and any key or text for a panel that has the keyboard while
	 * another app stays in front, goes out as from a keyboard. While a drag is out,
	 * every other live input is refused as `busy`: its button is down until the drag's answer. A drag's
	 * `signal` ending while it runs stops it where it is (`uncertain`, cause `drag_stopped`); the drag
	 * stays out until the helper has answered. Whatever fails before the helper is sent the input itself is
	 * `refused`; only a failure after that is `uncertain`. A click that went out names its window and
	 * process in its `sent` outcome; a text that names a `window` goes to that window only.
	 *
	 * `cancel` ends an input, as an interruption does: one not yet written to the helper does not go out,
	 * and the helper is told to post nothing more of one it has. A drag stops when its `signal` ends.
	 *
	 * A `hold` stays down until a `release`, or until the helper lets it go by its own rules. A `release` is
	 * never refused: letting go is always right.
	 */
	async liveInput(
		input: LiveInput,
		signal: AbortSignal,
		cancel?: AbortSignal,
	): Promise<LiveInputOutcome> {
		if (input.kind === 'release') return this.releaseLiveHolds(input.lease, input.drop)
		if (input.kind === 'describe') return this.describeLive(input, signal)
		this.liveListening = true
		if (this.liveDragging) return { status: 'refused', cause: 'busy' }
		// An input the person's own keys or buttons held up is refused, never sent after them: it was
		// aimed before they used the computer.
		const send = () => this.sendLiveInput(input, signal, undefined, cancel)
		if (input.kind !== 'drag') return send()
		// Taken before the first await, so an input asked for while this drag is checked waits for nothing.
		this.liveDragging = true
		try {
			return await send()
		} finally {
			this.liveDragging = false
		}
	}

	/** The window a key would be sent to now, chosen as `liveInput` chooses it: the one the last click
	 * went to where what was in front has not changed since, otherwise the one in front. Nothing of
	 * that memory is used up. */
	private async keyWindow(
		helper: MacA11yHandle['host'],
		exclude: readonly number[],
		signal: AbortSignal,
	): Promise<{ pid: number; window?: number } | undefined> {
		const seen = await helper.presence(signal)
		const front = seen.keyboard && !exclude.includes(seen.keyboard.pid) ? seen.keyboard : seen.front
		const had = front ? String(front.windowId) : undefined
		const clicked = this.live.clicked
		const behind =
			clicked &&
			clicked.actions === seen.actionRevision &&
			had !== clicked.windowId &&
			(had === clicked.front || (clicked.focused !== undefined && had === clicked.focused))
		const pid = behind ? clicked.pid : front?.pid
		if (pid === undefined || pid <= 0) return
		const window = Number(behind ? clicked.windowId : had)
		return { pid, ...(Number.isSafeInteger(window) && window > 0 ? { window } : {}) }
	}

	/** Reads what a press or a key would reach, for a question. Nothing is sent, so none of the checks
	 * of an input are asked. */
	private async describeLive(
		input: Extract<LiveInput, { kind: 'describe' }>,
		signal: AbortSignal,
	): Promise<LiveInputOutcome> {
		const helper = this.macHelper?.host
		if (!helper || this._capabilities.displayServer !== 'darwin' || this.switchedOff())
			return { status: 'refused', cause: 'unavailable' }
		try {
			const { x, y, exclude } = input
			const target =
				x === undefined || y === undefined
					? await this.keyWindow(helper, exclude, signal)
					: { x, y, scale: (await this.getDisplayGeometry()).scaleFactor }
			return { status: 'sent', about: await helper.liveDescribe({ ...target, exclude }, signal) }
		} catch {
			return { status: 'refused', cause: 'read' }
		}
	}

	/**
	 * The session that shared the screen is over, or another one now: what it clicked, typed into or
	 * opened is forgotten, what it holds is let go, and the helper stops listening for the person's keys.
	 * An input still on its way is stopped: one not yet written does not go out, and a drag that is out
	 * drops nothing.
	 */
	forgetLiveTargets(): void {
		this.forgetLiveInput()
		if (!this.liveListening) return
		this.liveListening = false
		// Best effort: a helper that never hears it stops listening on its own a little later.
		void this.macHelper?.host.liveEnd().catch(() => undefined)
	}

	/** The same for a turn that begins while the screen is still shared, which keeps the helper listening. */
	private forgetLiveInput(): void {
		this.releaseLiveLeases()
		this.live.over.abort()
		this.live = { over: new AbortController() }
	}

	/** Releases each lease by its own name, so that nothing held after this is let go with them. */
	private releaseLiveLeases(): void {
		for (const lease of this.liveLeases) void this.releaseLiveHolds(lease)
	}

	/** Has the helper let go of what is held under `lease`. Nothing is checked first. */
	private async releaseLiveHolds(lease: number, drop?: boolean): Promise<LiveInputOutcome> {
		const helper = this.macHelper?.host
		// Without the helper nothing can say that what may be down came up.
		if (!helper || this._capabilities.displayServer !== 'darwin')
			return this.liveLeases.has(lease) ? { status: 'uncertain' } : { status: 'sent' }
		try {
			const lost = await helper.liveRelease(lease, drop)
			this.liveLeases.delete(lease)
			return { status: 'sent', ...(lost === undefined ? {} : { lost }) }
		} catch {
			return { status: 'uncertain' }
		}
	}

	/**
	 * One left click of a live session's turn at a point that is not on an ordinary window: a menu bar
	 * item, the menu bar, the Dock, an open menu, a panel or a notification. No picture of a window can
	 * show those, so the turn's own window press never reaches them. Answers `window`, with nothing sent,
	 * when an ordinary window takes the press there. `label` is the visible name of the target; in a
	 * dialog the control must fit it. `claim` is asked right before the click goes out, and false keeps it.
	 */
	async pressLiveSurface(
		press: LiveSurfacePress,
		signal: AbortSignal,
	): Promise<LiveInputOutcome | { readonly status: 'window' }> {
		if (this.liveDragging) return { status: 'refused', cause: 'busy' }
		const { label, claim, ...click } = press
		const outcome = await this.sendLiveInput({ kind: 'click', modifiers: [], ...click }, signal, {
			label,
			...(claim ? { claim } : {}),
		})
		if (outcome.status === 'sent' && screenSignalEnabled(this.options)) {
			const scale = (await this.getDisplayGeometry().catch(() => undefined))?.scaleFactor
			if (scale) {
				const { reportPointer } = await import('./adapters/darwin-ax.js')
				reportPointer(this.options.onPointer, 'control', { x: press.x / scale, y: press.y / scale })
			}
		}
		return outcome
	}

	private async sendLiveInput(
		input: LiveSend,
		signal: AbortSignal,
		surface: undefined,
		cancel: AbortSignal | undefined,
	): Promise<LiveInputOutcome>
	private async sendLiveInput(
		input: LiveSend,
		signal: AbortSignal,
		surface: { readonly label: string; readonly claim?: () => boolean },
	): Promise<LiveInputOutcome | { readonly status: 'window' }>
	private async sendLiveInput(
		input: LiveSend,
		signal: AbortSignal,
		/** The turn's own click, for a surface only. */
		surface?: { readonly label: string; readonly claim?: () => boolean },
		cancel?: AbortSignal,
	): Promise<LiveInputOutcome | { readonly status: 'window' }> {
		const refused = (cause: string, check?: string): LiveInputOutcome => ({
			status: 'refused',
			cause,
			...(check ? { check } : {}),
		})
		// Taken before the first await: what this input learns and reads is this one's alone.
		const live = this.live
		const helper = this.macHelper?.host
		if (
			!helper ||
			this._capabilities.displayServer !== 'darwin' ||
			this.neverTakeInput() ||
			this.switchedOff()
		)
			return refused('unavailable')
		// A turn that uses the computer has the screen; a live input never cuts into it.
		if (this.activeTurn !== undefined && !surface) return refused('busy')
		const now = Date.now()
		if (
			!Number.isSafeInteger(input.expiresAt) ||
			input.expiresAt <= now ||
			input.expiresAt > now + 5000
		)
			return refused('frame')
		if (await this.locked().catch(() => true)) return refused('locked')
		const flags = [...new Set(input.modifiers)]
		// Until the request for the input itself is written to the helper, nothing can have gone out: every
		// failure before that, of a read-only question included, is a refusal. Only one after it is uncertain.
		let written = false
		// What ends this input once the helper has it: the end of what it is for, and its caller's stop. A
		// drag stops with the signal it is given.
		const wanted = AbortSignal.any([signal, live.over.signal])
		const stop = cancel
			? AbortSignal.any([wanted, cancel])
			: input.kind === 'drag'
				? undefined
				: wanted
		const write = () => {
			// Forgotten, or a turn began, since it was asked for: it is no longer this session's to send.
			if (live !== this.live || (!surface && this.activeTurn !== undefined)) return false
			if (this.switchedOff()) return false
			if (cancel?.aborted || stop?.aborted || surface?.claim?.() === false) return false
			written = true
			return true
		}
		/** What has the keyboard: a panel such as Spotlight, while another app stays in front, or that app.
		 * The bar that shows the session takes no live input, so while it has the keyboard, that app counts. */
		const keyboardOf = ({ keyboard, front }: MacPresence) =>
			keyboard && !input.exclude.includes(keyboard.pid) ? keyboard : front
		/** A read-only question to the helper. Its failure sends nothing. */
		const read = async <T>(ask: () => Promise<T>): Promise<T> => {
			try {
				return await ask()
			} catch (error) {
				throw new ReadFailed(error)
			}
		}
		/** What a key or shortcut did beyond going out, for the outcome. */
		let effect: MacLiveKeyEffect = {}
		const took = ({ search, desktop }: MacLiveKeyEffect) => {
			if (search) live.search = search
			effect = {
				...(search ? { search } : {}),
				...(desktop ? { desktop } : {}),
			}
		}
		/**
		 * Where a key or text goes: the window that has the keyboard. After a live click in a window behind
		 * it that is the clicked one, as a person's click would have made it, until the first key or text
		 * after it, or until something else has come to the front. The helper then gives it the keyboard first
		 * (`take`), as it does for the app in front while the session's own bar still has it. One meant for the
		 * system search goes to that search while it has the keyboard, and nowhere else.
		 */
		const keyboardTarget = async () => {
			const seen = await read(() => helper.presence(signal))
			const front = keyboardOf(seen)
			// A shortcut still works in an app without a window, as one that opens a window. The helper refuses
			// every other key there.
			const bare = input.kind === 'key' || input.kind === 'hold' ? seen.windowless : undefined
			const had = front ? String(front.windowId) : undefined
			const clicked = live.clicked
			const meant = 'search' in input && input.search === true
			const search = live.search
			const target:
				| {
						readonly windowId?: string
						readonly pid: number
						readonly apps: readonly string[]
						readonly take?: true
						/** The person's actions the remembered click still stands on. */
						readonly actions?: number
				  }
				| undefined = meant
				? search && front && front.pid === search.pid && had === search.windowId
					? { windowId: search.windowId, pid: search.pid, apps: appNames(front) }
					: undefined
				: clicked &&
						clicked.actions === seen.actionRevision &&
						had !== clicked.windowId &&
						(had === clicked.front || (clicked.focused !== undefined && had === clicked.focused))
					? {
							windowId: clicked.windowId,
							pid: clicked.pid,
							apps: clicked.apps,
							take: true,
							...(clicked.actions !== undefined ? { actions: clicked.actions } : {}),
						}
					: front && front.pid > 0
						? {
								windowId: String(front.windowId),
								pid: front.pid,
								apps: appNames(front),
								...(seen.keyboard && front !== seen.keyboard ? { take: true } : {}),
							}
						: bare && bare.pid > 0
							? { pid: bare.pid, apps: appNames(bare) }
							: undefined
			const terminal = 'mayHoldTerminal' in input ? input.mayHoldTerminal : undefined
			if (
				!target ||
				input.exclude.includes(target.pid) ||
				('continues' in input &&
					input.continues &&
					(target.pid !== live.typed?.pid || target.windowId !== live.typed.windowId))
			)
				return 'owner' as const
			// The window is there, and its app is not let take these keys or this text.
			if (!target.apps.every((app) => input.refuseApp?.(app) === false)) return 'app_keys' as const
			return {
				...target,
				...(target.apps.some((app) => terminal?.(app)) ? { editor: true as const } : {}),
			}
		}
		try {
			if (input.kind === 'text') {
				// Return, Tab and other controls are keys that submit or move focus, never text.
				if (!input.text || input.text.length > 2000 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.text))
					return refused('text')
				const window = input.window
				if (window !== undefined && !liveTextWindowShape(window)) return refused('visual_owner')
				const target = await keyboardTarget()
				if (typeof target === 'string') return refused(target)
				if (!target.windowId) return refused('owner')
				// The text goes only to the window it was meant for, while it has the keyboard, and only if its app
				// is the one named. The helper checks all of it again before the first character.
				if (
					window &&
					(target.windowId !== String(window.hwnd) ||
						target.pid !== window.pid ||
						!target.apps.some((app) => sameAppName(app, window.app)))
				)
					return refused('visual_owner')
				const { typed, stopped: cause } = await helper.liveText(
					{
						windowId: target.windowId,
						pid: target.pid,
						// The rest of a text stays in the control its first part went to.
						...(input.continues ? { continues: true } : {}),
						...(target.take ? { take: true } : {}),
						...(target.editor ? { editor: true } : {}),
						...(target.actions !== undefined ? { actionRevision: target.actions } : {}),
						text: input.text,
						expiresAt: input.expiresAt,
						exclude: input.exclude,
						...(window ? { app: window.app } : {}),
					},
					signal,
					write,
					stop,
				)
				// The first text or key after a click uses up what it said, also where its window has the keyboard.
				live.clicked = undefined
				live.typed = { pid: target.pid, windowId: target.windowId }
				if (typed === input.text.length) return { status: 'sent' }
				return { status: 'uncertain', typed, ...(cause ? { cause } : {}) }
			}
			if (input.kind === 'hotkey') {
				if (!LIVE_HOTKEYS.includes(input.name) || flags.length) return refused('key')
				const { name, expiresAt, exclude } = input
				const seen = await read(() => helper.presence(signal))
				// The shortcut is for macOS, but what has the keyboard can take it too, as a remote desktop does:
				// that app is asked about, and the shortcut goes out only while it still has the keyboard.
				const has = keyboardOf(seen) ?? seen.windowless
				if (!has || has.pid <= 0 || exclude.includes(has.pid)) return refused('owner')
				if (appNames(has).some((app) => input.refuseApp?.(app) !== false)) return refused('app')
				const windowId = 'windowId' in has ? String(has.windowId) : undefined
				if (name === 'spotlight') live.search = undefined
				took(
					await helper.liveHotkey(
						{ name, pid: has.pid, ...(windowId ? { windowId } : {}), expiresAt, exclude },
						signal,
						write,
						stop,
					),
				)
				// What was clicked before no longer says where the keyboard is.
				live.clicked = undefined
			} else if (input.kind === 'hold' && 'key' in input) {
				const { liveKeyOf } = await import('./adapters/darwin.js')
				const key = liveKeyOf(input.key)
				if (!key) return refused('key')
				const target = await keyboardTarget()
				if (typeof target === 'string') return refused(target)
				// Marked before it is written: from then on something may be down.
				const held = () => {
					const going = write()
					if (going) this.liveLeases.add(input.lease)
					return going
				}
				await helper.liveHold(
					{
						lease: input.lease,
						...(input.opens ? { opens: true } : {}),
						...(target.windowId ? { windowId: target.windowId } : {}),
						pid: target.pid,
						...(target.take ? { take: true } : {}),
						...(target.editor ? { editor: true } : {}),
						...(target.actions !== undefined ? { actionRevision: target.actions } : {}),
						...('character' in key ? { character: key.character } : { code: key.code }),
						flags,
						expiresAt: input.expiresAt,
						exclude: input.exclude,
					},
					held,
					stop,
				)
				live.clicked = undefined
			} else if (input.kind === 'hold' || input.kind === 'move') {
				const { x, y } = input
				if (input.kind === 'hold' && !LIVE_BUTTONS.includes(input.button)) return refused('button')
				const { scaleFactor } = await read(() => this.getDisplayGeometry())
				const target = await read(() =>
					helper.liveTarget({ x, y, scale: scaleFactor, exclude: input.exclude }, signal),
				)
				if (!target) return refused('owner', 'host_no_window')
				if (target.pids.some((pid) => input.exclude.includes(pid)))
					return refused('owner', 'host_own_window')
				if (target.apps.some((app) => input.refuseApp?.(app) !== false)) return refused('app')
				const at = {
					windowId: target.windowId,
					x,
					y,
					scale: scaleFactor,
					flags,
					expiresAt: input.expiresAt,
					exclude: input.exclude,
				}
				if (input.kind === 'move') {
					await helper.liveMove(
						{
							...at,
							...(input.ms ? { ms: input.ms } : {}),
							...(input.lease !== undefined ? { lease: input.lease } : {}),
							...(input.holding !== undefined ? { holding: input.holding } : {}),
						},
						write,
						stop,
					)
					return { status: 'sent' }
				}
				live.clicked = undefined
				const down = await helper.liveHold(
					{
						...at,
						button: input.button,
						lease: input.lease,
						...(input.opens ? { opens: true } : {}),
					},
					() => {
						const going = write()
						if (going) this.liveLeases.add(input.lease)
						return going
					},
					stop,
				)
				return down.hwnd !== undefined && down.pid !== undefined
					? { status: 'sent', hwnd: down.hwnd, pid: down.pid }
					: { status: 'sent' }
			} else if (input.kind === 'key') {
				const { liveKeyOf } = await import('./adapters/darwin.js')
				// A character goes to the helper, which finds it on the layout selected when it presses.
				const key = liveKeyOf(input.key)
				// A modifier pressed on its own cannot be one that is already held. Beside a session's holds
				// the helper says that: it alone knows which side's key is down.
				if (
					!key ||
					('modifier' in key &&
						key.modifier &&
						input.holding === undefined &&
						flags.includes(key.modifier))
				)
					return refused('key')
				const target = await keyboardTarget()
				if (typeof target === 'string') return refused(target)
				const done = await helper.liveKey(
					{
						...(target.windowId ? { windowId: target.windowId } : {}),
						pid: target.pid,
						...(target.take ? { take: true } : {}),
						...(target.editor ? { editor: true } : {}),
						...(target.actions !== undefined ? { actionRevision: target.actions } : {}),
						...('character' in key ? { character: key.character } : { code: key.code }),
						flags,
						...(input.holding !== undefined ? { holding: input.holding } : {}),
						expiresAt: input.expiresAt,
						exclude: input.exclude,
					},
					signal,
					write,
					stop,
				)
				took(done)
				live.clicked = undefined
				live.typed = {
					pid: target.pid,
					...(target.windowId ? { windowId: target.windowId } : {}),
				}
			} else if (input.kind === 'drag') {
				const button = input.button ?? 'left'
				if (!LIVE_BUTTONS.includes(button)) return refused('button')
				if (!liveDragShape(input.path, input.durations)) return refused('drag')
				const path = input.path.map(({ x, y }) => ({ x, y }))
				const { scaleFactor } = await read(() => this.getDisplayGeometry())
				const windows = (
					await read(() => helper.listWindows({ includeOwned: true }, signal))
				).filter(({ minimized }) => !minimized)
				// The window a person sees at a point, front to back. The helper checks each point again.
				const seenAt = ({ x, y }: { readonly x: number; readonly y: number }) =>
					windows
						.filter(
							({ bounds: b }) => x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height,
						)
						.sort((a, b) => a.z - b.z)[0]
				const [start] = path
				const target = start && seenAt(start)
				if (!target || input.exclude.includes(target.processId)) return refused('owner')
				const names = [target.processName, target.bundleName].filter((name) => name !== undefined)
				if (names.some((app) => input.refuseApp?.(app) !== false)) return refused('app')
				// The whole drag stays in that one window, which nothing else covers at any of its points.
				if (path.some((point) => seenAt(point)?.windowId !== target.windowId))
					return refused('path')
				// It can bring another app forward, so what was clicked before no longer says where the keyboard is.
				live.clicked = undefined
				await helper.liveDrag(
					{
						windowId: target.windowId,
						path,
						durations: [...input.durations],
						scale: scaleFactor,
						...(button !== 'left' ? { button } : {}),
						flags,
						expiresAt: input.expiresAt,
						exclude: input.exclude,
					},
					wanted,
					write,
				)
			} else {
				const { x, y } = input
				const button = input.kind === 'click' ? (input.button ?? 'left') : undefined
				if (button !== undefined && !LIVE_BUTTONS.includes(button)) return refused('button')
				const { scaleFactor } = await read(() => this.getDisplayGeometry())
				// The window that takes a press at the point, at any layer, as macOS itself decides it for a
				// real click. The helper checks it again.
				const target = await read(() =>
					helper.liveTarget({ x, y, scale: scaleFactor, exclude: input.exclude }, signal),
				)
				if (surface && target?.surface !== true) return { status: 'window' }
				if (!target) return refused('owner', 'host_no_window')
				if (target.pids.some((pid) => input.exclude.includes(pid)))
					return refused('owner', 'host_own_window')
				if (target.apps.some((app) => input.refuseApp?.(app) !== false)) return refused('app')
				if (input.kind === 'click') {
					// What had the keyboard before it, to tell later whether anything else came to the front.
					const before = await helper.presence(signal).catch(() => undefined)
					live.clicked = undefined
					const clicked = await helper.liveClick(
						{
							windowId: target.windowId,
							x,
							y,
							scale: scaleFactor,
							...(button && button !== 'left' ? { button } : {}),
							flags,
							...(input.holding !== undefined ? { holding: input.holding } : {}),
							...(surface ? { label: surface.label } : {}),
							// A click on an ordinary window is looked at again when the window moved.
							...(!surface && !target.surface && target.pids.length === 1
								? { owner: target.pids[0] }
								: {}),
							expiresAt: input.expiresAt,
							exclude: input.exclude,
						},
						signal,
						write,
						stop,
					)
					const had = before && keyboardOf(before)
					if (before && clicked.pid !== undefined && !surface)
						live.clicked = {
							windowId: String(clicked.hwnd),
							pid: clicked.pid,
							apps: target.apps,
							...(had ? { front: String(had.windowId) } : {}),
							...(clicked.focused !== undefined ? { focused: String(clicked.focused) } : {}),
							...(before.actionRevision !== undefined ? { actions: before.actionRevision } : {}),
						}
					// The window the click went to, so that text meant for it goes nowhere else.
					return clicked.pid !== undefined
						? { status: 'sent', hwnd: clicked.hwnd, pid: clicked.pid }
						: { status: 'sent' }
				}
				await helper.liveScroll(
					{
						windowId: target.windowId,
						x,
						y,
						scale: scaleFactor,
						dy: input.dy,
						dx: input.dx,
						flags,
						...(input.holding !== undefined ? { holding: input.holding } : {}),
						expiresAt: input.expiresAt,
						exclude: input.exclude,
					},
					signal,
					write,
					stop,
				)
			}
			return {
				status: 'sent',
				...(effect.search ? { search: true as const } : {}),
				...(effect.desktop ? { desktop: true as const } : {}),
			}
		} catch (raw) {
			const error = raw instanceof ReadFailed ? raw.error : raw
			if (!written) {
				// Nothing went out. A helper refusal keeps its own word; anything else is one fixed word.
				if (this.switchedOff()) return refused('unavailable')
				if (error instanceof A11yError && error.code === 'key_unavailable') return refused('key')
				if (error instanceof A11yError && error.code === 'visual_path') return refused('path')
				if (signal.aborted || (error instanceof A11yError && error.code === 'aborted'))
					return refused('aborted')
				if (error instanceof A11yError && refusedBeforeSending(error.code))
					return refused(error.code, error.check)
				return refused(raw instanceof ReadFailed ? 'read' : 'unavailable')
			}
			// The selected keyboard layout has no key for that character.
			if (error instanceof A11yError && error.code === 'key_unavailable') return refused('key')
			// A drag point the helper found outside the window, or under something else, before the button went down.
			if (error instanceof A11yError && error.code === 'visual_path') return refused('path')
			// A drag whose signal ended before its button went down, in the helper. Once it is out, a signal
			// stops it partway, and its answer is awaited.
			if (error instanceof A11yError && error.code === 'aborted' && input.kind === 'drag')
				return refused('aborted')
			if (error instanceof A11yError && refusedBeforeSending(error.code))
				return refused(error.code, error.check)
			// A drag stopped partway had its button lifted, but may have moved something. Its code says what
			// stopped it.
			if (
				error instanceof A11yError &&
				(input.kind === 'drag' || input.kind === 'move') &&
				LIVE_DRAG_STOPS.includes(error.code)
			)
				return { status: 'uncertain', cause: error.code }
			// The desktop shortcut went out and no other desktop is there, so it moved nothing.
			if (error instanceof A11yError && error.code === 'desktop_unchanged')
				return { status: 'uncertain', cause: 'unchanged' }
			return { status: 'uncertain' }
		}
	}

	/** Press a visible macOS application icon. A false result may mean delivery was uncertain. */
	async pressApplicationIcon(
		path: string,
		signal: AbortSignal,
		allowed: () => boolean,
	): Promise<boolean> {
		const helper = this.macHelper?.host
		const turn = this.activeTurn
		if (
			!helper ||
			!turn ||
			this._capabilities.displayServer !== 'darwin' ||
			!this._capabilities.uiTree
		)
			return false
		const adapter = this.requireAdapter()
		const { reportPointer } = await import('./adapters/darwin-ax.js')
		this.stopWindowSampling()
		return this.scoped(
			signal,
			async () => {
				const callSignal = currentCallSignal() ?? signal
				const permitted = () =>
					this.adapter === adapter &&
					this.activeTurn === turn &&
					!this.ladder?.stopped &&
					!this.neverTakeInput() &&
					!this.switchedOff() &&
					allowed() &&
					!callSignal.aborted
				if (!permitted() || (await this.locked())) return false
				await this.checkDispatch()
				if (!permitted()) return false
				// The icon press is aimed when it goes out, not on an earlier picture: it only waits.
				const waiting = this.waitsForPerson()
				if (waiting && (await waiting.personActing(callSignal).catch(() => false))) {
					await waiting.personDone(Date.now() + PERSON_LOOK_WAIT_MS, callSignal)
					if (!permitted()) return false
					await this.checkDispatch()
				}
				const target = await helper
					.locateApplicationIcon(path, callSignal, this.options.onIntervention !== undefined)
					.catch(() => undefined)
				if (!target || !permitted()) return false
				if (screenSignalEnabled(this.options)) {
					const preview = this.options.previewApplicationIcon
					if (preview) {
						const { x, y } = target
						try {
							const reached = await abortable(
								'application icon preview',
								preview({ x, y }, callSignal),
							)
							if (reached !== true) return false
						} catch {
							return false
						}
					} else reportPointer(this.options.onPointer, 'move', target)
				}
				if (!permitted() || (await this.locked())) return false
				await this.checkDispatch()
				const pressed = await timeStage('input_delivery', () =>
					helper.pressApplicationIcon(path, target, callSignal, () => {
						if (!permitted()) return false
						markSent()
						return true
					}),
				).catch(() => false)
				if (!pressed || !permitted()) return false
				if (screenSignalEnabled(this.options))
					reportPointer(this.options.onPointer, 'control', target)
				return true
			},
			() => false,
		)
	}

	/** Offered to the model only when `capabilities.windows` is true. */
	async focusWindow(id: string, signal?: AbortSignal): Promise<FocusWindowResult> {
		const adapter = this.requireAdapter()
		if (!adapter.focusWindow) throw unsupported('focusWindow', this._capabilities.displayServer)
		this.stopWindowSampling()
		return this.scoped(
			signal,
			async () => {
				// Bringing a window to the front takes the screen.
				if (this.neverTakeInput())
					return {
						ok: false,
						focusedId: null,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: FOREGROUND_NEVER_TEXT,
					}
				if (await this.locked())
					return {
						ok: false,
						focusedId: null,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: LOCKED_TEXT,
					}
				if (this.interventionAbort) await this.checkDispatch()
				if (this.waitsForPerson() && (await this.heldForPerson()))
					return {
						ok: false,
						focusedId: null,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: PERSON_USED_TEXT,
					}
				this.refuseWhenOff()
				return timeStage('input_delivery', () =>
					(adapter.focusWindow as NonNullable<Adapter['focusWindow']>)(id),
				)
			},
			(sent): FocusWindowResult => ({
				ok: false,
				focusedId: null,
				...abortedDelivery(sent),
			}),
		)
	}

	/** Window-local PNG and input, only when the selected adapter supports both. */
	async captureWindow(
		id: string,
		signal?: AbortSignal,
		options?: WindowCaptureOptions,
	): Promise<WindowScreenshotResult> {
		this.authorizedSampleWindow = undefined
		this.stopWindowSampling()
		const shot = await this.readWindowCapture(id, signal, true, options?.record)
		return options?.marks ? this.withMarks(shot, signal) : shot
	}

	/** Name a window for one live click. Same stop and lock checks as a capture, but no picture. */
	async bindWindow(id: string, signal?: AbortSignal): Promise<WindowBinding> {
		const adapter = this.requireAdapter()
		if (!adapter.bindWindow) throw unsupported('bindWindow', this._capabilities.displayServer)
		this.authorizedSampleWindow = undefined
		this.stopWindowSampling()
		const bound = await this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			return this.looked(() => (adapter.bindWindow as NonNullable<Adapter['bindWindow']>)(id))
		})
		this.trailRecorder?.noteCapture(bound.captureId, bound.window)
		return bound
	}

	private async readWindowCapture(
		id: string,
		signal: AbortSignal | undefined,
		explicit: boolean,
		record: false | undefined,
	): Promise<WindowScreenshotResult> {
		const adapter = this.requireAdapter()
		if (!adapter.captureWindow) throw unsupported('captureWindow', this._capabilities.displayServer)
		const expected = this.authorizedSampleWindow
		const epoch = this.windowSamplingEpoch
		const shot = await this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			const taken = await this.looked(() =>
				timeStage('capture_encode', () =>
					(adapter.captureWindow as NonNullable<Adapter['captureWindow']>)(id),
				),
			)
			await this.notCapturedLocked()
			if (
				expected?.id === id &&
				(taken.window.pid !== expected.pid || taken.window.title !== expected.title)
			)
				throw new Error('The captured window changed. Select the window again before continuing.')
			if (explicit && taken.window.focused && !taken.window.minimized && !signal?.aborted)
				await this.startWindowSampling(adapter, taken.window, epoch)
			return taken
		})
		this.noteWindowCapture(shot, record)
		return shot
	}

	/** Use a verified sample that started after the input, or capture immediately. */
	async freshWindowFrame(
		id: string,
		after: number,
		signal?: AbortSignal,
		options?: Pick<WindowCaptureOptions, 'record'>,
	): Promise<WindowScreenshotResult> {
		const adapter = this.requireAdapter()
		const sampling = this.windowSampling
		const frame = sampling?.frame
		if (sampling?.window.id === id && frame && frame.started > after) {
			const shot = await this.scoped(signal, async () => {
				await this.refuseWhenLocked()
				const focused = await adapter.isFocusedWindow?.(sampling.window).catch(() => false)
				if (!focused) {
					if (sampling === this.windowSampling) this.stopWindowSampling()
					return undefined
				}
				await this.notCapturedLocked()
				if (
					sampling === this.windowSampling &&
					sampling.frame === frame &&
					!currentCallSignal()?.aborted
				) {
					this.seenActions = frame.actions
					return frame.publish()
				}
				return undefined
			})
			if (shot) {
				this.noteWindowCapture(shot, options?.record)
				return shot
			}
		}
		if (sampling && sampling.window.id !== id) this.stopWindowSampling()
		return this.readWindowCapture(id, signal, false, options?.record)
	}

	private noteWindowCapture(shot: WindowScreenshotResult, record: false | undefined): void {
		this.trailRecorder?.noteCapture(shot.captureId, shot.window)
		if (this.checking.getStore()) return
		this.trailRecorder?.capture(shot.window, record === false ? undefined : shot.data)
	}

	private async startWindowSampling(
		adapter: Adapter,
		window: WindowInfo,
		epoch: number,
	): Promise<void> {
		if (
			!this.options.continuousWindowCapture ||
			this._capabilities.displayServer !== 'darwin' ||
			!this.activeTurn ||
			!adapter.sampleFocusedWindow ||
			!adapter.isFocusedWindow ||
			this.options.reserveWindowCapture?.()
		)
			return
		const focused = await adapter.isFocusedWindow(window).catch(() => false)
		if (!focused || epoch !== this.windowSamplingEpoch || this.intervened) return
		const sampling: WindowSampling = { window, controller: new AbortController(), frame: undefined }
		this.authorizedSampleWindow = window
		this.windowSampling = sampling
		this.scheduleWindowSample(adapter, sampling)
	}

	private scheduleWindowSample(adapter: Adapter, sampling: WindowSampling): void {
		sampling.timer = setTimeout(() => {
			void this.sampleWindow(adapter, sampling)
		}, WINDOW_SAMPLE_INTERVAL_MS)
		sampling.timer.unref()
	}

	private async sampleWindow(adapter: Adapter, sampling: WindowSampling): Promise<void> {
		if (this.windowSampling !== sampling) return
		if (!this.samplingInFlight && this.busy === 0) {
			this.samplingInFlight = true
			try {
				await inCallScope(sampling.controller.signal, async () => {
					if (
						this.switchedOff() ||
						(await this.locked()) ||
						this.ladder?.stopped ||
						this.ladder?.paused
					) {
						if (this.windowSampling === sampling) this.stopWindowSampling()
						return
					}
					if (this.windowSampling !== sampling) return
					const started = Date.now()
					const actions = this.waitsForPerson() ? await this.personMark() : undefined
					const publish = await adapter.sampleFocusedWindow?.(sampling.window)
					if (this.windowSampling !== sampling) return
					if (!publish || (await this.locked())) {
						if (this.windowSampling === sampling) this.stopWindowSampling()
					} else if (this.windowSampling === sampling) {
						sampling.frame = { started, publish, actions }
					}
				})
			} catch {
				if (this.windowSampling === sampling) this.stopWindowSampling()
			} finally {
				this.samplingInFlight = false
			}
		}
		if (this.windowSampling === sampling) this.scheduleWindowSample(adapter, sampling)
	}

	private stopWindowSampling(): void {
		this.windowSamplingEpoch += 1
		const sampling = this.windowSampling
		this.windowSampling = undefined
		if (!sampling) return
		clearTimeout(sampling.timer)
		sampling.frame = undefined
		sampling.controller.abort()
	}

	private readonly turnAborted = (): void => this.clearTurn()

	private clearTurn(): void {
		this.activeTurn = undefined
		this.authorizedSampleWindow = undefined
		this.stopWindowSampling()
		this.unwatchIntervention?.()
		this.unwatchIntervention = undefined
		for (const signal of this.watchedSignals) signal.removeEventListener('abort', this.turnAborted)
		this.watchedSignals.clear()
		this.intervened = false
		this.seenActions = undefined
		this.interventionAbort?.abort()
		this.interventionAbort = undefined
	}

	/**
	 * The picture with its text numbered. The capture token is the shot's own, so a click on a
	 * mark goes through the same checks as any click on this picture. An engine that cannot read
	 * leaves the picture as it was and says why, in words, instead of failing the capture.
	 */
	private async withMarks(
		shot: WindowScreenshotResult,
		signal: AbortSignal | undefined,
	): Promise<WindowScreenshotResult> {
		const engine = this.ocrEngine
		if (!engine)
			return {
				...shot,
				marksNote: 'this machine has no text engine, so the window is shown without numbers.',
			}
		try {
			const marked = await timeStage('capture_encode', () =>
				markWindowPicture(engine, shot.data, signal),
			)
			return {
				...shot,
				data: marked.data,
				marks: marked.marks,
				marksDrawn: marked.drawn,
				...(marked.omitted > 0 ? { marksOmitted: marked.omitted } : {}),
			}
		} catch (error) {
			if (signal?.aborted) throw error
			return {
				...shot,
				marksNote: 'the text could not be read this time, so the window is shown without numbers.',
			}
		}
	}

	async executeWindow(
		captureId: string,
		action: WindowInputAction,
		signal?: AbortSignal,
	): Promise<WindowInputResult | undefined> {
		const adapter = this.requireAdapter()
		if (!adapter.executeWindow) throw unsupported('executeWindow', this._capabilities.displayServer)
		return this.trailed(
			(result, failed) => this.trailRecorder?.window(captureId, action, result, failed),
			() => this.executeWindowUntrailed(adapter, captureId, action, signal),
		)
	}

	private executeWindowUntrailed(
		adapter: Adapter,
		captureId: string,
		action: WindowInputAction,
		signal: AbortSignal | undefined,
	): Promise<WindowInputResult | undefined> {
		return this.scoped(
			signal,
			async () => {
				// Linux has only real input, so there `never` refuses every window action; elsewhere the
				// background route runs and the ladder refuses the step that would need the screen.
				// An explicit foreground request raises the window (macOS) or asks the driver for the screen
				// directly where no ladder is built, so under `never` it is refused on every platform.
				if (
					this.neverTakeInput() &&
					(this.realInputOnly() ||
						('delivery_mode' in action && action.delivery_mode === 'foreground'))
				)
					return {
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: FOREGROUND_NEVER_TEXT,
					}
				if (await this.locked())
					return {
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: LOCKED_TEXT,
					}
				if (this.interventionAbort) await this.checkDispatch()
				if (this.waitsForPerson() && (await this.heldForPerson())) {
					if (action.type === 'mouse_click') {
						try {
							this.options.liveVisualTarget?.()?.onRefused?.('input')
						} catch {
							/* Observation reporting cannot change delivery. */
						}
					}
					return { delivery: 'not_delivered', retrySafety: 'safe', detail: PERSON_USED_TEXT }
				}
				this.refuseWhenOff()
				try {
					return await timeStage('input_delivery', () =>
						stoppable(adapter, action.type, true, () =>
							(adapter.executeWindow as NonNullable<Adapter['executeWindow']>)(captureId, action),
						),
					)
				} catch (error) {
					if (error instanceof SpawnError && UNSAFE_TO_REPLAY_AFTER_START.has(action.type))
						throw new ComputerUseOutcomeUnknownError(action.type, error)
					throw error
				}
			},
			(sent): WindowInputResult => abortedDelivery(sent),
		)
	}

	/**
	 * Waits for the window the last input went to to stop changing, in place
	 * of the tool's fixed pause. Undefined whenever the adapter cannot say
	 * (the driver backend without its accessibility host, any other platform).
	 */
	async settle(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined> {
		const adapter = this.adapter
		const settle = adapter?.settleAfterInput
		if (!settle) return undefined
		return timeStage('settle_wait', () => settle.call(adapter, request, signal))
	}

	/** Offered to the model only when `capabilities.regionCapture` is true. */
	async captureRegion(
		rect: Rect,
		signal?: AbortSignal,
		display?: string,
	): Promise<ScreenshotResult> {
		const adapter = this.requireAdapter()
		if (!adapter.captureRegion) throw unsupported('captureRegion', this._capabilities.displayServer)
		return this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			const shot = await this.looked(() =>
				timeStage('capture_encode', () =>
					(adapter.captureRegion as NonNullable<Adapter['captureRegion']>)(rect, display),
				),
			)
			await this.notCapturedLocked()
			return shot
		})
	}

	/**
	 * A window's controls. Offered to the model only when
	 * `capabilities.uiTree` is true.
	 *
	 * @experimental Follows the SDK's UI-tree surface.
	 */
	async uiSnapshot(
		windowId?: string,
		options?: UiSnapshotOptions,
		signal?: AbortSignal,
	): Promise<UiSnapshot> {
		const adapter = this.requireAdapter()
		if (!adapter.uiSnapshot) throw unsupported('uiSnapshot', this._capabilities.displayServer)
		const snapshot = await this.scoped(signal, async () => {
			await this.refuseWhenLocked()
			return this.looked(() =>
				timeStage('ui_snapshot', () =>
					(adapter.uiSnapshot as NonNullable<Adapter['uiSnapshot']>)(windowId, options),
				),
			)
		})
		this.trailRecorder?.noteSnapshot(snapshot)
		return snapshot
	}

	/**
	 * Act on a control of the latest {@link uiSnapshot}. A request lost after
	 * it was sent (the driver died or stopped answering) may have acted, so
	 * it is reported as not done with an unknown outcome, never retried.
	 *
	 * @experimental Follows the SDK's UI-tree surface.
	 */
	async uiAct(
		ref: string,
		action: UiElementAction,
		value?: string,
		signal?: AbortSignal,
	): Promise<UiActResult> {
		const adapter = this.requireAdapter()
		if (!adapter.uiAct) throw unsupported('uiAct', this._capabilities.displayServer)
		return this.trailed(
			(result, failed) =>
				this.trailRecorder?.control(ref, action, value, failed ? undefined : result),
			() => this.uiActUntrailed(adapter, ref, action, value, signal),
		)
	}

	/** Same stop, lock and intervention checks as uiAct, with a distinct native delivery path. */
	async invokeVisible(ref: string, signal?: AbortSignal): Promise<UiActResult> {
		const adapter = this.requireAdapter()
		if (!adapter.invokeVisible) throw unsupported('invokeVisible', this._capabilities.displayServer)
		return this.trailed(
			(result, failed) =>
				this.trailRecorder?.control(ref, 'invoke', undefined, failed ? undefined : result),
			() => this.uiActUntrailed(adapter, ref, 'invoke', undefined, signal, true),
		)
	}

	/**
	 * Choose a file by its path in the open or save panel of a window, under the same stop, lock and
	 * intervention checks as a control action.
	 *
	 * @experimental Follows the SDK's UI-tree surface.
	 */
	async uiPickFile(
		path: string,
		options?: { readonly windowId?: string },
		signal?: AbortSignal,
	): Promise<UiPickFileResult> {
		const adapter = this.requireAdapter()
		if (!adapter.uiPickFile) throw unsupported('uiPickFile', this._capabilities.displayServer)
		// A choice presses Open or Save, so it is told as a step like any other act: what follows the
		// steps must not take a task that chose a file for one that only looked.
		return this.trailed(
			(result, failed) => this.trailRecorder?.filePick(failed ? undefined : result),
			() => this.uiPickFileUntrailed(adapter, path, options, signal),
		)
	}

	private uiPickFileUntrailed(
		adapter: Adapter,
		path: string,
		options: { readonly windowId?: string } | undefined,
		signal: AbortSignal | undefined,
	): Promise<UiPickFileResult> {
		return this.scoped(
			signal,
			async () => {
				if (await this.locked())
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: LOCKED_TEXT,
					}
				if (this.interventionAbort) await this.checkDispatch()
				if (this.waitsForPerson() && (await this.heldForPerson()))
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: PERSON_USED_TEXT,
					}
				this.refuseWhenOff()
				// A panel takes several things one after another: the person, Escape and a cancelled
				// call are looked for before each.
				const held = async (): Promise<string | undefined> => {
					await this.checkDispatch()
					if (this.waitsForPerson() && (await this.heldForPerson())) return PERSON_USED_TEXT
					this.refuseWhenOff()
					return undefined
				}
				return await timeStage('input_delivery', () =>
					stoppable(adapter, 'ui_pick_file', true, () =>
						(adapter.uiPickFile as NonNullable<Adapter['uiPickFile']>)(path, { ...options, held }),
					),
				)
			},
			(sent): UiPickFileResult => ({ ok: false, ...abortedDelivery(sent) }),
		)
	}

	private uiActUntrailed(
		adapter: Adapter,
		ref: string,
		action: UiElementAction,
		value: string | undefined,
		signal: AbortSignal | undefined,
		visibleOnly = false,
	): Promise<UiActResult> {
		return this.scoped(
			signal,
			async () => {
				if (await this.locked())
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: LOCKED_TEXT,
					}
				if (this.interventionAbort) await this.checkDispatch()
				if (this.waitsForPerson() && (await this.heldForPerson()))
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: PERSON_USED_TEXT,
					}
				this.refuseWhenOff()
				try {
					return await timeStage('input_delivery', () =>
						stoppable(adapter, 'ui_act', true, () =>
							visibleOnly
								? (adapter.invokeVisible as NonNullable<Adapter['invokeVisible']>)(ref)
								: (adapter.uiAct as NonNullable<Adapter['uiAct']>)(ref, action, value),
						),
					)
				} catch (error) {
					if (error instanceof SpawnError)
						return {
							ok: false,
							delivery: 'delivered_unverified',
							retrySafety: 'unsafe',
							detail: `the desktop driver stopped before it answered, so ${action} may or may not have happened; look at the screen (ui_snapshot or screenshot) before trying again. ${error.message}`,
						}
					throw error
				}
			},
			(sent): UiActResult => ({ ok: false, ...abortedDelivery(sent) }),
		)
	}

	/** Stops whatever the adapter keeps running (the Windows cua-driver process). */
	async dispose(): Promise<void> {
		this.clearTurn()
		if (this.idleTimer) clearTimeout(this.idleTimer)
		this.idleTimer = undefined
		this.run.end('dispose')
		const adapter = this.adapter
		this.adapter = null
		await adapter?.dispose?.()
		await this.ladder?.dispose()
		await this.presence?.dispose()
		await this.a11y?.close()
	}

	/**
	 * The model's turn is making a tool call. A new turn lifts an Escape stop.
	 */
	beginTurn(turnId: string): void {
		this.ladder?.beginTurn(turnId)
		if (turnId === this.activeTurn) return
		this.clearTurn()
		this.activeTurn = turnId
		this.forgetLiveInput()
		if (this._capabilities.displayServer === 'darwin' && this.options.onIntervention) {
			if (this.ladder) this.interventionAbort = new AbortController()
			this.unwatchIntervention = this.ladder?.watchIntervention(
				() => {
					this.revision += 1
					this.intervened = true
					this.interventionAbort?.abort()
					this.stopWindowSampling()
					this.options.onIntervention?.()
				},
				// Only their Escape ends the turn: their input is held up where it is sent.
				{ movementCounts: () => false, actionsCount: () => false },
			)
		}
	}

	get interventionRevision(): number {
		return this.revision
	}

	async checkIntervention(): Promise<void> {
		if (this.activeTurn && this.unwatchIntervention) await this.ladder?.checkIntervention()
	}

	duringInterventionPrompt<T>(work: () => Promise<T>): Promise<T> {
		this.stopWindowSampling()
		const asked = () => this.answerable(work)
		return this._capabilities.displayServer === 'darwin' && this.ladder
			? this.ladder.duringInterventionPrompt(asked)
			: asked()
	}

	/**
	 * The person answered one of Namzu's own cards by hand. Call it before the answer reaches the
	 * prompt that {@link duringInterventionPrompt} runs. An answer that no person gave is not said here.
	 */
	noteAnswer(): void {
		this.handAnswers += 1
	}

	/**
	 * Runs a prompt. The press that answers it by hand is not use of the computer: the helper leaves it
	 * out of the person's actions when nothing happened between the last look and the card, and nothing
	 * but that press since. Without a helper that can say so, the press counts as any other.
	 */
	private async answerable<T>(work: () => Promise<T>): Promise<T> {
		const helper = this.waitsForPerson()
		const seen = this.seenActions
		if (!helper || seen === undefined) return work()
		const answers = this.handAnswers
		const card = await helper.openCard(currentCallSignal()).catch(() => undefined)
		const answer = await work()
		if (card?.actionRevision === seen && this.handAnswers !== answers)
			await helper.answerCard(card.token, currentCallSignal()).catch(() => {})
		return answer
	}

	private async checkDispatch(): Promise<void> {
		await this.checkIntervention()
		if (this.intervened)
			throw new Error('The user pressed Escape. Computer use is stopped for this turn.')
		if (currentCallSignal()?.aborted) throw new CallAbortedError('computer use', false)
	}

	/** The helper, where the person's own input holds this turn's input up instead of ending the turn. */
	private waitsForPerson(): MacA11yHost | undefined {
		if (this._capabilities.displayServer !== 'darwin') return
		return this.options.onIntervention ? this.macHelper?.host : undefined
	}

	/** What the person has done so far, or undefined where it cannot be read. */
	private async personMark(): Promise<number | undefined> {
		try {
			return (await this.waitsForPerson()?.presence(currentCallSignal()))?.actionRevision
		} catch {
			return
		}
	}

	/** A read for a check of the caller's own: it is not a look, so the person's actions stay counted. */
	readForCheck<T>(read: () => Promise<T>): Promise<T> {
		return this.checking.run(true, read)
	}

	/** A picture or a read the next input is planned on: what the person did before it no longer matters. */
	private async looked<T>(take: () => Promise<T>): Promise<T> {
		if (!this.waitsForPerson() || this.checking.getStore()) return take()
		const actions = await this.personMark()
		const seen = await take()
		this.seenActions = actions
		return seen
	}

	/**
	 * Whether this input must not go: the person is using the computer, or did since the last look, so it
	 * was planned on an older picture. Waits until they are done. Nothing is sent here, and the input is
	 * not sent later.
	 */
	private async heldForPerson(): Promise<boolean> {
		const helper = this.waitsForPerson()
		if (!helper) return false
		const actions = await this.personMark()
		const acting = await helper.personActing(currentCallSignal()).catch(() => false)
		this.seenActions ??= actions
		if (!acting && (actions === undefined || actions === this.seenActions)) return false
		await helper.personDone(Date.now() + PERSON_LOOK_WAIT_MS, currentCallSignal())
		// Escape or a cancelled call ends the wait, and the turn with it.
		await this.checkDispatch()
		return true
	}

	private async previewWindowTarget(
		point: { x: number; y: number },
		foregroundTyping = false,
	): Promise<boolean> {
		const preview = this.options.previewWindowTarget
		if (!preview || !screenSignalEnabled(this.options)) return true
		const turn = this.activeTurn
		const signal = currentCallSignal() ?? new AbortController().signal
		if (!turn || signal.aborted || this.ladder?.stopped) return false
		const painted = await abortable('window target preview', preview(point, signal))
		if (painted !== true || (await this.locked())) return false
		await this.checkDispatch()
		return (
			this.activeTurn === turn &&
			!this.ladder?.stopped &&
			!signal.aborted &&
			(!foregroundTyping || !this.neverTakeInput())
		)
	}

	/** The person said to go on: a pause for their own use of the computer ends. True when there was one. */
	resume(): boolean {
		return this.ladder?.resume() ?? false
	}

	/** Why Namzu is waiting for the person, while it is. */
	get paused(): PauseState | undefined {
		return this.ladder?.paused
	}

	/** The turn ended or was interrupted: the input monitor and any lease are released. */
	async endTurn(): Promise<void> {
		this.clearTurn()
		this.run.end('turn')
		await this.ladder?.endTurn()
		this.presence?.hide()
	}

	/**
	 * One tool call: its cancellation reaches every driver call and foreground
	 * burst made for it. When cancelled, a call that changes the desktop answers
	 * at once with what is known (`onAbort`, told whether anything may have been
	 * sent); a read has no answer to give and throws.
	 */
	/** Runs a step and tells the trail how it ended, whether it returned or threw. */
	private async trailed<T>(
		note: (result: T | undefined, failed: boolean) => void,
		run: () => Promise<T>,
	): Promise<T> {
		if (!this.trailRecorder?.enabled) return run()
		try {
			const result = await run()
			note(result, false)
			return result
		} catch (error) {
			note(undefined, true)
			throw error
		}
	}

	private async scoped<T>(
		signal: AbortSignal | undefined,
		run: () => Promise<T>,
		onAbort?: (sent: boolean) => T,
	): Promise<T> {
		const trackTurn = this.options.continuousWindowCapture || this.options.onIntervention
		if (trackTurn && signal?.aborted) {
			this.clearTurn()
			if (onAbort) return onAbort(false)
			throw new CallAbortedError('computer use', false)
		}
		if (trackTurn && signal && this.activeTurn && !this.watchedSignals.has(signal)) {
			this.watchedSignals.add(signal)
			signal.addEventListener('abort', this.turnAborted, { once: true })
		}
		const interventionSignal = this.interventionAbort?.signal
		const callSignal =
			signal && interventionSignal
				? AbortSignal.any([signal, interventionSignal])
				: (signal ?? interventionSignal)
		this.busy += 1
		this.run.callStarted()
		try {
			return await inCallScope(callSignal, async (scope) => {
				try {
					if (this.interventionAbort) await this.checkDispatch()
					return await run()
				} catch (error) {
					if (!cancelled(error, callSignal)) throw error
					if (!onAbort) throw error
					return onAbort(scope.sent || (error instanceof CallAbortedError && error.sent))
				}
			})
		} finally {
			this.busy -= 1
			// An Escape stop ends the run where it stands; the model is told to stop, so no glow stays on.
			if (this.ladder?.stopped) {
				this.stopWindowSampling()
				this.run.end('stop')
			}
			this.run.callFinished()
			this.armIdleRelease()
		}
	}

	/** Start counting an idle stretch again; when it runs out with no call in flight the adapter lets go of its process. */
	private armIdleRelease(): void {
		const wait = this.options.idleReleaseMs ?? DEFAULT_IDLE_RELEASE_MS
		if (this.idleTimer) clearTimeout(this.idleTimer)
		this.idleTimer = undefined
		if (wait <= 0 || !this.adapter?.release) return
		this.idleTimer = setTimeout(() => {
			this.idleTimer = undefined
			if (this.busy > 0) {
				this.armIdleRelease()
				return
			}
			const epoch = this.useEpoch
			// The helper is about to be let go, and its glow with it.
			this.stopWindowSampling()
			this.run.end('idle')
			void this.adapter
				?.release?.(() => this.busy === 0 && this.useEpoch === epoch)
				.catch(() => undefined)
		}, wait)
		this.idleTimer.unref?.()
	}

	/** `computerUse.foreground` is `never` now. */
	private neverTakeInput(): boolean {
		return this.options.foreground?.policy?.() === 'never'
	}

	/** The desktop here has no background input route: every action is the real keyboard or mouse. */
	private realInputOnly(): boolean {
		const server = this._capabilities.displayServer
		return server === 'x11' || server === 'wayland'
	}

	/** True when the computer is known to be locked; false when it is not or cannot be told. */
	private async locked(): Promise<boolean> {
		if (!this.ladder) return false
		const state = await this.ladder.lockState().catch((error: unknown) => {
			if (error instanceof CallAbortedError) throw error
			return null
		})
		return state === 'locked'
	}

	private async refuseWhenLocked(): Promise<void> {
		if (await this.locked()) throw new ComputerUseLockedError()
	}

	/** A capture taken while the screen was locked shows no current state: it is dropped. */
	private async notCapturedLocked(): Promise<void> {
		if (await this.locked()) throw new ComputerUseLockedError()
	}

	/** The person's switch for computer use is off now. */
	private switchedOff(): boolean {
		return this.options.allowed?.() === false
	}

	private refuseWhenOff(): void {
		if (this.switchedOff()) throw new ComputerUseOffError()
	}

	private requireAdapter(): Adapter {
		if (this.ladder?.stopped) {
			this.run.end('stop')
			throw new ComputerUseStoppedError()
		}
		this.refuseWhenOff()
		// A call is starting: the idle stretch starts over.
		this.useEpoch += 1
		this.armIdleRelease()
		if (!this.adapter) {
			throw new Error(
				'SubprocessComputerUseHost: adapter not initialised — call `await host.initialize()` first',
			)
		}
		return this.adapter
	}
}

/**
 * Waits for one adapter call, but not past the call's own life: when Escape (or a stop) aborts the
 * call while the adapter is still working, the host stops waiting at once and answers with what is
 * known. An adapter that stops its own work in flight (`cancelsInFlight`) is left alone. For
 * the others the work finishes by itself, so a call that changes the desktop is marked as possibly
 * sent: the answer then says the action may have happened, never that it did not.
 */
function stoppable<T>(
	adapter: Adapter,
	name: string,
	changesDesktop: boolean,
	run: () => Promise<T>,
): Promise<T> {
	if (adapter.cancelsInFlight) return run()
	if (changesDesktop) markSent()
	return abortable(name, run())
}

/**
 * A step that ended because its call was cancelled, however that surfaced: the host's own error, the
 * helper's refusal to go on, a program that was ended or the signal's reason.
 */
function cancelled(error: unknown, signal: AbortSignal | undefined): boolean {
	if (error instanceof CallAbortedError) return true
	if (!signal?.aborted) return false
	if (error === signal.reason) return true
	if (error instanceof A11yError) return error.code === 'aborted' || error.code === 'visual_stopped'
	return error instanceof Error && error.name === 'AbortError'
}

/** What a cancelled call that changes the desktop tells the model. */
function abortedDelivery(sent: boolean): WindowInputResult {
	return sent
		? {
				delivery: 'delivered_unverified',
				retrySafety: 'unsafe',
				detail:
					'The turn was cancelled while this was being sent, so it may have gone through. Look at the window before repeating it.',
			}
		: {
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: 'The turn was cancelled before this was sent, so nothing happened.',
			}
}

function unsupported(method: string, displayServer: string): Error {
	return new Error(
		`SubprocessComputerUseHost: ${method} is not supported by the ${displayServer} adapter in use.`,
	)
}

async function loadAdapter(
	displayServer: ComputerUseCapabilities['displayServer'],
	options: SubprocessComputerUseHostOptions,
	ladder: ForegroundLadder | undefined,
	presence: Presence | undefined,
	a11y: AccessibilityBackend | undefined,
	macHelper: MacA11yHandle | undefined,
	atspi: AtspiSurface | undefined,
	previewPointer: MacPointerPreview | undefined,
	personRevision: () => number | undefined,
	signal?: AbortSignal,
): Promise<Adapter> {
	switch (displayServer) {
		case 'darwin': {
			const { DarwinAdapter } = await import('./adapters/darwin.js')
			return DarwinAdapter.create({
				...(macHelper ? { ax: macHelper } : {}),
				...(options.verifyForegroundPointer && previewPointer ? { previewPointer } : {}),
				...(options.verifyForegroundPointer
					? {
							verifyPointerOwner: true,
							liveVisualTarget: options.liveVisualTarget,
							liveDraftTarget: options.liveDraftTarget,
						}
					: {}),
				...(ladder ? { foreground: ladder } : {}),
				...(options.onIntervention ? { personHolds: true, personRevision } : {}),
				...(options.onPointer
					? {
							onPointer: (point: MacPointer) => {
								if (!ladder?.stopped && screenSignalEnabled(options))
									return options.onPointer?.(point)
							},
						}
					: {}),
			})
		}
		case 'x11': {
			const { LinuxX11Adapter } = await import('./adapters/linux-x11.js')
			return LinuxX11Adapter.create(atspi ? { atspi } : {})
		}
		case 'wayland': {
			const { LinuxWaylandAdapter } = await import('./adapters/linux-wayland.js')
			return LinuxWaylandAdapter.create(atspi ? { atspi } : {})
		}
		case 'win32': {
			const { Win32Adapter } = await import('./adapters/win32.js')
			return Win32Adapter.create({
				...options.windows,
				...(options.env !== undefined ? { env: options.env } : {}),
				...(options.platform !== undefined ? { platform: options.platform } : {}),
				...(ladder ? { foreground: ladder } : {}),
				...(presence ? { presence } : {}),
				...(a11y ? { a11y } : {}),
				...(signal ? { signal } : {}),
			})
		}
		case 'unknown':
			throw new Error(
				`SubprocessComputerUseHost: no adapter available for displayServer="${displayServer}" yet`,
			)
	}
}

function isHelperOcr(value: unknown): value is HelperOcr {
	return (
		typeof value === 'object' &&
		value !== null &&
		typeof (value as { ocrFile?: unknown }).ocrFile === 'function'
	)
}
