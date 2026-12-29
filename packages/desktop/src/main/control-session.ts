import { COMPUTER_USE_TOOL_NAME, panelActionWarning } from '@namzu/sdk'
import { type ControlBarState, TASK_STOPPED } from '../shared/control-bar.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { DesktopEvent } from '../shared/protocol.js'
import type { VoiceHistoryKind } from '../shared/voice-history.js'
import { liveSelectionRefusal } from './diagnostics.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'
import { PanelRecall } from './panel-recall.js'

export type TaskOutcome =
	| 'reported'
	| 'activated'
	| 'cancelled'
	| 'failed'
	| 'unverified'
	/** Input went out: one click, or the steps of a task that then ended by itself. Its effect is for
	 * the next picture to show. */
	| 'delivered'
	/** Definitely no input. Asking again cannot repeat anything. */
	| 'refused'
	/** No input: the person used the computer, so the request was for an older picture. */
	| 'outdated'
export const unverifiedVoiceCauses = [
	'voiceReceiptMissing',
	'voiceReceiptNoResult',
	'voiceReceiptEmpty',
	'voiceReceiptUnbound',
	'voiceReceiptTextOnly',
	'voiceReceiptInterrupted',
	'voiceAppUnverified',
	'voiceWindowUnverified',
	'voiceWindowNoMatch',
	'voiceWindowNoControl',
	'voiceWindowPointUnverified',
	'voiceWindowOwnerUnverified',
	'voiceWindowVisualRefused',
	'voiceWindowVisualFrame',
	'voiceWindowVisualOwner',
	'voiceWindowVisualInput',
	'voiceWindowVisualSurface',
	'voiceWindowVisualLabel',
	'voiceWindowVisualPatch',
	'voiceWindowVisualEvent',
	'voiceWindowVisualChanged',
	'voiceWindowVisualUnknown',
	'voiceWindowClickSent',
	'voiceWindowClickUnverified',
	'voiceWindowActionStopped',
] as const
export type UnverifiedVoiceCause = (typeof unverifiedVoiceCauses)[number]

/** Results the host words as “Click sent”. */
const deliveredCauses: ReadonlySet<UnverifiedVoiceCause> = new Set<UnverifiedVoiceCause>([
	'voiceWindowVisualChanged',
	'voiceWindowVisualUnknown',
	'voiceWindowClickSent',
])

/** Results the host words as “Nothing was clicked”. */
const refusedCauses: ReadonlySet<UnverifiedVoiceCause> = new Set<UnverifiedVoiceCause>([
	'voiceWindowNoControl',
	'voiceWindowOwnerUnverified',
	'voiceWindowVisualRefused',
	'voiceWindowVisualFrame',
	'voiceWindowVisualOwner',
	'voiceWindowVisualInput',
	'voiceWindowVisualSurface',
	'voiceWindowVisualLabel',
	'voiceWindowVisualPatch',
	'voiceWindowVisualEvent',
])

const clickSent = 'Click sent.'

// Only exact, locally attested panel-actions results can refine a window
// diagnostic. Text never establishes delivery or authorizes a follow-up.
function windowCause(result: string | undefined): UnverifiedVoiceCause {
	switch (result) {
		case 'I couldn’t find a single visible match. Which control do you mean?':
			return 'voiceWindowNoMatch'
		case 'I couldn’t find a clickable control at that spot. Nothing was clicked.':
			return 'voiceWindowNoControl'
		case 'I couldn’t verify a visible control at that point.':
			return 'voiceWindowPointUnverified'
		case 'I couldn’t verify a single foreground window for that control. Nothing was clicked.':
			return 'voiceWindowOwnerUnverified'
		case 'I couldn’t confirm the target at that spot. Nothing was clicked.':
			return 'voiceWindowVisualRefused'
		case 'I couldn’t verify the screen image. Nothing was clicked.':
			return 'voiceWindowVisualFrame'
		case 'The window changed. Nothing was clicked.':
			return 'voiceWindowVisualOwner'
		case 'I couldn’t verify the input state. Nothing was clicked.':
			return 'voiceWindowVisualInput'
		case 'I couldn’t verify the surface at that spot. Nothing was clicked.':
			return 'voiceWindowVisualSurface'
		case 'I couldn’t confirm the label at that spot. Nothing was clicked.':
			return 'voiceWindowVisualLabel'
		case 'I couldn’t verify the area around that spot. Nothing was clicked.':
			return 'voiceWindowVisualPatch'
		case 'I couldn’t prepare the click. Nothing was clicked.':
			return 'voiceWindowVisualEvent'
		case 'Click sent. The target area changed.':
			return 'voiceWindowVisualChanged'
		case 'Click sent. I couldn’t verify the result.':
			return 'voiceWindowVisualUnknown'
		case clickSent:
			return 'voiceWindowClickSent'
		case 'I couldn’t verify the effect of the click.':
			return 'voiceWindowClickUnverified'
		case 'The action stopped.':
			return 'voiceWindowActionStopped'
		default:
			return 'voiceWindowUnverified'
	}
}

