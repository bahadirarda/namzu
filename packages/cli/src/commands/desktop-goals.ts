/**
 * The goals of the conversations a desktop host serves: the terminal's `/goal`
 * and its automatic turns, driven by the app.
 *
 * The goal is the same durable record the terminal reads and writes, the
 * commands are the kernel's own, and a round is admitted, run and recorded by
 * the same rules. What differs is who asks for the next round: the app, once a
 * reply has ended and nothing the person wrote is waiting. Permission to go on
 * is held in this process only, so opening a conversation never restarts its
 * goal; a Stop withdraws it. A round is an ordinary turn under the mode the
 * person chose: it asks what any turn asks.
 */

import {
	type GoalRoundAuthority,
	InMemorySessionGoalStore,
	type Liveness,
	type SessionGoal,
	SessionGoalActivation,
	type SessionId,
	type TurnOutcome,
	kernelHostCommands,
} from '@namzu/sdk'
import type { NamzuCliConfig } from '../config/schema.js'
import type { openSessions } from '../integrations/sessions/store.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { isTrusted } from '../integrations/trust/store.js'
import { type GoalAdmission, admitGoalRound } from '../rounds/goal-admission.js'
import {
	approveGatesCommand,
	goalGateShortKey,
	isGoalApproveGatesLine,
	isGoalGateListApproved,
} from '../rounds/goal-gate-approval.js'
import { goalDefaults, recordGoalRound } from '../rounds/goal-guards.js'
import { RunningWorkHold } from '../rounds/running-work-hold.js'

/**
 * The prompt the app sends to run the goal's next automatic turn. The message the model reads is
 * written here from the admitted round; the app draws no message of the person's for it.
 */
export const GOAL_WAKE_PREFIX = '\u0001goal-round'

/** `halt` is a Stop: the goal stays as it is and no automatic turn follows. */
export type DesktopGoalAction = 'line' | 'replace' | 'edit' | 'pause' | 'resume' | 'clear' | 'halt'

export interface DesktopGoalState {
	readonly objective: string
	readonly phase: SessionGoal['phase']
	/** Automatic turns follow: the goal is active and this process was told to go on. */
	readonly continuing: boolean
	readonly rounds: number
	readonly tokensUsed: number
	readonly tokenBudget?: number
	/** Why a rule stopped or paused it. */
	readonly reason?: string
}

export interface DesktopGoalAnswer {
	readonly goal: DesktopGoalState | null
	/** The next automatic turn waits for running agents or jobs. */
	readonly waiting?: true
	/** A sentence the person should read: what the command said about completion gates. */
	readonly notice?: string
	readonly refused?: string
	/** A new objective was given while a goal is unfinished: nothing was changed. */
	readonly confirmReplace?: true
}

export interface DesktopGoalScope {
	readonly sessionId: SessionId
	readonly conversations: Awaited<ReturnType<typeof openSessions>>
}

export interface DesktopGoalCommandScope extends DesktopGoalScope {
	readonly config: NamzuCliConfig['goal']
	/** The folder whose trust decides whether completion gates are attached. */
	readonly folder: string
}

export type DesktopGoalRound = GoalRoundAuthority

/** The words after `/goal`: one line is read as the terminal reads it; several are one objective. */
function goalArgs(text: string): readonly string[] {
	const trimmed = text.trim()
	if (!trimmed) return []
	return /[\r\n]/u.test(trimmed) ? ['set', trimmed] : trimmed.split(/\s+/u)
}

/** Whether these words would set a new goal, as the command reads them. */
function setsGoal(args: readonly string[]): boolean {
	const input = args.join(' ').trim().toLowerCase()
	if (['', 'status', 'set', 'clear', 'pause', 'resume', 'edit'].includes(input)) return false
	if (/^edit(?=\s)/u.test(input)) return false
	return !isGoalApproveGatesLine('goal', args)
}

export class DesktopGoals {
	private readonly activation = new SessionGoalActivation()
	private readonly holds = new Map<SessionId, RunningWorkHold>()
	/** Raised by every command and Stop: a round admitted across one is dropped. */
	private readonly changes = new Map<SessionId, number>()

	private changed(sessionId: SessionId): void {
		this.changes.set(sessionId, (this.changes.get(sessionId) ?? 0) + 1)
	}

	async read(
		scope: DesktopGoalScope,
		running?: () => readonly Liveness[],
	): Promise<DesktopGoalAnswer> {
		const goal = await scope.conversations.goals
			.getGoal(scope.sessionId, scope.conversations.tenantId)
			// A conversation with nothing saved yet has no goal.
			.catch(() => null)
		if (!goal) return { goal: null }
		const continuing = goal.phase === 'active' && this.activation.isArmed(scope.sessionId, goal)
		let waiting = false
		if (continuing && running) {
			const hold = this.holds.get(scope.sessionId) ?? new RunningWorkHold()
			this.holds.set(scope.sessionId, hold)
			waiting = hold.look(running(), Date.now()).holding
		}
		const reason = goal.blockedReason?.message ?? goal.pauseReason?.message
		return {
			goal: {
				objective: goal.objective,
				phase: goal.phase,
				continuing,
				rounds: goal.roundsAdmitted,
				tokensUsed: goal.tokensUsed ?? 0,
				...(goal.guards?.tokenBudget !== undefined ? { tokenBudget: goal.guards.tokenBudget } : {}),
				...(reason ? { reason } : {}),
			},
			...(waiting ? { waiting: true as const } : {}),
		}
	}

