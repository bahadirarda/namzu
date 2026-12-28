import {
	COMPUTER_USE_REQUEST,
	SCREEN_CONSENT_NOTE,
	SCREEN_GOES_TO_PROVIDER,
	WHOLE_SCREEN,
	alwaysAllowNote,
	appLabel,
} from '../shared/computer-protocol.js'
import { ChoiceNotSaved } from '../shared/expected-host-answer.js'
import { outlivesTurn } from '../shared/projection.js'
import type { DesktopEvent, PermissionResponse, PermissionView } from '../shared/protocol.js'
import type { GlowRun } from './computer-glow.js'
import { BROWSER_WINDOW_TOOL, COMPUTER_TOOL, SCREEN_MOMENT_TOOL } from './computer-grants.js'
import type { ComputerRun } from './computer-stop-menu.js'

/** What the pill draws. Everything in it is text the person can read; nothing in it acts by itself. */
export interface PillView {
	/** The conversation whose work this is; Stop stops its turn. */
	sessionId: string
	/** The application Namzu is working in, or "your computer" when it could not be told. */
	app: string
	/** The last step in a few words. */
	step: string
	/** No new step for a moment. An approval always takes precedence. */
	waiting?: boolean
	/** A question waiting for the person; the pill grows to show it. */
	approval?: PillApproval
}

export interface PillApproval {
	requestId: string
	/** The question, for example "Allow Namzu to use Notepad in this conversation?". */
	title: string
	/** What the action is, when the question is about one action. */
	detail?: string
	/** The buttons, in order; `once` is only offered for a question about an application. */
	choices: ('allow' | 'once' | 'deny' | 'always')[]
	/** Why a person should read this one: it closes, deletes, sends or submits. */
	warning?: string
}

export type PillAction =
	| { type: 'stop'; sessionId: string }
	| { type: 'answer'; requestId: string; choice: 'allow' | 'once' | 'deny' | 'always' }

/** The window the pill lives in. The Electron one is in `working-pill-window.ts`; tests use a fake. */
export interface PillSurface {
	show(view: PillView): void
	/** Takes the window away. A window kept hidden would stop the application quitting with its last window. */
	destroy(): void
}

export interface PillHost {
	/** A standalone bar keeps its own microphone and Stop visible throughout a task. */
	inline?(view: PillView): boolean
	/** Made on first use and kept; `act` is called for what the person presses. */
	create(act: (action: PillAction) => void): PillSurface
	/** Stops the conversation's turn, as its stop button does. */
	stop(sessionId: string): Promise<void> | void
	/** Keeps what waits behind the conversation's reply from starting. */
	haltQueue?(sessionId: string): void
	/** Answers a pending question as the card would. Throws when it is no longer pending. */
	answer(sessionId: string, requestId: string, response: PermissionResponse): void
	/** Whether an application is one of Namzu's own windows. */
	own(app: string): boolean
	/**
	 * The display-wide glow follows eligible runs. It dims between steps and ends
	 * when there is no eligible visible activity.
	 */
	run?(state: GlowRun): void
	/** Whether this conversation uses the display-wide glow. */
	showDisplayGlow?(sessionId: string): boolean
	/** Told when the list of conversations using the computer changes, for the Stop entries in the menus. */
	runs?(runs: ComputerRun[]): void
	/** For tests: how the pause between steps is timed. */
	setTimer?(fn: () => void, ms: number): unknown
	clearTimer?(handle: unknown): void
}

/** After this long with no computer step the run is waiting for the model. */
export const RUN_GRACE_MS = 1_500

interface Active {
	/** The newest computer step, until another kind of work or the end of the turn. */
	computing: boolean
	/** Scope is fixed for the conversation, including while the host retires it. */
	displayGlow: boolean
	/** The parent call of a delegated screen task. */
	taskId?: string
	app?: string
	step: string
	/** The newest first. */
	order: number
}

const YOUR_COMPUTER = 'your computer'
const COMPUTER_TASK = 'computer_task'
const STOP_FAILED = 'Couldn’t stop this reply'
const WORKING = 'Working on screen'
const PAUSED = 'Paused for you'
const STARTING = 'Starting the computer helper'
const STEP_MAX = 44

