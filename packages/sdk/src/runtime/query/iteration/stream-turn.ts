import { type Span, SpanStatusCode } from '@opentelemetry/api'
import { estimateMessagesTokens } from '../../../compaction/token-estimate.js'
import {
	assertHostedWebSearchSupported,
	assertNativeStructuredOutputSupported,
} from '../../../provider/capabilities.js'
import {
	ProviderRequestError,
	isProviderRequestError,
	isUnusableBilledReply,
} from '../../../provider/errors.js'
import { showingWait } from '../../../provider/retry.js'
import { StepStopped } from '../../../provider/step-stopped.js'
import { StreamTextAccumulator } from '../../../provider/stream-text.js'
import {
	INTERLEAVED_TOOL_INPUT_PARSE_ERROR,
	ToolCallIndexer,
	describeToolCallFramingViolation,
	describeToolCallInterleaving,
	isUnindexedFragment,
	toolCallFramingViolation,
} from '../../../provider/tool-call-framing.js'
import { GENAI, NAMZU, chatSpanName, parentContext } from '../../../telemetry/attributes.js'
import {
	chatStartAttributes,
	chatUsageAttributes,
	errorTypeAttributes,
	genAiErrorType,
} from '../../../telemetry/genai.js'
import {
	recordModelDuration,
	recordTimeToFirstToken,
	recordTokenUsage,
} from '../../../telemetry/metrics.js'
import { getTracer } from '../../../telemetry/runtime-accessors.js'
import { mergeTokenUsage, promptSizeOf } from '../../../types/common/index.js'
import { NamzuError } from '../../../types/errors/index.js'
import type { ToolUseId } from '../../../types/ids/index.js'
import type {
	AssistantTextPart,
	Citation,
	Message,
	ReasoningBlock,
	ToolInputError,
} from '../../../types/message/index.js'
import { ProviderError, classifyProviderError } from '../../../types/provider/errors.js'
import type {
	ChatCompletionResponse,
	LLMProvider,
	StreamChunk,
} from '../../../types/provider/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import type { MessageStopReason } from '../../../types/session/stop-reason.js'
import { generateMessageId, generateToolCallId } from '../../../utils/id.js'
import type { Logger } from '../../../utils/logger.js'
import { admitSearchSources } from '../../../utils/search-sources.js'
import type { EmitEvent } from '../events.js'
import type { RequestImageIdentity } from '../request-rich-content.js'
import type { StreamingStarts } from '../streaming-starts.js'
import type { ComputerContinuation } from './computer-continuation.js'
import { type ComputerTail, computerLineReader } from './computer-line.js'
import {
	type TextOnlyModelRecovery,
	streamWithProviderRejectedImageRecovery,
} from './provider-rejected-image.js'
import type { RequestRepair } from './request-repair.js'
import {
	type ParsedToolArguments,
	capPartialArguments,
	classifyUnreadableToolInput,
	parseToolArguments,
} from './tool-input.js'

/**
 * Failures of requests that had run a tool of the provider's own, so that nothing sends one again.
 * Kept apart from the errors, which come in more than one class.
 */
export const failuresAfterHostedTool = new WeakSet<object>()

/**
 * What a failed request spent, where the provider reported it in full before the
 * failure ({@link isUnusableBilledReply}): the turn counts it, since no response
 * comes back to count it from.
 */
export const usageOfUnusableReplies = new WeakMap<object, ChatCompletionResponse['usage']>()

/** One streamed tool call, gathered by its `index`. */
interface ToolCallBucket {
	id: string
	name: string
	argsBuf: string
	/** `tool_input_started` was emitted: the id and name are both known. */
	started: boolean
	completed: boolean
	/**
	 * Parsed input. `null` while the bucket is still streaming.
	 * The synthesized
	 * `ChatCompletionResponse.toolCalls[].function.arguments` is
	 * derived from this — never from the raw buffer — so the
	 * downstream executor (`runtime/query/executor.ts`) never has
	 * to re-parse an unreadable string. An unreadable tool call is
	 * surfaced as `arguments: "{}"` plus `metadata.inputTruncated`
	 * and `metadata.inputError` so tool args remain clean while the
	 * executor can still return a specific retry hint.
	 */
	parsed: unknown | null
	/**
	 * A parse that failed at `toolCallEnd`, waiting for the end of the
	 * stream, which classifies it. Cleared once classified.
	 */
	pendingFailure?: Extract<ParsedToolArguments, { ok: false }>
	inputError?: ToolInputError
	/** Characters the response streamed before this call began. */
	precedingLength: number
	/**
	 * A later id-less fragment could not have been told apart between this
	 * call and another (see `ToolCallIndexer.interleaving`). Reported
	 * `malformed` regardless of what its buffer parses to: it may hold
	 * another call's spliced-in fragments, or simply be missing whatever an
	 * id-less fragment carried elsewhere instead, and either way it is not
	 * what the model sent for this call alone.
	 */
	interleaved?: boolean
}

/**
 * Map a provider's coarse `finishReason` plus the orchestrator's
 * `forceFinalize` flag onto the per-message {@link MessageStopReason}
 * union the v3 `message_completed` event surfaces.
 */
function synthesizeMessageStopReason(
	finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter',
	forceFinalize: boolean,
): MessageStopReason {
	// A declined reply stays declined, also when it was the closing one of a limit.
	if (forceFinalize && finishReason !== 'content_filter') return 'forced_finalize'
	switch (finishReason) {
		case 'tool_calls':
			return 'tool_use'
		case 'length':
			return 'max_tokens'
		case 'content_filter':
			return 'refusal'
		default:
			return 'end_turn'
	}
}

export interface StreamingTurnResult {
	response: ChatCompletionResponse
	messageId: import('../../../types/ids/index.js').MessageId
	/** Captured only for host review, at the provider-chain dispatch boundary. */
	requestMessages?: readonly Message[]
	/** The step was cut short because its reasoning reached the cap before it acted. */
	reasoningCapped?: boolean
	/**
	 * The request was ended because the person wrote while the reply streamed. The response holds
	 * only what of the reply was whole. `usageEstimated` says the provider had not yet reported
	 * what the prompt cost, so the usage is an estimate.
	 */
	interrupted?: { readonly usageEstimated: boolean }
}

/**
 * Consume a provider's streaming response and emit the v3 SessionEvent
 * lifecycle natively (message_started → text_delta* + tool_input_*
 * → message_completed). Returns the aggregated `ChatCompletionResponse`
 * for downstream code that still expects the legacy shape (assistant
 * message construction, working-state extraction, telemetry attribute
 * stamping).
 *
 * Per-delta `emitEvent` calls are followed by a `drainPending()`
 * yield so SSE consumers see live progress instead of a burst at
 * end-of-message. The bus's ephemeral filter (D1) ensures these
 * deltas never hit transcript.jsonl.
 *
 * Edge cases A3, A4, A5:
 * - Stream ends without `finishReason` (a known vendor-SDK failure mode
 *   dropped message_stop): we still emit `message_completed` from a
 *   finally-style fall-through path with `stopReason: 'refusal'`.
 * - A tool-call fragment before its call's id or name: kept in the call's
 *   buffer, keyed by index, and announced in one `tool_input_delta` right
 *   after `tool_input_started`, once both are known. It used to be dropped
 *   with a warning, and the call then failed to parse and was reported as
 *   cut off.
 * - A call whose id never arrives, on a fragment or on `toolCallEnd`: given
 *   one when the stream ends, and announced then. It used to reach the
 *   executor with an empty id and none of its arguments. Every call's
 *   `tool_input_completed` follows its `tool_input_started`, under the same
 *   id, whatever id `toolCallEnd` carries.
 * - A new id on an index another call holds: the stream is refused with a
 *   classified `ProviderRequestError` naming the violation. The second
 *   call's arguments used to be appended to the first's, and the model was
 *   told its call had been cut off.
 * - Arguments that do not parse: classified once the stream has ended, as
 *   `truncated` or `malformed` (`ToolInputError`). Only the call the model's
 *   last output went to can be `truncated`, and only when the stream reported
 *   an output limit, a content filter or nothing at all. A failed parse at
 *   `toolCallEnd` defers its `tool_input_completed` to then, because what
 *   follows the call and the finish reason arrive after the block closes.
 * - `chunk.error`: when no tool input is recoverable, we surface as
 *   a thrown error after emitting the message_completed terminator so
 *   consumer cards still close. If a tool-use block was already open,
 *   we instead synthesize a tool call with runtime truncation metadata
 *   so the executor can return a model-readable retry hint.
 */
