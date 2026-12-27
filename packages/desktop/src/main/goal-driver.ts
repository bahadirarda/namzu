/**
 * The app's half of a goal: it reads and changes the engine's goal, and asks for the goal's next
 * turn once a reply has ended and nothing else is to be sent. Whether that turn may run is the
 * engine's to decide; this only asks.
 */

import {
	GOAL_METHODS,
	type GoalAction,
	type GoalAnswer,
	type GoalState,
	readGoalAnswer,
} from '../shared/goal-protocol.js'

/** How often a goal that something holds back is looked at again. */
const HELD_LOOK_MS = 5_000

export interface GoalEngine {
	request(method: string, params: Record<string, unknown>): Promise<unknown>
	readonly runtimeSessionId: string
}

export interface GoalDriverHost {
	/** The engine to ask about this conversation's goal; `undefined` where it has none. */
	engine(sessionId: string): GoalEngine | undefined
	/**
	 * `idle`: a turn may start. `running`: a reply runs, and its end asks again. `held`: something
	 * else goes first, a waiting message or a reply to be tried again.
	 */
	standing(sessionId: string): 'idle' | 'running' | 'held'
	/** Starts the turn that carries the goal on, with no message of the person's. */
	wake(sessionId: string): void
	changed(sessionId: string, state: GoalState): void
}

export class GoalDriver {
	/** Conversations looked at since the app started. */
	private readonly seen = new Set<string>()
	/** Opened with a saved goal that is not going on, and not answered yet. */
	private readonly offers = new Set<string>()
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
	/** The turns the goal had when its last one was asked for. */
	private readonly asked = new Map<string, number>()
	/** What each window was last told, so that a look that finds nothing new says nothing. */
	private readonly told = new Map<string, string>()

	constructor(private readonly host: GoalDriverHost) {}

	private async get(engine: GoalEngine): Promise<GoalAnswer> {
		return readGoalAnswer(
			await engine.request(GOAL_METHODS.get, { sessionId: engine.runtimeSessionId }),
		)
	}

	private state(sessionId: string, answer: GoalAnswer): GoalState {
		const goal = answer.goal
		if (!goal || goal.continuing || goal.phase === 'complete') this.offers.delete(sessionId)
		return {
			supported: true,
			goal,
			...(this.offers.has(sessionId) ? { offerResume: true as const } : {}),
		}
	}

	/** What the window draws for a conversation. */
	async read(sessionId: string): Promise<GoalState> {
		const engine = this.host.engine(sessionId)
		if (!engine) return { supported: false, goal: null }
		const answer = await this.get(engine)
		if (!this.seen.has(sessionId)) {
			this.seen.add(sessionId)
			const goal = answer.goal
			if (goal && goal.phase !== 'complete' && !goal.continuing) this.offers.add(sessionId)
		}
		const state = this.state(sessionId, answer)
		this.told.set(sessionId, JSON.stringify(state))
		return state
	}

	private tell(sessionId: string, answer: GoalAnswer): void {
		const state = this.state(sessionId, answer)
		const written = JSON.stringify(state)
		if (this.told.get(sessionId) === written) return
		this.told.set(sessionId, written)
		this.host.changed(sessionId, state)
	}

	/** One of the person's goal commands. A goal set while nothing runs starts at once. */
	async change(
		sessionId: string,
		action: GoalAction,
		text = '',
		/** The command was carried out; called before a turn is asked for. */
		accepted?: () => void,
	): Promise<GoalAnswer> {
		const engine = this.host.engine(sessionId)
		if (!engine) return { goal: null, refused: 'Goals are not available in this conversation.' }
		const answer = readGoalAnswer(
			await engine.request(GOAL_METHODS.change, {
				sessionId: engine.runtimeSessionId,
				action,
				...(text ? { text } : {}),
			}),
		)
		this.seen.add(sessionId)
		if (answer.confirmReplace) return answer
		if (!answer.refused) accepted?.()
		this.offers.delete(sessionId)
		this.asked.delete(sessionId)
		this.tell(sessionId, answer)
		// Looked at again before a turn is asked for: the answer to a command does not say
		// whether running agents or jobs hold it.
		if (answer.goal?.continuing) await this.replyEnded(sessionId, true, false)
		return answer
	}

	/** The person answered the resume question with "not now". */
	dismiss(sessionId: string): void {
		this.offers.delete(sessionId)
	}

	private goOn(sessionId: string, answer: GoalAnswer): void {
		if (!answer.goal?.continuing) return
		const standing = this.host.standing(sessionId)
		if (standing === 'running') return
		if (answer.waiting || standing === 'held') {
			if (this.timers.has(sessionId)) return
			const timer = setTimeout(() => {
				this.timers.delete(sessionId)
				void this.replyEnded(sessionId, true, false)
			}, HELD_LOOK_MS)
			timer.unref?.()
			this.timers.set(sessionId, timer)
			return
		}
		this.asked.set(sessionId, answer.goal.rounds)
		this.host.wake(sessionId)
	}

	/**
	 * A reply ended. `goesOn` is false where it was stopped or failed; `goalTurn` where it was the
	 * goal's own.
	 */
	async replyEnded(sessionId: string, goesOn: boolean, goalTurn: boolean): Promise<void> {
		try {
			const engine = this.host.engine(sessionId)
			if (!engine) return
			const answer = await this.get(engine)
			this.seen.add(sessionId)
			this.offers.delete(sessionId)
			this.tell(sessionId, answer)
			if (!goesOn) return
			// A turn of the goal that ran no new round is not asked for again straight away.
			if (goalTurn && answer.goal?.rounds === this.asked.get(sessionId)) return
			this.goOn(sessionId, answer)
		} catch {
			// The engine went away: opening the conversation reads the goal again.
		}
	}

	/** The person stopped a reply: no turn follows until they resume the goal. */
	async stopped(sessionId: string): Promise<void> {
		clearTimeout(this.timers.get(sessionId))
		this.timers.delete(sessionId)
		try {
			const engine = this.host.engine(sessionId)
			if (!engine) return
			await engine.request(GOAL_METHODS.change, {
				sessionId: engine.runtimeSessionId,
				action: 'halt' satisfies GoalAction,
			})
			await this.replyEnded(sessionId, false, false)
		} catch {
			// An engine that is gone holds no permission to go on.
		}
	}

	dispose(): void {
		for (const timer of this.timers.values()) clearTimeout(timer)
		this.timers.clear()
	}
}