/** A call's own label shortened to a few words: the first line, cut at a word. */
export function stepWords(label: string): string {
	const line = label.split('\n')[0]?.replace(/\s+/g, ' ').trim() ?? ''
	if (line.length <= STEP_MAX) return line
	const cut = line.slice(0, STEP_MAX)
	const space = cut.lastIndexOf(' ')
	return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/**
 * The call and frame labels can contain typed text or control names. Trail rows use past
 * tense. Only show a known action, even if a newer host sends a label we do not recognise.
 */
function screenStep(label: string): string {
	if (
		/^(?:Double-click|Triple-click|Click) (?:again|(?:left|right|middle) at \(\d{1,5}, \d{1,5}\))$/.test(
			label,
		)
	)
		return stepWords(label)
	if (/^(?:Type|typed|Set|set)\b/.test(label)) return 'Typing'
	if (/^(?:Click|clicked|right-clicked|double-|triple-|Double-|Triple-)/.test(label)) return 'Click'
	if (/^Zoom\b/i.test(label)) return 'Inspecting detail'
	if (/^(?:Capture|looked)\b/i.test(label)) return 'Reading the screen'
	if (/^List windows\b/i.test(label)) return 'Finding a window'
	if (/^Read (?:cursor|the pointer) position\b/i.test(label)) return 'Checking the pointer'
	if (/^(?:Read the controls|Open region)\b/i.test(label)) return 'Checking controls'
	if (/^(?:Scroll|scrolled)\b/.test(label)) return 'Scrolling'
	if (/^(?:Drag|dragged)\b/.test(label)) return 'Dragging'
	if (/^(?:Move pointer|moved the pointer)\b/.test(label)) return 'Moving the pointer'
	if (/^(?:Press|pressed)\b/.test(label)) return 'Pressing a key or control'
	if (
		/^(?:Focus|Toggle|Select|Expand|Collapse|moved focus|switched|selected|opened|closed)\b/.test(
			label,
		)
	)
		return 'Using a control'
	if (/^Wait\b/.test(label)) return 'Waiting for the screen'
	if (/^\d+ desktop actions?:/.test(label)) return 'Running screen steps'
	return WORKING
}

/** A post-action verification must not briefly replace the action it verifies. */
function observedStep(entry: Active, label: string): void {
	const next = screenStep(label)
	const incidental = ['Finding a window', 'Checking controls', 'Checking the pointer'].includes(
		next,
	)
	const action =
		/^(?:Typing|(?:Double-|Triple-)?[Cc]lick|Scrolling|Dragging|Moving the pointer|Pressing a key or control|Using a control|Running screen steps)\b/.test(
			entry.step,
		)
	if (!incidental || !action) entry.step = next
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What an action a person is asked about is, in words that do not need the card. */
function actionWords(call: PermissionView['calls'][number]): string {
	if (call.name === SCREEN_MOMENT_TOOL) {
		const app = record(call.input) && typeof call.input.app === 'string' ? call.input.app : ''
		return app ? `Use the keyboard and mouse for ${app}` : 'Use the keyboard and mouse for a moment'
	}
	if (call.name === BROWSER_WINDOW_TOOL) {
		const app = record(call.input) && typeof call.input.app === 'string' ? call.input.app : ''
		return app ? `Click and type in ${app}` : 'Click and type in a browser'
	}
	const input = record(call.input) ? call.input : {}
	const type = typeof input.type === 'string' ? input.type : ''
	if (type === 'batch') return 'Run several computer steps'
	if (type === 'type_text') return 'Type text'
	if (type === 'key') return typeof input.keys === 'string' ? `Press ${input.keys}` : 'Press keys'
	if (type === 'mouse_click') return 'Click'
	if (type === 'mouse_move') return 'Move the pointer'
	if (type === 'mouse_drag') return 'Drag'
	if (type === 'scroll') return 'Scroll'
	if (type === 'ui_act' || type === 'ui_named' || type === 'ui_do') return 'Use a control'
	if (type === 'pick_file') return 'Choose a file'
	if (type === 'focus_window_by_title') {
		const app = call.computer?.app
		if (
			app &&
			typeof input.title === 'string' &&
			input.title.length <= 64 &&
			!/[\p{Cc}\p{Cf}]/u.test(input.title)
		)
			return `Bring ${JSON.stringify(input.title)} in ${appLabel(app)} to the front`
		return 'Bring a named window to the front'
	}
	if (type === 'launch_app') {
		const app = typeof input.app === 'string' ? input.app : call.computer?.app
		return app ? `Open ${appLabel(app)}` : 'Open an application'
	}
	if (type === 'focus_window') return 'Bring a window to the front'
	if (type === 'screenshot')
		return input.window_id != null
			? 'Capture a window'
			: input.display_reason || input.display
				? 'Capture the whole screen'
				: 'Take a screenshot'
	if (type === 'zoom') return 'Zoom in on a screenshot'
	if (type === 'list_windows') return 'List open windows'
	if (type === 'ui_snapshot') return 'Read a window’s controls'
	if (type === 'cursor_position') return 'Read the pointer position'
	if (type === 'wait' || type === 'wait_for') return 'Wait for the screen'
	return 'Act on the screen'
}

/**
 * The small always-on-top control that stays visible while Namzu works in another application. It
 * shows what is being used and the last step, offers Stop, and grows to hold a question so the
 * person never has to find the main window. It follows the conversations' events and decides only
 * whether it is shown and what it says; drawing and placing it belong to the surface.
 */
export class WorkingPill {
	private surface: PillSurface | undefined
	private readonly active = new Map<string, Active>()
	private readonly pending = new Map<string, PermissionView>()
	/** Conversations whose reply that used the computer has left the list, until another one starts. What
	 * waits behind such a reply may still be about to start. */
	private readonly left = new Set<string>()
	private counter = 0
	private shown: string | undefined
	private runState: GlowRun = 'idle'
	private glowState: GlowRun = 'idle'
	private grace: unknown
	/** A computer step was just seen: the run is active again. */
	private touched = false
	private runsKey = '[]'

	constructor(private readonly host: PillHost) {}

	private setGlow(next: GlowRun): void {
		if (next === this.glowState) return
		this.glowState = next
		this.host.run?.(next)
	}

	private armGrace(): void {
		if (this.grace !== undefined) (this.host.clearTimer ?? clearTimeout)(this.grace as never)
		this.grace = (this.host.setTimer ?? setTimeout)(() => {
			this.grace = undefined
			// An inline bar has no separate pill window, but still needs the quiet transition.
			if (this.runState === 'active') {
				this.runState = 'waiting'
				this.render()
			}
		}, RUN_GRACE_MS)
		const timer = this.grace as { unref?: () => void }
		timer.unref?.()
	}

	private clearGrace(): void {
		if (this.grace === undefined) return
		;(this.host.clearTimer ?? clearTimeout)(this.grace as never)
		this.grace = undefined
	}

	/** Feed every event the operator emits. */
	observe(event: DesktopEvent): void {
		switch (event.kind) {
			case 'prompt':
				this.left.delete(event.sessionId)
				// The composer made this an explicit screen request. Stop works while the
				// model prepares its first call, without exposing any of the person's text.
				if (event.wake || !event.prompt.startsWith(COMPUTER_USE_REQUEST)) return
				this.touch(event.sessionId).step = 'Preparing screen task'
				break
			case 'prompt-unsent':
			case 'conversation-removed':
				this.end(event.sessionId)
				break
			case 'activity': {
				const current = this.active.get(event.sessionId)
				if (!current?.computing) return
				if (event.phase === 'computer-paused') this.touch(event.sessionId).step = PAUSED
				else if (event.phase === 'computer-start') this.touch(event.sessionId).step = STARTING
				else if (current.step === PAUSED || current.step === STARTING)
					this.touch(event.sessionId).step = WORKING
				else return
				break
			}
			case 'update': {
				const update = event.update
				if (update.kind === 'tool_call') {
					if (update.title === COMPUTER_TASK) {
						// A parent may finish early when the person sends a message while the child runs.
						if (update.status === 'pending') {
							const entry = this.touch(event.sessionId)
							// Its label is the goal or description. Only use known phases of the handoff.
							if (entry.taskId !== update.toolCallId) entry.step = 'Preparing screen task'
							entry.taskId = update.toolCallId
							if (update.childStatus === 'running') entry.step = WORKING
						} else {
							const entry = this.active.get(event.sessionId)
							if (entry?.taskId !== update.toolCallId) break
							if (update.status === 'completed' && update.childStatus === 'running') break
							entry.computing = false
							entry.taskId = undefined
						}
					} else if (update.title === COMPUTER_TOOL) {
						// A result is not another action. Late results must not restart a finished run.
						if (update.status !== 'pending') return
						const entry = this.touch(event.sessionId)
						// Progress carries only the tool name and a result can contain arbitrary output.
						if (
							update.view.kind === 'generic' &&
							update.view.label &&
							update.view.label !== update.title
						)
							observedStep(entry, update.view.label)
					} else if (update.status === 'pending') {
						// The agent went on to something else, in Namzu itself or in files and commands.
						const entry = this.active.get(event.sessionId)
						if (entry) entry.computing = false
						// These use the computer without the pill: a stop of all computer use ends their reply too.
						else if (update.title === SCREEN_MOMENT_TOOL || update.title === BROWSER_WINDOW_TOOL)
							this.entry(event.sessionId)
					}
				} else if (update.kind === 'turn_ended') this.end(event.sessionId)
				break
			}
			case 'state':
				if (!event.running) this.end(event.sessionId)
				break
			case 'computer-frame': {
				const entry = this.entry(event.sessionId)
				if (event.frame.app) entry.app = event.frame.app
				if (entry.computing && entry.taskId)
					observedStep(this.touch(event.sessionId), event.frame.action)
				break
			}
			case 'computer-step': {
				// The child runs in its own session, but the trail belongs to the parent.
				// A late observation cannot start a run or bring a finished task back.
				if (!this.active.get(event.sessionId)?.computing) break
				const entry = this.touch(event.sessionId)
				if (event.step.app) entry.app = event.step.app
				observedStep(entry, event.step.action)
				break
			}
			case 'permission': {
				if (this.askedHere(event.request)) {
					this.pending.set(event.request.id, event.request)
					// A question about the computer is computer work already, so the pill stays up
					// between the answer and the action it was about.
					const entry = this.entry(event.request.sessionId)
					entry.computing = true
					entry.order = ++this.counter
				} else if (!outlivesTurn(event.request)) {
					// A command or a file change is asked about in the main window: the agent has gone on to
					// other work, so there is no application being used while it waits. A question that
					// belongs to no reply, a thread's or a server the person runs, says nothing about that.
					const entry = this.active.get(event.request.sessionId)
					if (entry) entry.computing = false
				}
				break
			}
			case 'permission-cleared':
				if (event.requestId) this.pending.delete(event.requestId)
				else
					for (const [id, request] of this.pending)
						if (request.sessionId === event.sessionId) this.pending.delete(id)
				break
			default:
				return
		}
		this.render()
	}

	/** A question the pill can answer: every call is about the computer. */
	private askedHere(request: PermissionView): boolean {
		return (
			request.calls.length > 0 &&
			request.calls.every(
				(call) =>
					call.name === COMPUTER_TOOL ||
					call.name === SCREEN_MOMENT_TOOL ||
					call.name === BROWSER_WINDOW_TOOL,
			)
		)
	}

	private entry(sessionId: string): Active {
		let entry = this.active.get(sessionId)
		if (!entry) {
			entry = {
				computing: false,
				displayGlow: this.host.showDisplayGlow?.(sessionId) !== false,
				step: 'Working',
				order: 0,
			}
			this.active.set(sessionId, entry)
		}
		return entry
	}

	private touch(sessionId: string): Active {
		this.touched = true
		const entry = this.entry(sessionId)
		entry.computing = true
		entry.order = ++this.counter
		return entry
	}

	private end(sessionId: string): void {
		if (this.active.delete(sessionId)) this.left.add(sessionId)
		for (const [id, request] of this.pending)
			if (request.sessionId === sessionId) this.pending.delete(id)
	}

	private appFor(sessionId: string, request?: PermissionView): string {
		const named =
			request?.appRequest?.apps[0] ??
			request?.calls.map((call) => call.computer?.app).find(Boolean) ??
			this.active.get(sessionId)?.app
		return named && named !== WHOLE_SCREEN ? appLabel(named) : YOUR_COMPUTER
	}

	/** The card, with what "Always allow" gives said on it, as a conversation's card says it. */
	private approvalOf(request: PermissionView): PillApproval {
		const card = this.cardOf(request)
		const lasting = request.alwaysAllow
		if (!lasting) return card
		const note = alwaysAllowNote(lasting.apps, lasting.browser)
		return { ...card, detail: [card.detail, note].filter(Boolean).join(' ') }
	}

	private cardOf(request: PermissionView): PillApproval {
		const lasting = request.alwaysAllow ? (['always'] as const) : []
		if (request.appRequest) {
			const apps = request.appRequest.apps.map((app) =>
				app === WHOLE_SCREEN ? 'the whole screen' : app,
			)
			// A browser is asked once, in its own words; a yes there covers the conversation, so there is no "once".
			if (request.appRequest.browser)
				return {
					requestId: request.id,
					title: `Let Namzu click and type in ${apps.join(' and ')} in this conversation?`,
					choices: ['allow', ...lasting, 'deny'],
				}
			// Looking is allowed for the conversation, so a card that covers it has no "once".
			if (request.appRequest.look)
				return {
					requestId: request.id,
					title: `Allow Namzu to see and use ${apps.join(' and ')} in this conversation?`,
					detail: SCREEN_GOES_TO_PROVIDER,
					choices: ['allow', ...lasting, 'deny'],
				}
			return {
				requestId: request.id,
				title: `Allow Namzu to use ${apps.join(' and ')} in this conversation?`,
				choices: ['allow', 'once', ...lasting, 'deny'],
			}
		}
		const first = request.calls[0]
		const warning = request.calls.map((call) => call.computer?.consequence).find(Boolean)
		const mayCaptureDisplay = request.calls.some(
			(call) =>
				call.name === COMPUTER_TOOL &&
				record(call.input) &&
				call.input.type === 'screenshot' &&
				call.input.window_id == null &&
				!call.input.display_reason &&
				!call.input.display,
		)
		const detail = [
			request.calls.length > 1
				? [...new Set(request.calls.map(actionWords))].map((action) => `${action}.`).join(' ')
				: '',
			mayCaptureDisplay ? 'The screenshot can include the whole screen.' : '',
			request.sharesScreen ? SCREEN_CONSENT_NOTE : '',
		]
			.filter(Boolean)
			.join(' ')
		const action = first && actionWords(first)
		return {
			requestId: request.id,
			title:
				request.calls.length > 1
					? 'Allow Namzu to run these computer steps?'
					: action
						? `Allow Namzu to ${action[0]?.toLowerCase()}${action.slice(1)}?`
						: 'Allow this step?',
			...(detail ? { detail } : {}),
			...(warning ? { warning: `This ${warning}.` } : {}),
			choices: ['allow', ...lasting, 'deny'],
		}
	}

	/** What is showing now, for the surface and for a test. */
	view(): PillView | undefined {
		const waiting = [...this.pending.values()].at(-1)
		if (waiting) {
			const app = this.appFor(waiting.sessionId, waiting)
			if (app !== YOUR_COMPUTER && this.host.own(app)) return undefined
			return {
				sessionId: waiting.sessionId,
				app,
				step:
					this.active.get(waiting.sessionId)?.step === STOP_FAILED
						? STOP_FAILED
						: 'Waiting for you',
				approval: this.approvalOf(waiting),
			}
		}
		let newest: [string, Active] | undefined
		for (const [id, entry] of this.active)
			if (entry.computing && (!newest || entry.order > newest[1].order)) newest = [id, entry]
		if (!newest) return undefined
		const app = this.appFor(newest[0])
		// Working in Namzu itself is not "using another application".
		if (app !== YOUR_COMPUTER && this.host.own(app)) return undefined
		const step = newest[1].step
		const waitingOnModel =
			this.runState === 'waiting' &&
			!this.touched &&
			step !== STOP_FAILED &&
			step !== PAUSED &&
			step !== STARTING
		return { sessionId: newest[0], app, step, ...(waitingOnModel ? { waiting: true } : {}) }
	}

	/** A separate control window may need the same question when the pill is hidden. */
	approvalFor(sessionId: string): PillApproval | undefined {
		const item = [...this.pending.values()]
			.reverse()
			.find((request) => request.sessionId === sessionId)
		return item && this.approvalOf(item)
	}

	answerFor(
		sessionId: string,
		requestId: string,
		choice: 'allow' | 'deny' | 'once' | 'always',
	): void {
		const pending = this.approvalFor(sessionId)
		if (!pending || pending.requestId !== requestId || !pending.choices.includes(choice)) return
		const unsaved = this.act({ type: 'answer', requestId, choice })
		// Told to whoever pressed it, whose buttons come back.
		if (unsaved) throw unsaved
	}

	/** The conversations using the computer now, the newest first. */
	runs(): ComputerRun[] {
		return [...this.active]
			.filter(([, entry]) => entry.computing)
			.sort((a, b) => b[1].order - a[1].order)
			.map(([sessionId]) => ({ sessionId, app: this.appFor(sessionId) }))
			.filter((run) => run.app === YOUR_COMPUTER || !this.host.own(run.app))
	}

	/** Stops one conversation's computer use, the way the pill's Stop does. */
	stopRun(sessionId: string): void {
		if (this.runs().some((run) => run.sessionId === sessionId)) this.stop(sessionId)
	}

	/** The stop key: every run of the list is stopped, and what waits behind its reply does not start. */
	stopRuns(): void {
		for (const { sessionId } of this.runs()) {
			this.host.haltQueue?.(sessionId)
			void this.stop(sessionId)
		}
	}

	/**
	 * Stops every unfinished reply that has used the computer, also one the run list leaves out, and lets
	 * nothing waiting start in its place. Resolves once the engines have answered.
	 */
	stopAll(): Promise<unknown> {
		for (const sessionId of this.left) this.host.haltQueue?.(sessionId)
		return Promise.all(
			[...this.active.keys()].map((sessionId) => {
				this.host.haltQueue?.(sessionId)
				return this.stop(sessionId)
			}),
		)
	}

	private tellRuns(): void {
		if (!this.host.runs) return
		const runs = this.runs()
		const key = JSON.stringify(runs)
		if (key === this.runsKey) return
		this.runsKey = key
		this.host.runs(runs)
	}

	private render(): void {
		this.tellRuns()
		const view = this.view()
		if (!view) {
			this.touched = false
			this.clearGrace()
			this.runState = 'idle'
			this.setGlow('idle')
			if (this.shown !== undefined) {
				this.shown = undefined
				this.surface?.destroy()
				this.surface = undefined
			}
			return
		}
		if (this.touched || this.runState === 'idle') {
			this.touched = false
			this.runState = 'active'
			this.armGrace()
		}
		this.setGlow(this.active.get(view.sessionId)?.displayGlow ? this.runState : 'idle')
		if (this.host.inline?.(view)) {
			this.shown = undefined
			this.surface?.destroy()
			this.surface = undefined
			return
		}
		this.surface ??= this.host.create((action) => this.act(action))
		const key = JSON.stringify(view)
		if (key === this.shown) return
		this.shown = key
		this.surface.show(view)
	}

	/** Answers what was pressed. Returns the failure that left the question waiting, if one did. */
	private act(action: PillAction): ChoiceNotSaved | undefined {
		if (action.type === 'stop') {
			const view = this.view()
			// Only the conversation the pill shows can be stopped from it.
			if (view && view.sessionId === action.sessionId) this.stop(action.sessionId)
			return
		}
		const request = this.pending.get(action.requestId)
		if (!request) return
		const response: PermissionResponse =
			action.choice === 'deny'
				? { outcome: 'reject' }
				: action.choice === 'always'
					? { outcome: request.appRequest ? 'approve_all' : 'approve', always: true }
					: action.choice === 'allow' && request.appRequest
						? { outcome: 'approve_all' }
						: { outcome: 'approve' }
		try {
			this.host.answer(request.sessionId, request.id, response)
		} catch (error) {
			// Its choice could not be kept: it is still asked, so the card stays to be answered.
			if (error instanceof ChoiceNotSaved) return error
			/* Already answered in the window. */
		}
		this.pending.delete(request.id)
		this.render()
	}

	/** Stops the conversation's turn; when the engine cannot, the pill says so instead of looking stopped. */
	private stop(sessionId: string): Promise<void> {
		const failed = () => {
			const entry = this.active.get(sessionId)
			if (!entry) return
			// The engine's own sentence is technical; the pill says it plainly.
			entry.step = STOP_FAILED
			this.render()
		}
		try {
			return Promise.resolve(this.host.stop(sessionId)).catch(failed)
		} catch {
			failed()
			return Promise.resolve()
		}
	}

	/** True when the pill is up, for the raise and for a test. */
	isShown(): boolean {
		return this.shown !== undefined
	}

	close(): void {
		this.active.clear()
		this.tellRuns()
		this.clearGrace()
		this.runState = 'idle'
		this.setGlow('idle')
		this.surface?.destroy()
		this.surface = undefined
		this.shown = undefined
		this.active.clear()
		this.pending.clear()
		this.left.clear()
	}
}