const uncertainPress = 'I couldn’t verify the click. Check the control before trying again.'
const unfinishedTask = 'The task could not finish.'

/** Refusals and unconfirmed actions of a window report. A live session says nothing of them on the
 * bar: the voice model gets the result and looks again, and the cause is recorded. */
const liveQuietCauses: ReadonlySet<UnverifiedVoiceCause> = new Set<UnverifiedVoiceCause>([
	...refusedCauses,
	'voiceWindowPointUnverified',
	'voiceWindowClickUnverified',
	'voiceWindowActionStopped',
])

/** The last words of the host's refusals of a screen target that changed. */
const askAgain = 'Please repeat the request.'

const targetAgain = (nothing: string) =>
	`That screen target couldn’t be used. ${nothing} Point at it again and repeat the request.`
const liveRepeatRefusals: ReadonlySet<string> = new Set([
	targetAgain('Nothing was typed.'),
	targetAgain('Nothing was clicked.'),
])

/** Actionable words for a proven pre-input refusal; undefined keeps the ordinary failure. */
export function liveSelectionFeedback(error: unknown, draft: boolean): string | undefined {
	const refusal = error instanceof Error ? liveSelectionRefusal(error.message) : undefined
	if (!refusal) return
	const nothing = draft ? 'Nothing was typed.' : 'Nothing was clicked.'
	if (refusal === 'label-review')
		return `That control’s name needs your review. ${nothing} Check it and use it yourself.`
	return targetAgain(nothing)
}
interface TaskHost {
	/** Told what is worth reading afterwards: an answer shown, or a step taken on the screen. */
	kept?(kind: VoiceHistoryKind, text: string): void
	finished?(outcome: TaskOutcome, appName?: string): void
	/** The engine cancelled the turn under way itself. Told before the turn's `finished`. */
	stopped?(): void
	unverified?(cause: UnverifiedVoiceCause): void
	create(): Promise<{ id: string }>
	send(id: string, text: string, point?: LiveScreenPoint): void | Promise<void>
	cancel(id: string): Promise<void>
	release(id: string): Promise<void>
	paint(state: ControlBarState): void
	settled?(answer?: string, silent?: 'verified-action'): void
	approval(id: string): ControlBarState['approval']
	/** Under Full access one located click is a single exact press. */
	fullAccess?(): boolean
	provider(id: string, request: string, selected: 'allow' | 'keep'): Promise<void>
	answer(id: string, request: string, choice: 'allow' | 'once' | 'deny' | 'always'): void
}

// Match only the routine lines produced by the local panel action provider.
// A warning or a more informative answer must survive even on a successful turn.
function routineControlResult(
	result: string | undefined,
	effect: 'opened' | 'selected' | undefined,
	off: boolean | undefined,
) {
	if (off !== undefined) return off && effect === undefined && result === 'Control turned off.'
	if (effect === 'selected') return result === 'Control selected.'
	if (effect === 'opened') return result === 'A matching view opened.'
	return false
}

// The private session can be preparing a reply before any screen tool is in use.
// Use known phases, never the prompt, a tool result or the host's diagnostic line.
const activitySteps = {
	'computer-start': 'Starting the computer helper',
	'computer-paused': 'Paused for you',
	preparing: 'Preparing…',
	model: 'Working…',
	'tool-input': 'Preparing…',
	'attempt-dropped': 'Working…',
} satisfies Record<Extract<DesktopEvent, { kind: 'activity' }>['phase'], string>

/** How taking a task back ended: sent again, left to go on, or given up with the task. */
export type RestartOutcome = 'sent' | 'refused' | 'dropped'

