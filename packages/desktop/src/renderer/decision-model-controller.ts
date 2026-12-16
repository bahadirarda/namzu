import type {
	DecisionModelChange,
	DecisionModelTestResult,
	DecisionModelView,
	DecisionPlace,
} from '../shared/decision-model-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { plainErrorText } from './plain-error.js'

export type DecisionModelBridge = Pick<
	DesktopApi,
	| 'decisionModel'
	| 'changeDecisionModel'
	| 'testDecisionModel'
	| 'getDecisionModel'
	| 'cancelDecisionModelGet'
	| 'onEvent'
>

export interface DecisionModelState {
	loading: boolean
	/** Null when this engine cannot say: the section is not drawn. */
	view: DecisionModelView | null
	/** The place chosen on screen: the engine's place until the person picks another. */
	place: DecisionPlace
	error?: string
	busy: boolean
	test?: DecisionModelTestResult
	testing: boolean
	/** What a running test is doing now, when it is more than asking: "Loading the model…". */
	testNote?: string
	/** The model being downloaded, by id. */
	getting?: string
	progress?: { percent: number; completedBytes: number; totalBytes: number }
	getResult?: { ok: boolean; text: string }
}

/**
 * Everything the Decision model section does besides drawing: it reads the section once, keeps the
 * newest answer, and goes through the engine bridge for every call. It holds no React, so the
 * rules that matter (a stale test result never lands, a failed switch puts the choice back, a
 * download stops with its page) are tested as plain code.
 */
export class DecisionModelController {
	state: DecisionModelState
	private readonly listeners = new Set<() => void>()
	private live = true
	private newest = 0
	private testSeq = 0
	/** Listens for download progress, only while a download runs. */
	private stopListening?: () => void

	constructor(
		private readonly bridge: Partial<DecisionModelBridge> | undefined,
		/** The conversation in front, so a pause is shown for it. */
		private readonly sessionId?: string,
	) {
		this.state = {
			loading: Boolean(bridge?.decisionModel),
			view: null,
			place: 'off',
			busy: false,
			testing: false,
		}
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	getState = (): DecisionModelState => this.state

	private set(patch: Partial<DecisionModelState>): void {
		if (!this.live) return
		this.state = { ...this.state, ...patch }
		for (const listener of [...this.listeners]) listener()
	}

	/**
	 * The place to show for a new answer: the engine's, unless it did not change since the last
	 * answer, in which case the person's own pick (not saved yet) stays.
	 */
	private follow(next: DecisionModelView | null): DecisionPlace {
		if (!next) return this.state.place
		return this.state.view?.place === next.place ? this.state.place : next.place
	}

	/** Reads the section. */
	start(): void {
		this.live = true
		this.reload()
	}

	/** The page is gone: a download that is running stops with it, and nothing is drawn after. */
	dispose(): void {
		const running = this.state.getting
		if (running) void this.bridge?.cancelDecisionModelGet?.(running)?.catch?.(() => {})
		this.live = false
		this.stopListening?.()
		this.stopListening = undefined
		this.listeners.clear()
	}

	reload = (): void => {
		const read = this.bridge?.decisionModel
		if (!read) {
			this.set({ loading: false })
			return
		}
		const mine = ++this.newest
		this.set({ loading: true })
		const asking = this.sessionId ? { sessionId: this.sessionId } : undefined
		read(asking).then(
			(next) => {
				if (!this.live || this.newest !== mine) return
				this.set({ view: next, place: this.follow(next), error: undefined, loading: false })
			},
			(failure) => {
				if (!this.live || this.newest !== mine) return
				this.set({ error: plainErrorText(failure, 'read the decision model'), loading: false })
			},
		)
	}

	/** The person picks a place. Off is saved at once; the others show their rows and save when connected. */
	choosePlace = async (next: DecisionPlace): Promise<void> => {
		const view = this.state.view
		if (!view) return
		this.set({ place: next })
		// A download is for a model on this computer; choosing anything else ends it.
		if (next !== 'local') this.cancelGet()
		if (next === 'off' && view.place !== 'off') {
			const done = await this.change({ place: 'off' })
			// The engine kept the place it had: the choice on screen goes back to it.
			if (!done) this.set({ place: view.place })
		}
	}

	change = async (next: DecisionModelChange): Promise<boolean> => {
		const change = this.bridge?.changeDecisionModel
		if (!change) return false
		// What a running test answers is about the connection as it was.
		this.testSeq += 1
		this.set({
			busy: true,
			error: undefined,
			getResult: undefined,
			test: undefined,
			testing: false,
			testNote: undefined,
		})
		try {
			const updated = await change(next)
			if (!this.live) return false
			this.newest += 1
			this.set({ view: updated, place: 'place' in next ? updated.place : this.follow(updated) })
			return true
		} catch (failure) {
			this.set({ error: plainErrorText(failure, 'change the decision model') })
			return false
		} finally {
			this.set({ busy: false })
		}
	}

	runTest = (): void => {
		const ask = this.bridge?.testDecisionModel
		if (!ask) return
		const mine = ++this.testSeq
		const stale = () => !this.live || this.testSeq !== mine
		const failed = (failure: unknown) => {
			if (stale()) return
			this.set({
				test: {
					ok: false,
					uncalibrated: false,
					text: `Not connected: ${plainErrorText(failure, 'run the test')}`,
				},
				testing: false,
				testNote: undefined,
			})
		}
		this.set({ testing: true, test: undefined, testNote: undefined })
		void (async () => {
			try {
				// A model on this computer loads on its first question, which can take a minute: that is
				// its own step, said as such, so the test after it measures a question and not the start.
				if (this.state.view?.place === 'local') {
					this.set({ testNote: 'Loading the model…' })
					const loaded = await ask({ warm: true })
					if (stale()) return
					if (!loaded.ok) {
						this.set({ test: loaded, testing: false, testNote: undefined })
						return
					}
					this.set({ testNote: undefined })
				}
				const result = await ask()
				if (stale()) return
				this.set({ test: result, testing: false, testNote: undefined })
			} catch (failure) {
				failed(failure)
			}
		})()
	}

	get = async (id: string, url: string): Promise<boolean> => {
		const download = this.bridge?.getDecisionModel
		if (!download) return false
		this.set({ getting: id, progress: undefined, getResult: undefined })
		this.stopListening?.()
		this.stopListening = this.bridge?.onEvent?.((event) => {
			if (event.kind !== 'decision-progress' || event.id !== this.state.getting) return
			this.set({
				progress: {
					percent: event.percent,
					completedBytes: event.completedBytes,
					totalBytes: event.totalBytes,
				},
			})
		})
		try {
			const result = await download({ id, url, confirmed: true })
			if (!this.live) return false
			// A download the person stopped needs no line of its own: the row is back to Get.
			this.set({ getResult: result.cancelled ? undefined : { ok: result.ok, text: result.text } })
			if (result.ok) this.reload()
			return result.ok
		} catch (failure) {
			this.set({ getResult: { ok: false, text: plainErrorText(failure, 'download the model') } })
			return false
		} finally {
			this.stopListening?.()
			this.stopListening = undefined
			// Only the download that is still the current one clears the mark.
			if (this.live && this.state.getting === id)
				this.set({ getting: undefined, progress: undefined })
		}
	}

	/** Stops the download that is running, when one is. */
	cancelGet = (): void => {
		const running = this.state.getting
		if (running) void this.bridge?.cancelDecisionModelGet?.(running)?.catch?.(() => {})
	}
}
