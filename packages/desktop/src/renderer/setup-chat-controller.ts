import type {
	DecisionModelView,
	DecisionOfferAnswer,
	DecisionSetupCheck,
	DecisionSetupStart,
} from '../shared/decision-model-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

/**
 * "Set it up for me": a job handed to a conversation instead of done inside the app. The engine
 * writes the prepared message from this computer's facts; the app opens a new conversation that is
 * always ask-first, sends it, and then only watches the engine (never the agent's words) until the
 * recommended model shows up on a local server. The engine connects and tests it and says one line.
 * No React here: the offer card and the Settings section share one controller.
 */

export type SetupChatBridge = Pick<
	DesktopApi,
	'decisionSetup' | 'checkDecisionSetup' | 'answerDecisionOffer'
>

/** What the app gives the controller: the conversation side of the job. */
export interface SetupChatHost {
	/** Opens a new conversation, titles it, and sends the message ask-first. Resolves its id. */
	startConversation(start: DecisionSetupStart): Promise<string | undefined>
	/** Brings that conversation to the front. */
	openConversation(sessionId: string): void
	/** Whether the conversation's turn is still running, and the last error it ended with. */
	turn(sessionId: string): { running: boolean; error?: string }
	/** Whether the app is on screen: a hidden page does not poll. */
	visible(): boolean
	/** Whether the conversation still exists (not closed or deleted); absent reads as always there. */
	present?(sessionId: string): boolean
}

export type SetupChatState =
	| { kind: 'idle' }
	| { kind: 'starting' }
	| { kind: 'working'; sessionId: string; recipe: string; modelId: string; text: string }
	| { kind: 'found'; sessionId: string; recipe: string; modelId: string; text: string }
	| { kind: 'done'; ok: true; text: string; sessionId?: string }
	| { kind: 'failed'; text: string; sessionId?: string; recipe: string }

export const SETUP_POLL_MS = 3_000
// The idle grace and the longest watch come from the engine with the start (one definition, in
// @namzu/decision), so this page and the terminal cannot drift apart.

export const SETUP_UNAVAILABLE = 'This version of Namzu cannot set this up here.'

export interface SetupChatTimers {
	setInterval(handler: () => void, ms: number): unknown
	clearInterval(handle: unknown): void
	now(): number
}

const realTimers: SetupChatTimers = {
	setInterval: (handler, ms) => setInterval(handler, ms),
	clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
	now: () => Date.now(),
}

/** Whether the button shows for this read of the engine: it names a recipe, and the bridge can run it. */
export function setupRecipeFor(
	view: DecisionModelView | null | undefined,
	bridge: Partial<SetupChatBridge> | undefined,
): string | undefined {
	if (!view || view.place !== 'off' || view.switchedOff) return undefined
	if (!bridge?.decisionSetup || !bridge.checkDecisionSetup) return undefined
	return view.setupRecipe
}

export class SetupChatController {
	state: { value: SetupChatState } = { value: { kind: 'idle' } }
	private readonly listeners = new Set<() => void>()
	private startedAt = 0
	private sawRunning = false
	private sawPresent = false
	private idleSince: number | undefined
	private timer: unknown
	private checking = false
	private live = true
	private generation = 0
	private idleGraceMs = 0
	private maxWatchMs = 0
	/** Names the running job to the engine, so a cancel can tell it to save nothing for it. */
	private job: string | undefined

	constructor(
		private readonly bridge: Partial<SetupChatBridge> | undefined,
		private host: SetupChatHost | undefined,
		private readonly timers: SetupChatTimers = realTimers,
	) {}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
	getState = () => this.state

	/** The app gives the conversation side once it has it; the controller is made before it. */
	connect(host: SetupChatHost | undefined): void {
		this.host = host
	}

	private set(value: SetupChatState): void {
		if (!this.live) return
		this.state = { value }
		for (const listener of [...this.listeners]) listener()
	}

	private stopTimer(): void {
		if (this.timer !== undefined) this.timers.clearInterval(this.timer)
		this.timer = undefined
	}