/** One panel owns a single private session. Opening the panel does not start a model. */
export class ControlSession {
	readonly answers = new PanelRecall((answer) => this.host.kept?.('answer', answer))
	private awaitingTurn = false
	private hostIdle = false
	private continuation?: {
		outcome: Exclude<TaskOutcome, 'failed' | 'unverified'>
		appName?: string
	}
	private selection?: 'pending' | 'pointing' | 'uncertain'
	/** One exact press, and whether the helper reported that it went out. */
	private press?: 'asked' | 'sent'
	private fieldDraft = false
	/** The task under way has done more than look, so asking for it again could do something twice. */
	private acted = false
	/** The newest step of this task that was not a look went out. */
	private stepWentOut = false
	/** Calls of the computer tool still running. What one did is known once it ends. */
	private readonly calls = new Set<string>()
	/** The request has not reached the engine yet. */
	private sending = false
	/** The task is being taken back, to be sent again with what was added to it. */
	private restarting?: {
		request(): string | undefined
		done(outcome: RestartOutcome): void
		/** Both are needed before the next request: the turn's receipt, and an idle host. */
		ended: boolean
		idle: boolean
	}
	private live = false
	private readonly endedTurns = new Set<string>()
	private current: ControlBarState = { running: false }
	private epoch = 0
	private phase: 'host' | 'local' | 'stopping' = 'host'
	private closed = false
	private session?: string
	private reserved?: Promise<{ id: string }>

	constructor(private readonly host: TaskHost) {}

	get id() {
		return this.session
	}
	get state() {
		return this.current
	}

	private paint(next: ControlBarState) {
		if (this.closed) return
		this.current = next
		this.host.paint(next)
	}

	private noteUnverified(cause: UnverifiedVoiceCause) {
		if (!this.live) return
		try {
			this.host.unverified?.(cause)
		} catch {
			// Diagnostic failures cannot prevent the regular terminal receipt.
		}
	}

	// The streamed turn_ended can precede the operator releasing its turn.
	// Paint the answer immediately. A follow-up or correction needs both a
	// terminal receipt and an idle host before it can be admitted.
	private finish(outcome: TaskOutcome, appName?: string) {
		if (
			!this.hostIdle &&
			(outcome === 'reported' ||
				outcome === 'activated' ||
				outcome === 'cancelled' ||
				outcome === 'delivered' ||
				outcome === 'refused' ||
				outcome === 'outdated')
		) {
			this.continuation = { outcome, appName }
			return
		}
		this.continuation = undefined
		if (outcome === 'activated' && appName) this.host.finished?.(outcome, appName)
		else this.host.finished?.(outcome)
	}

	// Overlap the private session handshake with speech. A partial transcript never
	// leaves the preview, calls a model or grants access to a desktop window.
	prepare() {
		if (this.closed || this.session || this.reserved || this.state.running) return
		const reserved = this.host.create()
		this.reserved = reserved
		void reserved.catch(() => {
			if (this.reserved === reserved) this.reserved = undefined
		})
	}

	/** Borrow the reservation without consuming it or adding a conversation turn. */
	async preparedId(): Promise<string | undefined> {
		if (this.closed || this.state.running || this.continuation) return
		if (this.session) return this.session
		this.prepare()
		const pending = this.reserved
		const ready = await pending
		return !this.closed && !this.state.running && this.reserved === pending ? ready?.id : undefined
	}

	discardPreparation() {
		const reserved = this.reserved
		this.reserved = undefined
		if (reserved) void reserved.then(({ id }) => this.host.release(id)).catch(() => undefined)
	}

	/** What a voice that ended by itself last answered stays on the bar, as a task's answer does. */
	keepAnswer({ result, error }: Pick<ControlBarState, 'result' | 'error'>) {
		if (this.state.running || this.state.approval || (!result && !error)) return
		this.paint({ running: false, ...(result ? { result } : {}), ...(error ? { error } : {}) })
	}

	/** The person's next request is under way, so what the last task said leaves the bar. */
	retireResult() {
		if (this.closed || this.current.running || !this.current.result) return
		const { result: _read, ...rest } = this.current
		this.paint(rest)
	}

	/** Resolve a local answer without starting a model or computer task. */
	async showReply(resolve: () => Promise<string>, remember = true): Promise<void> {
		if (this.closed || this.state.running || this.continuation)
			throw new ExpectedHostAnswer('A computer task is already running.')
		const epoch = ++this.epoch
		this.phase = 'local'
		this.awaitingTurn = false
		this.paint({ running: true, step: 'Checking…' })
		const result = await resolve()
		if (this.closed || epoch !== this.epoch) return
		if (remember) this.answers.add(result)
		this.paint({ running: false, result })
	}

