import {
	isStreamedMessage,
	withStreamedMessageIdentity,
} from '../../../manager/session/streamed-message-identity.js'
import type { MessageId } from '../../../types/ids/index.js'
import {
	type AssistantMessage,
	type AssistantMessageSource,
	type ProviderRoute,
	createAssistantMessage,
} from '../../../types/message/index.js'
import type { ChatCompletionResponse } from '../../../types/provider/index.js'
import type { ToolCallOutcome, ToolExecutor } from '../executor.js'
import { STOPPED_BEFORE_START } from '../unanswered.js'
import type { IterationContext } from './phases/context.js'
import { noteOutcomes } from './phases/tool-review.js'

export interface KeptStarts {
	/** The reply as it was saved: what of it was whole, and the calls that had started. */
	readonly response: ChatCompletionResponse
	readonly results: readonly ToolCallOutcome[]
}

/**
 * A saved reply whose batch never answered it, because the person stopped or
 * the step failed while it was being reviewed: what ran is answered with what
 * it came to, and the rest is told it did not run. A paused turn is left for
 * its resume.
 */
async function answerStoppedReply(
	ctx: IterationContext,
	saved: AssistantMessage,
	started: ReadonlySet<string>,
): Promise<void> {
	const { recorder } = ctx
	const calls = saved.toolCalls ?? []
	if (calls.length === 0 || recorder.stopReason === 'paused') return
	// Only what follows this reply answers it: a call id may have been used before.
	const answered = recorder.messages
		.slice(recorder.messages.indexOf(saved) + 1)
		.some((message) => message.role === 'tool' && calls.some((c) => c.id === message.toolCallId))
	if (answered) return
	const batch = await ctx.toolExecutor.executeBatch(
		{
			id: saved.id ?? '',
			model: '',
			message: saved,
			finishReason: 'tool_calls',
			usage: NO_USAGE,
		},
		new Map(calls.filter((c) => !started.has(c.id)).map((c) => [c.id, STOPPED_BEFORE_START])),
	)
	for (const result of batch.messages) recorder.pushMessage(result)
}

const NO_USAGE: ChatCompletionResponse['usage'] = {
	promptTokens: 0,
	completionTokens: 0,
	totalTokens: 0,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}

/**
 * A call that changes something started before its reply ended, and the reply
 * is not going to be saved the ordinary way: the stream broke, the person
 * stopped, the provider declined to go on, a hook failed. The started calls and
 * their results go into the conversation, so the model learns what was done
 * and a request sent again does not do it a second time.
 *
 * Nothing when no such call is waiting, and nothing is added for a reply
 * already saved: its calls are only waited for, so the log has their results.
 */
export async function keepStartedCalls(
	ctx: IterationContext,
	reply: {
		readonly messageId?: MessageId | undefined
		readonly model: string
		/** What the reply records about thinking refused on the way to it. */
		readonly record?: (
			route: ProviderRoute,
		) => Pick<AssistantMessageSource, 'droppedEarlierThinking'>
	},
): Promise<KeptStarts | undefined> {
	const executor = ctx.toolExecutor as Partial<
		Pick<ToolExecutor, 'endStreamingStarts' | 'unansweredStarts' | 'settleStarts'>
	>
	if (typeof executor.unansweredStarts !== 'function') return undefined
	await ctx.toolExecutor.endStreamingStarts()
	const started = ctx.toolExecutor.unansweredStarts()
	if (!started) return undefined
	const { recorder } = ctx
	const ids = new Set(started.calls.map((call) => call.id))
	// By the reply's own id: a provider may use a call id again in a later reply.
	const saved = recorder.messages.find(
		(message) =>
			message.role === 'assistant' &&
			(reply.messageId
				? isStreamedMessage(message, reply.messageId)
				: message.toolCalls?.some((c) => ids.has(c.id))),
	)
	if (saved) {
		await ctx.toolExecutor.settleStarts()
		await answerStoppedReply(ctx, saved as AssistantMessage, ids)
		return undefined
	}
	const member = ctx.servingMember?.() ?? { index: 0, providerId: ctx.provider.id }
	const { content, textParts, reasoning, replayState } = started.reply
	const model = member.model ?? reply.model
	const route = { providerId: member.providerId, model, chainIndex: member.index }
	const message = createAssistantMessage(
		content || null,
		started.calls,
		reasoning,
		undefined,
		{
			type: 'model',
			...route,
			...reply.record?.(route),
			...(replayState !== undefined ? { replayState } : {}),
		},
		textParts,
	)
	const identified = reply.messageId
		? withStreamedMessageIdentity(message, reply.messageId)
		: message
	recorder.pushMessage(identified)
	const response: ChatCompletionResponse = {
		id: reply.messageId ?? '',
		model,
		message: identified,
		finishReason: 'tool_calls',
		usage: NO_USAGE,
	}
	const batch = await ctx.toolExecutor.executeBatch(response)
	for (const result of batch.messages) recorder.pushMessage(result)
	noteOutcomes(ctx, batch.observations)
	return { response, results: batch.results }
}