	/** The page is gone: nothing keeps asking the engine. */
	dispose(): void {
		this.stopTimer()
		this.live = false
	}

	/** The page is back on screen (React mounts twice in development). */
	attach(): () => void {
		this.live = true
		return () => this.dispose()
	}

	private async remember(answer: DecisionOfferAnswer): Promise<void> {
		try {
			await this.bridge?.answerDecisionOffer?.(answer)
		} catch {
			// An unwritable record costs one more question, never the job.
		}
	}

	/**
	 * The person clicked "Set it up for me". The click is the consent to start; every install command
	 * is asked step by step in the conversation. `remember`: the offer card (not Settings) asks again
	 * tomorrow if the job is left unfinished, and never writes "don't ask again".
	 */
	start = async (recipe: string, options: { remember?: boolean } = {}): Promise<void> => {
		const kind = this.state.value.kind
		if (kind === 'starting' || kind === 'working') return
		const run = ++this.generation
		this.set({ kind: 'starting' })
		if (options.remember) void this.remember('later')
		let start: DecisionSetupStart | null
		try {
			start = (await this.bridge?.decisionSetup?.(recipe)) ?? null
		} catch (failure) {
			if (run !== this.generation) return
			this.set({
				kind: 'failed',
				recipe,
				text: this.failureText(plainErrorText(failure, 'prepare the setup')),
			})
			return
		}
		if (run !== this.generation) return
		if (!start || !this.host) {
			this.set({ kind: 'failed', recipe, text: this.failureText(SETUP_UNAVAILABLE) })
			return
		}
		let sessionId: string | undefined
		try {
			sessionId = await this.host.startConversation(start)
		} catch (failure) {
			if (run !== this.generation) return
			this.set({
				kind: 'failed',
				recipe,
				text: this.failureText(plainErrorText(failure, 'open the conversation')),
			})
			return
		}
		if (run !== this.generation) return
		if (!sessionId) {
			this.set({
				kind: 'failed',
				recipe,
				text: this.failureText('the conversation did not open'),
			})
			return
		}
		this.startedAt = this.timers.now()
		this.idleGraceMs = start.idleGraceMs
		this.maxWatchMs = start.maxWatchMs
		this.job = `setup-${run}-${this.startedAt}`
		this.sawRunning = false
		this.sawPresent = false
		this.idleSince = undefined
		this.set({
			kind: 'working',
			sessionId,
			recipe,
			modelId: start.model.id,
			text: start.workingLine,
		})
		this.stopTimer()
		this.timer = this.timers.setInterval(() => void this.tick(false), SETUP_POLL_MS)
	}

	/** One reason line in the words of a failure. */
	private failureText(reason: string, saved: 'nothing' | 'unknown' = 'nothing'): string {
		const clean = reason
			.replace(/\s+/g, ' ')
			.trim()
			.replace(/[.\s]+$/, '')
		// Only a failure from before any look at the engine can say nothing was saved; a look that
		// failed on the way may have saved the connection already.
		return saved === 'nothing'
			? `Setup did not finish: ${clean}. Nothing was changed in Namzu.`
			: `Setup did not finish: ${clean}. Look in Settings, Decision model, to see what is connected.`
	}

	/** "Check it": look now, whether or not the page is shown or a look is due. */
	checkNow = (): Promise<void> => this.tick(true)