	async send(input: unknown, point?: LiveScreenPoint, source?: 'live'): Promise<void> {
		if (this.closed || this.state.running || this.continuation)
			throw new ExpectedHostAnswer('A computer task is already running.')
		if (typeof input !== 'string' || !input.trim() || input.length > 4000)
			throw new ExpectedHostAnswer('Enter a task of up to 4,000 characters.')
		const epoch = ++this.epoch
		this.phase = 'host'
		this.awaitingTurn = true
		this.hostIdle = false
		this.acted = false
		this.stepWentOut = false
		this.calls.clear()
		this.live = source === 'live'
		this.selection = point ? 'pending' : undefined
		this.press =
			point && !point.draft && !point.following && this.host.fullAccess?.() === true
				? 'asked'
				: undefined
		this.fieldDraft = !!point?.draft && !point.clickId && !point.following
		this.paint({ running: true })
		this.sending = true
		try {
			if (!this.session) {
				const opening = this.reserved ?? this.host.create()
				this.reserved = undefined
				const { id } = await opening
				if (epoch !== this.epoch) {
					await this.host.release(id)
					return
				}
				this.session = id
			}
			if (point) {
				if (!selectionCurrent(point))
					throw new ExpectedHostAnswer('The display changed. Please repeat the request.')
				await this.host.send(this.session, input.trim(), point)
			} else await this.host.send(this.session, input.trim())
			if (epoch !== this.epoch) return
			this.sending = false
			this.takeBack()
		} catch (error) {
			if (epoch !== this.epoch) return
			this.sending = false
			this.giveUp('dropped')
			this.awaitingTurn = false
			const message =
				error instanceof ExpectedHostAnswer
					? error.message
					: 'Could not start the computer task. Check your project and model.'
			// A screen that changed under a live step: the voice model looks again.
			const quiet = this.live && message.endsWith(askAgain)
			this.paint({ running: false, ...(quiet ? {} : { error: message }) })
			throw new ExpectedHostAnswer(message)
		}
	}

	/**
	 * Takes back a task that has done nothing yet: it is stopped, and once it is really over
	 * `request()` is sent in its place. Undefined where that cannot be: something was done, a card
	 * waits for the person, or no typed or dictated task is under way.
	 */
	restart(request: () => string | undefined): Promise<RestartOutcome> | undefined {
		if (
			this.closed ||
			this.restarting ||
			this.acted ||
			!this.current.running ||
			this.current.approval ||
			this.current.error ||
			this.phase !== 'host' ||
			!this.awaitingTurn ||
			this.live ||
			this.selection ||
			this.fieldDraft
		)
			return
		return new Promise((done) => {
			this.restarting = { request, done, ended: false, idle: this.hostIdle }
			this.takeBack()
		})
	}

	// Cancels the turn being taken back, once the engine has it and no call of it is still running.
	// The bar keeps showing work throughout: nothing is painted, so no queued request goes in between.
	private takeBack() {
		if (!this.restarting || this.phase !== 'host' || this.sending || this.calls.size) return
		if (!this.session) return
		const epoch = this.epoch
		this.phase = 'stopping'
		void this.host.cancel(this.session).catch(() => {
			if (epoch !== this.epoch || !this.current.running) return
			this.phase = 'host'
			this.giveUp('dropped')
			this.paint({ running: true, error: 'Could not stop the task. Try again.' })
		})
	}

	private sendAgain() {
		const restart = this.restarting
		if (!restart) return
		// The host says it is idle from inside the step that lets the turn go, and takes a request
		// only once that step is over. Whatever gives the task up in between still does.
		queueMicrotask(() => {
			if (this.restarting !== restart) return
			this.restarting = undefined
			this.phase = 'host'
			this.awaitingTurn = false
			this.host.settled?.()
			const request = restart.request()
			if (request === undefined) {
				this.paint({ running: false })
				restart.done('dropped')
				return
			}
			this.current = { running: false }
			// A failure to start it is shown by `send` itself.
			void this.send(request).catch(() => undefined)
			restart.done('sent')
		})
	}

	private giveUp(outcome: RestartOutcome) {
		const restart = this.restarting
		this.restarting = undefined
		restart?.done(outcome)
	}

