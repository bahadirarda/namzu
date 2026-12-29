import type { CompactionConfig } from '../config/runtime.js'
import { CHARS_PER_TOKEN } from '../constants/limits.js'
import { withCitedAddressesFor } from '../provider/cited-addresses.js'
import { splitWorkingMemoryForRequest } from '../runtime/query/iteration/phases/working-memory.js'
import { framePastedMessages, usablePastedSpans } from '../runtime/query/pasted-frames.js'
import { withInterruptedRequestsMarked } from '../runtime/query/request-interrupted-turns.js'
import { projectRequestRichContent } from '../runtime/query/request-rich-content.js'
import { withoutVoidAssistantTurns } from '../runtime/query/request-void-turns.js'
import { isOperatorUserMessage } from '../runtime/query/steering.js'
import type { TokenUsage } from '../types/common/index.js'
import type {
	Message,
	ServerCompaction,
	SystemMessage,
	ToolRevealReceipt,
	UserMessage,
} from '../types/message/index.js'
import { turnContextKey } from '../types/message/index.js'
import type { ChatCompletionParams, LLMProvider } from '../types/provider/index.js'
import { repairToolMessageHistory } from './dangling.js'
import { summaryBodyOf } from './model-summary.js'
import { findRetainedIndices } from './retention.js'
import {
	COMPACTION_HEADER,
	COMPACTION_UNTRUSTED_NOTE,
	type CompactionMessageOptions,
	buildCompactionMessage,
	isCompactionMessage,
	loadedToolsNote,
	sessionFileNote,
} from './summary.js'
import { estimateMessagesTokensForModel } from './token-estimate.js'

/**
 * Compaction done by the model service itself.
 *
 * A provider that answers {@link LLMProvider.compactsHistoryFor} is asked to
 * compact the history instead of a summary being written from it. It returns
 * opaque state that only it reads. The new history is the leading system
 * messages, what the person wrote most recently, and one summary message that
 * carries the state. That message also has readable text, so the same history
 * reads on a provider that cannot take the state.
 */

/** How much of what the person wrote stays beside the state, newest first. */
export const SERVER_COMPACTION_RETAINED_TOKENS = 64_000

/** How much of an earlier pass's readable text the next one carries along. */
const EARLIER_READABLE_CHARS = 16_000

/** A summary message that stands for state a service holds. */
export function isServerCompactionSummary(message: Message): message is SystemMessage {
	return message.role === 'system' && message.source?.compaction !== undefined
}

/**
 * Whether this pass asks the service. `modelSummary: false` asks for no model
 * call to write a summary, and this is one.
 */
export function compactsOnServer(
	provider: LLMProvider,
	params: ChatCompletionParams,
	config: CompactionConfig,
): boolean {
	if (config.modelSummary === false) return false
	if (config.strategy === 'disabled' || config.strategy === 'sliding-window') return false
	return provider.compactsHistoryFor?.(params) === true
}

/** The history as the service is to read it: the same shaping an ordinary request gets. */
export function serverCompactionInput(
	history: readonly Message[],
	options: {
		readonly richContentBytes: number
		readonly imagesReadable: boolean
		/** Recorded context a refusal had left out of requests; left out of this one too. */
		readonly withheldKeys?: ReadonlySet<string>
	},
): Message[] {
	const withheld = options.withheldKeys
	const sent = withheld?.size
		? history.filter((message) => {
				const key = turnContextKey(message)
				return key === undefined || !withheld.has(key)
			})
		: history
	const framed = framePastedMessages([...splitWorkingMemoryForRequest(sent).history])
	const projected = projectRequestRichContent(
		withInterruptedRequestsMarked(withoutVoidAssistantTurns(framed)),
		options.richContentBytes,
		{ imagesReadable: options.imagesReadable },
	)
	try {
		return repairToolMessageHistory(projected).messages
	} catch {
		// The service says what is wrong with it, and the pass writes its own summary.
		return projected
	}
}

/**
 * Ask the service to compact `params.messages`. `undefined` when it answered
 * without any state. `timeoutMs`, where the host set one, is the longest the
 * whole call may take, as for a summary the host's own model writes.
 */
export async function requestServerCompaction(
	provider: LLMProvider,
	params: ChatCompletionParams,
	onUsage: (usage: TokenUsage) => void,
	timeoutMs?: number,
): Promise<{ readonly state: unknown } | undefined> {
	let compaction: { readonly state: unknown } | undefined
	let usage: TokenUsage | undefined
	const signal =
		timeoutMs === undefined
			? params.signal
			: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(params.signal ? [params.signal] : [])])
	try {
		for await (const chunk of provider.chatStream({
			...withCitedAddressesFor(params, provider.id),
			...(signal ? { signal } : {}),
			compactHistory: true,
		})) {
			if (chunk.error) throw new Error(chunk.error)
			if (chunk.usage) usage = chunk.usage
			if (chunk.compaction) compaction = chunk.compaction
		}
	} finally {
		if (usage) onUsage(usage)
	}
	return compaction
}