	/** Run one of the person's goal commands, with the kernel's own rules. */
	async change(
		scope: DesktopGoalCommandScope,
		action: Exclude<DesktopGoalAction, 'halt'>,
		text: string,
	): Promise<DesktopGoalAnswer> {
		const { sessionId, conversations, config, folder } = scope
		const tenantId = conversations.tenantId
		const namzuHome = resolveNamzuHome()
		const words = action === 'line' || action === 'replace' ? goalArgs(text) : []
		if (action === 'line' && isGoalApproveGatesLine('goal', words)) {
			const notice = approveGatesCommand({
				config,
				namzuHome,
				cwd: folder,
				trusted: isTrusted(folder),
				...(words[2] !== undefined ? { key: words[2] } : {}),
			})
			return { ...(await this.read(scope)), notice }
		}
		if (action === 'line' && setsGoal(words)) {
			const current = await conversations.goals.getGoal(sessionId, tenantId).catch(() => null)
			if (current && current.phase !== 'complete')
				return { ...(await this.read(scope)), confirmReplace: true }
		}
		const defaults = goalDefaults(config, {
			trusted: isTrusted(folder),
			isApproved: (entries) => isGoalGateListApproved(namzuHome, folder, entries),
			approvalKey: (entries) => goalGateShortKey(folder, entries),
		})
		const commandOn = (store: typeof conversations.goals, activation?: SessionGoalActivation) => {
			const found = kernelHostCommands({
				allowedAgentIds: [],
				goal: {
					store,
					sessionId,
					tenantId,
					...(activation ? { activation } : {}),
					...(config?.confirmedBy ? { defaultConfirmedBy: config.confirmedBy } : {}),
					defaults,
				},
			}).find((entry) => entry.name === 'goal')
			if (!found) throw new Error('Goals are not available.')
			return found
		}
		if (action === 'replace') {
			// Tried on an empty store first: words that cannot set a goal must not clear one.
			const tried = await commandOn(
				new InMemorySessionGoalStore({ sessions: conversations.store }),
			).handler({ args: words })
			if (tried.kind === 'refused') return { ...(await this.read(scope)), refused: tried.reason }
		}
		const command = commandOn(conversations.goals, this.activation)
		this.changed(sessionId)
		const run = async (args: readonly string[]) => command.handler({ args })
		if (action === 'replace') {
			const cleared = await run(['clear'])
			if (cleared.kind === 'refused')
				return { ...(await this.read(scope)), refused: cleared.reason }
		}
		const args =
			action === 'line' || action === 'replace'
				? words
				: action === 'edit'
					? ['edit', text.trim()]
					: [action]
		const outcome = await run(args)
		this.holds.delete(sessionId)
		const answer = await this.read(scope)
		if (outcome.kind === 'refused') return { ...answer, refused: outcome.reason }
		const created = action !== 'edit' && setsGoal(args)
		if (created && defaults.gatesNotice) return { ...answer, notice: defaults.gatesNotice }
		if (args.join(' ').toLowerCase() === 'status' && outcome.kind === 'ack')
			return { ...answer, notice: outcome.message }
		return answer
	}

	/** Reserve the next automatic turn; `none` where the goal is not to go on. */
	async admit(scope: DesktopGoalScope): Promise<GoalAdmission<never>> {
		const { sessionId, conversations } = scope
		const armed = this.activation.get(sessionId)
		if (!armed) return { kind: 'none' }
		const before = this.changes.get(sessionId) ?? 0
		const revoked = () => (this.changes.get(sessionId) ?? 0) !== before
		return admitGoalRound<never>({
			goals: conversations.goals,
			tenantId: conversations.tenantId,
			sessionId,
			generation: 0,
			activation: this.activation,
			armed,
			persistenceTail: async () => {},
			boundaryChanged: revoked,
			revokedMeanwhile: revoked,
			explainFailure: (error) =>
				`Automatic goal continuation stopped. ${error instanceof Error ? error.message : String(error)}`,
		})
	}

	/** Whether the admitted round may still start: no command or Stop came since. */
	mayRun(round: DesktopGoalRound): boolean {
		return this.activation.isArmed(round.sessionId, round)
	}

	/** A turn of the goal ended: what it used and did is recorded, and an unfinished one stops it. */
	async ended(
		scope: DesktopGoalScope,
		round: DesktopGoalRound,
		turn: {
			readonly completed: boolean
			readonly record: TurnOutcome | undefined
			readonly tokens: number | undefined
			readonly costUsd: number | undefined
		},
	): Promise<void> {
		await recordGoalRound({
			goals: scope.conversations.goals,
			tenantId: scope.conversations.tenantId,
			round,
			record: turn.record,
			tokens: turn.tokens,
			costUsd: turn.costUsd,
		})
		if (!turn.completed) this.activation.disarm(scope.sessionId, round)
	}

	/** The person stopped: nothing goes on until they say so. */
	stop(sessionId: SessionId): void {
		this.changed(sessionId)
		this.holds.delete(sessionId)
		this.activation.disarm(sessionId)
	}
}