	// What the task has done: a look changes nothing, everything else might.
	private noteWork(event: DesktopEvent, id: string) {
		if (event.kind === 'permission') {
			if (event.request.sessionId === id) this.giveUp('refused')
			return
		}
		if (!('sessionId' in event) || event.sessionId !== id) return
		let done = false
		if (event.kind === 'computer-step') done = event.step.verdict !== 'looked'
		else if (event.kind === 'computer-pointer') done = event.point.kind !== 'move'
		else if (event.kind === 'update' && event.update.kind === 'tool_call') {
			const { title, toolCallId, status } = event.update
			// A call that failed or was refused outweighs the steps that went out before it, and its
			// own step that stopped partway.
			if (title === COMPUTER_USE_TOOL_NAME && status === 'failed') this.stepWentOut = false
			if (title !== COMPUTER_USE_TOOL_NAME) done = true
			else if (status === 'pending') this.calls.add(toolCallId)
			else if (this.calls.delete(toolCallId)) this.takeBack()
		}
		if (!done) return
		this.acted = true
		this.giveUp('refused')
	}

	observe(event: DesktopEvent) {
		const id = this.session
		if (!id || this.closed) return
		this.noteWork(event, id)
		if (event.kind === 'computer-step') {
			const { action, app, control, verdict } = event.step
			// A look changes nothing and is no step of the work.
			if (event.sessionId === id && verdict !== 'looked') {
				this.stepWentOut = verdict === 'confirmed' || verdict === 'sent'
				this.host.kept?.(
					verdict === 'confirmed' ? 'done' : verdict === 'sent' ? 'sent' : 'unsure',
					`${action}${control ? ` “${control}”` : ''}${app ? ` in ${app}` : ''}${verdict === 'not_sent' || verdict === 'failed' ? ' (did not happen)' : ''}`,
				)
			}
			return
		}
		if (event.kind === 'conversation-removed' && event.sessionId === id) {
			this.giveUp('dropped')
			this.session = undefined
			this.endedTurns.clear()
			this.awaitingTurn = false
			if (this.phase !== 'local')
				this.paint({ running: false, error: 'The computer session has ended.' })
			this.finish('failed')
			return
		}
		// Retire every terminal identity on this private session, including
		// late events while idle. An old activation must never release a
		// different request just because another turn finished in between.
		if (event.kind === 'update' && event.sessionId === id && event.update.kind === 'turn_ended') {
			const turn = event.update.turnId
			if (turn) {
				if (this.endedTurns.has(turn)) return
				this.endedTurns.add(turn)
			}
		}
		// The private session is reused. A late permission or answer must not
		// revive a stopped turn or overwrite a local reply.
		if (this.phase === 'local') return
		// A turn that ends by itself while it is being taken back is over too: it is sent again.
		if (
			this.restarting &&
			event.kind === 'update' &&
			event.sessionId === id &&
			event.update.kind === 'turn_ended'
		)
			this.phase = 'stopping'
		if (this.continuation) {
			if (event.kind !== 'state' || event.sessionId !== id) return
			if (event.error || event.queued.length) {
				if (event.error) this.paint({ ...this.current, error: event.error })
				this.finish('failed')
			} else if (!event.running) {
				this.hostIdle = true
				this.finish(this.continuation.outcome, this.continuation.appName)
			}
			return
		}
		if (this.phase === 'stopping') {
			const restart = this.restarting
			if (restart) {
				if (!('sessionId' in event) || event.sessionId !== id) return
				if (event.kind === 'state' && !event.running && !event.queued.length) restart.idle = true
				else if (event.kind === 'update' && event.update.kind === 'turn_ended') restart.ended = true
				if (restart.ended && restart.idle) this.sendAgain()
				return
			}
			if (
				this.current.running &&
				'sessionId' in event &&
				event.sessionId === id &&
				((event.kind === 'state' && !event.running) ||
					(event.kind === 'update' && event.update.kind === 'turn_ended'))
			) {
				const terminal =
					event.kind === 'update' && event.update.kind === 'turn_ended' ? event.update : undefined
				this.paint({ running: false, error: this.current.error })
				this.finish(
					terminal?.stopReason === 'cancelled' && !terminal.error ? 'cancelled' : 'failed',
				)
			}
			return
		}
		if (event.kind === 'permission') {
			if (event.request.sessionId !== id) return
			const questions = event.request.question?.questions
			const q = questions?.[0]
			if (
				questions?.length === 1 &&
				q?.id === 'computer-use-other-provider' &&
				!q.multiSelect &&
				!q.allowFreeText &&
				q.options.length === 2
			) {
				const allow = q.options.find((o) => o.id === 'allow')
				const keep = q.options.find((o) => o.id === 'keep')
				if (allow && keep) {
					this.paint({
						running: true,
						approval: {
							id: event.request.id,
							title: q.question,
							detail: [allow.description, keep.description].filter(Boolean).join(' '),
							once: false,
							provider: { allow: allow.label, keep: keep.label },
						},
					})
					return
				}
			}
			const approval = this.host.approval(id)
			if (!approval) {
				// A compact card cannot safely represent arbitrary commands or questions.
				this.stop('This task needs a different kind of approval. Try it in a conversation.')
				return
			}
			this.paint({ running: true, approval })
			return
		}
		if (!('sessionId' in event) || event.sessionId !== id) return
		if (event.kind === 'computer-pointer') {
			// AXPress may take effect before the native receipt arrives. The
			// preview marks this risk, but never proves that the click landed.
			if (this.awaitingTurn && this.selection === 'pending') this.selection = 'pointing'
			// Reported only after both mouse events were posted.
			if (this.awaitingTurn && this.press && event.point.kind === 'control') this.press = 'sent'
		} else if (event.kind === 'activity') {
			if (!this.current.running || this.current.approval || this.current.error) return
			const step = activitySteps[event.phase]
			if (step !== this.current.step)
				this.paint({ running: true, step, paused: event.phase === 'computer-paused' })
		} else if (event.kind === 'permission-cleared') {
			this.paint({ ...this.current, approval: this.host.approval(id) })
		} else if (event.kind === 'state') {
			// A generic late "try again" from the host could undo a toggle.
			if (this.selection === 'uncertain') return
			this.hostIdle = !event.running && !event.queued.length
			// Idle can overtake the matching turn_ended. Keep the session reserved
			// so a new request cannot inherit the pending receipt.
			if (this.awaitingTurn && this.hostIdle && !event.error && !this.current.error) return
			this.paint({
				running: event.running,
				...(event.running
					? {
							approval: this.current.approval,
							// The operator can still be releasing a failed turn after
							// turn_ended. Only a new send should clear its error.
							...(!this.awaitingTurn && this.current.error ? { error: this.current.error } : {}),
						}
					: {
							result: this.current.result,
							error: event.error || this.current.error,
						}),
			})
			if (!event.running && this.awaitingTurn && (this.current.error || event.queued.length)) {
				this.awaitingTurn = false
				this.finish('failed')
			}
		} else if (event.kind === 'update' && event.update.kind === 'turn_ended') {
			const { turnId, stopReason, result, error, panelReport } = event.update
			if (!this.awaitingTurn) return
			this.awaitingTurn = false
			// The engine itself cancelled the turn, as when it reads Escape before this app does.
			const cancelled = stopReason === 'cancelled' && !error && !this.current.error
			if (cancelled) this.host.stopped?.()
			// The press went out before the turn was cut short. Asking to check it again
			// would invite a second press of a control that already reacted.
			if (stopReason !== 'end_turn' && this.press === 'sent') {
				this.settleClick(clickSent)
				this.noteUnverified('voiceWindowClickSent')
				this.finish('delivered')
				return
			}
			// The engine can interrupt a live selection before its first pointer
			// event reaches the bar. Its generic retry advice is unsafe for a toggle.
			if (
				stopReason !== 'end_turn' &&
				(this.selection === 'pointing' ||
					(this.selection === 'pending' && event.update.reason === 'stopped_by_engine' && !error))
			) {
				this.selection = 'uncertain'
				this.host.settled?.()
				this.paint({
					running: false,
					...(this.live && !this.fieldDraft ? {} : { error: this.unverifiedInput() }),
				})
				this.noteUnverified('voiceReceiptInterrupted')
				this.host.finished?.('unverified')
				return
			}
			const answer = result?.trim()
			const local = turnId && (panelReport === 'app' || panelReport === 'window')
			// A claim nothing confirms, and a target that has to be named again, are not told in a live
			// session: the voice model hears how the step went.
			const warning =
				stopReason === 'end_turn' && !local && answer ? panelActionWarning(answer) : undefined
			const issue =
				this.current.error ||
				error ||
				(stopReason === 'cancelled'
					? TASK_STOPPED
					: stopReason !== 'end_turn'
						? unfinishedTask
						: warning)
			// Cursor, inline result and recall share one admission decision.
			if (issue) {
				this.host.settled?.()
				// Nor how a task ended, stopped or not: the person knows they stopped it, and the model hears
				// the rest.
				const quiet =
					this.live &&
					(issue === warning ||
						issue === TASK_STOPPED ||
						issue === unfinishedTask ||
						liveRepeatRefusals.has(issue))
				// A draft may be in the field all the same: the person has to hear that, or the next try can
				// put it there twice.
				const draftUnknown = quiet && this.fieldDraft && !liveRepeatRefusals.has(issue)
				this.paint({
					running: false,
					...(draftUnknown ? { error: this.unverifiedInput() } : quiet ? {} : { error: issue }),
				})
				// The words of a claim are kept off the bar, and the steps still say the task ran.
				if (
					issue === warning &&
					this.live &&
					!this.fieldDraft &&
					this.stepWentOut &&
					turnId?.trim() &&
					panelReport === undefined &&
					event.update.panelAppFrontmost === undefined &&
					event.update.panelAppName === undefined &&
					event.update.panelEffect === undefined &&
					event.update.panelToggleOff === undefined
				) {
					this.noteUnverified('voiceReceiptTextOnly')
					this.finish('delivered')
				} else this.host.finished?.('failed')
				return
			}
			if (!answer) {
				if (this.selection) this.selection = 'uncertain'
				this.host.settled?.()
				this.paint({
					running: false,
					...(this.live && !this.fieldDraft
						? {}
						: {
								error: this.selection ? this.unverifiedInput() : 'The task ended without a result.',
							}),
				})
				// ACP distinguishes an omitted result from an explicitly cleared answer.
				this.noteUnverified(result === undefined ? 'voiceReceiptNoResult' : 'voiceReceiptEmpty')
				this.finish('unverified')
				return
			}
			// Opening an app is never proof of a click. Only a local foreground
			// check, bound to the terminal tool receipt, can release a new request.
			const activated =
				local &&
				panelReport === 'app' &&
				typeof turnId === 'string' &&
				turnId.trim() &&
				error === undefined &&
				!this.selection &&
				event.update.panelAppFrontmost === true &&
				event.update.panelDraftInserted === undefined &&
				event.update.panelEffect === undefined &&
				event.update.panelToggleOff === undefined
			const name = event.update.panelAppName
			const app =
				activated &&
				typeof name === 'string' &&
				name.length <= 64 &&
				name === name.trim() &&
				/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(name)
					? name
					: undefined
			// Only a matching local receipt can retire a routine visual acknowledgement.
			// Keep factual answers, draft status and warnings in the UI and recall.
			const { panelEffect, panelToggleOff } = event.update
			const quietLaunch =
				app && (result === `${app} is in front.` || result === `${app} öne geldi.`)
			const quietControl =
				local &&
				panelReport === 'window' &&
				turnId.trim() &&
				!this.fieldDraft &&
				event.update.panelDraftInserted === undefined &&
				event.update.panelAppFrontmost === undefined &&
				event.update.panelAppName === undefined &&
				routineControlResult(result, panelEffect, panelToggleOff)
			// The words are in the field, and the host read them back there.
			const insertedDraft =
				this.fieldDraft &&
				local &&
				panelReport === 'window' &&
				event.update.panelDraftInserted === true &&
				panelEffect === undefined &&
				event.update.panelAppFrontmost === undefined &&
				panelToggleOff === undefined
			// The person's own key or button held a live click back, and it was waited out: the voice model
			// looks again and nothing is shown, as nothing failed.
			const heldBack =
				!!this.live &&
				local &&
				panelReport === 'window' &&
				windowCause(result) === 'voiceWindowVisualInput'
			if (local && panelReport === 'window' && deliveredCauses.has(windowCause(result))) {
				this.settleClick(answer)
			} else if (
				heldBack ||
				(this.live &&
					local &&
					!this.fieldDraft &&
					panelReport === 'window' &&
					event.update.panelEffect === undefined &&
					event.update.panelToggleOff === undefined &&
					liveQuietCauses.has(windowCause(result)))
			) {
				this.host.settled?.()
				this.paint({ running: false })
			} else if (
				this.live &&
				(quietLaunch ||
					quietControl ||
					(insertedDraft && result === 'Draft inserted. Nothing was sent.'))
			) {
				this.host.settled?.(undefined, 'verified-action')
				this.paint({ running: false })
			} else {
				this.answers.add(answer)
				this.host.settled?.(answer)
				this.paint({ running: false, result: answer })
			}
			if (activated) return this.finish('activated', app)
			if (this.fieldDraft || event.update.panelDraftInserted !== undefined) {
				this.finish(insertedDraft ? 'reported' : 'unverified')
				return
			}
			const reported =
				local &&
				panelReport === 'window' &&
				event.update.panelAppFrontmost === undefined &&
				(event.update.panelEffect === 'selected' ||
					event.update.panelEffect === 'opened' ||
					(event.update.panelEffect === undefined && event.update.panelToggleOff === true))
			let outcome: TaskOutcome = reported ? 'reported' : 'unverified'
			if (!reported && this.live) {
				const noEffectMetadata =
					event.update.panelAppFrontmost === undefined &&
					event.update.panelAppName === undefined &&
					panelEffect === undefined &&
					panelToggleOff === undefined
				if (typeof turnId !== 'string' || !turnId.trim()) this.noteUnverified('voiceReceiptUnbound')
				// A bound answer without a local report may be a clarification or
				// a provider response. Its text cannot distinguish the two.
				else if (panelReport === undefined && error === undefined && noEffectMetadata) {
					this.noteUnverified('voiceReceiptTextOnly')
					// A task whose steps went out and that ended by itself ran. Told as failed, the whole of
					// it would be asked for again.
					if (this.stepWentOut) outcome = 'delivered'
				} else if (!local || error !== undefined) this.noteUnverified('voiceReceiptMissing')
				else if (panelReport === 'app') this.noteUnverified('voiceAppUnverified')
				else if (noEffectMetadata) {
					const cause = windowCause(result)
					this.noteUnverified(cause)
					if (deliveredCauses.has(cause)) outcome = 'delivered'
					else if (heldBack) outcome = 'outdated'
					// Asking which control was meant is shown, and nothing was clicked for it either.
					else if (refusedCauses.has(cause) || cause === 'voiceWindowNoMatch') outcome = 'refused'
				} else this.noteUnverified('voiceWindowUnverified')
			}
			this.finish(outcome)
		}
	}