/**
 * The newest message that only partly fits, shortened to what is left: its
 * start and its end, with what was cut from between them named. Its pasted
 * ranges follow the text that stays, so a paste is not read as typed.
 */
function shortened(message: UserMessage, tokens: number): UserMessage {
	// A new message: the log's id names the whole text.
	const { id: _id, pasted: _pasted, ...rest } = message
	const text = message.content
	const keep = Math.max(0, tokens * CHARS_PER_TOKEN)
	if (text.length <= keep) return { ...message }
	const head = Math.ceil(keep / 2)
	const tail = text.length - (keep - head)
	const marker = `…${Math.ceil((text.length - keep) / CHARS_PER_TOKEN)} tokens truncated…`
	const moved = head + marker.length - tail
	const spans = usablePastedSpans(message)
	const pasted = [
		...spans
			.filter((span) => span.start < head)
			.map((span) => ({ ...span, end: Math.min(span.end, head) })),
		...spans
			.filter((span) => span.end > tail)
			.map((span) => ({
				...span,
				start: Math.max(span.start, tail) + moved,
				end: span.end + moved,
			})),
	]
	return {
		...rest,
		content: `${text.slice(0, head)}${marker}${text.slice(tail)}`,
		...(pasted.length > 0 ? { pasted } : {}),
		contentShed: true,
	}
}

/**
 * What stays beside the state, in order: pinned messages, and what the person
 * wrote, newest first, up to {@link SERVER_COMPACTION_RETAINED_TOKENS}. The
 * first `floor` messages are the leading system messages and are not looked at.
 */
export function retainForServerCompaction(
	messages: readonly Message[],
	floor: number,
	model?: string,
): Message[] {
	const kept = new Map<number, Message>()
	for (const index of findRetainedIndices(messages)) {
		const message = messages[index]
		if (index < floor || !message || isServerCompactionSummary(message)) continue
		kept.set(index, message)
	}
	let remaining = SERVER_COMPACTION_RETAINED_TOKENS
	for (let index = messages.length - 1; index >= floor && remaining > 0; index--) {
		const message = messages[index]
		if (!message || kept.has(index) || !isOperatorUserMessage(message)) continue
		const tokens = estimateMessagesTokensForModel([message], model)
		if (tokens <= remaining) {
			kept.set(index, message)
			remaining -= tokens
		} else {
			kept.set(index, shortened(message, remaining))
			remaining = 0
		}
	}
	return [...kept].sort(([left], [right]) => left - right).map(([, message]) => message)
}

/**
 * The readable text of the earlier summaries a pass replaces: those of server
 * passes, and written ones that are not pinned. The new state stands for their
 * messages, so this is what a provider that cannot take it still has of them.
 */
export function earlierSummaries(messages: readonly Message[]): string {
	const bodies = messages
		.filter(
			(message): message is SystemMessage =>
				message.role === 'system' &&
				(message.source?.compaction !== undefined ||
					(message.retain !== true && isCompactionMessage(message.content))),
		)
		.map((message) =>
			summaryBodyOf(message.content)
				.replace(COMPACTION_HEADER, '')
				.replace(COMPACTION_UNTRUSTED_NOTE, '')
				.trim(),
		)
	const text = bodies.filter(Boolean).join('\n\n')
	return text ? `## Earlier summary\n${text.slice(0, EARLIER_READABLE_CHARS)}` : ''
}

/**
 * The summary message of a server pass. Its text is for a reader that cannot
 * take the state; `after` is the part of it the state does not stand for.
 */
export function buildServerSummaryMessage(input: {
	/** The summary without the service: the extracted state. */
	readonly readable: string
	/** What is put back after a compaction: skills, files, the checklist. */
	readonly restored?: string
	readonly state: unknown
	readonly recoveryNote?: string
	readonly revealed: readonly ToolRevealReceipt[]
	readonly options: Omit<CompactionMessageOptions, 'keptTail'>
}): SystemMessage {
	const restored = input.restored ?? ''
	const message = buildCompactionMessage(
		[input.readable, restored].filter(Boolean).join('\n\n'),
		input.recoveryNote,
		input.revealed,
		input.options,
	) as SystemMessage
	const after = [
		// Restored files and skills are read as data here as they are in the text.
		restored ? `${COMPACTION_UNTRUSTED_NOTE}\n\n${restored}` : '',
		input.recoveryNote,
		input.options.sessionFile ? sessionFileNote(input.options.sessionFile) : '',
		input.revealed.length > 0 ? loadedToolsNote(input.revealed) : '',
	]
		.filter(Boolean)
		.join('\n\n')
	const compaction: ServerCompaction = { state: input.state, ...(after ? { after } : {}) }
	// Pinned: a summary written later cannot read the state, so it does not
	// take this message's place. The service's next pass does.
	return { ...message, source: { type: 'compaction-summary', compaction }, retain: true }
}
