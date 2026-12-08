import type { TurnRecorder } from '../../manager/session/turn-recorder.js'
import type { SessionTokenBudgetStore } from '../../store/budget/index.js'
import { toErrorMessage } from '../../utils/error.js'
import type { Logger } from '../../utils/logger.js'
import type { CheckpointManager } from './checkpoint.js'

/**
 * What a turn that ended completed no longer needs on disk.
 *
 * Nothing resumes a completed turn, so its checkpoints are cut to
 * `keepLast` (the host's `turnConfig.pruneKeepLastWhenCompleted`) and, when
 * that is 0, its token ledger goes. A checkpoint an open decision references is never
 * collected (the store's own rule), and a turn that paused, failed or was
 * cancelled is left as it is: those are the ones a resume continues.
 *
 * The ledger is the root turn's, shared with every turn it spawned. It goes
 * only when this turn is the root and nothing it started is still running or
 * unsettled, since a child that binds to it later needs it to be there.
 *
 * Best effort: housekeeping after the turn's work is durable, so a failure
 * is logged and never changes the turn's result.
 */
export async function pruneCompletedTurn(input: {
	readonly recorder: TurnRecorder
	readonly checkpoints: CheckpointManager
	readonly tokenBudget: SessionTokenBudgetStore
	readonly keepLast: number | undefined
	readonly log: Logger
}): Promise<void> {
	const { recorder, keepLast } = input
	if (keepLast === undefined || !Number.isSafeInteger(keepLast) || keepLast < 0) return
	if (!recorder.isClosed || recorder.status !== 'completed') return
	try {
		await input.checkpoints.prune(keepLast, { afterClose: true })
		const budget = recorder.budget
		const scope = budget?.scope
		// A checkpoint that is kept names the ledger, so the ledger goes only with the last of them.
		if (
			keepLast > 0 ||
			!budget ||
			!scope ||
			scope.rootTurnId !== recorder.turnId ||
			!input.tokenBudget.remove
		) {
			return
		}
		const summary = budget.summary()
		if (summary.unsettledChildren > 0 || summary.inFlightRequests > 0 || summary.poisoned) return
		await input.tokenBudget.remove(scope)
	} catch (err) {
		input.log.warn('Retention of a completed turn failed; its files are kept for now', {
			'exception.message': toErrorMessage(err),
		})
	}
}