/**
 * Close out a turn that was cancelled part-way through.
 *
 * Everything a completed turn records, for a turn that stopped early: the
 * usage it did accumulate, the latency it did spend, the span it opened,
 * and a terminal event closing the message it announced.
 *
 * The event is emitted directly rather than yielded because this runs
 * inside a `catch` that is about to re-throw — a `yield` there would never
 * be pulled. Nothing here is allowed to throw over the cancellation: a
 * failure while tidying up must not replace the reason the turn ended.
 */
async function settleCancelledTurn(args: {
	emitEvent: EmitEvent
	turnId: import('../../../types/ids/index.js').TurnId
	iteration: number
	messageId: import('../../../types/ids/index.js').MessageId
	usage: ChatCompletionResponse['usage']
	text: string
	textParts?: readonly AssistantTextPart[]
	/** The sources that had arrived, kept with the part of the reply that cites them. */
	citations?: readonly Citation[]
	model: string
	startedAt: number
	span: Span
	/** How the message is recorded; a reply cut short unless said otherwise. */
	stopReason?: MessageStopReason
}): Promise<void> {
	try {
		recordTokenUsage(args.model, args.usage)
		recordModelDuration(args.model, Date.now() - args.startedAt)
		args.span.setAttributes({
			[GENAI.USAGE_INPUT_TOKENS]: promptSizeOf(args.usage),
			[GENAI.USAGE_OUTPUT_TOKENS]: args.usage.completionTokens,
			[NAMZU.CACHE_READ_TOKENS]: args.usage.cachedTokens ?? 0,
			[NAMZU.CACHE_WRITE_TOKENS]: args.usage.cacheWriteTokens ?? 0,
			...chatUsageAttributes(args.usage),
		})
		args.span.setStatus({ code: SpanStatusCode.OK })
		args.span.end()

		await args.emitEvent({
			type: 'message_completed',
			turnId: args.turnId,
			iteration: args.iteration,
			messageId: args.messageId,
			stopReason: args.stopReason ?? 'cancelled',
			usage: args.usage,
			content: args.text || undefined,
			...(args.textParts ? { textParts: args.textParts } : {}),
			...(args.citations?.length ? { citations: [...args.citations] } : {}),
		})
	} catch {
		// Best effort. The cancellation is the news.
	}
}

/**
 * A provider that asks for a reply to start over after one of its calls ran is
 * not followed: the request stays as it is, so the step is not made twice.
 */
const RESTART_AFTER_ACTION = 'The reply was restarted after one of its calls had already run.'

/** What the wait for the next piece of a reply resolves with when the person wrote first. */
const WRITTEN = Symbol('person wrote')

/** The message a stream has announced and not yet closed. */
interface OpenMessage {
	/** Puts it on record as cut short, with what it holds. Absent once it is closed. */
	settle?: () => Promise<void>
}

type StreamArgs = Parameters<typeof streamMessage> extends [OpenMessage, ...infer Rest]
	? Rest
	: never

export async function* streamProviderTurn(
	...args: StreamArgs
): AsyncGenerator<SessionEvent, StreamingTurnResult> {
	const open: OpenMessage = {}
	try {
		return yield* streamMessage(open, ...args)
	} catch (error) {
		// A failure settles its own message.
		open.settle = undefined
		throw error
	} finally {
		// Reached with the message open only when the consumer stopped reading (a host closing
		// the turn): what was shown of the reply is put on record, as a stop does.
		await open.settle?.()
	}
}

