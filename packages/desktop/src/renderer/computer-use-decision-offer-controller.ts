import type {
	DecisionModelTestResult,
	DecisionOfferAnswer,
	DecisionProgressView,
	DecisionSubscriptionView,
} from '../shared/decision-model-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import {
	type OfferPlan,
	planOffer,
	resultLine,
	subscriptionResultLine,
} from './computer-use-decision-offer-model.js'
import { downloadLine } from './decision-model-model.js'
import { plainErrorText } from './plain-error.js'
import { type SetupChatController, setupRecipeFor } from './setup-chat-controller.js'

export type OfferBridge = Pick<
	DesktopApi,
	| 'decisionOffer'
	| 'answerDecisionOffer'
	| 'decisionModel'
	| 'changeDecisionModel'
	| 'testDecisionModel'
	| 'getDecisionModel'
	| 'cancelDecisionModelGet'
	| 'onEvent'
	| 'decisionSetup'
	| 'checkDecisionSetup'
>

export type OfferStage =
	| { kind: 'hidden' }
	| { kind: 'ask'; setup?: string; subscription?: DecisionSubscriptionView }
	| { kind: 'checking' }
	| { kind: 'plan'; plan: OfferPlan }
	| { kind: 'working'; text: string }
	| { kind: 'done'; ok: boolean; text: string }

/**
 * The offer to set up a faster decision model, made once at the first computer-use step. It holds
 * no React. The steps: ask (Yes, Not now, Don't ask again), check this computer, then the plan the
 * check leads to; a download starts only on the person's second yes, which names the size. Computer
 * use is never held up by any of it.
 */
export class ComputerUseDecisionOfferController {
	state: { stage: OfferStage } = { stage: { kind: 'hidden' } }
	private readonly listeners = new Set<() => void>()
	private live = true
	private considered = false
	/** Conversations in which the host reported a computer-use run in this app session. */
	private readonly ranLive = new Set<string>()
	private open: string | undefined
	private running = false
	private downloading: string | undefined
	/** The one event listener (`attach`) and, while a download runs, who gets its progress events. */
	private stopWatching: (() => void) | undefined
	private onProgress: ((event: DecisionProgressView) => void) | undefined

