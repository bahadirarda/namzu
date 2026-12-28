import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMacScreenAreaReader, macAccessibilityName } from '@namzu/computer-use'
import { panelActionWarning } from '@namzu/sdk'
import {
	BrowserWindow,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
	app,
	ipcMain,
	screen,
	session,
	systemPreferences,
} from 'electron'
import type { ComputerPointer } from '../shared/computer-protocol.js'
import {
	BAR_VOICE_MESSAGES,
	type LiveInputReply,
	type LiveInputRequest,
	SCREEN_ASK_MARK,
	SCREEN_TYPED_BYTES,
	SCREEN_VOICE_HEALTH_STAGES,
	type ScreenClickResult,
	type ScreenInput,
	type ScreenInputNotice,
	type ScreenSet,
	type ScreenVoiceHealthStage,
	type ScreensChoice,
	barVoiceMessage,
	isPlanAllowance,
	liveTextWindow,
	planAllowanceMessage,
} from '../shared/control-bar-voice.js'
import type { ControlBarState } from '../shared/control-bar.js'
import { ExpectedHostAnswer, LiveInputNotSent } from '../shared/expected-host-answer.js'
import { planLanguage, preferredLanguage } from '../shared/plan-voice-language.js'
import type { DesktopEvent, MacHelperStatus } from '../shared/protocol.js'
import type { VoiceDraftRoute } from '../shared/screen-command-types.js'
import { ControlBarPosition } from './control-bar-position.js'
import { ControlBarVoice } from './control-bar-voice.js'
import { ControlDisplay } from './control-display.js'
import { controlDrawing } from './control-drawing.js'
import { ControlInk, type ControlMark } from './control-ink.js'
import { readControlNotch } from './control-notch.js'
import { ControlPointer } from './control-pointer.js'
import { ControlScreenAccess } from './control-screen-access.js'
import { ControlScreenDenied, projectDeniedApps } from './control-screen-denied.js'
import {
	ControlSession,
	type UnverifiedVoiceCause,
	unverifiedVoiceCauses,
} from './control-session.js'
import { EscapeStop } from './escape-stop.js'
import { LiveBoards } from './live-board.js'
import { LiveRecap } from './live-recap.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'
import { LiveScreenSession, isNamedNavigation } from './live-screen-session.js'
import type { LocalListeningService } from './local-listening.js'
import type { MacHelperSetup } from './mac-helper-setup.js'
import { answerMediaRequest, decideMediaCheck } from './media-permissions.js'
import type { Operator, ScreenMemoryRequest, ScreenVoiceAnswer } from './operator.js'
import {
	type KeySent,
	type PersonCause,
	type PersonKeys,
	PersonStretch,
	personCauses,
} from './person-stretch.js'
import { PlanVoiceInput } from './plan-voice-input.js'
import { PlanVoiceReplies, ambiguousSpokenLaunch, quickQuestion } from './plan-voice-replies.js'
import { PlanVoiceServer } from './plan-voice-server.js'
import { markProtectedByDefault } from './recording/protection.js'
import { dragArrivals } from './screen-native-commands.js'
import { screenReply } from './screen-replies.js'
import { showActionReply } from './screen-reply-window.js'
import { ScreenVoiceEvents, type ScreenVoiceFailure } from './screen-voice-events.js'
import {
	type BlockedVoiceAction,
	type DraftBoundary,
	type ScreenMemory,
	ScreenVoice,
	type VoiceTurnIssue,
} from './screen-voice.js'
import { type MemoryOffer, TaskMemory, underWayCount } from './task-memory.js'
import { isControlCorrection, isControlStop } from './voice-endpointing.js'
import type { VoiceHistory } from './voice-history.js'
import { showOnEveryDesktop } from './window-on-every-desktop.js'
import type { PillView, WorkingPill } from './working-pill.js'