async function* streamMessage(
	open: OpenMessage,
	provider: LLMProvider,
	params: import('../../../types/provider/index.js').ChatCompletionParams,
	emitEvent: EmitEvent,
	drainPending: () => Generator<SessionEvent>,
	turnId: import('../../../types/ids/index.js').TurnId,
	iteration: number,
	forceFinalize: boolean,
	log: Logger,
	parentSpan?: Span,
	/**
	 * The id to announce this message under.
	 *
	 * Supplied by the loop so a turn that THROWS still leaves the caller
	 * holding the id it announced. The return value never arrives on a
	 * failure, so without this the one case where a failed step most wants
	 * to point at the event stream — a stream that died after
	 * `message_started`, having already emitted `message_completed` on the
	 * way out — is precisely the case that could not.
	 *
	 * Optional, so a caller with no use for the id is unchanged.
	 */
	announceAs?: import('../../../types/ids/index.js').MessageId,
	imageRecovery?: {
		readonly onAccepted: (identity: RequestImageIdentity) => Promise<void>
		/** A model refused the request for holding an image it cannot read; the retry sent none. */
		readonly textOnly?: TextOnlyModelRecovery
		/** Repairs and resends a request the provider rejects as invalid. */
		readonly repair?: RequestRepair
	},
	captureRequest = false,
	/** The session the turn belongs to, named on the chat span as `gen_ai.conversation.id`. */
	sessionId?: import('../../../types/ids/index.js').SessionId,
	/**
	 * The most characters of reasoning this step may stream before it has made a
	 * call. When it is reached the request is stopped on purpose (the abort carries
	 * a {@link StepStopped} reason) and the step ends with what it produced so far.
	 */
	reasoningCapChars?: number,
	/** Starts the calls that need no question as their blocks close; see `ToolExecutor.beginStreamingStarts`. */
	starts?: StreamingStarts,
	computerCommandPrefix?: string,
	sequence?: ComputerContinuation,
	/**
	 * Wakes while the provider is quiet. Without it what a call running beside
	 * the reply has to say, its end among it, waits for the next piece of it.
	 * `abandoned` is told when the consumer stops reading in such a wait, with
	 * the request still open.
	 */
	whileQuiet?: {
		onPendingEvents(listener: () => void): () => void
		abandoned(): void
	},
	/**
	 * Aborted when the person writes. The request is then ended, unless the reply is already
	 * ending: what is whole stays (text the model moved on from, closed tool calls) and the rest
	 * is dropped. It never cancels the turn.
	 */
	personWrote?: AbortSignal,
	/** Told how long the request went without a connection, once something is heard again. */
	offline?: (ms: number) => void,
): AsyncGenerator<SessionEvent, StreamingTurnResult> {
	assertNativeStructuredOutputSupported(provider, params)
	assertHostedWebSearchSupported(provider, params)
	// The `chat {model}` span the GenAI conventions require. There was none:
	// `chatSpanName` existed with zero call sites, so a trace carried no LLM
	// latency at all and the token counts landed on the iteration span
	// instead of the operation that produced them.
	const callStartedAt = Date.now()
	let firstDeltaSeen = false
	const chatSpan = getTracer().startSpan(chatSpanName(params.model), {}, parentContext(parentSpan))
	chatSpan.setAttributes({
		[GENAI.OPERATION_NAME]: 'chat',
		[GENAI.REQUEST_MODEL]: params.model,
		...(sessionId !== undefined ? { [GENAI.CONVERSATION_ID]: sessionId } : {}),
		[NAMZU.TURN_ID]: turnId,
		...(params.temperature !== undefined
			? { [GENAI.REQUEST_TEMPERATURE]: params.temperature }
			: {}),
		...(params.maxTokens !== undefined ? { [GENAI.REQUEST_MAX_TOKENS]: params.maxTokens } : {}),
		...chatStartAttributes(provider.id),
	})

	const messageId = announceAs ?? generateMessageId()
	await emitEvent({ type: 'message_started', turnId, iteration, messageId })

	let id = ''
	const model = ''
	let text = new StreamTextAccumulator()
	let finishReason: ChatCompletionResponse['finishReason'] = 'stop'
	// What the stream itself reported, if anything. `finishReason` above
	// defaults to 'stop' for the response; classifying unreadable tool input
	// needs to know a stream that reported nothing from one that finished.
	let reportedFinishReason: ChatCompletionResponse['finishReason'] | undefined
	// Which limit a 'length' finish reached, when it was the context window.
	let finishDetail: ChatCompletionResponse['finishDetail']
	// What the provider said about a refusal, kept with the finish that carried it.
	let refusal: ChatCompletionResponse['refusal']
	let usage: ChatCompletionResponse['usage'] = {
		promptTokens: 0,
		completionTokens: 0,
		totalTokens: 0,
		cachedTokens: 0,
		cacheWriteTokens: 0,
	}
	const citations: Citation[] = []
	/** The provider declined this reply; known as its frame arrives, before any of it is handed out. */
	let declined = false
	open.settle = () =>
		settleCancelledTurn({
			...(declined ? { stopReason: 'refusal' as const } : {}),
			emitEvent,
			turnId,
			iteration,
			messageId,
			usage,
			text: text.text,
			textParts: text.textParts,
			citations,
			model: params.model,
			startedAt: callStartedAt,
			span: chatSpan,
		})
	// Handed out only now: a turn closed there still closes the message.
	yield* drainPending()
	// Characters the model streamed so far: text, reasoning and every tool
	// call's arguments. Each call records it as it begins, so a cut-off call's
	// share of the response says whether the call itself or what came before
	// it filled the response.
	let streamedLength = 0
	const toolBuckets = new Map<number, ToolCallBucket>()
	// Places a fragment that came without an index; see `ToolCallIndexer`.
	let toolIndexer = new ToolCallIndexer()
	// The call the model's latest output went to, or `undefined` once text,
	// reasoning or a hosted tool followed it. An output limit, a content
	// filter or a dropped stream stops the response wherever it is, so this
	// is the only call one of them can have cut off. Every other call was
	// complete when the model moved on from it.
	let lastOutputCall: ToolCallBucket | undefined
	// Announce a call once its id and name are both known: `tool_input_started`,
	// then, as one delta, whatever arguments arrived before that.
	async function* announceToolCall(bucket: ToolCallBucket): AsyncGenerator<SessionEvent, void> {
		if (bucket.started || !bucket.id || !bucket.name) return
		bucket.started = true
		await emitEvent({
			type: 'tool_input_started',
			turnId,
			iteration,
			messageId,
			toolUseId: bucket.id as ToolUseId,
			toolName: bucket.name,
		})
		yield* drainPending()
		if (bucket.argsBuf) {
			await emitEvent({
				type: 'tool_input_delta',
				turnId,
				toolUseId: bucket.id as ToolUseId,
				partialJson: bucket.argsBuf,
			})
			yield* drainPending()
		}
	}
	// Reasoning blocks, bucketed by stream index exactly like tool calls.
	// Order matters on replay — a provider wants the assistant turn echoed
	// verbatim — so the map is drained in index order at the end.
	const reasoningBuckets = new Map<
		number,
		{
			type: 'thinking' | 'redacted_thinking'
			text: string
			signature?: string
			encrypted?: string
			/** Opened by a sign that the model thinks; kept only if something follows. */
			transient?: true
			/** The provider closed the block, or the step did. */
			done?: true
		}
	>()

	// Citations arrive as their own deltas, in the order the model made
	// them, and are collected verbatim: they are evidence, so reordering or
	// de-duplicating them would edit the record the reader checks against.
	let replayState: unknown

	let streamError: string | undefined
	let streamCause: unknown
	/** A tool the service runs itself started in this attempt: its effect stays if the reply is cut off. */
	let hostedToolRan = false
	/** The stream broke tool-call framing; nothing it sent becomes a tool call. */
	let framingViolated = false

	// The step's own stop: aborting it ends the request without being a caller's
	// Stop, so the turn is not cancelled by it.
	const stepStop = new AbortController()
	const readLine = () =>
		computerLineReader(
			params,
			forceFinalize ? undefined : computerCommandPrefix,
			undefined,
			sequence?.resolvePoint,
			sequence?.commandOptions,
		)
	let commandLine = readLine()
	let committedChars: number | undefined
	let more: ComputerTail | undefined
	let retained = false
	let reasoningCapped = false
	let reasoningStreamed = 0
	const streamParams = showingWait({
		...params,
		...(commandLine ? { parallelToolCalls: false } : {}),
		...(reasoningCapChars !== undefined || commandLine || personWrote
			? {
					signal: params.signal
						? AbortSignal.any([params.signal, stepStop.signal])
						: stepStop.signal,
				}
			: {}),
		stream: true,
	} satisfies import('../../../types/provider/index.js').ChatCompletionParams)
	let requestMessages: readonly Message[] | undefined
	const observeRequest = captureRequest
		? (messages: readonly Message[]) => {
				requestMessages = structuredClone(messages)
			}
		: undefined
	const resumed = sequence?.resume(
		provider,
		params,
		commandLine ? computerCommandPrefix : undefined,
	)
	if (!imageRecovery && !resumed) observeRequest?.(streamParams.messages)
	// Not the rest of a reply already held: it ends itself. A command read line by line ends the
	// loop the moment it is committed, so until then there is nothing done to lose.
	const cut = resumed ? undefined : personWrote
	const written = cut
		? new Promise<typeof WRITTEN>((resolve) => {
				if (cut.aborted) resolve(WRITTEN)
				else cut.addEventListener('abort', () => resolve(WRITTEN), { once: true })
			})
		: undefined
	// What of the reply is whole so far, and so stays if the request is ended: the text up to
	// where the model last moved on, and the calls it closed with what goes back beside them.
	let wholeText: { text: string; textParts?: readonly AssistantTextPart[] } = {
		text: '',
	}
	const keptCalls = new Set<ToolCallBucket>()
	let atLastCall:
		| { reasoning: ReasoningBlock[]; replayState: unknown; standsAlone?: true }
		| undefined
	/**
	 * Calls closed with no argument bytes. One the model then wrote past took no arguments; one it
	 * was still on may have been cut before its first.
	 */
	const bareCalls = new Set<ToolCallBucket>()
	/** When a retry's wait ends: until then no request is out, and the one before made no reply. */
	let waitingUntil = 0
	/** Written by the model and held back by the command reader, so not yet counted. */
	let heldLength = 0
	let interrupted: StreamingTurnResult['interrupted']
	const markTextWhole = () => {
		wholeText = { text: text.text, textParts: text.textParts }
	}
	/** Blocks that closed with the proof a provider asks for when they are sent back. */
	const closedReasoning = (): ReasoningBlock[] =>
		[...reasoningBuckets.entries()]
			.sort(([a], [b]) => a - b)
			.filter(([, b]) => b.done && (b.signature || b.encrypted))
			.map(([, bucket]) => ({
				type: bucket.type,
				...(bucket.text ? { text: bucket.text } : {}),
				...(bucket.signature ? { signature: bucket.signature } : {}),
				...(bucket.encrypted ? { encrypted: bucket.encrypted } : {}),
			}))
	const mayCut = () => {
		for (const bucket of bareCalls) {
			// Still the last thing written: whether it is whole is not known yet.
			if (bucket === lastOutputCall) return false
			keptCalls.add(bucket)
		}
		return (
			// A reply that is ending is let end, and what the service's own tool found cannot be
			// kept without the rest of the reply.
			reportedFinishReason === undefined &&
			!hostedToolRan &&
			// A closed call goes back to the model only with what the provider says goes beside
			// it, or says it needs nothing; until then the reply is let finish.
			(keptCalls.size === 0 ||
				atLastCall?.replayState !== undefined ||
				atLastCall?.standsAlone === true)
		)
	}
	const endForPerson = () => {
		const reported = promptSizeOf(usage) > 0
		if (Date.now() >= waitingUntil) {
			const promptTokens = reported ? usage.promptTokens : estimateMessagesTokens(params.messages)
			const completionTokens = Math.max(
				usage.completionTokens,
				Math.ceil((streamedLength + heldLength) / 4),
			)
			usage = {
				...usage,
				promptTokens,
				completionTokens,
				totalTokens: Math.max(usage.totalTokens, promptTokens + completionTokens),
			}
		}
		interrupted = { usageEstimated: !reported }
		stepStop.abort(new StepStopped(usage))
	}
	const stream =
		resumed ??
		((imageRecovery
			? streamWithProviderRejectedImageRecovery(
					provider,
					streamParams,
					imageRecovery.onAccepted,
					observeRequest,
					imageRecovery.textOnly,
					imageRecovery.repair,
				)
			: provider.chatStream(streamParams)) as AsyncIterable<StreamChunk>)

	// Drive the stream manually so each `.next()` can be RACED against the turn
	// abort: a Stop tears the in-flight model request down (the provider got
	// `params.signal`), and we ALSO stop pulling within a tick even if a
	// transport buffers or ignores the signal. The abort rejection propagates
	// out of this generator so the turn loop settles the turn as cancelled.
	// `{ once: true }` keeps a multi-iteration run from leaking a listener/turn.
	const it = stream[Symbol.asyncIterator]()
	const signal = params.signal
	let onAbort: (() => void) | undefined
	const aborted: Promise<never> | undefined = signal
		? new Promise<never>((_resolve, reject) => {
				if (signal.aborted) {
					reject(signal.reason)
					return
				}
				onAbort = () => reject(signal.reason)
				signal.addEventListener('abort', onAbort, { once: true })
			})
		: undefined

	/**
	 * Drop everything the failed attempt wrote, so the request starts over under
	 * the same message: after a restarting retry, or a swap that says the same.
	 * The failed attempt's text, reasoning and tool calls are void. A call is
	 * restarted only while still being written and nothing runs before the
	 * response settles, so a half-written call never reaches the model.
	 */
	const discardAttempt = () => {
		starts?.discard('restart')
		commandLine = readLine()
		toolBuckets.clear()
		toolIndexer = new ToolCallIndexer()
		framingViolated = false
		text = new StreamTextAccumulator()
		reasoningBuckets.clear()
		citations.length = 0
		replayState = undefined
		id = ''
		finishReason = 'stop'
		reportedFinishReason = undefined
		finishDetail = undefined
		refusal = undefined
		declined = false
		streamedLength = 0
		heldLength = 0
		reasoningStreamed = 0
		lastOutputCall = undefined
		wholeText = { text: '' }
		keptCalls.clear()
		bareCalls.clear()
		atLastCall = undefined
		usage = {
			promptTokens: 0,
			completionTokens: 0,
			totalTokens: 0,
			cachedTokens: 0,
			cacheWriteTokens: 0,
		}
	}

	// A call started during the reply, or one still running from an earlier step,
	// ends on its own time, between the reply's pieces. One listener for the
	// whole stream, aimed at the wait in progress.
	let wake: (() => void) | undefined
	let waiting = false
	const stopListening = whileQuiet?.onPendingEvents(() => wake?.())
	// Left false only when the consumer closed the generator while it streamed.
	let streamEnded = false
	// Since when the request has had no connection.
	let offlineSince: number | undefined
	const backOnline = (): void => {
		if (offlineSince === undefined) return
		offline?.(Date.now() - offlineSince)
		offlineSince = undefined
	}

	try {
		for (let first = true; ; first = false) {
			// Not before the first pull: a request that was never made costs nothing to end.
			if (!first && cut?.aborted && mayCut()) {
				signal?.throwIfAborted()
				endForPerson()
				break
			}
			const next = it.next()
			// Neutralize the dangling loser so an eventual rejection of the
			// un-awaited `next` is never an unhandled rejection.
			if (aborted || written) next.catch(() => {})
			const piece = aborted ? Promise.race([next, aborted]) : next
			const pending = written && mayCut() ? Promise.race([piece, written]) : piece
			if (stopListening) {
				let arrived = false
				const mark = () => {
					arrived = true
					wake?.()
				}
				pending.then(mark, mark)
				waiting = true
				while (!arrived) {
					// Armed before the drain: an event landing while the consumer
					// holds what was yielded still ends the wait below.
					const woken = new Promise<void>((resolve) => {
						wake = resolve
					})
					yield* drainPending()
					if (!arrived) await woken
				}
				waiting = false
				wake = undefined
			}
			const res = await pending
			if (res === WRITTEN) {
				// A Stop that arrived with the message wins.
				signal?.throwIfAborted()
				endForPerson()
				break
			}
			if (res.done) break
			let chunk = res.value

			// A backoff notice from the retry decorator, not output. Emitted
			// and drained here because this is the only moment the consumer
			// runs during a retry — the decorator is about to sleep, and it
			// is that silence a host cannot otherwise distinguish from a
			// hang. It carries no delta, so nothing below applies to it.
			if (chunk.retry) {
				// A counted try means the provider was reached.
				if (chunk.retry.waiting) offlineSince ??= Date.now()
				else backOnline()
				await emitEvent({
					type: 'provider_retry',
					turnId,
					iteration,
					attempt: chunk.retry.attempt,
					maxRetries: chunk.retry.maxRetries,
					delayMs: chunk.retry.delayMs,
					code: chunk.retry.code,
					...(chunk.retry.status !== undefined ? { status: chunk.retry.status } : {}),
					serverDirected: chunk.retry.serverDirected,
					...(chunk.retry.restart ? { restart: true } : {}),
					...(chunk.retry.stalled ? { stalled: true } : {}),
					...(chunk.retry.waiting ? { waiting: chunk.retry.waiting } : {}),
				})
				// Dropped before the notice is handed out: a turn closed there has withdrawn it. A call
				// that changed something keeps the attempt, and ends it once the notice is out.
				const acted = chunk.retry.restart === true && starts?.acted() === true
				if (chunk.retry.restart && !acted) discardAttempt()
				yield* drainPending()
				if (acted) {
					streamError = RESTART_AFTER_ACTION
					break
				}
				waitingUntil = Date.now() + chunk.retry.delayMs
				continue
			}
			waitingUntil = 0
			backOnline()

			// A chain swap, not output, and handled beside the retry notice
			// because it is the same kind of thing: a fact about HOW the answer
			// is being produced, arriving on the only channel open while the
			// consumer is blocked inside the provider's iterator. It carries no
			// delta, so nothing below applies to it either.
			if (chunk.fallback) {
				await emitEvent({
					type: 'provider_fallback',
					turnId,
					iteration,
					fromIndex: chunk.fallback.fromIndex,
					fromProviderId: chunk.fallback.fromProviderId,
					...(chunk.fallback.fromModel !== undefined
						? { fromModel: chunk.fallback.fromModel }
						: {}),
					toIndex: chunk.fallback.toIndex,
					toProviderId: chunk.fallback.toProviderId,
					...(chunk.fallback.toModel !== undefined ? { toModel: chunk.fallback.toModel } : {}),
					code: chunk.fallback.code,
					...(chunk.fallback.status !== undefined ? { status: chunk.fallback.status } : {}),
					reason: chunk.fallback.reason,
					...(chunk.fallback.restart ? { restart: true } : {}),
				})
				// Dropped before the notice is handed out: a turn closed there has withdrawn it. A call
				// that changed something keeps the attempt, and ends it once the notice is out.
				const acted = chunk.fallback.restart === true && starts?.acted() === true
				if (chunk.fallback.restart && !acted) discardAttempt()
				yield* drainPending()
				if (acted) {
					streamError = RESTART_AFTER_ACTION
					break
				}
				continue
			}

			if (chunk.error) {
				streamError = chunk.error
				break
			}
			if (commandLine) {
				const decoded = commandLine(chunk)
				if (decoded === 'wait') {
					heldLength += chunk.delta.content?.length ?? 0
					if (chunk.usage) usage = mergeTokenUsage(usage, chunk.usage)
					continue
				}
				if (decoded === 'invalid') {
					framingViolated = true
					stepStop.abort(new StepStopped())
					throw new Error('Incomplete or invalid computer command. No action was sent.')
				}
				if (decoded.committedChars !== undefined) {
					signal?.throwIfAborted()
					committedChars = streamedLength + decoded.committedChars
					more = decoded.more
					if (chunk.usage) usage = mergeTokenUsage(usage, chunk.usage)
				}
				chunk = decoded.chunk
				heldLength = 0
			}
			if (chunk.finishReason === 'content_filter') declined = true
			// Merge (per-field max), not last-write-wins: a late usage frame that
			// omits input/cache tokens must not zero the counts seen earlier in the
			// stream. Before the frame is handed out, so a turn closed there has them.
			if (chunk.usage) usage = mergeTokenUsage(usage, chunk.usage)
			if (!id && chunk.id) id = chunk.id
			// A declined reply starts nothing more, and neither does what waits.
			if (chunk.refusal || chunk.finishReason === 'content_filter') starts?.close()
			if (chunk.replayState !== undefined) replayState = chunk.replayState
			// A new text item means the one before it is whole.
			const opening = chunk.delta.textPart
			const previous = opening && text.textParts?.at(-1)
			if (previous && previous.id !== opening?.id) markTextWhole()
			text.push(chunk)
			if (chunk.textParts !== undefined) markTextWhole()

			// The first delta of the turn, of ANY kind — text, reasoning or a
			// tool call. namzu streams, so perceived latency is dominated by
			// this number, and the request histogram measures the whole call:
			// it cannot tell a fast-first-token long generation from a
			// stalled one, which is exactly the distinction a streaming UI is
			// judged on. Keyed off the delta rather than the first chunk
			// because a provider may open with a metadata-only frame.
			// A sign that a thought has begun carries no token, so it is not one.
			if (
				!firstDeltaSeen &&
				(chunk.delta.content ||
					(chunk.delta.reasoning && !chunk.delta.reasoning.transient) ||
					chunk.delta.toolCalls?.length)
			) {
				firstDeltaSeen = true
				recordTimeToFirstToken(params.model, Date.now() - callStartedAt)
			}

			if (chunk.delta.hostedTool) {
				hostedToolRan = true
				// A hosted tool starting is the model moving on. Its later status
				// changes are not new output: a driver may report the completion
				// only once the response is over.
				if (chunk.delta.hostedTool.status === 'running') {
					lastOutputCall = undefined
					markTextWhole()
				}
				// What goes into the log and to a host is the bounded list of followable addresses.
				const { sources, ...hosted } = chunk.delta.hostedTool
				const admitted = admitSearchSources(sources)
				await emitEvent({
					type: 'hosted_tool',
					turnId,
					iteration,
					tool: { ...hosted, ...(admitted ? { sources: admitted } : {}) },
				})
				yield* drainPending()
			}
			if (chunk.delta.citation) citations.push(chunk.delta.citation)

			const reasoning = chunk.delta.reasoning
			if (reasoning) {
				let bucket = reasoningBuckets.get(reasoning.index)
				// A new reasoning block, or more of its text, is the model moving
				// on. A signature or a close is not: it ends a block already begun.
				if (!bucket || reasoning.text) lastOutputCall = undefined
				if (!bucket) {
					markTextWhole()
					bucket = {
						type: reasoning.type ?? 'thinking',
						text: '',
						...(reasoning.transient ? { transient: true as const } : {}),
					}
					reasoningBuckets.set(reasoning.index, bucket)
					await emitEvent({
						type: 'reasoning_started',
						turnId,
						iteration,
						messageId,
						blockIndex: reasoning.index,
						reasoningType: bucket.type,
					})
					yield* drainPending()
				}
				if (reasoning.type) bucket.type = reasoning.type
				if (reasoning.signature) bucket.signature = reasoning.signature
				if (reasoning.encrypted) bucket.encrypted = reasoning.encrypted
				if (reasoning.text) {
					bucket.text += reasoning.text
					streamedLength += reasoning.text.length
					reasoningStreamed += reasoning.text.length
					await emitEvent({
						type: 'reasoning_delta',
						turnId,
						iteration,
						messageId,
						blockIndex: reasoning.index,
						text: reasoning.text,
					})
					yield* drainPending()
				}
				if (reasoning.done) {
					bucket.done = true
					await emitEvent({
						type: 'reasoning_completed',
						turnId,
						iteration,
						messageId,
						blockIndex: reasoning.index,
						...(bucket.text ? { text: bucket.text } : {}),
						signed: bucket.signature !== undefined,
					})
					yield* drainPending()
				}
				// Reasoning that reaches the cap before any call has begun ends the step.
				if (
					reasoningCapChars !== undefined &&
					reasoningStreamed >= reasoningCapChars &&
					toolBuckets.size === 0
				) {
					reasoningCapped = true
					if (!reasoning.done) {
						bucket.done = true
						await emitEvent({
							type: 'reasoning_completed',
							turnId,
							iteration,
							messageId,
							blockIndex: reasoning.index,
							...(bucket.text ? { text: bucket.text } : {}),
							signed: bucket.signature !== undefined,
						})
						yield* drainPending()
					}
					stepStop.abort(new StepStopped())
					break
				}
			}

			if (chunk.delta.content) {
				// Text a driver adds of its own, such as a list of sources, comes
				// after the model stopped. It is not the model moving on from a
				// call, and not part of what came before one.
				if (chunk.delta.contentOrigin !== 'driver') {
					streamedLength += chunk.delta.content.length
					lastOutputCall = undefined
				}
				await emitEvent({
					type: 'text_delta',
					turnId,
					iteration,
					messageId,
					text: chunk.delta.content,
					...(chunk.delta.textPart ? { textPart: chunk.delta.textPart } : {}),
				})
				yield* drainPending()
			}

			for (const tc of chunk.delta.toolCalls ?? []) {
				if (isUnindexedFragment(tc)) {
					// Neither an id nor an index: never a guess. Evaluated fresh
					// for THIS fragment, not decided once when some call opened —
					// a call's buffer stops accepting text the moment it becomes
					// one complete JSON value, and only the state right now says
					// which open calls still could be this fragment's target.
					const placement = toolIndexer.placeUnindexedFragment((i) => {
						const b = toolBuckets.get(i)
						if (!b || b.completed) return false
						return b.argsBuf === '' || !parseToolArguments(b.argsBuf).ok
					})
					if (typeof placement === 'number') {
						let bucket = toolBuckets.get(placement)
						if (!bucket) {
							bucket = {
								id: '',
								name: '',
								argsBuf: '',
								started: false,
								completed: false,
								parsed: null,
								precedingLength: streamedLength,
							}
							toolBuckets.set(placement, bucket)
							lastOutputCall = bucket
							markTextWhole()
						}
						if (tc.function?.name && !bucket.name) bucket.name = tc.function.name
						const fragment = tc.function?.arguments
						if (fragment) {
							bucket.argsBuf += fragment
							streamedLength += fragment.length
							lastOutputCall = bucket
						}
						if (!bucket.started) {
							yield* announceToolCall(bucket)
						} else if (fragment) {
							await emitEvent({
								type: 'tool_input_delta',
								turnId,
								toolUseId: bucket.id as ToolUseId,
								partialJson: fragment,
							})
							yield* drainPending()
						}
					} else {
						// More than one open call could still have taken this
						// fragment, or none could: every candidate is
						// unreadable, and the fragment itself is attributed to
						// none of them — appending it to a guess is exactly the
						// splice this exists to refuse.
						for (const candidate of placement.candidates) {
							const stuck = toolBuckets.get(candidate.index)
							if (stuck) stuck.interleaved = true
						}
						log.warn('tool-call fragments arrived interleaved with no index', {
							[NAMZU.TURN_ID]: turnId,
							[NAMZU.ITERATION]: iteration,
							'exception.message': describeToolCallInterleaving({
								kind: 'interleaved_without_index',
								candidates: placement.candidates,
							}),
						})
					}
					continue
				}
				const index = toolIndexer.indexOf(tc)
				let bucket = toolBuckets.get(index)
				const violation = toolCallFramingViolation(bucket, tc, index)
				if (violation) {
					// Refused, not repaired: after either violation no buffer can be
					// trusted to hold one call's arguments, and guessing is what
					// told a model its intact call had been cut off. Thrown so the
					// stream is torn down like any other stream failure; the flag
					// keeps the recovery below from turning it into tool calls.
					framingViolated = true
					throw new ProviderRequestError({
						kind: 'server',
						providerId: provider.id,
						detail: describeToolCallFramingViolation(violation),
					})
				}
				if (!bucket) {
					bucket = {
						id: tc.id ?? '',
						name: tc.function?.name ?? '',
						argsBuf: '',
						started: false,
						completed: false,
						parsed: null,
						precedingLength: streamedLength,
					}
					toolBuckets.set(index, bucket)
					lastOutputCall = bucket
					markTextWhole()
				}
				if (tc.id && !bucket.id) bucket.id = tc.id
				if (tc.function?.name && !bucket.name) bucket.name = tc.function.name

				// Arguments belong to the call at their index whether or not its
				// id has arrived yet: the index is what groups a call's fragments.
				// Until the call can be announced they are only buffered, and the
				// announcement carries them.
				const fragment = tc.function?.arguments
				if (fragment) {
					bucket.argsBuf += fragment
					streamedLength += fragment.length
					lastOutputCall = bucket
				}

				if (!bucket.started) {
					yield* announceToolCall(bucket)
				} else if (fragment) {
					await emitEvent({
						type: 'tool_input_delta',
						turnId,
						toolUseId: bucket.id as ToolUseId,
						partialJson: fragment,
					})
					yield* drainPending()
				}
			}

			if (chunk.delta.toolCallEnd) {
				const { id: endId, standsAlone } = chunk.delta.toolCallEnd
				const index = toolIndexer.closedIndex(chunk.delta.toolCallEnd)
				const bucket = index === undefined ? undefined : toolBuckets.get(index)
				if (bucket && !bucket.completed) {
					// The block close names the call too; a call whose id no
					// fragment carried is announced by it.
					if (!bucket.id && endId) bucket.id = endId
					yield* announceToolCall(bucket)
				}
				// Settled here only once announced, and always under the id it
				// was announced with, which is the id it runs under. A close
				// with an empty id, or for a call whose name never came, leaves
				// the call to the loop after the stream, which gives it an id
				// and announces it first. The close's own id was used here
				// before: an empty one completed a call that was not yet
				// announced, under an id no other event of the call carried.
				// A close with no argument bytes does not say the call takes none: an
				// output limit closes the block it cut before its first byte too. What it
				// was is settled below, once it is known how the response ended.
				const asClosed = () => ({
					reasoning: closedReasoning(),
					replayState,
					...(standsAlone ? { standsAlone } : {}),
				})
				if (bucket?.started && !bucket.completed && !bucket.argsBuf) {
					bareCalls.add(bucket)
					atLastCall = asClosed()
				}
				if (bucket?.started && !bucket.completed && bucket.argsBuf) {
					bucket.completed = true
					// An interleaved call is never taken at its buffer's word: it
					// may hold another call's spliced-in fragments, or be missing
					// whatever an id-less fragment carried elsewhere instead.
					const parsed = bucket.interleaved
						? { ok: false as const, parseError: INTERLEAVED_TOOL_INPUT_PARSE_ERROR }
						: parseToolArguments(bucket.argsBuf)
					if (parsed.ok) {
						bucket.parsed = parsed.value
						keptCalls.add(bucket)
						atLastCall = asClosed()
						markTextWhole()
						// Some models prefer a native function call even with the line
						// protocol. Only the driver's explicit, matching block close can
						// commit it. Parseable JSON by itself is not a boundary.
						if (
							commandLine &&
							committedChars === undefined &&
							toolBuckets.size === 1 &&
							bucket.name === 'computer_use' &&
							endId === bucket.id &&
							!framingViolated &&
							!reportedFinishReason &&
							!chunk.finishReason &&
							!chunk.refusal &&
							!refusal &&
							!text.text &&
							!chunk.delta.contentOrigin &&
							// Unless the state came with this very close: it covers the call.
							(replayState === undefined || chunk.replayState !== undefined)
						) {
							committedChars = streamedLength
							finishReason = reportedFinishReason = 'tool_calls'
						}
						await emitEvent({
							type: 'tool_input_completed',
							turnId,
							toolUseId: bucket.id as ToolUseId,
							input: parsed.value,
						})
						// The block is closed and its input read: the one point where a
						// call that needs no question may start while the reply goes on.
						// Nothing starts from a reply already known to be declined.
						if (starts && !declined && !refusal && !chunk.refusal) {
							// Its place among the calls, in the order they opened.
							starts.offer({
								index: [...toolBuckets.values()].indexOf(bucket),
								id: bucket.id,
								name: bucket.name,
								// As the finished reply writes them, so the two are one call.
								arguments: JSON.stringify(parsed.value),
								reply: {
									content: text.text,
									...(text.textParts ? { textParts: text.textParts } : {}),
									reasoning: closedReasoning(),
									replayState,
								},
							})
						}
						yield* drainPending()
					} else {
						// Whether this call was cut off or malformed is decided by
						// what follows it and how the response ends, and both
						// arrive after the block closes. Its completion is emitted
						// once the stream is over.
						bucket.parsed = {}
						bucket.pendingFailure = parsed
					}
				}
			}

			if (chunk.finishReason) {
				finishReason = chunk.finishReason
				reportedFinishReason = chunk.finishReason
				finishDetail = chunk.finishReason === 'length' ? chunk.finishDetail : undefined
			}
			if (chunk.refusal) refusal = chunk.refusal
			if (committedChars !== undefined) {
				signal?.throwIfAborted()
				// End just this generation. The normal executor owns the call,
				// including its approval, focus checks and tool receipt. Estimate
				// missing usage from the entire command, including split fragments.
				const promptTokens = usage.promptTokens || estimateMessagesTokens(params.messages)
				const completionTokens = usage.completionTokens || Math.ceil(committedChars / 4)
				usage = {
					...usage,
					promptTokens,
					completionTokens,
					totalTokens: Math.max(usage.totalTokens, promptTokens + completionTokens),
				}
				if (more && sequence && computerCommandPrefix) {
					sequence.hold({
						tail: more,
						usage,
						stop: stepStop,
						it,
						provider,
						model: params.model,
						prefix: computerCommandPrefix,
					})
					retained = true
				} else stepStop.abort(new StepStopped(usage))
				break
			}
		}
		streamEnded = true
	} catch (err) {
		streamEnded = true
		// An abort tears the turn down: propagate it so the turn loop settles the
		// run as cancelled rather than recording a normal (errored) turn. Any
		// other stream error is captured into the synthesized response as before.
		if (signal?.aborted) {
			// Settle what the turn already produced BEFORE unwinding. Throwing
			// straight from here skipped everything below: the usage merged so
			// far was discarded wholesale, so every cancelled turn
			// under-reported its own cost; the span opened for this call was
			// never ended, so it never exported at all; and a host consuming
			// the message lifecycle saw a message begin and never end.
			//
			// The stream-ERROR path a few lines down already does exactly
			// this. Cancel was the one exit that skipped it, which is the
			// opposite of what its frequency deserves.
			await open.settle?.()
			throw err
		}
		streamError = err instanceof Error ? err.message : String(err)
		// Kept, not just its text. The classification a driver produced —
		// which code, which status, whether repeating the call could work —
		// is the whole basis for settling a transient fault as PAUSED rather
		// than failed, and flattening it to a message threw all of it away.
		streamCause = err
	} finally {
		// Whatever ends the request while it waits, a message from the person or a Stop included,
		// the time it had no connection is still not the turn's.
		backOnline()
		if (onAbort) signal?.removeEventListener('abort', onAbort)
		stopListening?.()
		// A call that changes something does not go on for a consumer that left.
		if (waiting || (!streamEnded && starts?.acted())) whileQuiet?.abandoned()
		// Request cleanup on every exit, but never wait for a blocked provider's
		// pending next(). An async generator queues return() behind that pull;
		// awaiting it would undo the cancellation race above. Provider metering
		// independently records cancellation and any already-issued late receipt.
		try {
			if (!retained) void it.return?.().catch(() => {})
		} catch {
			// Cleanup cannot replace the original stream outcome.
		}
	}

	if (interrupted) {
		// A thought still open is closed for the reader; the model is not sent it again.
		for (const [index, bucket] of reasoningBuckets) {
			if (bucket.done) continue
			await emitEvent({
				type: 'reasoning_completed',
				turnId,
				iteration,
				messageId,
				blockIndex: index,
				...(bucket.text ? { text: bucket.text } : {}),
				signed: bucket.signature !== undefined,
			})
			yield* drainPending()
		}
		// Half a call is never kept, nor read as one the model wrote badly.
		for (const [index, bucket] of toolBuckets) {
			if (!keptCalls.has(bucket)) toolBuckets.delete(index)
		}
		finishReason = toolBuckets.size > 0 ? 'tool_calls' : 'stop'
	}

	// A call whose id never arrived is still one call: its index grouped its
	// fragments. Only the name its result is filed under is missing, so it is
	// given one, as a driver does for a wire that sends none, and announced.
	for (const bucket of toolBuckets.values()) {
		if (bucket.id || !bucket.name) continue
		bucket.id = generateToolCallId()
		log.warn('tool call arrived without an id; one was assigned', {
			[NAMZU.TURN_ID]: turnId,
			'namzu.runtime.tool_use_id': bucket.id,
			[GENAI.TOOL_NAME]: bucket.name,
		})
		yield* announceToolCall(bucket)
	}

	// Settle every tool call the stream left open or unreadable. Two paths
	// arrive here:
	//
	//   1. No `toolCallEnd` came for the call — a driver that never emits one
	//      (every call then settles here), or a stream that stopped before
	//      the block closed — or it came for a call with no argument bytes.
	//      A buffer that parses is kept.
	//   2. `toolCallEnd` came and the buffer did not parse. Its completion was
	//      held back until now, because what it is depends on how the
	//      response ended.
	//
	// An unreadable buffer becomes `parsed = {}` — the safe fallback, so the
	// executor's `JSON.parse(arguments)` succeeds and nothing downstream
	// crashes — plus `inputError`. It is `truncated` only for the call the
	// model's last output went to, when the output limit or a content filter
	// stopped the response or it reported nothing at all: whatever stopped
	// the response could cut no other call. Every other unreadable call is
	// `malformed`: the response finished normally, or the model moved on to
	// more output, so it had finished writing the call. The executor turns
	// that into a message the model can act on. Without it the model got a
	// generic "<field> is required" error for a call it did not know was
	// broken, and a cut-off call came back with the same long input, into
	// the same cutoff, in a loop. Calling a malformed call cut off tells the
	// model to send less, which does not fix its JSON.
	for (const bucket of toolBuckets.values()) {
		let failure = bucket.pendingFailure
		if (!failure) {
			if (!bucket.started || bucket.completed) continue
			bucket.completed = true
			// An empty buffer reads as a call with no arguments. When the stream
			// broke while the model was on this call, the arguments may simply not
			// have arrived, whether or not the block was closed.
			// The same when an output limit or a content filter stopped the response there.
			const cutBeforeArguments =
				((streamError !== undefined && !reportedFinishReason) ||
					reportedFinishReason === 'length' ||
					reportedFinishReason === 'content_filter') &&
				!bucket.argsBuf &&
				bucket === lastOutputCall
			const parsed = bucket.interleaved
				? { ok: false as const, parseError: INTERLEAVED_TOOL_INPUT_PARSE_ERROR }
				: cutBeforeArguments
					? { ok: false as const, parseError: 'The stream broke before any argument arrived.' }
					: parseToolArguments(bucket.argsBuf)
			if (parsed.ok) {
				bucket.parsed = parsed.value
				await emitEvent({
					type: 'tool_input_completed',
					turnId,
					toolUseId: bucket.id as ToolUseId,
					input: parsed.value,
				})
				yield* drainPending()
				continue
			}
			failure = parsed
		}
		bucket.pendingFailure = undefined
		bucket.parsed = {}
		// An interleaved call is always `malformed`, never `classifyUnreadableToolInput`'s
		// call: whether it happens to be this response's last output and
		// whether the response was cut off are both beside the point here —
		// the buffer it would be judged by cannot be trusted either way.
		const inputError: ToolInputError = bucket.interleaved
			? {
					reason: 'malformed',
					parseError: INTERLEAVED_TOOL_INPUT_PARSE_ERROR,
					length: bucket.argsBuf.length,
					precedingLength: bucket.precedingLength,
				}
			: classifyUnreadableToolInput(
					failure,
					{
						length: bucket.argsBuf.length,
						precedingLength: bucket.precedingLength,
						last: bucket === lastOutputCall,
					},
					reportedFinishReason,
					usage,
					finishDetail,
				)
		bucket.inputError = inputError
		log.warn('tool input could not be read', {
			[NAMZU.TURN_ID]: turnId,
			'namzu.runtime.tool_use_id': bucket.id,
			[GENAI.TOOL_NAME]: bucket.name,
			'namzu.runtime.reason': inputError.reason,
			'namzu.runtime.finish_reason': reportedFinishReason ?? 'none',
			'namzu.runtime.buffer_length': bucket.argsBuf.length,
			'exception.message': inputError.parseError,
		})
		await emitEvent({
			type: 'tool_input_completed',
			turnId,
			toolUseId: bucket.id as ToolUseId,
			input: {},
			inputTruncated: true,
			inputError,
			partialArguments: capPartialArguments(bucket.argsBuf),
		})
		yield* drainPending()
	}

	// `arguments` MUST be valid JSON for the executor's `JSON.parse`
	// (`runtime/query/executor.ts:executeSingle`) to succeed. We
	// always serialise from the bucket's `parsed` object (filled by
	// either the `toolCallEnd` branch above or the post-stream flush
	// loop) instead of re-emitting `argsBuf`. When the arguments could not
	// be read, `metadata.inputTruncated` and `metadata.inputError` carry
	// that state; the executor parses cleanly and returns a specific
	// model-readable retry hint instead of the generic "Invalid JSON in
	// tool arguments" intercept.
	const toolCalls = [...toolBuckets.entries()]
		.sort(([a], [b]) => a - b)
		.map(([, b]) => ({
			id: b.id,
			type: 'function' as const,
			function: {
				name: b.name,
				arguments: JSON.stringify(b.parsed ?? {}),
			},
			// Carry the partial buffer alongside the flag. `arguments` is
			// normalized to `{}` above, so without this the only record of
			// what the model was actually saying is gone — and a
			// `repairToolCall` hook has nothing to repair.
			...(b.inputError
				? {
						metadata: {
							inputTruncated: true,
							partialArguments: b.argsBuf,
							inputError: b.inputError,
						},
					}
				: {}),
		}))

	// Not after a framing violation: the calls it would recover are the ones
	// the stream was just refused for garbling.
	//
	// Nor when the stream was cut by a connection that may come back and no
	// call came through whole: the retries are spent, the half-written call is
	// not the model's mistake, and telling the model about it would spend a
	// turn on a fault it cannot fix. The failure goes up and the turn pauses.
	const cutByConnection =
		streamError !== undefined &&
		streamCause !== undefined &&
		classifyProviderError(streamCause).retryable
	// Nor where the provider said not to use the reply: none of its calls runs.
	// A reply declined after one of its calls already ran is one of those: what
	// ran is kept, and nothing else of it is started by the way back.
	const declinedAfterAction =
		(refusal !== undefined || reportedFinishReason === 'content_filter') && starts?.acted() === true
	const recoveredToolInputFromStreamError =
		streamError !== undefined &&
		!declinedAfterAction &&
		!framingViolated &&
		!isUnusableBilledReply(streamCause) &&
		toolCalls.some(
			(tc) => tc.id && tc.function.name && (!cutByConnection || !tc.metadata?.inputError),
		)
	const effectiveFinishReason: ChatCompletionResponse['finishReason'] =
		recoveredToolInputFromStreamError ? 'tool_calls' : finishReason

	if (recoveredToolInputFromStreamError) {
		log.warn('provider stream failed after tool input; surfacing tool call to executor', {
			[NAMZU.TURN_ID]: turnId,
			[NAMZU.ITERATION]: iteration,
			'exception.message': streamError,
			'namzu.runtime.tool_call_count': toolCalls.length,
		})
	}

	const stopReason: MessageStopReason = streamError
		? recoveredToolInputFromStreamError
			? 'tool_use'
			: 'refusal'
		: interrupted && toolCalls.length === 0
			? 'cancelled'
			: synthesizeMessageStopReason(effectiveFinishReason, forceFinalize)

	open.settle = undefined
	await emitEvent({
		type: 'message_completed',
		turnId,
		iteration,
		messageId,
		stopReason,
		usage,
		content: text.text || undefined,
		...(text.textParts ? { textParts: text.textParts } : {}),
		...(citations.length > 0 ? { citations } : {}),
	})
	yield* drainPending()

	if (streamError && !recoveredToolInputFromStreamError) {
		starts?.discard('stream_error')
		chatSpan.setAttributes(errorTypeAttributes(genAiErrorType(streamCause)))
		chatSpan.setStatus({ code: SpanStatusCode.ERROR, message: streamError })
		// A billed reply that is not to be used was still paid for.
		if (isUnusableBilledReply(streamCause)) {
			recordTokenUsage(params.model, usage)
			recordModelDuration(params.model, Date.now() - callStartedAt)
			chatSpan.setAttributes({
				[GENAI.USAGE_INPUT_TOKENS]: promptSizeOf(usage),
				[GENAI.USAGE_OUTPUT_TOKENS]: usage.completionTokens,
				[NAMZU.CACHE_READ_TOKENS]: usage.cachedTokens ?? 0,
				[NAMZU.CACHE_WRITE_TOKENS]: usage.cacheWriteTokens ?? 0,
				...chatUsageAttributes(usage),
			})
		}
		chatSpan.end()

		// A classified provider failure is rethrown AS ITSELF. Wrapping it in
		// a fresh error dropped `retryable`, `status` and `retryAfterMs`,
		// and `NamzuError`'s own default for `provider_error` is
		// not-retryable — so a 429 that had exhausted its backoff settled the
		// run FAILED, where the documented behaviour is a pause with a
		// checkpoint to resume from. `toPlatformError` already projects this
		// shape correctly; it was never reached.
		//
		// The asymmetry this fixes was visible: the same 529 raised inside
		// the compaction verifier propagates untouched and DOES pause, so
		// identical faults settled oppositely depending on whether compaction
		// happened to run that iteration.
		// Whatever the class of the error: a request that ran a tool of the service's own is not
		// sent again by anything that catches it.
		if (hostedToolRan && typeof streamCause === 'object' && streamCause !== null)
			failuresAfterHostedTool.add(streamCause)
		if (isUnusableBilledReply(streamCause)) usageOfUnusableReplies.set(streamCause as object, usage)
		if (streamCause instanceof ProviderError) throw streamCause
		// The newer classified shape carries the same guarantee, and the turn
		// boundary reads it to decide between a pause and a failure.
		if (isProviderRequestError(streamCause)) {
			const replayRisk = hostedToolRan ? 'hosted_tool' : text.text ? 'shown_text' : undefined
			if (replayRisk) streamCause.replayRisk = replayRisk
			if (text.text) streamCause.textShown = true
			throw streamCause
		}

		throw new NamzuError({
			code: 'provider_error',
			message: `Provider stream error: ${streamError}`,
			details: { model: params.model },
			// Even when the cause is not classified, keeping it means a host
			// reading the chain sees what actually happened rather than a
			// sentence about it.
			...(streamCause !== undefined ? { cause: streamCause } : {}),
		})
	}

	// Drained in stream-index order: the replay contract is about the
	// original block order, and a Map preserves insertion order, not index
	// order, when a provider interleaves blocks.
	// The event above carries what was said, which stays on screen; the response carries what of
	// it is whole, which the history keeps.
	const kept = interrupted
		? {
				text: wholeText.text,
				textParts: wholeText.textParts,
				replayState: toolCalls.length > 0 ? atLastCall?.replayState : undefined,
				reasoning:
					toolCalls.length > 0
						? (atLastCall?.reasoning ?? [])
						: wholeText.text
							? closedReasoning()
							: [],
				citations: wholeText.text === text.text ? citations : [],
			}
		: undefined

	const reasoningBlocks: ReasoningBlock[] = [...reasoningBuckets.entries()]
		.sort(([a], [b]) => a - b)
		// A sign that nothing followed is no block of the reply.
		.filter(([, b]) => !b.transient || b.text || b.signature || b.encrypted)
		.map(([, bucket]) => ({
			type: bucket.type,
			...(bucket.text ? { text: bucket.text } : {}),
			...(bucket.signature ? { signature: bucket.signature } : {}),
			...(bucket.encrypted ? { encrypted: bucket.encrypted } : {}),
		}))

	const response: ChatCompletionResponse = {
		id: id || messageId,
		model: model || params.model,
		message: {
			role: 'assistant',
			content: (kept ? kept.text : text.text) || null,
			...((kept ? kept.textParts : text.textParts)
				? { textParts: kept ? kept.textParts : text.textParts }
				: {}),
			toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
			...((kept?.reasoning ?? reasoningBlocks).length > 0
				? { reasoning: kept?.reasoning ?? reasoningBlocks }
				: {}),
			...((kept ? kept.replayState : replayState) !== undefined
				? { replayState: kept ? kept.replayState : replayState }
				: {}),
			...((kept?.citations ?? citations).length > 0
				? { citations: kept?.citations ?? citations }
				: {}),
		},
		finishReason: effectiveFinishReason,
		...(effectiveFinishReason === 'length' && finishDetail ? { finishDetail } : {}),
		...(effectiveFinishReason === 'content_filter' && refusal ? { refusal } : {}),
		usage,
	}

	// The same numbers as a MEASUREMENT, not only as a span attribute.
	// A span answers "what happened in this turn"; a metric answers "what is
	// this costing across every turn", and no amount of span attributes adds
	// up to the second question without a trace backend willing to
	// aggregate them.
	recordTokenUsage(params.model, usage)
	recordModelDuration(params.model, Date.now() - callStartedAt)

	// Usage belongs on the span for the call that produced it, not on the
	// iteration that happened to contain it.
	chatSpan.setAttributes({
		[GENAI.RESPONSE_MODEL]: response.model,
		[GENAI.RESPONSE_ID]: response.id,
		[GENAI.RESPONSE_FINISH_REASONS]: [response.finishReason],
		[GENAI.USAGE_INPUT_TOKENS]: promptSizeOf(usage),
		[GENAI.USAGE_OUTPUT_TOKENS]: usage.completionTokens,
		[NAMZU.CACHE_READ_TOKENS]: usage.cachedTokens ?? 0,
		[NAMZU.CACHE_WRITE_TOKENS]: usage.cacheWriteTokens ?? 0,
		...chatUsageAttributes(usage),
	})
	chatSpan.setStatus({ code: SpanStatusCode.OK })
	chatSpan.end()

	return {
		response,
		messageId,
		...(requestMessages ? { requestMessages } : {}),
		...(reasoningCapped ? { reasoningCapped } : {}),
		...(interrupted ? { interrupted } : {}),
	}
}
