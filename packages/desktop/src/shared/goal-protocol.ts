/**
 * A conversation's goal: what it works toward by itself until it is reached. The goal is the
 * engine's, the same one the terminal's `/goal` reads and writes; the host's half is
 * `packages/cli/src/commands/desktop-goals.ts`.
 */
export const GOAL_METHODS = { get: 'namzu/goal/get', change: 'namzu/goal/change' } as const

/** The prompt that runs the goal's next turn; the engine writes its message, the app draws none. */
export const GOAL_WAKE_PREFIX = '\u0001goal-round'

/** `line` is what was written after "/goal"; `replace` sets it over an unfinished goal. */
export type GoalAction = 'line' | 'replace' | 'edit' | 'pause' | 'resume' | 'clear' | 'halt'

export interface GoalView {
	objective: string
	phase: 'active' | 'paused' | 'blocked' | 'complete'
	/** Turns follow by themselves. */
	continuing: boolean
	rounds: number
	tokensUsed: number
	tokenBudget?: number
	/** Why a rule stopped or paused it. */
	reason?: string
}

export interface GoalAnswer {
	goal: GoalView | null
	/** The next turn waits for running agents or jobs. */
	waiting?: true
	/** Something about the command to read: completion gates. */
	notice?: string
	refused?: string
	/** A new objective was given while a goal is unfinished: nothing was changed. */
	confirmReplace?: true
}

/** What the window draws: whether this conversation has goals at all, and the one it has. */
export interface GoalState {
	supported: boolean
	goal: GoalView | null
	/** A saved goal of a conversation just opened that is not going on: ask whether to resume it. */
	offerResume?: true
}

const PHASES = ['active', 'paused', 'blocked', 'complete'] as const

const count = (value: unknown): number =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

function readGoal(value: unknown): GoalView | null {
	if (!value || typeof value !== 'object') return null
	const source = value as Record<string, unknown>
	const phase = PHASES.find((known) => known === source.phase)
	if (!phase || typeof source.objective !== 'string') return null
	const budget = count(source.tokenBudget)
	return {
		objective: source.objective.slice(0, 4_000),
		phase,
		continuing: source.continuing === true,
		rounds: count(source.rounds),
		tokensUsed: count(source.tokensUsed),
		...(budget ? { tokenBudget: budget } : {}),
		...(typeof source.reason === 'string' && source.reason
			? { reason: source.reason.slice(0, 1_000) }
			: {}),
	}
}

export function readGoalAnswer(value: unknown): GoalAnswer {
	const source = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
	return {
		goal: readGoal(source.goal),
		...(source.waiting === true ? { waiting: true as const } : {}),
		...(typeof source.notice === 'string' && source.notice
			? { notice: source.notice.slice(0, 4_000) }
			: {}),
		...(typeof source.refused === 'string' && source.refused
			? { refused: source.refused.slice(0, 1_000) }
			: {}),
		...(source.confirmReplace === true ? { confirmReplace: true as const } : {}),
	}
}