// Recheck every local label form at acceptance, including the app-first and
// "click on" variants. Ordinary tasks retain the operator's own targeting rules.
function isSharedLabelClick(task: string) {
	const line = task
		.normalize('NFC')
		.toLowerCase()
		.replace(/\u0307/gu, '')
		.replace(/[.!]$/u, '')
	return (
		isNamedNavigation(task) ||
		/^click (?:on )?["“].+["”](?: in (?:(?:foreground )?["“].+["”]|.+ (?:app|application)))?$/u.test(
			line,
		) ||
		/^in (?:["“].+["”]|.+ (?:app|application)), click (?:on )?["“].+["”]$/u.test(line) ||
		/^click [\p{L}\p{M}\p{N} -]+$/u.test(line) ||
		/['’‘]y?[ae] (?:bas|tıkla)$/u.test(line)
	)
}
/** Waits for `done`, or no longer than until `signal` stops. */
function untilAborted(done: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
	if (!signal) return done
	if (signal.aborted) return Promise.resolve()
	return new Promise((resolve) => {
		const finish = () => {
			signal.removeEventListener('abort', finish)
			resolve()
		}
		signal.addEventListener('abort', finish, { once: true })
		void done.then(finish)
	})
}

/** When the renderer last established the picture again after a gap, sent with its size. */
function pictureBoundary(size: unknown): unknown {
	return size && typeof size === 'object' && 'since' in size ? size.since : undefined
}

/** A mark given in thousandths of the whole picture, on the screen sent large. */
function largeMark(display: ControlDisplay, mark: ControlMark): ControlMark | undefined {
	const at = display.large(mark)
	const { x2, y2 } = mark
	const end = x2 !== undefined && y2 !== undefined ? display.large({ x: x2, y: y2 }) : undefined
	if (!at || (x2 !== undefined && !end)) return
	return { ...mark, x: at.x, y: at.y, ...(end ? { x2: end.x, y2: end.y } : {}) }
}

/** A draft focus whose press may have reached the window. It keeps the helper's check word, if any. */
function pressUnconfirmed(error: unknown): Error {
	const known =
		error && typeof error === 'object' ? (error as { code?: unknown; check?: unknown }) : {}
	if (error instanceof Error && known.code === 'draft_press_unconfirmed') return error
	return Object.assign(new Error('The press may have reached the window. Nothing more is sent.'), {
		code: 'draft_press_unconfirmed',
		check: typeof known.check === 'string' ? known.check : 'after_press',
	})
}
const changedScreenTarget = 'The shared display or task session changed. Restart screen sharing.'

const screenFailure = {
	handshake: 'Could not verify the screen session. Start voice input again.',
	transport: BAR_VOICE_MESSAGES.planTransport,
	protocol: 'Screen commands were out of sync. Start voice input again.',
	safety: 'Screen sharing stopped during a safety check.',
	interrupted: 'The screen command was interrupted. Start voice input again.',
	limit: 'Screen session limit reached. Start voice input again.',
	ended: 'The voice session ended. Start voice input again to go on.',
	// The connection held: the service itself stopped the session.
	service: 'The voice service stopped this session. Start voice input again to go on.',
} satisfies Record<ScreenVoiceFailure, string>

interface ControlOptions {
	page: string
	focusDraftAtPoint?(
		input: {
			app: string
			x: number
			y: number
			expiresAt: number
			current: () => boolean
			preview: (point: { x: number; y: number }) => Promise<boolean>
		},
		signal: AbortSignal,
	): Promise<
		DraftBoundary & { pressed: boolean; x: number; y: number; hwnd?: number; pid?: number }
	>
	readDraftBoundary?(
		input: { app: string; x: number; y: number; focusIfNeeded?: () => boolean },
		signal: AbortSignal,
	): Promise<DraftBoundary>
	prepareClear?(
		input: { app: string; x: number; y: number },
		signal: AbortSignal,
	): Promise<{
		x: number
		y: number
		characters: number
		clear(signal: AbortSignal): Promise<boolean>
		close(): Promise<void>
	}>
	prepareDraft?(
		input: {
			text: string
			x: number
			y: number
			stamp?: string
			literal?: true
			app?: string
			focusIfNeeded?: () => boolean
		},
		signal: AbortSignal,
	): Promise<{
		x: number
		y: number
		insert(signal: AbortSignal): Promise<boolean>
		close(): Promise<void>
	}>
	operator: Pick<
		Operator,
		| 'newComputerSession'
		| 'closeComputerSession'
		| 'cancel'
		| 'send'
		| 'answerQuestion'
		| 'computerScreenVoice'
		| 'computerLiveInput'
		| 'computerLiveEscapes'
		| 'takeLivePerson'
		| 'computerLiveStop'
		| 'computerLiveEnd'
		| 'terminalHost'
	>
	pill: WorkingPill
	helper?: MacHelperSetup
	listening: LocalListeningService
	/** What the system says of the app and the microphone, asking the person where it has not. */
	askMicrophone?(): boolean | Promise<boolean>
	/** Opens the system's page where microphone access is given. */
	openMicrophoneSettings?(): void
	/** Told as the bar's page is about to be given the microphone. */
	microphoneGranted?(): void
	computerAllowed(projectId: string): boolean
	continuous(): boolean
	/** Whether the bar makes a sound when it starts and stops listening. On when absent. */
	voiceSounds?(): boolean
	/** The voice source that last started, and where a start keeps it. */
	voiceSource?(): 'plan' | 'local' | undefined
	/** The name of the microphone the person chose; undefined is the system default. */
	microphone?(): string | undefined
	rememberVoiceSource?(source: 'plan' | 'local'): void
	/** Whether the person last chose subscription voice with the screen, and where a share keeps it.
	 * A start of the microphone alone says nothing about it. */
	voiceShares?(): boolean
	rememberVoiceShares?(shares: boolean): void
	/** What the person said about their other screens, and where an answer is kept. Undefined until
	 * they were asked: only the bar's screen is shared then. */
	screensChoice?(): ScreensChoice | undefined
	rememberScreensChoice?(choice: ScreensChoice): void
	fullAccess?(): boolean
	screenIssue?(code: string, measure?: { readonly count?: number; readonly bytes?: number }): void
	voiceHealth?(
		operation: VoiceDiagnosticOperation,
		detail?: { readonly count?: number; readonly elapsedMs?: number },
	): void
	notch(): boolean
	/** Read before a live session that controls the screen starts. Nothing is asked for. */
	helperPermissions?(): Promise<MacHelperStatus>
	/** The person has computer use open here: the bar came on screen, or its check found the helper ready. */
	opened?(): void
	/** Where what is asked, answered and done in the bar is kept, to be read afterwards. */
	history?: VoiceHistory
	/** The person turned on sending a summary of recent sessions when subscription voice starts. */
	historyRecall?(): boolean
	/** Opens the window the kept history is read in. */
	openHistory?(): void
	/** The app window, brought forward, for a bar that has none of its own. */
	mainWindow?(): BrowserWindow | undefined
	/** Shows the voice download in Settings; the window is absent while one is only now opening. */
	openVoiceSettings?(window: BrowserWindow | undefined): void
	/** Whether the bar has work or a voice session under way, told when that changes. */
	running?(active: boolean): void
	/** The bar came on screen or left it; `shown` says which. */
	shownChanged?(): void
	/** The keys that stop from anywhere, as shown to the person, while they are registered. */
	stopKeys?(): string | undefined
}

type VoiceDiagnosticOperation =
	| `voiceKey.${KeySent['kind']}`
	| `voiceListener.${PersonKeys['listener']}`
	| PersonCause['operation']
	| `voiceHealth.${ScreenVoiceHealthStage}`
	| VoiceDraftRoute
	| `voiceHealth.endHostFailure.${Exclude<ScreenVoiceFailure, 'ended'>}`
	| VoiceTurnIssue
	| BlockedVoiceAction
	| UnverifiedVoiceCause
	| 'voiceSessionClosed'
	| 'voiceBoundaryPending'
	| 'voiceBoundaryQuiet'
	| 'voiceBoundaryDrop'
	| 'voiceDraftChecking'
	| 'voiceDraftPressed'
	| 'voiceDraftAlreadyFocused'
	| 'voiceDraftReview'
	| 'voiceDraftVerified'
	| 'voiceDraftUnverified'
	| 'voiceLaunchAfterDrop'
	| 'voiceSelectionAfterDrop'
	| 'voiceSessionVerified'
	| 'voiceAnswer'
	| 'voiceTask'
	| 'voiceTaskQueued'
	| 'voiceNavigationStarted'
	| 'voiceNavigationComplete'
	| 'voiceNavigationStopped'
	| 'voiceEffectVerified'
	| 'voiceEffectUnverified'
	| 'voiceClickSent'
	| 'voiceClickRefused'
	| 'voiceAppActivated'
	| 'voiceActionFailed'
	| 'voiceActionCancelled'
	| 'voiceDispatchError'
	| 'voicePointerAim'
	| 'voicePointerPreviewAttempt'
	| 'voicePointerPreviewFailed'
	| 'voicePointerPreview'
	| 'voicePointerControlReported'
	| 'voiceClickVerified'
	| 'voiceClickSkipped'

const navigationOperations = {
	started: 'voiceNavigationStarted',
	stopped: 'voiceNavigationStopped',
	complete: 'voiceNavigationComplete',
} as const
const outcomeOperations = {
	reported: 'voiceEffectVerified',
	activated: 'voiceAppActivated',
	unverified: 'voiceEffectUnverified',
	delivered: 'voiceClickSent',
	refused: 'voiceClickRefused',
	outdated: 'voiceClickRefused',
	failed: 'voiceActionFailed',
	cancelled: 'voiceActionCancelled',
} as const

const stepOperations = new Set<VoiceDiagnosticOperation>([
	'voiceTask',
	'voicePointerAim',
	'voicePointerPreviewAttempt',
	'voicePointerPreviewFailed',
	'voicePointerPreview',
	'voicePointerControlReported',
	'voiceClickVerified',
	'voiceClickSkipped',
	'voiceDispatchError',
	...unverifiedVoiceCauses,
	...Object.values(outcomeOperations),
])

// The renderer reports a new burst after 500 ms of quiet. This diagnostic
// boundary never establishes a microphone turn or permission to act.
const VOICE_CHECK_GAP_MS = 500
const VOICE_CHECK_BURSTS = 64

/** The words that describe one answer sent to the voice session: one each time an answer goes out. */
function resultSent(operation: string): boolean {
	return (
		operation.startsWith('voiceHealth.resultSent.') ||
		operation === 'voiceHealth.resultHasOutput' ||
		operation === 'voiceHealth.resultHasTimestamp'
	)
}
const VOICE_HEALTH_STAGES = new Set(SCREEN_VOICE_HEALTH_STAGES)

/** Electron 44 on macOS reports getDisplayMedia as a media request with
 * an explicitly empty device list. Camera requests contain video. */
export function isDisplayRequest(permission: string, details: object) {
	return (
		permission === 'display-capture' ||
		(permission === 'media' &&
			'mediaTypes' in details &&
			Array.isArray(details.mediaTypes) &&
			details.mediaTypes.length === 0)
	)
}

/** Keep coordinates in the detailed activity trail, outside the compact title. */
export function activityTitle(view: PillView): string {
	if (view.waiting) return 'Working…'
	if (/^Double-click\b/.test(view.step)) return 'Double-clicking'
	if (/^Triple-click\b/.test(view.step)) return 'Triple-clicking'
	if (/^Click\b/.test(view.step)) return 'Clicking'
	return view.step
}

// The renderer either sends from its transcript callback or releases the offer.
// Expire the offer as well in case the panel stalls or has no listener.
const DICTATION_TTL_MS = 2000
/** After this many sessions in a row that could not go on with the memory, one goes without it. */
const MOST_MEMORY_FAILURES = 2
/** How long after its last command a direct live run is over. */
const LIVE_QUIET_MS = 8_000
/** How long the model's name for its work waits before the bar shows it. */
const TITLE_REVEAL_MS = 500
const TITLE_MAX_CHARS = 80
/** The longest a new live session waits to hear whether Accessibility is on. Its click allows five
 * seconds for the display to be picked. */
const HELPER_CHECK_MS = 2500
/** How often the pointer's screen is read while several are shared. */
const FOLLOW_SCREEN_MS = 300
/** The page gives up on another screen's picture sooner than this: silence means it is stuck. */
const SCREEN_VIEW_MS = 5000
/** How long a press of the key that starts talking waits for a bar to open. */
const VOICE_ASK_KEPT_MS = 15_000
/** Issues that say macOS refused the helper: the bar reads the permissions again and shows them. */
const HELPER_PERMISSION_ISSUES = new Set(['voiceNativePermission', 'voiceDraftPermissions'])

export class DictationGate {
	private sequence = 0
	private pending?: { id: number; text: string; expires: number; timer: NodeJS.Timeout }

	offer(text: string, blocked: boolean): number {
		if (this.pending && performance.now() >= this.pending.expires) this.clear()
		if (blocked || this.pending || !text.trim() || text.length > 4000) return 0
		const id = ++this.sequence
		const expires = performance.now() + DICTATION_TTL_MS
		const timer = setTimeout(() => this.release(id), DICTATION_TTL_MS)
		timer.unref()
		this.pending = { id, text: text.trim(), expires, timer }
		return id
	}

	claim(id: unknown, text: unknown): boolean {
		const pending = this.pending
		if (!pending || pending.id !== id) return false
		this.clear()
		return pending.text === text && performance.now() < pending.expires
	}

	release(id: unknown): void {
		if (this.pending && this.pending.id === id) this.clear()
	}

	clear(): void {
		clearTimeout(this.pending?.timer)
		this.pending = undefined
	}
}

interface Panel {
	position: ControlBarPosition
	window: BrowserWindow
	session: ControlSession
	voice: ControlBarVoice
	display?: ControlDisplay
	screenDenied?: ControlScreenDenied
	screenAccess?: ControlScreenAccess
	shared?: ScreenVoice
	/** A change of the large screen that the page has not answered yet. */
	view?: { request: number; done(shown: boolean): void }
	/** Reads where the pointer is while several screens are shared. */
	follow?: ReturnType<typeof setInterval>
	/** Reads the keyboard's Escape count while a live voice session on the screen runs. */
	escapes?: EscapeStop
	/** That watch has read the keyboard's count. */
	escapeWatched?: true
	question?: {
		events?: ScreenVoiceEvents
		/** `refused`: why there is no answer, where that is known. */
		finish(text?: string, refused?: string): void
		current(): boolean
	}
	live?: LiveScreenSession
	sharedTaskTarget?: { sessionId: string; current: () => boolean }
	/** The live screen session whose renderer was told it is listening. Only that one is replaced
	 * when its connection is lost. */
	sharedReady?: ScreenVoice
	/** A live session was lost and its successor is not listening yet. `plan` is a subscription voice
	 * without a screen, with what was said in it. */
	reconnect?: { sessionId?: string; plan?: { said: string[]; account?: string } }
	/** The screen the engine holds for the live session, until it is told that the session ended. */
	liveScreen?: { readonly sessionId: string; readonly screenId: string }
	/** What a successor is told about the sessions before it. */
	recap?: LiveRecap
	/** The live session that was offered the service's memory. */
	remembering?: ScreenVoice
	/** A session that replaces a lost one with work unfinished, until its first command. */
	goingOn?: ScreenVoice
	/** One streamed aim can precede its own operator prompt. */
	pendingAim?: () => boolean
	/** The person is typing in the bar. A draft that only stands there is not. */
	drafting?: boolean
	/** The bar's task queue holds a request, queued or being written. */
	queued?: boolean
	/** Typed words the live session was asked to take, until the bar says they went out. */
	/** Typed words the bar was given to send, until the service takes them. */
	/** What the person has to check, kept until they have read it or start voice anew. */
	warning?: NonNullable<ControlBarState['voiceWarning']>
	/** Reads the person's use of the computer for the live session. */
	person?: PersonStretch
	/** Ends the name of a direct live run once no command has come for a while. */
	quiet?: ReturnType<typeof setTimeout>
	plan?: {
		server: PlanVoiceServer
		input: PlanVoiceInput
		replies: PlanVoiceReplies
		connected: boolean
		/** The last things said, for a successor when the connection is lost. */
		said: string[]
		/** The sign-in they were said under, which a successor has to run under too. */
		account?: string
	}
	projectId: string
	source?: string
	/** The app window the bar was opened from. None once that window is gone and the Dock reopened it. */
	owner?: BrowserWindow
	visible: boolean
	ready: boolean
	status?: PillView
	anchor?: { point: ComputerPointer; at: number }
	/** A previously displayed result stays retired even after a newer voice note closes. */
	reply?: { result: string; dismiss?: () => void }
	drawing?: object
	dictation: DictationGate
	/** The last task sent from the bar's local voice, and what was said after it began. */
	said?: { request: string; more: string[] }
	/** The live model's name for its work, and the one still waiting to be shown. */
	title?: string
	naming?: { title: string; timer: ReturnType<typeof setTimeout> }
	/** The bar showed running work at its last update. */
	wasBusy?: boolean
	/** Counts the times macOS refused the helper, so that the permissions are read again. */
	helperNeeded?: number
	voiceDiagnostics?: {
		startup: Set<VoiceDiagnosticOperation>
		activity: Set<VoiceDiagnosticOperation>
		lastInput: number
		bursts: number
		steps: number
		step: Set<VoiceDiagnosticOperation>
	}
}

/** No web pages or normal chat windows share the panel's IPC or microphone permission. */
export class ControlBar {
	private panel?: Panel
	private readonly ink = new ControlInk()
	/** Rings, on the screen sent large, what the question on the bar is about. */
	private readonly askingInk = new ControlInk(true)
	private ringed?: ScreenVoice['asking']
	/** What the live voice model writes on the screen. It stays until the model or the person clears it. */
	private readonly board = new LiveBoards([
		(change) => this.panel?.shared?.drawingChanged(change),
		// A panel the person tidies away is this app's own, not what the session works on.
		(down) => this.panel?.person?.ownPress(down),
	])
	private readonly pointer = new ControlPointer()
	private readonly url: string
	/** Words not yet sent, by project, so that closing the bar loses none. Kept in memory only. */
	private readonly drafts = new Map<string, string>()
	private active = false
	/** What the bar was last opened for, for a Dock click that finds it closed. */
	private last?: { owner: BrowserWindow; projectId: string; source?: string }
	/** Counts each end of voice, so that a session still being set up does not go on after one. */
	private voiceEnds = 0
	/** What the live service keeps here of its own memory, for the next session. */
	private memory = new TaskMemory()
	/** The sign-in it is of, as the engine marks it. */
	private memoryOwner?: string
	/** How often the voice history had been cleared when it was last dropped. */
	private memoryCleared?: number
	/** Sessions in a row that could not go on with it. */
	private memoryFailures = 0
	/** Sessions in a row that did not restore what they were offered, over starts of voice too. */
	private restoreFailures = 0
	/** The service would not take it. */
	private memoryUnsupported = false
	/** The last press of the key that starts talking, until the bar's page takes it. */
	private voiceAsk?: { id: number; until: number; taken?: true }
	private viewRequests = 0

	constructor(private readonly options: ControlOptions) {
		this.url = new URL('control-bar.html', options.page).href
		const call = (name: string, act: (panel: Panel, ...args: unknown[]) => unknown) => {
			ipcMain.handle(`control-bar:${name}`, async (event, ...args: unknown[]) => {
				const panel = this.authorized(event)
				if (!panel) return { problem: 'Control panel is not available.' }
				try {
					const value = await act(panel, ...args)
					this.noteRun()
					return { value }
				} catch (error) {
					this.noteRun()
					return {
						problem:
							error instanceof ExpectedHostAnswer
								? error.message
								: 'This action could not finish. Try again.',
					}
				}
			})
		}
		const on = (name: string, act: (panel: Panel, ...args: unknown[]) => void) => {
			ipcMain.on(`control-bar:${name}`, (event, ...args: unknown[]) => {
				const panel = this.authorized(event)
				if (panel) {
					act(panel, ...args)
					this.noteRun()
				}
			})
		}
		call('state', (p) => this.snapshot(p, p.session.state))
		call('send', async (p, text, dictation) => {
			// Speech is kept as it is heard; what is typed is kept here, and taken back if it went nowhere.
			const undo =
				dictation === undefined && typeof text === 'string' && !p.question
					? this.options.history?.add('typed', text)
					: undefined
			try {
				return await this.sendFromBar(p, text, dictation)
			} catch (error) {
				undo?.()
				throw error
			}
		})
		call('answer', async (p, id, choice) => {
			if (typeof id !== 'string' || !id.startsWith('voice-proposal:'))
				return p.session.answer(id, choice)
			const replies = p.shared
			if (
				!p.visible ||
				!p.window.isVisible() ||
				!replies?.signaled ||
				!this.canShare(p) ||
				replies.view?.approval?.id !== id ||
				p.session.state.running ||
				p.session.state.approval ||
				(choice !== 'allow' && choice !== 'deny')
			) {
				throw new ExpectedHostAnswer('This request is no longer available.')
			}
			const offer = replies.takeProposal(id, choice === 'allow')
			const task = typeof offer === 'string' ? offer : offer?.task
			if (task) {
				if (isSharedLabelClick(task) && !p.sharedTaskTarget?.current()) {
					replies.dropApproved()
					throw new ExpectedHostAnswer(changedScreenTarget)
				}
				// The user selected this exact proposal. Tool review still applies.
				const command = replies.takeApprovedCommand()
				// A named press goes on only where what it was asked about is still there.
				if (typeof offer === 'object' && 'still' in offer && !(await offer.still())) return
				if (
					!(await p.live?.reviewed(
						task,
						typeof offer === 'object' ? offer.point : undefined,
						command,
					))
				)
					throw new ExpectedHostAnswer('This request is no longer available.')
				p.shared?.taskChanged()
			}
			return
		})
		call('screen-access', (p) => {
			if (!p.screenAccess || !p.visible || !p.window.isVisible())
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.ended)
			return p.screenAccess.read()
		})
		call('screen-access-action', (p, action) => {
			if (
				!p.screenAccess ||
				!p.visible ||
				!p.window.isVisible() ||
				p.shared ||
				p.reconnect ||
				p.plan ||
				p.voice.active
			)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.ended)
			return p.screenAccess.act(action, (item) => p.window.webContents.startDrag(item))
		})
		// Asked for every frame while there is a list, so it is left out of `call`, which also
		// reviews whether work is running.
		ipcMain.handle('control-bar:screen-denied', async (event) => {
			const denied = this.authorized(event)?.screenDenied
			return denied
				? { value: await denied.check() }
				: { problem: 'Control panel is not available.' }
		})
		// `others`: a live session, which may see the other screens. A typed question never does.
		call('screen-voice-prepare', (p, others) => {
			const prepare = (): ScreenSet | undefined => {
				p.screenDenied?.begin()
				const all = others === true && this.options.screensChoice?.() === 'all'
				if (!p.display?.prepare(all)) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.focus)
				if (p.screenAccess?.blocked()) {
					p.display.clear()
					throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenAccess)
				}
				const { screens, sizes } = p.display
				return screens && sizes ? { screens, sizes } : undefined
			}
			const ends = this.voiceEnds
			// A session that clicks and types needs Accessibility too: said before it starts.
			const read = this.options.fullAccess?.() === true ? this.options.helperPermissions : undefined
			if (!read) return prepare()
			const late = new Promise<undefined>((resolve) => {
				AbortSignal.timeout(HELPER_CHECK_MS).addEventListener('abort', () => resolve(undefined))
			})
			return Promise.race([read().catch(() => undefined), late]).then((status) => {
				if (this.panel !== p) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenUnavailable)
				if (this.voiceEnds !== ends) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.ended)
				if (status?.status === 'ready') this.opened(p)
				if (status?.status === 'ready' && !status.accessibility) {
					this.needHelper(p)
					throw new ExpectedHostAnswer(
						macAccessibilityName(process.getSystemVersion?.() ?? '') === 'Accessibility'
							? BAR_VOICE_MESSAGES.accessibility
							: BAR_VOICE_MESSAGES.deviceControl,
					)
				}
				return prepare()
			})
		})
		on('screens-choice', (p, choice) => {
			if (choice !== 'all' && choice !== 'one') return
			this.options.rememberScreensChoice?.(choice)
			// Turned off during a share: the other screens stop now, not at the next start.
			const here = p.display?.here()
			if (choice === 'one' && here !== undefined && (p.display?.screens?.length ?? 0) > 1)
				void this.showScreen(p, here, true)
			this.showState(p, p.session.state)
		})
		on('screens-shared', (p, numbers) => {
			if (!Array.isArray(numbers)) return
			const next = p.display?.kept(numbers)
			if (next !== undefined) void this.showScreen(p, next)
			this.showState(p, p.session.state)
		})
		on('screen-viewed', (p, request, shown) => {
			if (p.view && p.view.request === request) p.view.done(shown === true)
		})
		call('screen-voice-start', (p, sdp) => this.connectScreen(p, sdp))
		call('screen-voice-ready', async (p) => {
			const shared = p.shared
			const ready = !!(
				shared?.signaled &&
				(await shared.connected) &&
				this.panel === p &&
				p.shared === shared &&
				shared.signaled &&
				p.visible &&
				!p.window.isDestroyed() &&
				p.window.isVisible() &&
				this.canShare(p) &&
				p.display?.selected &&
				p.sharedTaskTarget?.current()
			)
			if (ready) {
				options.rememberVoiceShares?.(true)
				p.sharedReady = shared
				p.reconnect = undefined
				p.recap?.resumed()
			}
			return ready
		})
		// The renderer lost the connection. Nothing of the lost session may run from here on.
		call('screen-voice-lost', (p) => {
			if (p.shared && (p.sharedReady === p.shared || p.reconnect)) this.suspendVoice(p)
			else if (p.plan && (p.plan.connected || p.reconnect)) this.suspendPlan(p)
			return !!p.reconnect
		})
		call('screen-voice-ask', (p, text) => {
			if (
				!p.shared?.signaled ||
				!p.display?.selected ||
				!p.sharedTaskTarget?.current() ||
				typeof text !== 'string' ||
				!text.trim() ||
				text.length > 4000 ||
				text.includes('\0')
			)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenUnavailable)
			// Refused here, so the session stays open instead of meeting the service's error.
			if (new TextEncoder().encode(`${SCREEN_ASK_MARK}${text.trim()}`).length > SCREEN_TYPED_BYTES)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.typedLimit)
			const request = p.shared.ask(text.trim())
			if (!request) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
			// Not yet something a successor may go on with: the bar has still to send it.
			p.recap?.typing(request.eventId, request.text, true)
			this.forgetWorkTitle(p)
			p.session.retireResult()
			this.clearPresentation(p, this.heldPointer())
			this.ink.clear()
			return request
		})
		call('screen-voice-type', (p, text) => {
			if (
				!p.shared?.signaled ||
				!p.display?.selected ||
				!p.sharedTaskTarget?.current() ||
				typeof text !== 'string' ||
				!text.trim() ||
				text.length > 4000 ||
				text.includes('\0')
			)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenUnavailable)
			if (new TextEncoder().encode(text.trim()).length > SCREEN_TYPED_BYTES)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.typedLimit)
			const request = p.shared.type(text.trim())
			if (!request) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
			return this.typedRequest(p, request)
		})
		call('screen-voice-approve', (p, id) => {
			if (
				!p.shared?.signaled ||
				!p.display?.selected ||
				!p.sharedTaskTarget?.current() ||
				typeof id !== 'string'
			)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenUnavailable)
			const request = p.shared.approve(id)
			if (!request) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
			return this.typedRequest(p, request)
		})
		on('screen-voice-blocked', (p, id, outcome) => {
			if (
				typeof id === 'string' &&
				(outcome === 'dismissed' || outcome === 'sent' || outcome === 'unsent')
			)
				p.shared?.blockedAnswered(id, outcome)
		})
		on('screen-voice-unsent', (p, eventId) => {
			if (typeof eventId === 'string') p.shared?.unsent(eventId)
		})
		call('screen-question-start', (p, sdp, text) => this.askScreen(p, sdp, text))
		on('screen-question-event', (p, event) => {
			const query = p.question
			if (!query?.current()) return query?.finish()
			query.events?.receive(event)
		})
		on('screen-picture-gap', (p, id) => {
			if (p.shared?.pictureGap(id)) p.live?.pictureGap()
		})
		on('screen-speech-settled', (p, turn, size, sessionId) => {
			if (!p.shared?.signaled || !p.shared.automaticActions || !this.options.fullAccess?.()) return
			if (!this.canShare(p) || !p.visible || !p.window.isVisible()) return this.interruptVoice()
			if (p.drafting || !p.sharedTaskTarget?.current() || !p.display?.selected) return
			const picture = size === undefined ? undefined : p.display.pictureSize(size)
			if (size !== undefined && !picture) return
			if (picture) p.shared.pictureSince(pictureBoundary(size))
			p.shared.speechSettled(turn, picture, sessionId)
		})
		// The same ordered sender delivers cancellations. Only the live host
		// knows whether the named command was a previously published reply.
		call('screen-voice-cancellation', (p, id, turn) => {
			if (!p.shared?.signaled) return false
			if (!this.canShare(p) || !p.visible || !p.window.isVisible()) {
				this.interruptVoice()
				return false
			}
			return (
				p.shared.receive({ type: 'computer.command.cancelled', command_id: id }, turn) ===
				'late-answer'
			)
		})
		on('screen-voice-event', (p, raw, turn, size, reviewOnly) => {
			if (!p.shared?.signaled) return
			if (!this.canShare(p) || !p.visible || !p.window.isVisible()) return this.interruptVoice()
			const picture =
				size && !p.drafting && p.sharedTaskTarget?.current()
					? p.display?.pictureSize(size)
					: undefined
			if (raw && typeof raw === 'object' && 'type' in raw && 'title' in raw)
				if (raw.type === 'computer.label.updated') {
					p.recap?.titled(raw.title)
					this.nameWork(p, raw.title)
				}
			if (
				raw &&
				typeof raw === 'object' &&
				'type' in raw &&
				(raw.type === 'computer.commands' || raw.type === 'computer.label.updated')
			)
				this.watchWork(p)
			// Before the command is read: what it was planned on may be from before the picture was back.
			if (picture) p.shared.pictureSince(pictureBoundary(size))
			p.shared.receive(raw, turn, picture, reviewOnly === true)
		})
		on('screen-voice-health', (p, stage) => {
			if (
				typeof stage !== 'string' ||
				!VOICE_HEALTH_STAGES.has(stage as ScreenVoiceHealthStage) ||
				!p.shared?.signaled ||
				!p.visible ||
				!p.window.isVisible() ||
				!this.canShare(p)
			)
				return
			const operation = `voiceHealth.${stage as ScreenVoiceHealthStage}` as const
			this.voiceOperation(p, operation)
			// The bar waited for a reply in vain, and hears the person again.
			if (stage === 'unanswered') p.shared.requestUnanswered()
			// Not on `input`: the meter shows none of it while a task runs.
			else if (stage === 'turnBegan') p.shared.requestBegan(true)
			// An answer that says a command did not succeed, or that has words, is always recorded: it is
			// what an error of the service can name, and what a log of the session has to show.
			const notice =
				operation === 'voiceHealth.resultHasOutput' ||
				(operation.startsWith('voiceHealth.resultSent.') &&
					operation !== 'voiceHealth.resultSent.succeeded')
			if (!notice) return
			try {
				this.options.screenIssue?.(operation)
			} catch {
				// A diagnostic cannot change what was sent.
			}
		})
		call('plan-voice-start', (p, sdp, confirmed, language) => {
			return this.connectPlan(
				p,
				sdp,
				confirmed,
				planLanguage(language) === 'auto'
					? preferredLanguage(app.getPreferredSystemLanguages(), app.getLocaleCountryCode())
					: planLanguage(language),
			)
		})
		call('voice-start', (p, continuous) => {
			if (p.plan || p.shared || p.reconnect || p.question)
				throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
			if (
				!p.window.isVisible() ||
				(p.session.state.running && (!options.continuous() || continuous !== true)) ||
				!p.window.isFocused()
			)
				throw new ExpectedHostAnswer('Focus the control bar before speaking.')
			if (continuous === true && !options.continuous())
				throw new ExpectedHostAnswer('Voice input stopped.')
			p.dictation.clear()
			if (continuous === true) options.history?.voice('local')
			p.voice.noteTask(
				p.session.state.running || !!p.session.state.approval,
				!!p.session.state.approval,
			)
			return p.voice.start(continuous === true).then(() => {
				if (p.voice.active && this.panel === p && p.visible) p.session.prepare()
			})
		})
		call('voice-audio', (p, data) => p.voice.push(data))
		// The page's microphone is open and listening. Only now is a source kept: one that could not
		// start is not what the next press starts.
		on('voice-listening', (p) => {
			if (p.plan || p.shared) options.rememberVoiceSource?.('plan')
			// Only continuous voice had the two to pick from.
			else if (p.voice.active && p.voice.continuous) options.rememberVoiceSource?.('local')
		})
		on('voice-share-declined', () => options.rememberVoiceShares?.(false))
		on('voice-ask-taken', (_p, id) => {
			if (this.voiceAsk && this.voiceAsk.id === id) this.voiceAsk.taken = true
		})
		call('voice-stop', (p) => p.voice.stop())
		call('voice-cancel', (p, done) => this.cancelVoice(p, done === true))
		call('voice-at-rest', (p) => {
			const { running, approval } = p.session.state
			return !(
				running ||
				approval ||
				p.question ||
				p.live?.working ||
				p.shared?.unfinished ||
				p.shared?.blocked ||
				// Work the service still holds as under way is not done because the microphone is off, and
				// neither is work a successor is still to take up.
				(p.shared && p.remembering === p.shared && this.memory.open) ||
				(p.reconnect && p.recap?.brief().unfinished) ||
				// Said and not yet written down, as just before a mute.
				p.voice.unfinished ||
				p.plan?.input.unfinished ||
				p.plan?.replies.view?.running
			)
		})
		const helper = options.helper
		if (helper) {
			call('helper-check', async (p) => {
				const status = await helper.permissions()
				if (status.status === 'ready') this.opened(p)
				return status
			})
			call('helper-action', (p, action) =>
				helper.act(action, (item) => p.window.webContents.startDrag(item)),
			)
		}
		on('voice-release', (p, id) => p.dictation.release(id))
		on('draft-presence', (p, present, typing) => {
			if (!p.visible || !p.window.isVisible() || typeof present !== 'boolean') return
			// Nothing stands in the box: speech handed back to it was given up.
			if (!present && typing !== true) this.options.history?.abandoned()
			// Only typing keeps the live session from acting. A draft left in the field does not.
			p.drafting = typeof typing === 'boolean' ? typing : present
			if (present) p.session.prepare()
			else if (!p.voice.active && !p.plan && !p.shared && !p.reconnect && !p.question)
				p.session.discardPreparation()
		})
		on('draft', (p, text) => {
			if (typeof text !== 'string' || text.length > 4000) return
			if (text.trim()) this.drafts.set(p.projectId, text)
			else this.drafts.delete(p.projectId)
		})
		on('queue-presence', (p, present) => {
			p.queued = present === true
		})
		on('close', () => this.close())
		on('stop', () => this.stop())
		on('hit-regions', (p, regions) => p.position.setHitRegions(regions))
		on('pointer-held', (p, value) => p.position.setPointerHeld(value === true))
		on('drag-start', (p) => p.position.beginDrag())
		on('drag-end', (p) => p.position.endDrag())
		on('resize', (p, height) => {
			if (typeof height === 'number' && Number.isFinite(height)) p.position.place(height)
		})
		on('history', () => this.options.openHistory?.())
		on('microphone-settings', () => this.options.openMicrophoneSettings?.())
		on('settings', (p) => {
			// A bar reopened from the Dock after its app window was closed has none to go back to.
			const owner = p.owner && !p.owner.isDestroyed() ? p.owner : options.mainWindow?.()
			this.interruptVoice()
			// A window still opening, or not yet past its first page, hears no event: the place is
			// kept until it asks.
			options.openVoiceSettings?.(owner)
		})
	}

	/** One Escape on the keyboard interrupts what the live session was doing and leaves
	 * its drawings, two within a second stop it, as the stop button does. An Escape the session itself
	 * sends never counts. */
	private watchEscapes(p: Panel, shared: ScreenVoice, screenId: string) {
		// The count goes on where a watcher of an earlier session left it.
		const counted = p.escapes?.handOver()
		p.escapes?.stop()
		const current = () => this.panel === p && p.shared === shared && shared.signaled
		// How the helper saw the person's keys, at this reading and at the one before it.
		let seenKeys: PersonKeys | undefined
		let readKeys: PersonKeys | undefined
		// Read with the same helper request: the person using the computer makes the model look again.
		const person = new PersonStretch({
			began: () => {
				// What took the person to have acted, so that a log tells their keys from the session's own.
				for (const { operation, ...detail } of personCauses(seenKeys, readKeys))
					this.voiceCheck(operation, detail)
				shared.personBegan()
			},
			continued: () => shared.personContinues(),
			ended: (use) => shared.personEnded(use),
		})
		// Whether a reading, or the one before it, was asked for while a successor was awaited. A press
		// it counts may be from then, also when the successor is listening by the time it is read.
		// A watcher that takes over while one is awaited goes on from a count read without a session.
		let lostNow = !!p.reconnect
		let lostBefore = false
		const counting = (count: number | undefined, lost: boolean) => {
			if (count !== undefined) {
				lostBefore = lostNow
				lostNow = lost
				if (!p.escapeWatched && this.panel === p && p.shared === shared) {
					p.escapeWatched = true
					this.showState(p, p.session.state)
				}
			}
			return count
		}
		const awaitingSuccessor = () => this.panel === p && (lostNow || lostBefore || !!p.reconnect)
		p.person = person
		const escapes = new EscapeStop(
			async () => {
				// While a successor is awaited, Escape is all that is read: it ends voice.
				const lost = p.reconnect
				if (lost) {
					if (this.panel !== p || !lost.sessionId) return
					return counting(
						await this.options.operator.computerLiveEscapes(lost.sessionId, screenId),
						true,
					)
				}
				// The same conversation a live input goes to.
				const target = p.sharedTaskTarget
				if (!current() || !target?.current()) return
				// The same reading renews what the session holds down, and says whether it still is.
				const lease = shared.holdLease
				const count = await this.options.operator.computerLiveEscapes(
					target.sessionId,
					screenId,
					...(lease === undefined ? [] : [lease]),
				)
				const activity = this.options.operator.takeLivePerson?.(screenId)
				if (lease !== undefined && activity?.held && current()) shared.heldNow(lease, activity.held)
				// Each key that went out, by kind, one line for each.
				for (const { kind } of activity?.sent ?? []) this.voiceCheck(`voiceKey.${kind}`)
				seenKeys = readKeys
				readKeys = activity?.keys ?? readKeys
				if (readKeys && readKeys.listener !== seenKeys?.listener)
					this.voiceCheck(`voiceListener.${readKeys.listener}`)
				// Only a session that acts on its own has anything planned that their input overtakes.
				const acts = this.options.fullAccess?.() === true
				if (acts && activity && count !== undefined && current()) {
					person.read(activity, count)
					shared.personRead(activity.acting)
				}
				return counting(count, false)
			},
			{
				single: () => {
					if (awaitingSuccessor()) return this.interruptVoice()
					if (!current()) return
					// A successor is not to go on with what was stopped here.
					this.personStopped(p)
					// A task stops with everything else, and the model hears that it was interrupted.
					p.live?.escape()
					// What is drawn stays to be read: one Escape may only have closed a menu of theirs.
					shared.escapePressed(false)
					// So does a task typed into the bar, which the live session did not start.
					if (p.session.state.running) p.session.stop()
					this.forgetWorkTitle(p)
				},
				double: () => {
					if (awaitingSuccessor()) return this.interruptVoice()
					if (!current()) return
					shared.escapePressed(true)
					this.interruptVoice()
				},
			},
		)
		p.escapes = escapes
		escapes.start(counted)
	}

	/** `done`: the voice ended by itself and was not stopped, so its answer and drawings stay. */
	private cancelVoice(p: Panel, done = false) {
		this.voiceEnds++
		const answer = done ? (p.shared?.view ?? p.plan?.replies.view) : undefined
		// Read before anything is let go of: this voice's part of the history is over.
		const voiced = !!(p.plan || p.shared || p.reconnect || p.voice.continuous)
		p.escapes?.stop()
		p.escapes = undefined
		p.escapeWatched = undefined
		if (!done && (this.panel === p || !this.panel)) this.board.clear()
		if (p.shared?.signaled) this.voiceOperation(p, 'voiceSessionClosed')
		if ((p.shared || p.reconnect) && this.memory.open)
			this.screenMark('screenLeftUnfinished', { count: this.memory.open })
		p.remembering = undefined
		p.goingOn = undefined
		if (p.shared && this.panel === p) this.clearPresentation(p)
		p.question?.finish()
		clearInterval(p.follow)
		p.view?.done(false)
		p.display?.clear()
		p.dictation.clear()
		p.voice.cancel()
		p.session.discardPreparation()
		const plan = p.plan
		p.plan = undefined
		if (voiced) this.options.history?.end()
		const hadReply = !!plan?.replies.view || !!p.shared?.view || !!p.shared?.blocked
		p.voiceDiagnostics = undefined
		p.live?.close()
		p.live = undefined
		p.shared?.close()
		p.shared = undefined
		this.endLiveScreen(p)
		p.sharedTaskTarget = undefined
		p.sharedReady = undefined
		p.reconnect = undefined
		p.recap = undefined
		p.person = undefined
		plan?.replies.close()
		plan?.server.close()
		this.forgetWorkTitle(p)
		if (answer) p.session.keepAnswer(answer)
		if (hadReply) this.showState(p, p.session.state)
		this.noteRun()
	}

	/** Lets go of a lost live screen session and everything bound to it: its commands, held keys,
	 * task and pointer. The display stays selected and Escape is still read, so that a successor can
	 * take over, or the person can end voice. */
	private suspendVoice(p: Panel) {
		const shared = p.shared
		if (!shared) return
		p.reconnect ??= { sessionId: p.sharedTaskTarget?.sessionId }
		this.followCleared()
		// The service can record a task only after the person stopped it.
		if (p.recap?.stoppedByPerson) this.memory.setAside()
		// First, so that what this stops is counted as unsure.
		p.recap?.lose(p.remembering === shared ? this.memory.open : undefined)
		if (shared.signaled) this.voiceOperation(p, 'voiceSessionClosed')
		if (this.panel === p) {
			this.clearPresentation(p)
			this.ink.clear()
		}
		p.live?.close()
		p.live = undefined
		shared.close()
		p.shared = undefined
		this.endLiveScreen(p)
		p.sharedReady = undefined
		p.sharedTaskTarget = undefined
		p.voiceDiagnostics = undefined
		this.showState(p, p.session.state)
	}

	/** A diagnostic of fixed words, with a count or a length where one says more. */
	private screenMark(code: string, measure?: { readonly count?: number; readonly bytes?: number }) {
		try {
			if (measure) this.options.screenIssue?.(code, measure)
			else this.options.screenIssue?.(code)
		} catch {
			// A diagnostic cannot change what voice does.
		}
	}

	/** The person stopped the work: nothing of it is gone on with by itself. */
	private personStopped(p: Panel) {
		p.recap?.stopped()
		const stopped = this.memory.setAside()
		if (stopped) this.screenMark('screenTaskStopped', { count: stopped })
	}

	/** Which memory the engine offered the session: this app's, or an empty one where what it holds
	 * is another sign-in's. Nothing where none was offered. */
	private takeOffered(
		answer: ScreenVoiceAnswer,
		sent: ScreenMemoryRequest,
		spare: TaskMemory,
	): MemoryOffer | undefined {
		if (answer.memory === 'unsupported') {
			// Not asked again: each asking sends the whole memory and waits to be refused.
			this.memoryUnsupported = true
			this.screenMark('screenMemoryRefused')
			if (answer.owner && this.memoryOwner && answer.owner !== this.memoryOwner) this.memory = spare
			this.memoryOwner = answer.owner ?? this.memoryOwner
		}
		if (answer.memory !== 'offered' && answer.memory !== 'fresh') return
		if (answer.memory === 'fresh') this.memory = spare
		this.memoryOwner = answer.owner ?? this.memoryOwner
		const offer = answer.memory === 'fresh' ? sent.fresh : sent.offer
		this.screenMark('screenMemoryOffered')
		this.screenMark('screenTasksCarried', {
			count: underWayCount(offer.state_snapshot.tasks),
		})
		this.screenMark('screenItemsCarried', { count: offer.state_snapshot.items.length })
		this.screenMark('screenSnapshotBytes', {
			bytes: Buffer.byteLength(JSON.stringify(offer.state_snapshot)),
		})
		return offer
	}

	/** Drops what is kept of the service's memory once the person has cleared their voice history. */
	private followCleared() {
		const generation = this.options.history?.generation
		if (generation === undefined || generation === this.memoryCleared) return
		if (this.memoryCleared !== undefined) this.memory.forget()
		this.memoryCleared = generation
	}

	/** The first work of a session that was to go on with work the loss cut off. */
	private wentOn(p: Panel, shared: ScreenVoice) {
		if (p.goingOn !== shared) return
		p.goingOn = undefined
		this.screenMark('screenWentOn')
	}

	/** What one live session does with the memory it was offered. */
	private memoryOf(
		p: Panel,
		shared: ScreenVoice,
		sessionId: string,
		offer: MemoryOffer,
	): ScreenMemory {
		const memory = this.memory
		const undo = memory.checkpoint()
		return {
			created: (event) => {
				if (!memory.restored(offer, event)) {
					// What this session changed was made on something else than what is kept here.
					undo()
					if (++this.restoreFailures >= MOST_MEMORY_FAILURES) this.memoryUnsupported = true
					return false
				}
				this.memoryFailures = 0
				this.restoreFailures = 0
				if (offer.history.resume) this.screenMark('screenMemoryResumed')
				const window = event.window_index
				if (typeof window === 'number' && Number.isSafeInteger(window) && window >= 0)
					this.screenMark('screenWindow', { count: window })
				return true
			},
			receive: (event) => {
				this.followCleared()
				const { answer, window, tasks, moved } = memory.receive(event)
				if (moved && p.shared === shared) shared.taskChanged()
				if (window !== undefined) this.screenMark('screenWindowNew', { count: window })
				if (!answer) return
				if (answer.outcome === 'committed')
					this.screenMark('screenMemoryCommitted', { count: answer.revision })
				else this.screenMark('screenMemoryRejected')
				if (tasks && p.shared === shared) {
					p.recap?.recorded()
					if (!memory.open) p.recap?.finished()
				}
				if (p.shared === shared && !p.window.isDestroyed())
					p.window.webContents.send('control-bar:screen-memory', { sessionId, answer })
			},
			has: (taskId) => memory.has(taskId),
			settle: (taskId) => memory.settle(taskId),
		}
	}

	/** As `suspendVoice`, for a subscription voice without a screen. */
	private suspendPlan(p: Panel) {
		const plan = p.plan
		if (!plan) return
		p.reconnect = { plan: { said: plan.said, account: plan.account } }
		p.plan = undefined
		plan.replies.close()
		plan.server.close()
		this.showState(p, p.session.state)
	}

	/** Tells the engine the live session is over, so that the conversation is an ordinary one again: a
	 * task typed into it later may use what a typed task uses. */
	private endLiveScreen(p: Panel, screen = p.liveScreen) {
		if (screen === p.liveScreen) p.liveScreen = undefined
		if (screen) void this.options.operator.computerLiveEnd?.(screen.sessionId, screen.screenId)
	}

	/** A diagnostic recorded every time, not once for each utterance. */
	private voiceCheck(
		operation: VoiceDiagnosticOperation,
		detail?: { readonly count?: number; readonly elapsedMs?: number },
	) {
		try {
			this.options.voiceHealth?.(operation, detail)
		} catch {
			// Diagnostics must not change what the session does.
		}
	}

	private voiceOperation(p: Panel, operation: VoiceDiagnosticOperation) {
		if (!this.options.voiceHealth) return
		p.voiceDiagnostics ??= {
			startup: new Set(),
			activity: new Set(),
			lastInput: Number.NEGATIVE_INFINITY,
			bursts: 0,
			steps: 0,
			step: new Set(),
		}
		const check = p.voiceDiagnostics
		const startup =
			operation === 'voiceSessionVerified' ||
			operation === 'voiceSessionClosed' ||
			operation.startsWith('voiceHealth.end') ||
			operation === 'voiceHealth.firstPicture' ||
			operation === 'voiceHealth.pictureFlow' ||
			operation === 'voiceHealth.inputBeforeReady' ||
			operation === 'voiceHealth.silentInput' ||
			operation === 'voiceHealth.noiseAdapted' ||
			operation === 'voiceHealth.listening' ||
			operation === 'voiceHealth.firstBuffer' ||
			operation === 'voiceHealth.meterUnavailable'
		if (operation === 'voiceHealth.input') {
			const now = performance.now()
			if (now - check.lastInput < VOICE_CHECK_GAP_MS || check.bursts > VOICE_CHECK_BURSTS) return
			check.lastInput = now
			check.bursts++
			check.activity.clear()
			check.step.clear()
		}
		// What each answer looked like counts every time, as many as there are answers, and so do the
		// check that refused an input and the form of a refused text: the next one must not be lost to an
		// earlier one.
		if (
			resultSent(operation) ||
			operation.startsWith('voiceNativeCheck.') ||
			operation.startsWith('screenTextForm.')
		) {
			try {
				this.options.voiceHealth(operation)
			} catch {
				// Diagnostics must not change delivery.
			}
			return
		}
		if (!startup && check.bursts > VOICE_CHECK_BURSTS) return
		// A single utterance can produce several verified steps. Keep the
		// host events distinct without reopening the renderer's health budget.
		if (operation === 'voiceTask' && check.steps < VOICE_CHECK_BURSTS) {
			check.steps++
			check.step.clear()
		}
		const observed = startup
			? check.startup
			: stepOperations.has(operation)
				? check.step
				: check.activity
		if (observed.has(operation)) return
		observed.add(operation)
		try {
			this.options.voiceHealth(operation)
		} catch {
			// Diagnostics must not change delivery or the result of a paint check.
		}
	}

	/** A completed spoken stop cancels only the current task. Keep the chosen
	 * microphone connected and do not feed the stop back as a new request. */
	private spokenStop(p: Panel) {
		if (
			this.panel !== p ||
			!p.visible ||
			p.window.isDestroyed() ||
			!p.window.isVisible() ||
			!this.options.continuous() ||
			(!p.voice.continuous && !p.plan?.connected)
		)
			return
		p.dictation.clear()
		p.plan?.replies.skip()
		this.clearPresentation(p)
		this.ink.clear()
		this.board.clear()
		p.status = undefined
		if (p.session.state.running) p.session.stop()
		else this.showState(p, p.session.state)
	}

	/** A request typed into the bar, or speech the bar offers as one. */
	private sendFromBar(p: Panel, text: unknown, dictation: unknown) {
		if (p.question) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		// Outside a live screen session, typed words that stop or correct the work under way stop it,
		// as before. In one they are an ordinary message to it.
		if (
			dictation === undefined &&
			!p.shared &&
			typeof text === 'string' &&
			(p.session.state.running || p.plan?.replies.view?.running) &&
			(isControlStop(text) || isControlCorrection(text))
		) {
			p.dictation.clear()
			this.stop()
			return 'stopped'
		}
		if (p.shared?.view?.running) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		if (dictation === undefined) p.shared?.skip()
		if (p.plan?.replies.view?.running) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		if (dictation !== undefined) {
			if (
				!p.dictation.claim(dictation, text) ||
				!p.visible ||
				(!p.voice.continuous && !p.plan?.connected) ||
				!this.options.continuous() ||
				p.session.state.running ||
				p.session.state.approval
			)
				throw new ExpectedHostAnswer('Voice input stopped. Try again.')
		}
		if (!p.window.isVisible() || (p.voice.active && !p.voice.continuous))
			throw new ExpectedHostAnswer('Finish speaking before sending your task.')
		if (
			typeof text === 'string' &&
			text.trim() &&
			text.length <= 4000 &&
			!p.session.state.running
		) {
			const recalled = p.session.answers.lookup(text)
			if (recalled !== undefined) {
				p.plan?.replies.skip()
				this.clearPresentation(p)
				this.ink.clear()
				return p.session.showReply(async () => recalled, false)
			}
			const marks = controlDrawing(text)
			this.clearPresentation(p)
			this.ink.clear()
			const clarification = dictation !== undefined && ambiguousSpokenLaunch(text)
			if (clarification) {
				p.plan?.replies.skip()
				return p.session.showReply(async () => clarification, false)
			}
			if (!marks && dictation !== undefined && p.plan?.connected && quickQuestion(text)) {
				if (p.plan.replies.claim(text)) return
				// The private operator session may use a different provider.
				return p.session.showReply(
					async () => 'Voice replies paused. Ask again in a moment.',
					false,
				)
			}
			p.plan?.replies.skip()
			if (marks) {
				const state = p.session.state
				this.showState(p, state)
				if (marks.length) {
					const drawing = {}
					const target = screen.getDisplayMatching(p.window.getBounds())
					const sharedView = p.shared?.view
					const planView = p.plan?.replies.view
					p.drawing = drawing
					const current = () =>
						this.panel === p &&
						p.drawing === drawing &&
						p.visible &&
						!p.window.isDestroyed() &&
						p.window.isVisible() &&
						p.session.state === state &&
						p.shared?.view === sharedView &&
						p.plan?.replies.view === planView &&
						!state.approval
					return this.ink.show(target, marks, current).then((shown) => {
						if (!shown && current())
							this.showState(p, { running: false, error: 'I couldn’t show the drawing.' })
						if (p.drawing === drawing) p.drawing = undefined
					})
				}
				return
			}
		}
		const sent = p.session.send(text)
		// Only a task from the bar's own local voice can be added to by speaking.
		p.said =
			dictation !== undefined && p.voice.continuous && !p.plan
				? { request: (text as string).trim(), more: [] }
				: undefined
		return sent
	}

	/**
	 * What is said before the task from local voice has done anything is the rest of its sentence:
	 * the task is taken back and both go as one request. Nothing is asked, and the words are not
	 * judged. A task that has done something is never started again.
	 */
	private goOn(p: Panel, text: string): boolean {
		const said = p.said
		if (!said || !p.voice.continuous || p.plan) return false
		if ([said.request, ...said.more, text].join(' ').length > 4000) return false
		// Already being taken back: this goes with the rest.
		if (said.more.length) {
			said.more.push(text.trim())
			return true
		}
		const restarting = p.session.restart(() => {
			if (this.panel !== p || !p.visible || p.window.isDestroyed() || !p.window.isVisible())
				return undefined
			said.request = [said.request, ...said.more.splice(0)].join(' ')
			this.clearPresentation(p)
			this.ink.clear()
			return said.request
		})
		if (!restarting) return false
		said.more.push(text.trim())
		void restarting.then((outcome) => {
			if (outcome === 'sent') return
			said.more.length = 0
			// The task went on after all: these words were not taken, which the bar says as before.
			if (outcome === 'refused' && this.panel === p && !p.window.isDestroyed())
				p.window.webContents.send('control-bar:voice-transcript', { text, dictation: 0 })
		})
		return true
	}

	private transcript(p: Panel, text: string, review: boolean, overCard = false) {
		if (
			this.panel !== p ||
			!p.visible ||
			p.window.isDestroyed() ||
			!p.window.isVisible() ||
			!this.options.continuous()
		)
			return
		const correction = p.session.state.running && isControlCorrection(text)
		// A correction is put in the person's box, to be sent once the work has stopped.
		this.options.history?.add('said', text, correction)
		if (correction) p.session.stop()
		else if (!overCard && this.goOn(p, text)) return
		const dictation = correction
			? -1
			: p.dictation.offer(text, review || p.session.state.running || !!p.session.state.approval)
		p.window.webContents.send('control-bar:voice-transcript', { text, dictation })
	}

	private canShare(p: Panel) {
		return (
			process.platform === 'darwin' &&
			Number.parseInt(process.getSystemVersion?.() ?? '0', 10) >= 15 &&
			this.options.continuous() &&
			this.options.computerAllowed?.(p.projectId) === true
		)
	}
	/** A typed screen question never has a microphone token or a dispatch callback. */
	private async askScreen(p: Panel, sdp: unknown, request: unknown) {
		const display = p.display
		const context = display?.taskContext()
		if (
			!display?.selected ||
			!context ||
			!this.canShare(p) ||
			typeof request !== 'string' ||
			!request.trim() ||
			request.length > 4000 ||
			request.includes('\0') ||
			typeof sdp !== 'string' ||
			!sdp ||
			sdp.length > 65536
		)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.screenUnavailable)
		if (
			p.question ||
			p.voice.active ||
			p.shared ||
			p.reconnect ||
			p.plan ||
			p.session.state.running ||
			p.session.state.approval
		)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		this.clearPresentation(p)
		this.ink.clear()
		this.options.history?.add('typed', request.trim())
		const query: NonNullable<Panel['question']> = {
			current: () =>
				this.panel === p &&
				p.question === query &&
				p.visible &&
				!p.window.isDestroyed() &&
				p.window.isVisible() &&
				this.canShare(p) &&
				display === p.display &&
				display.taskContext() === context &&
				!p.session.state.running,
			finish: (answer, refused) => {
				if (p.question !== query) return
				clearTimeout(timer)
				const valid = answer && query.current() ? screenReply(answer) : undefined
				const reply = valid && !panelActionWarning(valid, { observing: true }) ? valid : undefined
				p.question = undefined
				query.events?.close()
				display.clear()
				if (p.window.isDestroyed()) return
				p.window.webContents.send('control-bar:screen-question-ended', refused ?? !!reply)
				if (reply) void p.session.showReply(async () => reply).catch(() => {})
				else this.showState(p, p.session.state)
			},
		}
		const timer = setTimeout(() => query.finish(), 25000)
		p.question = query
		this.showState(p, p.session.state)
		try {
			const id = await p.session.preparedId()
			if (!id || !query.current()) throw new Error()
			const answer = await this.options.operator.computerScreenVoice(id, sdp, request.trim())
			if (!answer || !query.current()) throw new Error()
			query.events = new ScreenVoiceEvents({
				id: answer.id,
				inspect: (detailRequest) => {
					if (query.current())
						p.window.webContents.send('control-bar:screen-inspect', detailRequest)
				},
				issue: this.options.screenIssue,
				failed: (_reason, resetsAt) =>
					query.finish(
						undefined,
						resetsAt === undefined ? undefined : planAllowanceMessage(resetsAt),
					),
				unrecognized: () => query.finish(),
				result: (result) =>
					query.finish(
						result.kind === 'reply'
							? result.text
							: result.kind === 'clarify'
								? result.question
								: undefined,
					),
			})
			return answer.sdp
		} catch (error) {
			// A refused sign-in or a used-up allowance is its own answer.
			const refused =
				error instanceof ExpectedHostAnswer &&
				(error.message === BAR_VOICE_MESSAGES.planAccount || isPlanAllowance(error.message))
					? error.message
					: undefined
			query.finish(undefined, refused)
			throw new ExpectedHostAnswer(refused ?? BAR_VOICE_MESSAGES.screenUnavailable)
		}
	}

	private async connectScreen(p: Panel, sdp: unknown) {
		const visible = () =>
			this.panel === p &&
			p.visible &&
			!p.window.isDestroyed() &&
			p.window.isVisible() &&
			this.canShare(p)
		if (!visible() || !p.display?.selected || typeof sdp !== 'string' || sdp.length > 65536)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.plan)
		if (
			p.voice.active ||
			p.plan ||
			p.shared ||
			p.question ||
			p.session.state.running ||
			p.session.state.approval
		)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		p.dictation.clear()
		this.clearPresentation(p)
		const direct = this.options.fullAccess?.() === true
		const display = p.display
		const context = display.taskContext()
		const taskSession = p.session
		// A session the person starts anew leaves what an earlier one warned of behind.
		if (!p.reconnect) p.warning = undefined
		const history = this.options.history
		if (!p.reconnect) {
			// A session they start anew goes on with nothing by itself. It has the memory of earlier
			// ones to read only where the person lets earlier sessions be sent.
			if (this.options.historyRecall?.() === true) this.memory.setAside()
			else this.memory = new TaskMemory()
			this.memoryFailures = 0
		}
		this.followCleared()
		if (!p.reconnect) history?.voice('shared')
		const recap =
			(p.reconnect && p.recap) ||
			new LiveRecap(
				undefined,
				(kind, text) => void history?.add(kind, text),
				() => history?.generation ?? 0,
				() => this.memory.newestTask,
			)
		p.recap = recap
		const resume = p.reconnect ? recap.brief() : undefined
		let effectVerified = false
		const clickResult = (result: ScreenClickResult) => {
			// A command answered here is over: a later cancellation of it stops nothing else.
			shared.noteAnswered(result.commandId, result.status)
			// A result tells of something that already happened: a changed display never holds it back.
			if (visible() && p.shared === shared && shared.signaled && result.sessionId === screenId) {
				// A native command's result lists the held keys, and a text command's carries its code or its
				// clock; only a click's receipt has none of these.
				const click =
					result.held === undefined && result.code === undefined && result.timestamp === undefined
				if (click && result.status === 'succeeded') this.wentOn(p, shared)
				if (click && result.status === 'succeeded' && effectVerified)
					this.voiceOperation(p, 'voiceClickVerified')
				if (click && result.status === 'skipped') this.voiceOperation(p, 'voiceClickSkipped')
				p.window.webContents.send('control-bar:screen-click-result', result)
			}
		}
		const focusAtPoint = direct ? this.options.focusDraftAtPoint : undefined
		const live = new LiveScreenSession({
			navigation: direct && process.platform === 'darwin',
			navigationStage: (stage) => this.voiceOperation(p, navigationOperations[stage]),
			outcome: (result) => {
				recap.taskEnded(result)
				effectVerified = result === 'reported'
				this.voiceOperation(p, outcomeOperations[result])
			},
			clickResult,
			effectObserved: () => shared.taskEffect(),
			textOut: () => shared.textOut(),
			missed: (askedAt) => shared.taskMissed(askedAt),
			turn: () => shared.takenTurn,
			begunAt: () => shared.begunAt,
			personAt: () => shared.personAt,
			dropped: (task) => {
				if (p.live !== live) return
				const words = [...task]
				const said = words.length > 200 ? `${words.slice(0, 200).join('')}…` : task
				p.warning = {
					id: randomUUID(),
					text: `Not done: “${said}”. Ask again if you still want it.`,
				}
				this.showState(p, p.session.state)
			},
			current: () =>
				visible() &&
				shared.automaticActions &&
				this.options.fullAccess?.() === true &&
				!p.drafting &&
				p.display === display &&
				display.selected &&
				p.session === taskSession,
			sameTarget: () => p.sharedTaskTarget?.current() === true,
			busy: () => taskSession.state.running,
			reviewing: () => !!taskSession.state.approval,
			run: async (task, point) => {
				// Handoff, preview and a verified effect are separate observations.
				this.voiceOperation(p, 'voiceTask')
				this.clearPresentation(p, 'live')
				this.ink.clear()
				// The stream proposed a location. Show where we are looking while the
				// host verifies the control. This is never a press or a receipt.
				if (point && !point.following && !(point.draft?.stamp && focusAtPoint) && point.current()) {
					const preview = display.pointerPoint(point)
					if (preview) {
						this.voiceOperation(p, 'voicePointerAim')
						p.pendingAim = point.current
						this.pointer.show({ kind: 'move', x: preview.x, y: preview.y })
					}
				}
				recap.taskStarted(task)
				try {
					await taskSession.send(task, point, shared.automaticActions ? 'live' : undefined)
				} catch (error) {
					recap.taskEnded('refused')
					if (p.live === live) this.voiceOperation(p, 'voiceDispatchError')
					if (this.panel === p && point && p.pendingAim === point.current)
						this.clearPresentation(p, this.heldPointer())
					throw error
				}
			},
			halt: () => {
				if (this.panel === p) this.clearPresentation(p, this.heldPointer())
				taskSession.stop()
			},
			// A queued step that can no longer run: the model is answered, and the bar says nothing.
			expired: () => {},
		})
		p.live = live
		let screenId: string | undefined
		let draftsEnabled = false
		const onTarget = (current: () => boolean) =>
			current() && visible() && p.sharedTaskTarget?.current() === true && !!display.shownDisplay()
		/** Where drawings go: the screen sent large. Words may also be taken off it after it is gone. */
		const drawnOn = () => display.shownDisplay() ?? screen.getDisplayMatching(p.window.getBounds())
		const mark = (item: ControlMark | 'clear', current: () => boolean) => {
			if (!onTarget(current)) return false
			if (item !== 'clear') {
				const placed = largeMark(display, item)
				return !!placed && this.ink.show(drawnOn(), [placed], () => onTarget(current))
			}
			this.ink.clear()
			this.board.clear()
			return true
		}
		const currentDraft = (point: LiveScreenPoint, signal: AbortSignal): boolean =>
			draftsEnabled &&
			!signal.aborted &&
			visible() &&
			!p.drafting &&
			p.shared === shared &&
			shared.signaled &&
			p.display === display &&
			p.sharedTaskTarget?.current() === true &&
			point.screenId === screenId &&
			!live.working &&
			!taskSession.state.running &&
			!taskSession.state.approval
		const canFocus = (point: LiveScreenPoint, signal: AbortSignal): boolean =>
			direct &&
			shared.automaticActions &&
			currentDraft(point, signal) &&
			selectionCurrent(point) &&
			this.options.fullAccess?.() === true
		const allowTerminalFocus = (point: LiveScreenPoint, signal: AbortSignal) => {
			const current = () => canFocus(point, signal)
			if (!current()) return
			const preview = display.pointerPoint(point)
			if (preview) this.pointer.show({ kind: 'move', ...preview })
			return current
		}
		// Where the drawn pointer holds its button down, while it does.
		let buttonAt: { readonly x: number; readonly y: number } | undefined
		/** Counts each time something was let go or stopped: an answer to what went out before that says
		 * nothing about what is down now. */
		let letGos = 0
		/** Numbers each input, and the newest of them that pressed the drawn pointer: what goes wrong for an
		 * older one leaves it alone. */
		let inputs = 0
		let pressedBy = 0
		/** The conversation what is held went to. */
		let holdTarget: Panel['sharedTaskTarget']
		const shared: ScreenVoice = new ScreenVoice({
			direct,
			clickResult,
			acted: (plannedAt) => {
				this.wentOn(p, shared)
				if (visible() && p.shared === shared && shared.signaled)
					p.window.webContents.send('control-bar:screen-voice-acted', plannedAt)
			},
			taken: (eventId) => {
				if (p.shared === shared) recap.taken(eventId)
			},
			workFinished: () => {
				if (p.shared !== shared) return
				recap.completed()
				this.forgetWorkTitle(p)
			},
			warned: (text) => {
				if (p.shared !== shared) return
				p.warning = { id: randomUUID(), text }
				// Also where nothing else changes, as after the draft it is about was taken away.
				this.showState(p, p.session.state)
			},
			inputNotice: (notice: ScreenInputNotice) => {
				if (
					visible() &&
					p.shared === shared &&
					shared.signaled &&
					p.sharedTaskTarget?.current() &&
					notice.sessionId === screenId
				)
					p.window.webContents.send('control-bar:screen-input-notice', notice)
			},
			...(direct
				? {
						liveInput: async (input: LiveInputRequest, signal?: AbortSignal) => {
							const target = p.sharedTaskTarget
							const liveScreen = screenId
							const open = () =>
								!!liveScreen &&
								screenId === liveScreen &&
								!!target?.current() &&
								visible() &&
								shared.signaled &&
								shared.automaticActions &&
								this.options.fullAccess?.() === true &&
								!p.drafting &&
								!!display.selected &&
								(input.kind !== 'text' ||
									input.window === undefined ||
									liveTextWindow(input.window))
							// Letting go asks nothing of the screen or the grant.
							if (input.kind === 'release') {
								// To where the hold went, also once another conversation is the target.
								const held = holdTarget ?? target
								if (!liveScreen || !held)
									throw new LiveInputNotSent('The shared screen changed.', 'screen')
								// A late one of a replaced session says nothing of what is drawn now.
								if (p.shared === shared) {
									letGos++
									buttonAt = undefined
									this.pointer.pressed = false
								}
								const released = this.options.operator.computerLiveInput(
									held.sessionId,
									liveScreen,
									input,
								)
								// A drop that did not happen is something a successor has to know of.
								if (input.drop) {
									const dropped = recap.dropping()
									void released.then(
										(reply) => dropped(reply.status === 'sent' && !reply.lost),
										() => dropped(false),
									)
								}
								return released
							}
							// Before the engine is asked for anything: nothing went out.
							const unsent = () =>
								p.drafting
									? new LiveInputNotSent('The person is typing.', 'typing')
									: new LiveInputNotSent('The shared screen changed.', 'screen')
							if (!liveScreen || !target || !open()) throw unsent()
							// Only asked what is there, for a question: no pointer moves and nothing is noted.
							if (input.kind === 'describe')
								return this.options.operator.computerLiveInput(target.sessionId, liveScreen, input)
							if (input.kind === 'hold') holdTarget = target
							// The virtual pointer shows where a click or scroll goes, or where a drag starts, as
							// The session's pointer stays in view while it works. The person's own pointer stays put.
							const from =
								input.kind === 'click' ||
								input.kind === 'scroll' ||
								(input.kind === 'hold' && 'x' in input)
									? input
									: input.kind === 'drag'
										? input.path[0]
										: undefined
							// A held button's move: the pointer goes along with it, from where it holds the button.
							const leg = input.kind === 'move' && input.lease !== undefined ? input : undefined
							const to = leg && display.pointerPoint({ x: leg.x, y: leg.y })
							const at = from && display.pointerPoint({ x: from.x, y: from.y })
							const last = input.kind === 'drag' ? input.path.at(-1) : undefined
							const end = last && display.pointerPoint({ x: last.x, y: last.y })
							const op = ++inputs
							let arriving: Promise<void> | undefined
							if (at) {
								this.pointer.stays = true
								arriving = this.pointer.show({ kind: 'move', x: at.x, y: at.y })
							}
							// The input goes out once the pointer is there. A stop or a change meanwhile
							// sends nothing.
							if (arriving) {
								await untilAborted(arriving, signal)
								if (signal?.aborted || !open()) throw unsent()
							}
							// While a drag runs, the session's pointer passes its points as the helper's pace
							// reaches them. The helper's checks before the
							// button goes down come first, so it leads by those.
							const steps: ReturnType<typeof setTimeout>[] = []
							let moved = false
							const shown =
								input.kind === 'drag'
									? input.path.map((point) => display.pointerPoint({ x: point.x, y: point.y }))
									: []
							const along = shown.filter((point) => point !== undefined)
							if (input.kind === 'drag' && at && along.length === shown.length) {
								const arrivals = dragArrivals(along, input.durations)
								along.slice(1).forEach((point, i) => {
									// The pointer sets off for each point when the drag does, and takes as long.
									const sets = i ? (arrivals[i - 1] ?? 0) : 0
									steps.push(
										setTimeout(() => {
											moved = true
											pressedBy = op
											this.pointer.pressed = true
											this.pointer.show(
												{ kind: 'drag', x: point.x, y: point.y },
												false,
												(arrivals[i] ?? 0) - sets,
											)
										}, sets),
									)
								})
							}
							// An input the session stops is stopped in the engine too: one still waiting for the
							// person's own input does not go out, and a running drag has its button lifted where
							// it is. The input still answers its own request.
							const stop = () => {
								for (const step of steps) clearTimeout(step)
								// The pointer is the session's that shows now: a replaced one touches nothing of it.
								if (p.shared === shared && pressedBy <= op) {
									letGos++
									buttonAt = undefined
									this.pointer.pressed = false
								}
								void this.options.operator
									.computerLiveStop(target.sessionId, liveScreen, input.expiresAt)
									.catch(() => {})
							}
							if (signal?.aborted) stop()
							else signal?.addEventListener('abort', stop, { once: true })
							let reply: LiveInputReply
							const went = recap.sending(input)
							if (input.kind === 'click' && at) {
								pressedBy = op
								this.pointer.pressed = true
							}
							const held = buttonAt
							const before = letGos
							if (leg && to && held) {
								moved = true
								pressedBy = op
								this.pointer.pressed = true
								this.pointer.show(
									{ kind: 'drag', x: to.x, y: to.y },
									false,
									dragArrivals([held, to], [leg.ms ?? 0])[0],
								)
							}
							try {
								reply = await this.options.operator.computerLiveInput(
									target.sessionId,
									liveScreen,
									input,
								)
								went(
									reply.status,
									reply.status === 'uncertain' && reply.cause === 'visual_stopped'
										? reply.typed
										: undefined,
								)
							} catch (error) {
								if (p.shared === shared && pressedBy <= op) {
									buttonAt = undefined
									this.pointer.pressed = false
								}
								went(error instanceof LiveInputNotSent ? 'refused' : 'uncertain')
								throw error
							} finally {
								signal?.removeEventListener('abort', stop)
								for (const step of steps) clearTimeout(step)
							}
							// Let go, stopped or replaced while it was out: it draws nothing.
							if (letGos !== before || signal?.aborted || p.shared !== shared) {
								if (p.shared === shared) this.pointer.pressed = buttonAt !== undefined
								return reply
							}
							if (reply.status === 'sent') {
								// A drag that went out ends where its button came up.
								if (input.kind === 'drag') {
									if (end) this.pointer.show({ kind: 'drag', x: end.x, y: end.y }, true)
								} else if (input.kind === 'hold' && at) {
									pressedBy = op
									buttonAt = at
									this.pointer.show({ kind: 'drag', x: at.x, y: at.y }, true)
								} else if (leg && to) {
									pressedBy = op
									buttonAt = to
									this.pointer.show({ kind: 'drag', x: to.x, y: to.y }, true)
								} else if (at)
									this.pointer.show(
										{ kind: input.kind === 'scroll' ? 'scroll' : 'click', x: at.x, y: at.y },
										true,
									)
							} else {
								const back = at ?? held
								// Nothing of a refused drag happened: back to where it would have started.
								if (reply.status === 'refused' && moved && back)
									this.pointer.show({ kind: 'move', x: back.x, y: back.y })
								// A held button that did not move as told comes up.
								if (leg) buttonAt = undefined
							}
							this.pointer.pressed = buttonAt !== undefined
							return reply
						},
						buttonUp: () => {
							if (p.shared !== shared) return
							letGos++
							buttonAt = undefined
							this.pointer.pressed = false
						},
						idle: () => live.whenIdle(),
					}
				: {}),
			focusDraft: focusAtPoint
				? async (app, point, signal) => {
						let open = true
						let attempted = false
						let pressReported = false
						let painted: { x: number; y: number } | undefined
						const current = () => open && canFocus(point, signal)
						if (!current()) throw new Error('Draft unavailable.')
						// The helper accepts backing pixels but paints and returns global
						// screen points. Never preview a different display or field.
						const expected = display.pointerPoint(point)
						const matches = (position: { x: number; y: number }) =>
							!!expected &&
							this.onTaskDisplay(p, position) &&
							Math.hypot(expected.x - position.x, expected.y - position.y) <= 1
						if (!expected || !matches(expected)) throw new Error('Draft outside display.')
						try {
							const result = await focusAtPoint(
								{
									app,
									x: point.x,
									y: point.y,
									expiresAt: point.expiresAt,
									current,
									preview: async ({ x, y }) => {
										if (attempted || !current() || !matches({ x, y })) return false
										attempted = true
										if (!(await this.pointer.preview({ kind: 'move', x, y }))) return false
										if (!current() || !matches({ x, y })) return false
										painted = { x, y }
										return true
									},
								},
								signal,
							)
							pressReported = result?.pressed === true
							const { x, y, pressed, boundary, atEnd, stamp, review, hwnd, pid } = result
							if (
								!current() ||
								!matches(result) ||
								pressed !== attempted ||
								pressed !== !!painted ||
								(painted && (x !== painted.x || y !== painted.y))
							)
								throw new Error('Draft focus changed.')
							if (pressed) this.pointer.show({ kind: 'click', x, y }, true)
							this.voiceOperation(p, pressed ? 'voiceDraftPressed' : 'voiceDraftAlreadyFocused')
							return { boundary, atEnd, stamp, pressed, hwnd, pid, ...(review ? { review } : {}) }
						} catch (error) {
							// Once the press was shown it may have gone out, whatever an older helper or a check
							// here says after it. Nothing may press the point again or answer that nothing ran.
							if (attempted || pressReported) throw pressUnconfirmed(error)
							throw error
						} finally {
							open = false
						}
					}
				: undefined,
			boundary: async (app, point, signal) => {
				if (!this.options.readDraftBoundary || !currentDraft(point, signal) || !point.current())
					throw new Error('Input is no longer available.')
				const focusIfNeeded =
					app.toLowerCase() === 'terminal' ? allowTerminalFocus(point, signal) : undefined
				return this.options.readDraftBoundary(
					{ app, x: point.x, y: point.y, ...(focusIfNeeded ? { focusIfNeeded } : {}) },
					signal,
				)
			},
			prepareClear: async (app, point, signal) => {
				if (!this.options.prepareClear || !currentDraft(point, signal) || !point.current())
					throw new Error()
				const permit = await this.options.prepareClear({ app, x: point.x, y: point.y }, signal)
				const current = () => currentDraft(point, signal) && this.onTaskDisplay(p, permit)
				if (!current() || !point.current()) {
					await permit.close()
					throw new Error()
				}
				this.pointer.show({ kind: 'move', x: permit.x, y: permit.y })
				return {
					characters: permit.characters,
					close: () => permit.close(),
					clear: async (abort) => {
						if (abort.aborted || !current()) throw new Error()
						return permit.clear(abort)
					},
				}
			},
			prepareDraft: async (text, point, signal, stamp, literal, app) => {
				const current = () => currentDraft(point, signal)
				if (!this.options.prepareDraft || !current() || !point.current()) throw new Error()
				// Only a live Full Access request may raise a visible editor. Never
				// move a stamped insertion to a new focus or write past the grant.
				const focusedLive = !!stamp && !!focusAtPoint && shared.automaticActions
				if (focusedLive && !canFocus(point, signal)) throw new Error()
				const focusIfNeeded = stamp ? undefined : allowTerminalFocus(point, signal)
				const permit = await this.options.prepareDraft(
					{
						x: point.x,
						y: point.y,
						text,
						...(stamp ? { stamp } : {}),
						...(literal ? { literal } : {}),
						...(app ? { app } : {}),
						...(focusIfNeeded ? { focusIfNeeded } : {}),
					},
					signal,
				)
				if (
					!current() ||
					!point.current() ||
					!this.onTaskDisplay(p, permit) ||
					(focusedLive && !canFocus(point, signal)) ||
					(focusIfNeeded && !focusIfNeeded())
				) {
					await permit.close()
					throw new Error()
				}
				if (!focusedLive) this.pointer.show({ kind: 'move', x: permit.x, y: permit.y })
				return {
					close: () => permit.close(),
					insert: async (abort) => {
						if (!current() || abort.aborted || !this.onTaskDisplay(p, permit)) throw new Error()
						if ((focusedLive || focusIfNeeded) && !this.options.fullAccess?.()) throw new Error()
						return permit.insert(abort)
					},
				}
			},
			rejected: (eventId) => {
				if (p.shared !== shared) return
				recap.answeredQuestion(eventId)
				if (!p.window.isDestroyed())
					p.window.webContents.send('control-bar:screen-voice-answer', {
						eventId,
						answered: false,
					})
			},
			answered: (eventId, answered) => {
				if (p.shared === shared) recap.answeredQuestion(eventId)
				if (p.shared === shared && !p.window.isDestroyed())
					p.window.webContents.send('control-bar:screen-voice-answer', { eventId, answered })
			},
			inspect: (detailRequest) => {
				if (visible() && p.shared === shared && p.sharedTaskTarget?.current())
					return p.window.webContents.send('control-bar:screen-inspect', detailRequest)
				// Every command gets an answer, also one that cannot be looked at any more.
				clickResult({
					sessionId: detailRequest.sessionId,
					commandId: detailRequest.commandId,
					status: 'skipped',
					code: 'stale_context',
				})
			},
			issue: this.options.screenIssue,
			turnIssue: (cause) => {
				this.voiceOperation(p, cause)
				if (HELPER_PERMISSION_ISSUES.has(cause) && this.panel === p) this.needHelper(p)
			},
			// Which way a draft went is always recorded: it is what explains a draft that did nothing.
			draftRoute: (word) => {
				this.voiceOperation(p, word)
				try {
					this.options.screenIssue?.(word)
				} catch {
					// A diagnostic cannot change what the draft does.
				}
			},
			draftStage: (stage) => this.voiceOperation(p, stage),
			speechBoundary: (stage) => this.voiceOperation(p, stage),
			blockedAction: (kind) => this.voiceOperation(p, kind),
			allowLiveNavigation: direct && process.platform === 'darwin',
			liveLaunch: () => this.voiceOperation(p, 'voiceLaunchAfterDrop'),
			liveSelection: () => this.voiceOperation(p, 'voiceSelectionAfterDrop'),
			available: (): boolean =>
				visible() && p.shared === shared && !p.session.state.running && !p.session.state.approval,
			targetIssue: () => (p.sharedTaskTarget?.current() ? undefined : changedScreenTarget),
			refresh: () => this.showState(p, p.session.state),
			completed: (text) => {
				p.session.answers.add(text)
				this.voiceOperation(p, 'voiceAnswer')
			},
			hover: (at) => {
				if (!direct || !visible() || p.shared !== shared || this.options.fullAccess?.() !== true)
					return
				if (!p.sharedTaskTarget?.current()) return
				const control = display.controlPoint(at)
				const shown = control && display.pointerPoint(control)
				if (!shown) return
				this.pointer.stays = true
				this.pointer.show({ kind: 'move', x: shown.x, y: shown.y })
				this.board.point()
			},
			turnPointer: (degrees) => {
				if (!direct || !visible() || p.shared !== shared || this.options.fullAccess?.() !== true)
					return
				this.pointer.turn(degrees)
			},
			locate: (at, expiresAt) => {
				const peer = screenId
				const point = display.controlPoint(at)
				if (!peer || !point) return
				const deadline = performance.now() + (expiresAt - Date.now())
				return {
					...point,
					expiresAt,
					screenId: peer,
					current: () => {
						if (
							!visible() ||
							p.shared !== shared ||
							!shared.signaled ||
							!p.sharedTaskTarget?.current() ||
							performance.now() >= deadline
						)
							return false
						const current = display.controlPoint(at)
						return current?.x === point.x && current.y === point.y
					},
				}
			},
			dispatch: (task, point) => {
				if (!direct || !this.options.fullAccess?.() || p.drafting || !p.display?.selected)
					return false
				const accepted = live.submit(task, false, point, shared.answeringCommand)
				if (accepted) this.wentOn(p, shared)
				return accepted
			},
			working: () => live.working,
			typing: () => !!p.drafting,
			steer: (task, replace, point) => {
				const accepted = live.submit(task, replace, point, shared.answeringCommand)
				if (accepted) {
					this.voiceOperation(p, 'voiceTaskQueued')
					this.wentOn(p, shared)
				}
				return accepted
			},
			interrupt: (byPerson, takenBack) => {
				// Only the person's stop gives the work up. What the service interrupts is still wanted, and a
				// successor is told that it was not finished.
				// What the service takes back ends a task that runs only where it took back its start.
				if (!byPerson && takenBack && !live.takeBack(takenBack)) {
					this.clearPresentation(p, this.heldPointer())
					this.ink.clear()
					return
				}
				if (byPerson) this.personStopped(p)
				else recap.interrupted()
				live.interrupt(false, byPerson === true)
				// As the Stop button: also a task the bar runs that the live session did not start.
				if (byPerson) taskSession.stop()
				this.clearPresentation(p, this.heldPointer())
				this.ink.clear()
			},
			point: (x, y, current) => mark({ kind: 'circle', x, y, radius: 24, color: 'cyan' }, current),
			mark,
			draw: async (drawing, picture, current, takes) => {
				if (!onTarget(current)) return false
				const shownOn = drawnOn()
				const still = () => onTarget(current)
				return takes
					? this.board.draw(shownOn, drawing, picture, still, takes)
					: this.board.draw(shownOn, drawing, picture, still)
			},
			preview: (key, label, current) => {
				if (!label) return this.board.remove(key)
				const still = () => p.shared === shared && onTarget(current ?? (() => true))
				if (!still()) return
				const shownOn = drawnOn()
				void this.board.draw(shownOn, label.drawing, label.picture, still, key)
			},
			clearDrawings: () => {
				if (p.shared !== shared) return
				this.ink.clear()
				this.board.clear({ animate: true })
			},
			ink: async (ops, current) => {
				// Taking words back off the screen is right wherever the bar now is.
				const still = ops.every((op) => op.kind === 'drop') ? current : () => onTarget(current)
				if (!still()) return false
				const shownOn = drawnOn()
				return this.board.ink(shownOn, ops, still)
			},
			stopInk: () => {
				if (p.shared === shared) this.board.stopInk()
			},
			showScreen: (number) =>
				p.shared === shared && visible() ? this.showScreen(p, number) : Promise.resolve(false),
			panelPress: (at, plain) => {
				if (!visible() || p.shared !== shared) return
				const control = display.controlPoint(at)
				const shown = control && display.pointerPoint(control)
				return shown && this.board.press(drawnOn().id, shown, plain)
			},
			failed: (reason, resetsAt) => {
				if (p.shared !== shared) return
				// Each kind by its own word, and always recorded: what ended the session is the first thing
				// a log of it has to say.
				const ended =
					reason === 'ended'
						? 'voiceHealth.endSessionEnded'
						: (`voiceHealth.endHostFailure.${reason}` as const)
				this.voiceOperation(p, ended)
				try {
					this.options.screenIssue?.(ended)
				} catch {
					// A diagnostic cannot keep the session from ending.
				}
				// A dropped, expired or server-closed session is replaced by the renderer. So is an
				// attempt at that whose own connection failed, unless the service refused it.
				// One that ended for its history is replaced also before it had listened: the next one
				// starts another history, or none.
				const lost = shared.history
				if (lost === 'unsupported') {
					this.memoryUnsupported = true
					this.screenMark('screenMemoryRefused')
				} else if (lost) {
					this.memory.fresh()
					this.memoryFailures++
					this.screenMark('screenMemoryNotRestored')
				}
				const again =
					!!lost ||
					(shared.outcome === 'again'
						? p.sharedReady === shared || !!p.reconnect
						: shared.outcome !== 'never' &&
							!!p.reconnect &&
							(reason === 'transport' || reason === 'handshake'))
				if (again && !p.window.isDestroyed()) {
					this.suspendVoice(p)
					if (lost) p.window.webContents.send('control-bar:screen-voice-lost', true)
					else p.window.webContents.send('control-bar:screen-voice-lost')
					return
				}
				this.cancelVoice(p)
				if (!p.window.isDestroyed())
					p.window.webContents.send(
						'control-bar:voice-failed',
						// A session that met a used-up allowance says when it comes back, where told.
						resetsAt === undefined ? screenFailure[reason] : planAllowanceMessage(resetsAt),
					)
			},
		})
		p.shared = shared
		p.voiceDiagnostics = undefined
		try {
			const id = await p.session.preparedId()
			if (!id || !visible() || p.shared !== shared) throw new Error()
			const earlier = this.options.historyRecall?.() === true ? history?.recall() : undefined
			// Offered with every session, save where the service would not take it, or twice in a row
			// could not go on with it: voice still works then.
			const spare = new TaskMemory()
			const memory =
				this.memoryUnsupported || this.memoryFailures >= MOST_MEMORY_FAILURES
					? undefined
					: {
							...(this.memoryOwner ? { owner: this.memoryOwner } : {}),
							offer: this.memory.offer(),
							fresh: spare.offer(),
						}
			const answer = await this.options.operator.computerScreenVoice(
				id,
				sdp,
				undefined,
				resume,
				earlier?.length ? earlier : undefined,
				memory,
			)
			const held = answer ? { sessionId: id, screenId: answer.id } : undefined
			if (!answer || !visible() || p.shared !== shared || p.session.state.running) {
				// The engine already holds the screen of an answer that came too late.
				if (held) this.endLiveScreen(p, held)
				throw new Error()
			}
			p.liveScreen = held
			this.followScreens(p)
			history?.account(answer.account)
			p.sharedTaskTarget = {
				sessionId: id,
				current: () =>
					p.shared === shared &&
					p.session === taskSession &&
					(taskSession.id === undefined || taskSession.id === id) &&
					p.display === display &&
					context !== undefined &&
					display.taskContext() === context,
			}
			screenId = answer.id
			draftsEnabled = answer.terminalDraft === true
			// What the lost session was asked belongs to the sign-in it ran under.
			const switched = !!answer.owner && !!this.memoryOwner && answer.owner !== this.memoryOwner
			if (switched) recap.forget()
			const offered = memory && this.takeOffered(answer, memory, spare)
			p.remembering = offered ? shared : undefined
			p.goingOn = resume?.unfinished && !switched ? shared : undefined
			if (answer.context?.bytes !== undefined)
				this.screenMark('screenContextBytes', { bytes: answer.context.bytes })
			if (answer.context?.trimmed) this.screenMark('screenContextTrimmed')
			if (answer.context?.over) this.screenMark('screenContextOver')
			shared.attach(answer.id, offered && this.memoryOf(p, shared, answer.id, offered))
			// A session starts before it has a picture: keys and text wait for one.
			shared.awaitPicture()
			this.watchEscapes(p, shared, answer.id)
			if (this.options.voiceHealth)
				void shared.connected.then((verified) => {
					if (verified && p.shared === shared && shared.signaled)
						this.voiceOperation(p, 'voiceSessionVerified')
				})
			return answer.sdp
		} catch (error) {
			const refused =
				error instanceof ExpectedHostAnswer &&
				(error.message === BAR_VOICE_MESSAGES.planAccount || isPlanAllowance(error.message))
			if (p.shared === shared) {
				// An attempt to reconnect may be followed by another; a refusal ends voice.
				if (p.reconnect && !refused) this.suspendVoice(p)
				else this.cancelVoice(p)
			}
			throw new ExpectedHostAnswer(refused ? error.message : BAR_VOICE_MESSAGES.plan)
		}
	}
	/** Remote voice is explicitly chosen for this bar. It does not read the local speech model. */
	private async connectPlan(p: Panel, sdp: unknown, confirmed: unknown, language: string) {
		// A successor comes while the person works elsewhere: it needs no focus of the bar.
		const lost = p.reconnect?.plan
		if (!lost && !p.window.isFocused()) throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.focus)
		if (p.voice.active || p.plan || p.shared || (p.reconnect && !lost))
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.busy)
		if (
			confirmed !== true ||
			typeof sdp !== 'string' ||
			!this.options.continuous() ||
			!p.visible ||
			!p.window.isVisible()
		)
			throw new ExpectedHostAnswer(BAR_VOICE_MESSAGES.plan)
		if (!lost) this.cancelVoice(p)
		const history = this.options.history
		if (!lost) history?.voice('plan')
		p.session.prepare()
		const said = lost?.said ?? []
		const note = (who: string, text: string) => {
			const line = `${who}: ${text.replace(/\s+/gu, ' ').slice(0, 300)}`
			said.push(line)
			if (said.length > 6) said.shift()
		}
		const input = new PlanVoiceInput(
			(final = false) => {
				if (!p.window.isDestroyed())
					p.window.webContents.send('control-bar:plan-progress', final === true)
			},
			(text, review) => {
				note('Person', text)
				this.transcript(p, text, review)
			},
			language,
			() => this.spokenStop(p),
		)
		input.noteTask(p.session.state.running || !!p.session.state.approval)
		const replies = new PlanVoiceReplies(
			() => this.showState(p, p.session.state),
			(text) => p.session.answers.add(text),
		)
		const server = new PlanVoiceServer({
			held: () => {
				if (p.plan?.server === server) input.held()
			},
			failed: (message, dropped) => {
				if (p.plan?.server !== server) return
				// A connection that dropped is replaced by the renderer.
				if (dropped && p.plan.connected && !p.window.isDestroyed()) {
					this.suspendPlan(p)
					p.window.webContents.send('control-bar:screen-voice-lost')
					return
				}
				this.cancelVoice(p)
				if (!p.window.isDestroyed()) p.window.webContents.send('control-bar:voice-failed', message)
			},
			event: (method, params) => {
				if (
					this.panel === p &&
					p.plan?.server === server &&
					p.plan.connected &&
					p.visible &&
					!p.window.isDestroyed()
				) {
					const status = input.receive(method, params)
					if (status === 'handled')
						p.window.webContents.send('control-bar:plan-progress', 'handled')
					else if (status === 'delta' || status === 'offer') replies.observeUser(status === 'offer')
				}
			},
			reply: (text) => {
				if (this.panel !== p || p.plan?.server !== server || !p.plan.connected || !p.visible) return
				note('Assistant', text)
				replies.reply(text)
			},
			recall: (account) => {
				history?.account(account)
				if (this.options.historyRecall?.() !== true) return
				return history?.recall().find((item) => item.account === account)?.text
			},
		})
		p.plan = { input, server, replies, connected: false, said, account: lost?.account }
		try {
			// A successor runs under the sign-in of the voice it goes on from, or not at all.
			const answer = lost
				? await server.start(sdp, language, said, lost.account ?? '')
				: await server.start(sdp, language, said)
			if (
				this.panel !== p ||
				p.plan?.server !== server ||
				!p.visible ||
				p.window.isDestroyed() ||
				!p.window.isVisible() ||
				!this.options.continuous()
			)
				throw new Error()
			p.plan.connected = true
			p.plan.account = server.identity
			p.reconnect = undefined
			p.session.prepare()
			return answer
		} catch (error) {
			const known =
				error instanceof Error && barVoiceMessage(error.message) === error.message
					? error.message
					: undefined
			if (p.plan?.server === server) {
				// An attempt to reconnect may be followed by another; a refusal ends voice.
				const refused =
					known === BAR_VOICE_MESSAGES.planAccount ||
					known === BAR_VOICE_MESSAGES.planSwitched ||
					known === BAR_VOICE_MESSAGES.planUnidentified ||
					known === BAR_VOICE_MESSAGES.planCodex ||
					(known !== undefined && isPlanAllowance(known))
				if (p.reconnect && !refused) this.suspendPlan(p)
				else this.cancelVoice(p)
			}
			throw new ExpectedHostAnswer(known || BAR_VOICE_MESSAGES.plan)
		}
	}

	private authorized(event: IpcMainEvent | IpcMainInvokeEvent): Panel | undefined {
		const p = this.panel
		if (
			!p ||
			p.window.isDestroyed() ||
			event.sender !== p.window.webContents ||
			event.senderFrame !== event.sender.mainFrame ||
			event.senderFrame?.url !== this.url
		)
			return
		return p
	}

	private snapshot(p: Panel, session: ControlBarState): ControlBarState {
		const state: ControlBarState = p.question
			? { running: true, step: 'Reading the screen…' }
			: (p.shared?.view ?? p.plan?.replies.view ?? session)
		const docked = p.position.docked
		const status = state.running ? p.status : undefined
		return {
			...state,
			...(p.shared?.checking ? { checking: true as const } : {}),
			...(p.shared?.blocked ? { blocked: p.shared.blocked } : {}),
			...(state === session &&
			!state.approval &&
			!state.error &&
			p.shared?.voiceNote &&
			p.sharedTaskTarget?.current()
				? { voiceNote: p.shared.voiceNote }
				: {}),
			// Beside a card or an error too: it is about something that may already have happened.
			...(p.warning ? { voiceWarning: p.warning } : {}),
			...(state === session && p.reply && p.reply.result === session.result
				? { result: undefined }
				: {}),
			continuous: this.options.continuous(),
			...(this.options.voiceSounds?.() === false ? { voiceSounds: false as const } : {}),
			...(this.options.voiceSource?.() ? { voiceSource: this.options.voiceSource() } : {}),
			...(this.options.voiceShares?.() ? { voiceShares: true as const } : {}),
			shareScreenAvailable: this.canShare(p),
			...this.screensState(p),
			fullAccess: this.options.fullAccess?.() === true,
			docked,
			...(p.position.notch ? { notch: p.position.notch } : {}),
			// A live session also acts on its own, with no task that would count as running.
			...(p.title && (state.running || p.shared) ? { title: p.title } : {}),
			...(this.drafts.has(p.projectId) ? { draft: this.drafts.get(p.projectId) } : {}),
			...(this.options.history?.unused?.() ? { firstTry: true as const } : {}),
			...(p.helperNeeded ? { helperNeeded: p.helperNeeded } : {}),
			...(this.options.stopKeys?.() ? { stopKeys: this.options.stopKeys() } : {}),
			// Not before the page can be shown and focused: voice starts only from such a bar.
			...(p.ready && this.askingVoice() ? { voiceAsked: this.voiceAsk?.id } : {}),
			...(this.options.microphone?.() ? { microphone: this.options.microphone() } : {}),
			...(p.shared && p.escapeWatched ? { escapeWatched: true as const } : {}),
			...(status
				? {
						step: activityTitle(status),
						app: status.app === 'your computer' ? undefined : status.app,
					}
				: {}),
		}
	}

	/** The key that starts talking was pressed and the bar's page has not acted on it yet. */
	private askingVoice() {
		return !!this.voiceAsk && !this.voiceAsk.taken && Date.now() < this.voiceAsk.until
	}

	private clearPresentation(p: Panel, next?: 'live') {
		p.drawing = undefined
		p.pendingAim = undefined
		if (next && (p.live?.working || this.pointer.stays) && p.sharedTaskTarget?.current())
			this.pointer.clear(next)
		else this.pointer.clear()
		p.anchor = undefined
		this.dismissReply(p)
	}

	/** A pointer that stays while the live session controls the screen is not taken away when only
	 * one of its steps ends. */
	private heldPointer(): 'live' | undefined {
		return this.pointer.stays ? 'live' : undefined
	}

	private dismissReply(p: Panel) {
		const reply = p.reply
		if (!reply?.dismiss) return
		// A late load failure from the retired window cannot restore this answer.
		p.reply = { result: reply.result }
		reply.dismiss()
	}

	/** A short answer follows a recent delivered action. General replies stay with the bar. */
	private placeReply(p: Panel, result?: string) {
		const anchor = p.anchor
		p.anchor = undefined
		const text = screenReply(result)
		if (
			!anchor ||
			Date.now() - anchor.at > 12000 ||
			!result ||
			!text ||
			!p.visible ||
			p.window.isDestroyed()
		)
			return
		this.dismissReply(p)
		const reply: NonNullable<Panel['reply']> = { result }
		p.reply = reply
		// When it could not load, or its time ran out, the answer is shown in the bar again. One that
		// was taken back on purpose has already been replaced here.
		const inline = () => {
			if (this.panel !== p || p.reply !== reply) return
			p.reply = undefined
			this.showState(p, p.session.state)
		}
		try {
			reply.dismiss = showActionReply(text, anchor.point, p.window.getBounds(), inline, inline)
			if (!reply.dismiss) p.reply = undefined
		} catch {
			// A display or window may have gone away. Leave the answer attached to the bar.
			p.reply = undefined
		}
	}

	/** The ring goes up with a question about a send, a delete or a payment and goes with it. Like every
	 * drawing it takes no clicks and is left out of the pictures. */
	private ringAsked(p: Panel) {
		// A bar that is no longer the one on screen takes nothing off the one that is.
		if (this.panel && this.panel !== p) return
		const places = p.shared?.asking
		if (places === this.ringed) return
		this.ringed = places
		this.askingInk.clear()
		const display = p.display
		const shown = places && display?.shownDisplay()
		if (!display || !places || !shown) return
		const marks = places.flatMap((place): ControlMark[] => {
			const mark: ControlMark = {
				kind: 'circle',
				x: place.x,
				y: place.y,
				radius: 24,
				color: 'cyan',
			}
			if ('screenId' in place) {
				// A field already placed for the helper, in its pixels.
				const at = display.pointerPoint(place)
				const { x, y, width, height } = shown.bounds
				return at
					? [{ ...mark, x: ((at.x - x) * 1000) / width, y: ((at.y - y) * 1000) / height }]
					: []
			}
			// A place with its pixels is already one on the screen sent large, as the click reads it.
			const placed = place.pixel ? mark : largeMark(display, mark)
			return placed ? [placed] : []
		})
		void this.askingInk.show(shown, marks, () => this.ringed === places)
	}

	private showState(p: Panel, state: ControlBarState) {
		this.ringAsked(p)
		// A card hides a voice reply without dropping it: it shows once the card is answered.
		if (p.shared && (state.error || !p.sharedTaskTarget?.current())) p.shared.voiceNote = undefined
		if (p.reply && p.session.state.result !== p.reply.result) {
			this.dismissReply(p)
			p.reply = undefined
		}
		if (p.shared?.view || p.plan?.replies.view || p.question) {
			this.dismissReply(p)
			// The session keeps its last result for recall. An inline result has
			// no floating window to dismiss, but must not reappear on mute/NACK.
			const result = p.session.state.result
			if (result && !p.reply && !p.session.state.running) p.reply = { result }
		}
		p.voice.noteTask(state.running || !!state.approval, !!state.approval)
		p.plan?.input.noteTask(state.running || !!state.approval || !!p.plan.replies.view?.running)
		if (state.running || state.approval) p.dictation.clear()
		if (this.panel !== p || !p.ready || p.window.isDestroyed()) return
		if (!state.running) p.status = undefined
		const busy = !!(state.running || state.approval || p.shared?.view?.running)
		// Work that is over takes its name with it. A name given just before the next work stays.
		if (p.wasBusy && !busy) p.title = undefined
		p.wasBusy = busy
		p.window.webContents.send('control-bar:state', this.snapshot(p, state))
		this.noteRun()
	}

	/** The live model's name for its work. It shows after a moment, so that work that is
	 * over at once names nothing. */
	private nameWork(p: Panel, value: unknown) {
		const text =
			typeof value === 'string'
				? value
						.slice(0, TITLE_MAX_CHARS * 4)
						.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
						.replace(/\s+/gu, ' ')
						.trim()
				: ''
		const title = [...text].slice(0, TITLE_MAX_CHARS).join('')
		if (!title) return this.forgetWorkTitle(p)
		if (p.title !== undefined) {
			if (p.title === title) return
			p.title = title
			return this.showState(p, p.session.state)
		}
		if (p.naming) {
			p.naming.title = title
			return
		}
		const naming = {
			title,
			timer: setTimeout(() => {
				if (p.naming !== naming || this.panel !== p) return
				p.naming = undefined
				p.title = naming.title
				this.showState(p, p.session.state)
			}, TITLE_REVEAL_MS),
		}
		p.naming = naming
	}

	/** A direct live run has no end of its own: its name goes once no command has come for a while. */
	private watchWork(p: Panel) {
		clearTimeout(p.quiet)
		p.quiet = setTimeout(() => {
			p.quiet = undefined
			if (this.panel === p && !p.session.state.running) this.forgetWorkTitle(p)
		}, LIVE_QUIET_MS)
		p.quiet.unref?.()
	}

	private forgetWorkTitle(p: Panel) {
		clearTimeout(p.quiet)
		p.quiet = undefined
		clearTimeout(p.naming?.timer)
		p.naming = undefined
		if (p.title === undefined) return
		p.title = undefined
		this.showState(p, p.session.state)
	}

	/** Typed words the live session is about to be sent, an approval among them. */
	private typedRequest(p: Panel, request: ScreenInput): ScreenInput {
		if (request.approval) p.recap?.approving(request.eventId, request.text)
		else p.recap?.typing(request.eventId, request.text)
		// The keys or the click that made this are not a use of the computer the model has to hear of.
		// What the person does after them is.
		p.person?.restart()
		this.forgetWorkTitle(p)
		p.session.retireResult()
		return request
	}

	private needHelper(p: Panel) {
		p.helperNeeded = (p.helperNeeded ?? 0) + 1
		this.showState(p, p.session.state)
	}

	/** Tells the app when the bar starts or stops having work or voice under way. */
	private noteRun() {
		const p = this.panel
		const active = !!(
			p &&
			(p.session?.state.running ||
				p.session?.state.approval ||
				p.question ||
				p.shared ||
				p.plan ||
				p.reconnect ||
				p.voice?.active)
		)
		if (active === this.active) return
		this.active = active
		this.options.running?.(active)
	}

	/** Its task is running or it has the screen shared, so something other than the person may click. */
	holdsScreen(): boolean {
		return !!(this.panel?.session?.state.running || this.panel?.shared)
	}

	/** Tells the bar that the keys that stop from anywhere changed. */
	refresh() {
		const p = this.panel
		if (p) this.showState(p, p.session.state)
	}

	/** The key that starts talking from anywhere: the bar shows, takes the keyboard and listens, or
	 * ends the voice that is on. Its page starts it, the way a press of the microphone does, so it
	 * never starts a screen share. False when there is no bar; the request is then kept for the one
	 * that opens next. */
	talk(): boolean {
		this.voiceAsk = { id: (this.voiceAsk?.id ?? 0) + 1, until: Date.now() + VOICE_ASK_KEPT_MS }
		if (!this.show()) return false
		const p = this.panel
		if (p?.ready && !p.window.isDestroyed()) {
			p.window.focus()
			this.showState(p, p.session.state)
		}
		return true
	}

	/** The key that opens the bar from anywhere. During a live session it ends it;
	 * otherwise it shows the bar, or hides an idle one that shows. False when there is no bar. */
	shortcut(): boolean {
		const p = this.panel
		if (!p || p.window.isDestroyed()) return false
		if (p.shared || p.plan || p.reconnect || p.voice.active) {
			this.stopAll()
			return true
		}
		if (p.visible && p.window.isVisible() && !p.session.state.running) {
			p.visible = false
			p.window.hide()
			return true
		}
		this.show()
		if (p.ready) p.window.focus()
		return true
	}

	/** Shows the bar, as a click on the helper's Dock tile asks, and opens it again where it was closed. It
	 * never hides or stops anything, brings no app window forward, and the keyboard stays where it is. False
	 * when there is no bar to show. */
	show(): boolean {
		const p = this.panel
		if (!p) return this.reopen()
		if (p.window.isDestroyed()) return false
		p.visible = true
		if (p.ready) {
			if (process.platform === 'darwin') p.window.showInactive()
			else p.window.show()
		}
		this.showState(p, p.session.state)
		return true
	}

	private reopen(): boolean {
		const last = this.last
		if (!last || !this.options.computerAllowed(last.projectId)) return false
		const owner = last.owner.isDestroyed() ? undefined : last.owner
		// A bar that cannot load closes itself, and the next click tries again.
		void this.toggle(owner, last.projectId, last.source).catch(() => {})
		return true
	}

	private opened(p: Panel) {
		if (this.panel === p && p.visible) this.options.opened?.()
	}

	/** The key that stops from anywhere: the work stops and a voice session ends, as two Escapes do. */
	stopAll() {
		const p = this.panel
		if (!p) return
		this.stop()
		// With or without voice under way here: a session the bar's page is still setting up is not known
		// yet, and it must not start listening after a stop.
		this.interruptVoice()
		this.noteRun()
	}

	/** Whether the bar is on screen now. */
	get shown(): boolean {
		const p = this.panel
		return !!(p?.visible && !p.window.isDestroyed() && p.window.isVisible())
	}

	/** Takes the bar off the screen. Its window's own hiding ends a voice that is on. */
	hide() {
		const p = this.panel
		if (!p || p.window.isDestroyed()) return
		p.visible = false
		p.window.hide()
	}

	/** Keep one visible, protected surface. Hiding an active microphone would be misleading. */
	present(view: PillView): boolean {
		const p = this.panel
		if (!p || !p.visible || p.session.id !== view.sessionId || p.window.isDestroyed()) return false
		p.status = view
		this.showState(p, p.session.state)
		return true
	}

	private screensState(p: Panel): Partial<ControlBarState> {
		const screens = this.canShare(p) ? (screen.getAllDisplays?.().length ?? 1) : 1
		if (screens < 2) return {}
		const choice = this.options.screensChoice?.()
		const shared = p.shared ? (p.display?.screens?.length ?? 1) : 1
		return {
			screens,
			...(choice ? { shareScreens: choice } : {}),
			...(shared > 1 ? { sharedScreens: shared } : {}),
		}
	}

	private followScreens(p: Panel) {
		clearInterval(p.follow)
		if (!p.display?.screens) return
		p.follow = setInterval(() => {
			if (this.panel !== p || p.view || !p.shared?.signaled) return
			const number = p.display?.followed()
			if (number !== undefined) void this.showScreen(p, number)
		}, FOLLOW_SCREEN_MS)
	}

	/**
	 * Sends another shared screen large. The page takes the picture from it first and says when it
	 * has; only then do points and drawings go to that screen, and nothing planned before counts.
	 * `only`: the person turned the other screens off.
	 */
	private async showScreen(p: Panel, number: number, only = false): Promise<boolean> {
		const display = p.display
		const shared = p.shared
		// Also while a connection is being replaced: the picture and what it shows outlive it.
		if (!display || p.window.isDestroyed() || !display.screens?.includes(number)) return false
		if (display.viewed === number && !only && !p.view) return true
		p.view?.done(false)
		shared?.screenChanging()
		// The others are out from now on, whatever the picture does next.
		if (only) display.only(number)
		const ends = this.voiceEnds
		const request = ++this.viewRequests
		const shown = await new Promise<boolean>((resolve) => {
			const done = (value: boolean) => {
				clearTimeout(timer)
				if (p.view?.request === request) p.view = undefined
				resolve(value)
			}
			const timer = setTimeout(() => {
				done(false)
				// Which screen is being sent is no longer known, so nothing more may point at one.
				this.interruptVoice()
			}, SCREEN_VIEW_MS)
			p.view = { request, done }
			p.window.webContents.send('control-bar:screen-view', {
				request,
				number,
				...(only ? { only } : {}),
			})
		})
		if (p.display === display) {
			if (shown) display.show(number)
			// A share that could not be narrowed stops. Where a later change replaced this one, the page
			// had already stopped the other captures.
			else if (only && request === this.viewRequests && ends === this.voiceEnds)
				this.interruptVoice()
		}
		if (this.panel === p) {
			// A later change that is still under way says when its own picture counts.
			if (!p.view) p.shared?.screenChanged(Date.now())
			this.showState(p, p.session.state)
		}
		return shown
	}

	preferencesChanged() {
		const p = this.panel
		if (!p || p.window.isDestroyed()) return
		if (
			((p.shared || p.display?.id !== undefined) && !this.canShare(p)) ||
			(!this.options.continuous() && (p.voice.continuous || p.plan))
		)
			this.interruptVoice()
		// Without Full access the session no longer controls the screen.
		else if (this.pointer.stays && this.options.fullAccess?.() !== true) this.pointer.clear()
		p.position.place(p.window.getBounds().height)
		this.showState(p, p.session.state)
	}

	private onTaskDisplay(p: Panel, point: { x: number; y: number }): boolean {
		if (!p.shared) return true
		if (!p.sharedTaskTarget?.current() || !p.display?.selected) return false
		const display = screen.getAllDisplays().find((d) => d.id === p.display?.id)
		if (!display) return false
		const { x, y, width, height } = display.bounds
		return point.x >= x && point.y >= y && point.x < x + width && point.y < y + height
	}

	/** The original Dock preview channel also serves verified window targets.
	 * A paint receipt is local to one visible task. It conveys no authority to click. */
	async previewApplicationIcon(
		sessionId: string,
		point: { x: number; y: number },
	): Promise<boolean> {
		const p = this.panel
		if (!p) return false
		const shared = p.shared
		const current = () => {
			const state = p.session.state
			if (
				p !== this.panel ||
				!p.visible ||
				p.window.isDestroyed() ||
				!p.window.isVisible() ||
				p.session.id !== sessionId ||
				!state.running ||
				state.paused ||
				state.approval ||
				state.error ||
				!this.options.computerAllowed(p.projectId) ||
				p.shared !== shared
			)
				return false
			return this.onTaskDisplay(p, point)
		}
		const live = p.live?.working && p.session.id === sessionId ? p.live : undefined
		if (live) this.voiceOperation(p, 'voicePointerPreviewAttempt')
		let reached = false
		try {
			if (!current()) return false
			p.anchor = undefined
			const move = { ...point, kind: 'move' as const }
			if (!(await this.pointer.preview(move)) || !current()) return false
			reached = true
			if (p.live?.working) {
				// A blocking paint request replaces the host's one-way move event.
				// Preserve the session's interrupted-press handling without a second glide.
				p.session.observe({ kind: 'computer-pointer', sessionId, point: move })
				this.voiceOperation(p, 'voicePointerPreview')
			}
			return true
		} finally {
			if (!reached && live?.working && this.panel === p && p.live === live)
				this.voiceOperation(p, 'voicePointerPreviewFailed')
		}
	}

	observe(event: DesktopEvent) {
		if (event.kind === 'project-removed' && event.projectId === this.last?.projectId)
			this.last = undefined
		if (event.kind === 'conversation-removed' && this.last?.source === event.sessionId)
			this.last.source = undefined
		const p = this.panel
		if (!p) return
		if (
			event.kind === 'conversation-removed' &&
			event.sessionId === (p.reconnect ?? p.sharedTaskTarget)?.sessionId
		)
			this.interruptVoice()
		if (event.kind === 'project-removed' && event.projectId === p.projectId) {
			this.close()
			return
		}
		if (event.kind === 'computer-pointer') {
			const state = p.session.state
			if (
				p.session.id !== event.sessionId ||
				!state.running ||
				state.paused ||
				state.approval ||
				state.error ||
				!p.visible ||
				p.window.isDestroyed()
			)
				return
			p.session.observe(event)
			if (
				!p.window.isVisible() ||
				!this.options.computerAllowed(p.projectId) ||
				!this.onTaskDisplay(p, event.point)
			)
				return this.clearPresentation(p)
			if (p.live?.working) {
				if (event.point.kind === 'move') this.voiceOperation(p, 'voicePointerPreview')
				// A host control report can also come from an AX action. Only
				// clickResult can tell us whether the requested effect was verified.
				if (event.point.kind === 'control') this.voiceOperation(p, 'voicePointerControlReported')
				if (this.options.fullAccess?.() === true) this.pointer.stays = true
				this.pointer.show(event.point, true)
			} else this.pointer.show(event.point)
			// A preview is not a delivery receipt. Do not attach a reply to it.
			p.anchor = event.point.kind === 'move' ? undefined : { point: event.point, at: Date.now() }
			return
		}
		if (event.kind === 'permission' && event.request.sessionId === p.session.id) {
			p.live?.clearPending()
			this.clearPresentation(p)
		}
		if ('sessionId' in event && event.sessionId === p.session.id) {
			if (event.kind === 'activity' && event.phase === 'computer-paused') {
				p.live?.clearPending()
				this.clearPresentation(p)
			}
			if (event.kind === 'prompt' || event.kind === 'permission-cleared') {
				// The live host already cleared the last turn before showing this aim.
				// Destroying its loading renderer here can discard the entire move.
				const keepAim = event.kind === 'prompt' && p.live?.working && p.pendingAim?.()
				p.pendingAim = undefined
				if (event.kind === 'prompt' && !keepAim) this.clearPresentation(p, 'live')
				if (p.visible && !keepAim) void this.pointer.prepare(p.display?.id)
			}
		}
		p.session.observe(event)
	}

	async toggle(owner: BrowserWindow | undefined, projectId: string, source?: string) {
		const prior = this.panel
		if (prior) {
			if (prior.session.state.running) {
				this.stop()
				return
			}
			if (prior.projectId === projectId && prior.source === source && prior.owner === owner) {
				prior.visible = !prior.visible
				if (prior.visible && prior.ready) {
					if (process.platform === 'darwin') prior.window.showInactive()
					else prior.window.show()
				} else {
					this.interruptVoice()
					prior.window.hide()
				}
				return
			}
			this.close()
		}
		const partition = session.fromPartition('computer-control')
		const win = new BrowserWindow({
			// A nonactivating Mac panel can take keyboard focus for its text field
			// without bringing the main Namzu window over the user's target.
			// The notch input reaches the left window edge. Let the renderer
			// shape both sides so macOS won't round just the top-left corner.
			...(process.platform === 'darwin'
				? { type: 'panel' as const, acceptFirstMouse: true, roundedCorners: false }
				: {}),
			show: false,
			frame: false,
			transparent: true,
			enableLargerThanScreen: process.platform === 'darwin',
			resizable: false,
			movable: false,
			fullscreenable: false,
			minimizable: false,
			maximizable: false,
			hasShadow: false,
			skipTaskbar: true,
			width: 460,
			height: 78,
			title: 'Control computer',
			webPreferences: {
				session: partition,
				preload: join(dirname(fileURLToPath(import.meta.url)), '../control-bar-preload.cjs'),
				contextIsolation: true,
				nodeIntegration: false,
				webSecurity: true,
				sandbox: true,
			},
		})
		const { operator, pill, listening } = this.options
		const task = new ControlSession({
			create: () => operator.newComputerSession(projectId, source),
			send: (id, text, point) =>
				point
					? operator.send(id, text, { permissionMode: 'prompt' }, point)
					: operator.send(id, text, { permissionMode: 'prompt' }),
			cancel: (id) => operator.cancel(id),
			release: (id) => operator.closeComputerSession(id),
			approval: (id) => {
				const a = pill.approvalFor(id)
				if (!a) return
				return {
					id: a.requestId,
					title: a.title,
					detail: [a.detail, a.warning].filter(Boolean).join(' '),
					once: a.choices.includes('once'),
					...(a.choices.includes('always') ? { always: true as const } : {}),
				}
			},
			provider: (id, request, selected) =>
				operator.answerQuestion(id, request, {
					kind: 'answer',
					answers: [{ questionId: 'computer-use-other-provider', selectedOptionIds: [selected] }],
				}),
			answer: (id, request, choice) => pill.answerFor(id, request, choice),
			fullAccess: () => this.options.fullAccess?.() === true,
			kept: (kind, text) => void this.options.history?.add(kind, text),
			finished: (outcome, app) => panel.live?.settled(outcome, app),
			stopped: () => panel.live?.engineStopped(),
			unverified: (cause) => {
				if (this.panel === panel && panel.live?.working) this.voiceOperation(panel, cause)
			},
			settled: (answer, silent) => {
				// Retire the result anchor without dismissing the live pointer.
				if (silent === 'verified-action') panel.anchor = undefined
				else if (answer) this.placeReply(panel, answer)
				else this.clearPresentation(panel, this.heldPointer())
			},
			paint: (state) => this.showState(panel, state),
		})
		const voice = new ControlBarVoice({
			service: listening,
			transcript: (text, review, overCard) => this.transcript(panel, text, review, overCard),
			stopTask: () => this.spokenStop(panel),
			failed: (message) => {
				if (!win.isDestroyed()) win.webContents.send('control-bar:voice-failed', message)
			},
		})
		const panel: Panel = {
			dictation: new DictationGate(),
			position: new ControlBarPosition(win, screen, {
				notch: this.options.notch,
				readNotch: readControlNotch,
				interactive: process.platform === 'darwin',
				reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
				changed: () => this.showState(panel, task.state),
			}),
			window: win,
			session: task,
			projectId,
			source,
			voice,
			visible: true,
			ready: false,
			owner,
		}
		this.panel = panel
		if (owner) this.last = { owner, projectId, source }
		const media = {
			page: () => this.url,
			isOwnWindow: (contents: unknown) => !win.isDestroyed() && contents === win.webContents,
			system: () => this.options.askMicrophone?.() ?? true,
			granted: () => this.options.microphoneGranted?.(),
			listening: () =>
				this.panel === panel &&
				panel.visible &&
				win.isVisible() &&
				(voice.active ||
					((!!panel.plan?.connected || !!panel.reconnect?.plan) && this.options.continuous()) ||
					((!!panel.shared?.signaled || !!panel.reconnect) && this.canShare(panel))),
		}
		if (process.platform === 'darwin') {
			panel.screenAccess = new ControlScreenAccess()
			panel.display = new ControlDisplay(
				win,
				this.url,
				() =>
					this.panel === panel &&
					panel.visible &&
					this.canShare(panel) &&
					!voice.active &&
					!panel.plan &&
					!panel.shared &&
					!panel.question &&
					!task.state.running &&
					!task.state.approval,
			)
			partition.setDisplayMediaRequestHandler(panel.display.handle, { useSystemPicker: false })
			panel.screenDenied = new ControlScreenDenied({
				list: projectDeniedApps(this.options.operator, projectId),
				reader: () => createMacScreenAreaReader(),
				shared: (bounds) => panel.display?.shows(bounds) ?? true,
				sharing: () => panel.display?.id !== undefined,
				changed: () => {
					if (!win.isDestroyed()) win.webContents.send('control-bar:screen-denied-changed')
				},
			})
		}
		const allowDisplay = (
			wc: unknown,
			details: { isMainFrame?: boolean; requestingUrl?: string },
		) =>
			media.isOwnWindow(wc) &&
			panel.display?.canRequest() === true &&
			details.isMainFrame === true &&
			details.requestingUrl === this.url
		partition.setPermissionRequestHandler((wc, permission, reply, details) => {
			if (isDisplayRequest(permission, details)) return reply(allowDisplay(wc, details))
			if (permission !== 'media') return reply(false)
			answerMediaRequest(media, wc, permission, details, reply)
		})
		partition.setPermissionCheckHandler((wc, permission, _origin, details) =>
			permission === 'display-capture'
				? allowDisplay(wc, details)
				: permission === 'media' && decideMediaCheck(media, wc, permission, details),
		)
		const ownerClosed = () => {
			if (this.panel === panel) this.close()
		}
		const updatePosition = () => {
			if (this.panel === panel) this.preferencesChanged()
		}
		const displayRemoved = (_event: unknown, display: Electron.Display) => {
			if (this.panel === panel) {
				// Voice ends only with the last screen it shares.
				const outcome = panel.display?.removed(display.id)
				if (outcome === 'end') this.interruptVoice()
				else if (outcome !== undefined) void this.showScreen(panel, outcome)
			}
			updatePosition()
		}
		const updateDisplayMetrics = (
			_event: unknown,
			display: Electron.Display,
			metrics: string[],
		) => {
			if (panel.display?.noteMetricsChanged(display.id, metrics)) {
				panel.shared?.screenChanging()
				panel.shared?.screenChanged(Date.now())
			}
			updatePosition()
		}
		screen.on('display-metrics-changed', updateDisplayMetrics)
		screen.on('display-removed', displayRemoved)
		screen.on('display-added', updatePosition)
		owner?.once('closed', ownerClosed)
		win.once('closed', () => {
			if (this.panel === panel) this.clearPresentation(panel)
			panel.position.close()
			owner?.removeListener('closed', ownerClosed)
			screen.removeListener('display-metrics-changed', updateDisplayMetrics)
			screen.removeListener('display-removed', displayRemoved)
			screen.removeListener('display-added', updatePosition)
			if (this.panel === panel) {
				this.panel = undefined
				this.ink.clear()
			}
			task.close()
			this.cancelVoice(panel)
			this.options.shownChanged?.()
		})
		win.on('show', () => {
			panel.position.show()
			this.opened(panel)
			this.options.shownChanged?.()
		})
		win.on('hide', () => {
			if (this.panel === panel) this.clearPresentation(panel)
			panel.position.hide()
			this.ink.clear()
			if (this.panel === panel) this.interruptVoice()
			this.options.shownChanged?.()
		})
		win.webContents.once('render-process-gone', ownerClosed)
		win.webContents.on('will-navigate', (event) => event.preventDefault())
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		win.setAlwaysOnTop(true, 'screen-saver')
		if (process.platform !== 'linux') showOnEveryDesktop(win)
		win.setContentProtection(true)
		markProtectedByDefault(win)
		panel.position.place(78)
		try {
			await win.loadURL(this.url)
			if (this.panel !== panel) return
			panel.ready = true
			if (panel.visible) {
				if (process.platform === 'darwin') win.showInactive()
				else win.show()
				if (this.askingVoice()) {
					win.focus()
					this.showState(panel, task.state)
				}
			}
		} catch {
			if (this.panel !== panel) return
			this.close()
			throw new ExpectedHostAnswer('The computer control bar could not open.')
		}
	}

	stop(id?: string) {
		const p = this.panel
		if (!p || (id !== undefined && id !== p.session.id)) return false
		p.question?.finish()
		// Stopping ends a wait for a new live session as well.
		if (p.reconnect) this.interruptVoice()
		this.clearPresentation(p, this.heldPointer())
		this.ink.clear()
		if (this.board.drawn) p.shared?.drawingChanged({ kind: 'cleared' })
		this.board.clear()
		this.personStopped(p)
		p.live?.interrupt(false, true)
		p.shared?.stopPressed()
		this.forgetWorkTitle(p)
		if (p.plan?.replies.view?.running) {
			p.plan.replies.skip()
			this.showState(p, p.session.state)
		}
		p.session.stop()
		return true
	}

	interruptVoice(localOnly = false) {
		const p = this.panel
		if (!p || (localOnly && (p.plan || p.shared || p.reconnect))) return
		if (p.shared?.signaled) this.voiceOperation(p, 'voiceHealth.endHostStop')
		this.cancelVoice(p)
		if (!p.window.isDestroyed())
			p.window.webContents.send('control-bar:voice-failed', 'Voice input stopped.')
	}

	/** Speech being taken in that is not text yet. */
	get listening(): boolean {
		return this.panel?.voice?.active === true
	}

	/** A voice of the bar has the microphone, or is opening it. */
	get holdsMicrophone(): boolean {
		const p = this.panel
		return !!p && (p.voice.active || !!p.plan || !!p.shared || !!p.reconnect)
	}

	/** Words or queued requests that would be gone after a restart. */
	get unsent() {
		return this.drafts.size > 0 || !!this.panel?.queued
	}

	close() {
		const p = this.panel
		this.panel = undefined
		this.ink.clear()
		if (!p) return
		this.clearPresentation(p)
		this.cancelVoice(p)
		p.screenDenied?.close()
		p.session.close()
		this.options.history?.end()
		if (!p.window.isDestroyed()) p.window.destroy()
		this.noteRun()
	}
}