	/** A click that went out. In a live session nothing is written about it: the pointer shows
	 * where it went, the screen shows what it did, and the voice model gets its result. */
	private settleClick(words: string) {
		if (this.live) {
			this.host.settled?.(undefined, 'verified-action')
			this.paint({ running: false })
			return
		}
		this.answers.add(words)
		this.host.settled?.(words)
		this.paint({ running: false, result: words })
	}

	private unverifiedInput() {
		return this.fieldDraft
			? 'I couldn’t verify the draft. Check the field before trying again.'
			: uncertainPress
	}

	answer(id: unknown, choice: unknown) {
		const approval = this.current.approval
		if (
			!this.session ||
			!approval ||
			approval.id !== id ||
			(choice !== 'allow' &&
				choice !== 'deny' &&
				!(choice === 'once' && approval.once) &&
				!(choice === 'always' && approval.always))
		)
			throw new ExpectedHostAnswer('This request is no longer available.')
		if (approval.provider)
			return this.host.provider(this.session, approval.id, choice === 'allow' ? 'allow' : 'keep')
		this.host.answer(this.session, approval.id, choice)
	}

	stop(reason = TASK_STOPPED) {
		if (this.restarting) {
			// A stop while the task is being taken back keeps it stopped: nothing is sent again.
			this.giveUp('dropped')
			if (this.phase === 'stopping') {
				this.awaitingTurn = false
				this.paint({ running: true, error: reason })
				return
			}
		}
		if (!this.closed && this.continuation) return this.finish('failed')
		if (this.closed || !this.current.running || this.phase === 'stopping') return
		const epoch = ++this.epoch
		this.awaitingTurn = false
		if (!this.session || this.phase === 'local') {
			this.paint({ running: false, error: reason })
			this.host.finished?.('failed')
			return
		}
		this.phase = 'stopping'
		this.paint({ running: true, error: reason })
		void this.host.cancel(this.session).catch(() => {
			if (epoch !== this.epoch || !this.current.running) return
			this.phase = 'host'
			this.paint({ running: true, error: 'Could not stop the task. Try again.' })
		})
	}

	close() {
		if (this.closed) return
		this.giveUp('dropped')
		this.closed = true
		this.continuation = undefined
		this.endedTurns.clear()
		this.answers.clear()
		this.discardPreparation()
		this.epoch++
		if (this.session) void this.host.release(this.session).catch(() => undefined)
	}
}