	constructor(
		private readonly bridge: Partial<OfferBridge> | undefined,
		/** "Set it up for me": hands the job to a conversation; the offer card closes without an answer. */
		private readonly setupChat?: SetupChatController,
	) {}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}
	getState = () => this.state

	private set(stage: OfferStage): void {
		if (!this.live) return
		this.state = { stage }
		for (const listener of [...this.listeners]) listener()
	}

	/**
	 * The page is on screen: listen for the host's live computer-use events. Safe to call again after
	 * `dispose` (React mounts, unmounts and mounts again in development), and the returned function
	 * is `dispose`.
	 */
	attach(): () => void {
		this.live = true
		this.stopWatching?.()
		this.stopWatching = this.bridge?.onEvent?.((event) => {
			if (event.kind === 'decision-progress') {
				this.onProgress?.(event)
				return
			}
			if (
				event.kind !== 'computer-backend' &&
				event.kind !== 'computer-step' &&
				event.kind !== 'computer-frame'
			)
				return
			this.ranLive.add(event.sessionId)
			this.maybeConsider()
		})
		return () => this.dispose()
	}

	/**
	 * Which conversation is open and whether its reply is still being written. The engine is asked
	 * once, after the reply, and only for a conversation whose computer use the host reported live in
	 * this app session; opening an old conversation that has computer history asks nothing.
	 */
	focus(sessionId: string | undefined, running: boolean): void {
		this.open = sessionId
		this.running = running
		this.maybeConsider()
	}

	private maybeConsider(): void {
		if (this.open !== undefined && !this.running && this.ranLive.has(this.open))
			void this.consider()
	}

	/** The page is gone: a download that runs stops with it. */
	dispose(): void {
		this.stopWatching?.()
		this.stopWatching = undefined
		if (this.downloading)
			void this.bridge?.cancelDecisionModelGet?.(this.downloading)?.catch?.(() => {})
		this.live = false
		this.onProgress = undefined
		this.listeners.clear()
	}

	/**
	 * Computer use ran in an open conversation: ask the engine once whether the offer is due. An
	 * engine that cannot say, or that says no, leaves the card hidden.
	 */
	consider = async (): Promise<void> => {
		if (this.considered || !this.bridge?.decisionOffer || !this.bridge.decisionModel) return
		this.considered = true
		try {
			const due = await this.bridge.decisionOffer(this.open)
			if (!due?.due || this.state.stage.kind !== 'hidden') return
			// A plain read (no PowerShell): does the engine offer to set this computer up for the person?
			let setup: string | undefined
			let subscription: DecisionSubscriptionView | undefined
			try {
				const view = await this.bridge.decisionModel()
				setup = setupRecipeFor(view, this.bridge)
				// A subscription that is signed in answers the offer by itself: no machine check.
				subscription = view?.subscriptions?.[0]
			} catch {
				// Without the read the offer is made without that choice.
			}
			if (this.state.stage.kind === 'hidden')
				this.set({
					kind: 'ask',
					// "Set it up for me" is the local path: with a plan to use, it waits behind "On this computer instead".
					...(setup && !subscription ? { setup } : {}),
					...(subscription ? { subscription } : {}),
				})
		} catch {
			// An engine that cannot answer asks nothing.
		}
	}

	private async remember(answer: DecisionOfferAnswer): Promise<void> {
		try {
			await this.bridge?.answerDecisionOffer?.(answer)
		} catch {
			// An unwritable record costs one more question, never a lost answer.
		}
	}

	notNow = async (): Promise<void> => {
		this.set({ kind: 'hidden' })
		await this.remember('later')
	}
	never = async (): Promise<void> => {
		this.set({ kind: 'hidden' })
		await this.remember('never')
	}
	/** Closing the card at any later step is a Not now. */
	close = async (): Promise<void> => {
		if (this.downloading) await this.cancel()
		await this.notNow()
	}

	yes = async (): Promise<void> => {
		this.set({ kind: 'checking' })
		// Said yes, so it is not asked again at once; a connected model ends the offer for good, and
		// a person who leaves without one is asked again after a day.
		void this.remember('later')
		try {
			// The fuller look at this computer (another make of card, which on Windows starts PowerShell)
			// is made now, because the person said yes to a check.
			const view = await this.bridge?.decisionModel?.({ otherGpu: true })
			if (!this.live) return
			if (!view) {
				this.set({
					kind: 'done',
					ok: false,
					text: 'This version of Namzu cannot set up a decision model here.',
				})
				return
			}
			this.set({ kind: 'plan', plan: planOffer(view) })
		} catch (failure) {
			this.set({
				kind: 'done',
				ok: false,
				text: `${plainErrorText(failure, 'check this computer')} Computer use works as before.`,
			})
		}
	}

	/**
	 * Yes, use the subscription: connect it with one confirm (no key, nothing to download), test it,
	 * and say how fast it answered.
	 */
	useSubscription = async (): Promise<void> => {
		const stage = this.state.stage
		if (stage.kind !== 'ask' || !stage.subscription) return
		const found = stage.subscription
		this.set({ kind: 'working', text: `Connecting your ${found.label} and testing it…` })
		// Said yes, so it is not asked again at once; a connected model ends the offer for good.
		void this.remember('later')
		try {
			await this.bridge?.changeDecisionModel?.({ place: 'subscription', route: found.route })
			let test: DecisionModelTestResult
			try {
				test = (await this.bridge?.testDecisionModel?.()) ?? {
					ok: false,
					uncalibrated: false,
					text: 'The test gave no answer.',
				}
			} catch (failure) {
				test = { ok: false, uncalibrated: false, text: plainErrorText(failure, 'run the test') }
			}
			if (!this.live) return
			const line = subscriptionResultLine(found.label, test)
			this.set({ kind: 'done', ok: line.ok, text: line.text })
		} catch (failure) {
			this.set({
				kind: 'done',
				ok: false,
				text: `${plainErrorText(failure, 'save the decision model')} Computer use works as before.`,
			})
		}
	}

	/**
	 * "Set it up for me": the job goes to a new conversation (asked step by step there). The card hands
	 * over to the shared job state; the offer asks again tomorrow if the job is not finished, and
	 * "don't ask again" is never written.
	 */
	setUp = async (recipe: string): Promise<void> => {
		this.set({ kind: 'hidden' })
		await this.setupChat?.start(recipe, { remember: true })
	}

	/** The person's second yes: use the model that is here, or download the one that was named. */
	confirm = async (): Promise<void> => {
		const stage = this.state.stage
		if (stage.kind !== 'plan') return
		const plan = stage.plan
		if (plan.kind === 'use') await this.connect(plan.model.label, plan.url, plan.name)
		else if (plan.kind === 'get') await this.download(plan)
	}

	private async download(plan: Extract<OfferPlan, { kind: 'get' }>): Promise<void> {
		const get = this.bridge?.getDecisionModel
		if (!get) return
		const id = plan.model.id
		this.downloading = id
		this.set({ kind: 'working', text: downloadLine(plan.model.label) })
		this.onProgress = (event) => {
			if (event.id !== id) return
			this.set({
				kind: 'working',
				text: downloadLine(plan.model.label, {
					percent: event.percent,
					completedBytes: event.completedBytes,
					totalBytes: event.totalBytes,
				}),
			})
		}
		try {
			const result = await get({ id, url: plan.url, confirmed: true })
			if (!this.live) return
			if (result.cancelled) {
				this.set({ kind: 'hidden' })
				return
			}
			if (!result.ok || !result.name) {
				this.set({
					kind: 'done',
					ok: false,
					text: `${result.text} Nothing was saved, and computer use works as before.`,
				})
				return
			}
			this.downloading = undefined
			await this.connect(plan.model.label, plan.url, result.name)
		} catch (failure) {
			this.set({
				kind: 'done',
				ok: false,
				text: `${plainErrorText(failure, 'download the model')} Nothing was saved, and computer use works as before.`,
			})
		} finally {
			this.downloading = undefined
			this.onProgress = undefined
		}
	}

	/** Save the connection, then ask the model one cheap question and say how it went. */
	private async connect(label: string, url: string, name: string): Promise<void> {
		this.set({ kind: 'working', text: `Connecting ${label} and testing it…` })
		try {
			await this.bridge?.changeDecisionModel?.({ place: 'local', url, model: name })
			let test: DecisionModelTestResult | undefined
			try {
				// A model loads on its first question: that step has its own long wait.
				const loaded = await this.bridge?.testDecisionModel?.({ warm: true })
				test = loaded && !loaded.ok ? loaded : await this.bridge?.testDecisionModel?.()
			} catch (failure) {
				test = { ok: false, uncalibrated: false, text: plainErrorText(failure, 'run the test') }
			}
			if (!this.live) return
			const line = resultLine(
				label,
				test ?? { ok: false, uncalibrated: false, text: 'The test gave no answer.' },
			)
			this.set({ kind: 'done', ok: line.ok, text: line.text })
		} catch (failure) {
			this.set({
				kind: 'done',
				ok: false,
				text: `${plainErrorText(failure, 'save the decision model')} Computer use works as before.`,
			})
		}
	}

	cancel = async (): Promise<void> => {
		const id = this.downloading
		if (!id) return
		this.downloading = undefined
		await this.bridge?.cancelDecisionModelGet?.(id)?.catch?.(() => {})
	}

	/** The result is read; the card goes. */
	dismissDone = (): void => this.set({ kind: 'hidden' })
}