	/**
	 * One look at the engine. Only while the page is shown (a poll never runs for a hidden window),
	 * one at a time. The conversation having ended with an error, or fifteen minutes passing after it
	 * ended, makes the look ask for the failure line; a model that appeared meanwhile still wins.
	 */
	private async tick(force: boolean): Promise<void> {
		const current = this.state.value
		if (current.kind !== 'working' || this.checking) return
		if (!force && !this.host?.visible()) return
		this.checking = true
		const run = this.generation
		try {
			const now = this.timers.now()
			const turn = this.host?.turn(current.sessionId) ?? { running: false }
			const present = this.host?.present?.(current.sessionId) ?? true
			if (present) this.sawPresent = true
			else if (this.sawPresent) {
				// The person closed or deleted the conversation: the job is theirs to restart.
				this.stopTimer()
				this.generation += 1
				this.set({ kind: 'idle' })
				return
			}
			if (turn.running) {
				this.sawRunning = true
				this.idleSince = undefined
			} else if (this.sawRunning && this.idleSince === undefined) this.idleSince = now
			const ended =
				!turn.running &&
				(Boolean(turn.error) ||
					(this.idleSince !== undefined && now - this.idleSince >= this.idleGraceMs))
			const timedOut = now - this.startedAt >= this.maxWatchMs
			const giveUp = ended
				? (turn.error ?? 'the conversation ended before the model was installed')
				: timedOut
					? 'the model did not appear within 30 minutes'
					: undefined
			let answer: DecisionSetupCheck | null
			try {
				answer =
					(await this.bridge?.checkDecisionSetup?.({
						recipe: current.recipe,
						model: current.modelId,
						...(this.job ? { job: this.job } : {}),
						...(giveUp ? { giveUp } : {}),
					})) ?? null
			} catch (failure) {
				// A look that failed is tried again at the next one, unless the conversation is over.
				if (giveUp && run === this.generation) {
					this.stopTimer()
					this.set({
						kind: 'failed',
						recipe: current.recipe,
						sessionId: current.sessionId,
						text: this.failureText(plainErrorText(failure, 'check the model'), 'unknown'),
					})
				}
				return
			}
			if (run !== this.generation || this.state.value.kind !== 'working') return
			if (!answer) {
				this.stopTimer()
				this.set({
					kind: 'failed',
					recipe: current.recipe,
					sessionId: current.sessionId,
					text: this.failureText(SETUP_UNAVAILABLE),
				})
				return
			}
			if (answer.state === 'waiting') return
			this.stopTimer()
			if (answer.state === 'found')
				this.set({
					kind: 'found',
					sessionId: current.sessionId,
					recipe: current.recipe,
					modelId: current.modelId,
					text: answer.text,
				})
			else if (answer.state === 'failed')
				this.set({
					kind: 'failed',
					recipe: current.recipe,
					sessionId: current.sessionId,
					text: answer.text,
				})
			else this.set({ kind: 'done', ok: true, text: answer.text, sessionId: current.sessionId })
		} finally {
			this.checking = false
		}
	}

	/**
	 * "Use it": the model appeared after the person connected something else, and they chose it. The
	 * engine connects and tests it now; the click is the consent that the first connection lacked.
	 */
	useFound = async (): Promise<void> => {
		const current = this.state.value
		if (current.kind !== 'found' || this.checking) return
		this.checking = true
		const run = this.generation
		try {
			let answer: DecisionSetupCheck | null
			try {
				answer =
					(await this.bridge?.checkDecisionSetup?.({
						recipe: current.recipe,
						model: current.modelId,
						...(this.job ? { job: this.job } : {}),
						use: true,
					})) ?? null
			} catch (failure) {
				if (run !== this.generation) return
				this.set({
					kind: 'failed',
					recipe: current.recipe,
					sessionId: current.sessionId,
					text: this.failureText(plainErrorText(failure, 'connect the model'), 'unknown'),
				})
				return
			}
			if (run !== this.generation || this.state.value.kind !== 'found') return
			if (!answer || answer.state === 'waiting' || answer.state === 'found') {
				this.set({
					kind: 'failed',
					recipe: current.recipe,
					sessionId: current.sessionId,
					text: this.failureText(SETUP_UNAVAILABLE),
				})
				return
			}
			if (answer.state === 'failed')
				this.set({
					kind: 'failed',
					recipe: current.recipe,
					sessionId: current.sessionId,
					text: answer.text,
				})
			else this.set({ kind: 'done', ok: true, text: answer.text, sessionId: current.sessionId })
		} finally {
			this.checking = false
		}
	}

