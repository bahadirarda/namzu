/**
 * A reply that asks the person something was written before the answer. What it
 * calls after the question was planned without it, so those calls do not run:
 * each is answered as skipped, and the model decides again with the answer.
 * Calls before the question run as they always have.
 */

import { ASK_USER_QUESTION_TOOL_NAME } from '../../tools/coordinator/ask-user-question.js'
import type { ToolCall } from '../../types/message/index.js'
import { isPauseForCall } from './tool-pause.js'

/** What a call that came after a question is told instead of running. */
export const NOT_RUN_BEHIND_QUESTION =
	'Not run: it came after a question to the user in the same reply, and nothing after a question runs before the answer. Decide again with the answer, and call it again if it is still needed.'

/**
 * The ids of the calls behind the reply's first question.
 *
 * `asks` says whether a call of that name really puts its question: one the
 * executor already refused (input that does not parse, a hook) asks nothing,
 * and holds nothing back.
 */
export function callsBehindQuestion(
	toolCalls: readonly ToolCall[],
	asks: (call: ToolCall) => boolean = () => true,
): ReadonlySet<string> {
	const first = toolCalls.findIndex(
		(call) => call.function.name === ASK_USER_QUESTION_TOOL_NAME && asks(call),
	)
	return new Set(first < 0 ? [] : toolCalls.slice(first + 1).map((call) => call.id))
}

/** Whether `content` is the receipt of a held call; a notice may follow it. */
export function isBehindQuestionReceipt(content: string): boolean {
	return content.startsWith(NOT_RUN_BEHIND_QUESTION)
}

/** Whether this is the answer a held call was given. */
export function isHeldBehindQuestion(result: {
	readonly skipped?: boolean
	readonly output: string
}): boolean {
	return result.skipped === true && isBehindQuestionReceipt(result.output)
}

/**
 * The held calls of a batch being resumed, read from what the park and the log
 * say, never from a second preparation: a hook that answers differently in the
 * new process must not release a call nobody was shown.
 *
 * The question that holds is the one the park names: the reviewed one, or the
 * one the turn is waiting on (a call refused before it asked nothing). A call
 * the review showed is never held.
 */
export function heldOnResume(
	toolCalls: readonly ToolCall[],
	evidence: {
		/** Results already recorded: a refused or skipped question asked nothing. */
		readonly prior?: ReadonlyMap<string, { readonly isError: boolean; readonly skipped?: boolean }>
		/** The calls the recorded review showed, by id, under the names it showed them. */
		readonly reviewed?: ReadonlyMap<string, string>
		/** The question the turn is parked on. */
		readonly parkedQuestionId?: string
	},
): ReadonlySet<string> {
	const { prior, reviewed, parkedQuestionId } = evidence
	// A repaired call runs under another name than the reply wrote.
	const calls = toolCalls.map((call) => {
		const name = reviewed?.get(call.id)
		return name === undefined || name === call.function.name
			? call
			: { ...call, function: { ...call.function, name } }
	})
	const asks = (call: ToolCall): boolean => {
		const recorded = prior?.get(call.id)
		return !recorded?.isError && !recorded?.skipped
	}
	const parked = parkedQuestionId
		? calls.findIndex((call) => isPauseForCall(parkedQuestionId, call.id))
		: -1
	const shown = calls.findIndex(
		(call) => call.function.name === ASK_USER_QUESTION_TOOL_NAME && reviewed?.has(call.id),
	)
	const from = parked >= 0 ? parked : Math.max(shown, 0)
	const behind = callsBehindQuestion(calls.slice(from), asks)
	return new Set([...behind].filter((id) => !reviewed?.has(id)))
}