	/** The person leaves the result line, or cancels the job while it works. */
	dismiss = (): void => {
		const current = this.state.value
		this.stopTimer()
		this.generation += 1
		// A look still running at the engine must not save after this: tell it, and ignore its answer.
		if (current.kind === 'working' && this.job)
			void Promise.resolve(
				this.bridge?.checkDecisionSetup?.({
					recipe: current.recipe,
					model: current.modelId,
					job: this.job,
					cancel: true,
				}),
			).catch(() => {})
		this.set({ kind: 'idle' })
	}

	/** "Open the conversation". */
	openConversation = (): void => {
		const current = this.state.value
		const sessionId =
			current.kind === 'working' ||
			current.kind === 'found' ||
			current.kind === 'done' ||
			current.kind === 'failed'
				? current.sessionId
				: undefined
		if (sessionId) this.host?.openConversation(sessionId)
	}

	/** "Try again": a new conversation, the old one left as it is. */
	tryAgain = async (): Promise<void> => {
		const current = this.state.value
		const recipe = current.kind === 'failed' ? current.recipe : undefined
		if (!recipe) return
		this.dismiss()
		await this.start(recipe)
	}
}

/**
 * Why a conversation's last turn went badly, from what the app already holds: the turn's own error,
 * else the last tool call that failed (by what it said). A turn that merely ended, or waits for an
 * approval, has no reason; the agent's own words are never read.
 */
export function setupFailureOf(
	thread:
		| {
				error?: string
				tools?: Record<string, { title: string; status: string; view?: unknown }>
		  }
		| undefined,
): { error?: string } {
	if (!thread) return {}
	if (thread.error) return { error: thread.error }
	const failed = Object.values(thread.tools ?? {})
		.filter((tool) => tool.status === 'failed')
		.at(-1)
	if (!failed) return {}
	const label = (failed.view as { label?: unknown } | undefined)?.label
	const said = typeof label === 'string' ? label.trim() : ''
	return { error: said ? `${failed.title}: ${said}` : `${failed.title} failed` }
}

/**
 * How the setup conversation sends: the person's usual options, with the permission mode forced to
 * ask-first (`prompt`). The person's default (Full access, Auto, accept edits) is not used here, and
 * nothing is added to any allowlist, so every command that installs or changes something shows its
 * normal approval card.
 */
export function setupSendOptions<T extends { permissionMode?: string }>(
	base: T,
	start: Pick<DecisionSetupStart, 'permissionMode'>,
): Omit<T, 'permissionMode'> & { permissionMode: 'prompt' } {
	return { ...base, permissionMode: start.permissionMode }
}

/** What opening the setup conversation asks of the app, so the order and the options can be tested. */
export interface SetupConversationDeps<Settings extends { permissionMode?: string }> {
	ready: boolean
	/** The person's usual options for a conversation (their default permission mode among them). */
	settings: Settings
	/** Opens a new empty conversation and resolves its id. */
	open(): Promise<string | undefined>
	/** Saves the conversation's choice and options. */
	save(
		id: string,
		options: Omit<Settings, 'permissionMode'> & { permissionMode: 'prompt' },
	): Promise<void>
	route(id: string): Promise<void>
	send(
		id: string,
		message: string,
		options: Omit<Settings, 'permissionMode'> & { permissionMode: 'prompt' },
	): Promise<void>
	/** The engine records the conversation once its first message is in: the title goes on then. */
	titleLater(id: string, title: string): void
}

/**
 * The conversation "Set it up for me" opens: new, saved and sent with the permission mode forced to
 * ask-first whatever the person's default is. Nothing here touches an allowlist.
 */
export async function startSetupConversation<Settings extends { permissionMode?: string }>(
	start: DecisionSetupStart,
	deps: SetupConversationDeps<Settings>,
): Promise<string | undefined> {
	if (!deps.ready) throw new Error('Choose a model for conversations first.')
	const id = await deps.open()
	if (!id) return undefined
	const options = setupSendOptions(deps.settings, start)
	await deps.save(id, options)
	await deps.route(id)
	await deps.send(id, start.message, options)
	deps.titleLater(id, start.title)
	return id
}
