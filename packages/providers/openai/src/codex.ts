import type {
	AssistantTextPart,
	ChatCompletionParams,
	InferenceSpeed,
	LLMProvider,
	ModelInfo,
	ProviderCapabilities,
	ProviderRoute,
	ReasoningEffort,
	RequestWireShape,
	StreamChunk,
	TokenUsage,
} from '@namzu/sdk'
import {
	ProviderRequestError,
	isProviderRequestError,
	providerVendorError,
	selectAssistantText,
	toToolResultBlocks,
} from '@namzu/sdk'
import OpenAI from 'openai'
import type {
	ResponseCreateParamsStreaming,
	ResponseFunctionCallOutputItemList,
	ResponseInputImage,
	ResponseInputImageContent,
	ResponseInputItem,
	ResponseInputMessageContentList,
	ResponseOutputItem,
	ResponseStreamEvent,
	Tool,
} from 'openai/resources/responses/responses'

import { createHash } from 'node:crypto'
import { openAIEventStream, providerStreamError } from './event-stream.js'
import { type FastTier, assertFastModeAccepted, servedSpeed } from './fast-mode.js'
import { CODEX_DEFAULT_BASE_URL, codexRequestHeaders } from './images.js'
import { subscriptionLimits, subscriptionSpeedTiers } from './model-limits.js'
import { markAnswered, mayConnect, responseOutput, responsesStream } from './responses-socket.js'
import { joinText } from './text-seam.js'
import type { CodexConfig } from './types.js'

export const CODEX_CAPABILITIES: ProviderCapabilities = {
	supportsHostedWebSearch: true,
	supportsTools: true,
	supportsStreaming: true,
	supportsFunctionCalling: true,
	supportsNativeStructuredOutput: true,
	supportsVision: true,
	supportsDocuments: false,
	supportsToolResultImages: true,
	supportsToolResultDocuments: false,
}

const DEFAULT_CODEX_BASE_URL = CODEX_DEFAULT_BASE_URL

/** A listing entry that takes `reasoning.summary` and does not turn summaries off itself. */
function subscriptionAllowsSummary(item: Record<string, unknown>): boolean {
	return (
		item.supports_reasoning_summary_parameter !== false && item.default_reasoning_summary !== 'none'
	)
}

interface SubscriptionReasoningProfile {
	readonly default?: ReasoningEffort
	readonly levels: readonly ReasoningEffort[]
	/** The level the listing says `ultra` is sent as; see {@link wireEffort}. */
	readonly ultraAs?: ReasoningEffort
}

const KNOWN_EFFORT_LEVELS: readonly ReasoningEffort[] = [
	'none',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max',
	'ultra',
]

/**
 * The effort menu a listing entry states. A level this driver does not know is left out and the
 * others are still offered; an entry that is not a level at all, or one listed twice, and a list
 * with no known level in it, say nothing.
 */
function subscriptionReasoningProfile(
	item: Record<string, unknown>,
): SubscriptionReasoningProfile | undefined {
	if (!Array.isArray(item.supported_reasoning_levels)) return undefined
	const levels: ReasoningEffort[] = []
	for (const entry of item.supported_reasoning_levels) {
		const effort = record(entry)?.effort
		if (typeof effort !== 'string') return undefined
		if (!KNOWN_EFFORT_LEVELS.includes(effort as ReasoningEffort)) continue
		if (levels.includes(effort as ReasoningEffort)) return undefined
		levels.push(effort as ReasoningEffort)
	}
	if (levels.length === 0 && item.supported_reasoning_levels.length > 0) return undefined
	const defaultLevel = item.default_reasoning_level
	const ultraAs = item.multi_agent_reasoning_effort
	return {
		levels: Object.freeze(levels),
		...(typeof defaultLevel === 'string' && levels.includes(defaultLevel as ReasoningEffort)
			? { default: defaultLevel as ReasoningEffort }
			: {}),
		...(typeof ultraAs === 'string' &&
		ultraAs !== 'ultra' &&
		levels.includes(ultraAs as ReasoningEffort)
			? { ultraAs: ultraAs as ReasoningEffort }
			: {}),
	}
}

/**
 * The effort the subscription backend is sent for the level a person picked. `ultra` is a level
 * the client offers and not one the backend takes: it goes out as the level the listing names for
 * it, else as the highest other level the model lists (`max` where it has it), and as `max` where
 * no listing has answered.
 */
function wireEffort(
	effort: ReasoningEffort,
	profile: SubscriptionReasoningProfile | undefined,
): ReasoningEffort {
	if (effort !== 'ultra') return effort
	return (
		profile?.ultraAs ??
		[...KNOWN_EFFORT_LEVELS]
			.reverse()
			.find((level) => level !== 'ultra' && profile?.levels.includes(level)) ??
		'max'
	)
}

/** How long an answer the model is asked for, in the subscription backend's words. */
type Verbosity = 'low' | 'medium' | 'high'

/** The listing's words for how a model is meant to use tools (the SDK's `ModelToolMode`). */
type ToolMode = 'direct' | 'code_mode' | 'code_mode_only'

/** The listing entry's tool mode; a value it has not named before is ignored. */
function subscriptionToolMode(item: Record<string, unknown>): ToolMode | undefined {
	const mode = item.tool_mode
	return mode === 'direct' || mode === 'code_mode' || mode === 'code_mode_only' ? mode : undefined
}

/** The answer length a listing entry says its model is tuned for, where it declares both. */
function subscriptionVerbosity(item: Record<string, unknown>): Verbosity | undefined {
	if (item.support_verbosity !== true) return undefined
	const level = item.default_verbosity
	return level === 'low' || level === 'medium' || level === 'high' ? level : undefined
}

interface CodexReplayState {
	readonly kind: 'namzu.codex.responses'
	readonly version: 1
	readonly route: ProviderRoute
	readonly content: string | null
	readonly textParts?: readonly AssistantTextPart[]
	readonly toolCalls: readonly {
		readonly id: string
		readonly name: string
		readonly arguments: string
	}[]
	readonly items: readonly ResponseOutputItem[]
	/**
	 * Taken as a tool call closed, before the response was over: the reply may hold messages
	 * written after that call, see {@link itemsBeforeAndAfter}.
	 */
	readonly partial?: true
}

function sameRoute(left: ProviderRoute, right: ProviderRoute): boolean {
	return (
		left.providerId === right.providerId &&
		left.model === right.model &&
		left.chainIndex === right.chainIndex
	)
}

function record(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null
}

function isRoute(value: unknown): value is ProviderRoute {
	const route = record(value)
	return (
		typeof route?.providerId === 'string' &&
		typeof route.model === 'string' &&
		Number.isInteger(route.chainIndex) &&
		(route.chainIndex as number) >= 0
	)
}

function durableToolCalls(
	message: Extract<ChatCompletionParams['messages'][number], { role: 'assistant' }>,
): CodexReplayState['toolCalls'] {
	return (message.toolCalls ?? []).map((call) => ({
		id: call.id,
		name: call.function.name,
		arguments: call.function.arguments,
	}))
}

function isCodexReplayState(value: unknown): value is CodexReplayState {
	const state = record(value)
	if (
		state?.kind !== 'namzu.codex.responses' ||
		state.version !== 1 ||
		!isRoute(state.route) ||
		(state.content !== null && typeof state.content !== 'string') ||
		!Array.isArray(state.toolCalls) ||
		!Array.isArray(state.items)
	) {
		return false
	}
	return state.toolCalls.every((item) => {
		const call = record(item)
		return (
			typeof call?.id === 'string' &&
			typeof call.name === 'string' &&
			typeof call.arguments === 'string'
		)
	})
}

/** A call's arguments without the spacing the model wrote them with: the history keeps none. */
function sameCalls(
	left: CodexReplayState['toolCalls'],
	right: CodexReplayState['toolCalls'],
): boolean {
	const read = (calls: CodexReplayState['toolCalls']) =>
		JSON.stringify(
			calls.map(({ id, name, arguments: text }) => {
				try {
					return [id, name, JSON.stringify(JSON.parse(text || '{}'))]
				} catch {
					return [id, name, text]
				}
			}),
		)
	return read(left) === read(right)
}

function messageText(item: Extract<ResponseOutputItem, { type: 'message' }>): string {
	return item.content
		.filter((part) => part.type === 'output_text')
		.map((part) => part.text)
		.join('')
}

/** What the items of a response add up to: the reply's calls and its text. */
function replyOf(output: readonly ResponseOutputItem[]) {
	const calls = output
		.filter((item) => item.type === 'function_call')
		.map((item) => ({ id: item.call_id, name: item.name, arguments: item.arguments }))
	const textParts: AssistantTextPart[] = output
		.filter((item) => item.type === 'message')
		.map((item) => ({
			id: item.id,
			...(item.phase === 'commentary' || item.phase === 'final_answer'
				? { phase: item.phase }
				: {}),
			text: messageText(item),
		}))
	const phased = textParts.some((part) => part.phase !== undefined)
	const content = phased
		? selectAssistantText(textParts)
		: textParts.reduce((all, part) => joinText(all, part.text), '')
	return { calls, textParts, phased, content }
}

/**
 * The items of a state taken as a call closed, followed by any message of the reply that was
 * finished after that call, which goes back as plain text. Null where `message` is not that reply.
 */
function itemsBeforeAndAfter(
	items: readonly ResponseOutputItem[],
	message: Extract<ChatCompletionParams['messages'][number], { role: 'assistant' }>,
): readonly unknown[] | null {
	const said = items
		.flatMap((item) => (item.type === 'message' ? [messageText(item)] : []))
		.filter(Boolean)
	const parts = message.textParts
	if (parts) {
		if (!said.every((text, at) => parts[at]?.text === text)) return null
		return [
			...items,
			...parts.slice(said.length).map((part) => ({
				type: 'message',
				role: 'assistant',
				content: part.text,
				...(part.phase ? { phase: part.phase } : {}),
			})),
		]
	}
	const before = said.reduce((all, text) => joinText(all, text), '')
	const content = message.content ?? ''
	if (!content.startsWith(before)) return null
	const after = content.slice(before.length).trimStart()
	return after ? [...items, { type: 'message', role: 'assistant', content: after }] : items
}

function replayItems(
	message: Extract<ChatCompletionParams['messages'][number], { role: 'assistant' }>,
	targetRoute: ProviderRoute,
): readonly unknown[] | null {
	const source = message.source
	if (!source || source.type !== 'model' || !sameRoute(source, targetRoute)) return null
	const state = source.replayState
	if (!isCodexReplayState(state) || !sameRoute(state.route, source)) return null
	const calls = durableToolCalls(message)
	// State taken as a call closed covers the calls up to it. One the reply began
	// after that, and did not hand over, follows as the message records it.
	const covered = state.partial ? calls.slice(0, state.toolCalls.length) : calls
	if (!sameCalls(state.toolCalls, covered)) return null
	if (state.partial) {
		const items = itemsBeforeAndAfter(state.items, message)
		return items
			? [
					...items,
					...calls.slice(covered.length).map((call) => ({
						type: 'function_call',
						call_id: call.id,
						name: call.name,
						arguments: call.arguments,
					})),
				]
			: null
	}
	if (state.content !== message.content) return null
	if (
		state.textParts !== undefined &&
		JSON.stringify(state.textParts) !== JSON.stringify(message.textParts)
	)
		return null
	return state.items
}

/**
 * A finished item as it goes back in a later request: a search without the sources the service was
 * asked to name. They are for the person. A service that would not take them back would refuse
 * every later request of the conversation, which no longer asking for them does not undo.
 */
function asSentBack(item: unknown): unknown {
	const search = record(item)
	const action = search?.type === 'web_search_call' ? record(search.action) : undefined
	if (!action || !('sources' in action)) return item
	const { sources: _sources, ...said } = action
	return { ...search, action: said }
}

/** What the service returned for a history it compacted: its own item, sent back as it came. */
interface CodexCompactionState {
	readonly kind: 'namzu.codex.compaction'
	readonly version: 1
	readonly route: ProviderRoute
	readonly item: Record<string, unknown>
}

/** The protocol's compaction item, under either of its names. */
function isCompactionType(value: unknown): boolean {
	const type = record(value)?.type
	return type === 'compaction' || type === 'compaction_summary'
}

function isCompactionItem(value: unknown): value is Record<string, unknown> {
	const content = record(value)?.encrypted_content
	return isCompactionType(value) && typeof content === 'string' && content !== ''
}

/**
 * The items that stand for a summary message of a history this service
 * compacted, or null where its text is to be sent. The content is encrypted for
 * the endpoint and account that wrote it, so it goes back over that route only;
 * another model on it reads it too.
 */
function compactionItems(
	message: ChatCompletionParams['messages'][number],
	targetRoute: ProviderRoute,
	role: 'developer' | 'user' = 'developer',
): ResponseInputItem[] | null {
	if (message.role !== 'system') return null
	const compaction = message.source?.compaction
	const state = record(compaction?.state)
	if (
		state?.kind !== 'namzu.codex.compaction' ||
		state.version !== 1 ||
		!isRoute(state.route) ||
		state.route.providerId !== targetRoute.providerId ||
		state.route.chainIndex !== targetRoute.chainIndex ||
		!isCompactionItem(state.item)
	) {
		return null
	}
	const items = [state.item as unknown as ResponseInputItem]
	if (compaction?.after) items.push({ type: 'message', role, content: compaction.after })
	return items
}

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * A tool-result image is a screenshot the model acts on by coordinate, and
 * `auto` lets the backend pick `low` — a 512-pixel view whose coordinates
 * are not the image's. `high` is accepted by every Responses model and keeps
 * any image up to 2048 px and 2 500 patches at its own size, which is the
 * budget `computer_use` fits its screenshots to. (`original` would also keep
 * it, but only gpt-5.4 and later accept it, and this driver serves older
 * models too.) User attachments keep `auto`.
 */
const TOOL_RESULT_IMAGE_DETAIL = 'high' as const

function codexImage(
	data: string,
	mediaType: string,
	source: 'user attachment' | 'tool result',
): ResponseInputImage & ResponseInputImageContent {
	if (!IMAGE_MEDIA_TYPES.has(mediaType)) {
		throw new Error(
			`CodexProvider: ${source} image type '${mediaType}' is not supported. Use image/png, image/jpeg, image/webp, or image/gif.`,
		)
	}
	return {
		type: 'input_image',
		detail: source === 'tool result' ? TOOL_RESULT_IMAGE_DETAIL : 'auto',
		image_url: `data:${mediaType};base64,${data}`,
	}
}

function codexUserContent(
	message: Extract<ChatCompletionParams['messages'][number], { role: 'user' }>,
): string | ResponseInputMessageContentList {
	const attachments = message.attachments ?? []
	if (attachments.length === 0) return message.content
	const content: ResponseInputMessageContentList = []
	if (message.content.length > 0) content.push({ type: 'input_text', text: message.content })
	for (const attachment of attachments) {
		if (attachment.type === 'stored') {
			throw new Error(
				'CodexProvider: an unresolved stored attachment reached the driver. Configure an AttachmentStore so Namzu can resolve its bytes before the model request.',
			)
		}
		if (attachment.type === 'document') {
			throw new Error(
				'CodexProvider: this subscription transport does not support document input. Route the turn to a document-capable provider.',
			)
		}
		if (attachment.modelOmission) {
			throw new Error(
				'CodexProvider: an image marked for model omission reached the driver without request projection.',
			)
		}
		content.push(codexImage(attachment.data, attachment.mediaType, 'user attachment'))
	}
	return content
}

function codexToolOutput(
	content: Extract<ChatCompletionParams['messages'][number], { role: 'tool' }>['content'],
): string | ResponseFunctionCallOutputItemList {
	if (typeof content === 'string') return content
	if (content.length === 0) return ''
	const output: ResponseFunctionCallOutputItemList = []
	for (const block of toToolResultBlocks(content)) {
		if (block.type === 'text') {
			output.push({ type: 'input_text', text: block.text })
			continue
		}
		if (block.type === 'document') {
			throw new Error(
				'CodexProvider: this subscription transport does not support document tool results. Route the turn to a provider whose tool-result wire admits documents.',
			)
		}
		if (block.modelOmission) {
			throw new Error(
				'CodexProvider: a tool image marked for model omission reached the driver without request projection.',
			)
		}
		output.push(codexImage(block.data, block.mediaType, 'tool result'))
	}
	return output
}

export function toCodexInput(
	messages: ChatCompletionParams['messages'],
	targetRoute: ProviderRoute,
	openingSystemRun = messages.findIndex((message) => message.role !== 'system'),
	/** The role a system message after the opening run is sent as. */
	laterSystemRole: 'developer' | 'user' = 'developer',
): ResponseInputItem[] {
	const input: ResponseInputItem[] = []
	const opening = openingSystemRun < 0 ? messages.length : openingSystemRun
	for (const [at, message] of messages.entries()) {
		if (message.role === 'system') {
			const compacted = compactionItems(message, targetRoute, laterSystemRole)
			if (compacted) {
				input.push(...compacted)
				continue
			}
			// The opening run is `instructions`; a later one keeps its place.
			if (at >= opening && message.content) {
				input.push({ type: 'message', role: laterSystemRole, content: message.content })
			}
			continue
		}
		if (message.role === 'user') {
			input.push({
				type: 'message',
				role: 'user',
				content: codexUserContent(message),
			})
			continue
		}
		if (message.role === 'tool') {
			input.push({
				type: 'function_call_output',
				call_id: message.toolCallId,
				output: codexToolOutput(message.content),
			})
			continue
		}
		const replayed = replayItems(message, targetRoute)
		if (replayed) {
			input.push(...(replayed.map(asSentBack) as ResponseInputItem[]))
			continue
		}
		if (message.content) {
			input.push({
				type: 'message',
				role: 'assistant',
				content: message.content,
			})
		}
		for (const call of message.toolCalls ?? []) {
			input.push({
				type: 'function_call',
				call_id: call.id,
				name: call.function.name,
				arguments: call.function.arguments,
			})
		}
	}
	return input
}

export function toCodexTools(params: ChatCompletionParams, apiKey = false): Tool[] | undefined {
	const tools: Tool[] = (params.tools ?? []).map((tool) => ({
		type: 'function',
		name: tool.function.name,
		description: tool.function.description ?? '',
		parameters: tool.function.parameters ?? {},
		// The ChatGPT Codex backend validates `strict: true` against a narrower
		// Responses schema than the Chat Completions endpoint. In particular,
		// every composition branch needs an explicit type and every object
		// property must also be required. Namzu model schemas deliberately keep
		// conditional edit shapes optional and validate the selected shape at
		// execution, so claiming strictness rejects the whole request before the
		// model can answer.
		// Responses function tools are sent with `strict: false` and tool
		// inputs are validated by the runtime. `enforceToolInputSchema` remains a
		// provider hint; this transport cannot truthfully consume it for Namzu's
		// general tool-schema contract.
		strict: false,
	}))
	if (params.webSearch) {
		if (params.webSearch.mode !== 'live' && params.webSearch.mode !== 'cached')
			throw new Error('Invalid web search mode.')
		// The subscription wire supports this field; the installed API SDK's Tool type predates it.
		const hosted: Tool & { external_web_access?: boolean } = {
			type: 'web_search',
			// The public API takes the plain tool; the access switch is a subscription-wire field.
			...(apiKey ? {} : { external_web_access: params.webSearch.mode === 'live' }),
		}
		tools.push(hosted)
	}
	return tools.length ? tools : undefined
}

function responseUsage(
	usage: {
		input_tokens?: number
		output_tokens?: number
		total_tokens?: number
		input_tokens_details?: { cached_tokens?: number }
	},
	servedTier?: unknown,
	requestedSpeed?: InferenceSpeed,
	requestShape?: RequestWireShape,
	apiKey = false,
): TokenUsage {
	const promptTokens = usage.input_tokens ?? 0
	const completionTokens = usage.output_tokens ?? 0
	return {
		promptTokens,
		completionTokens,
		totalTokens: usage.total_tokens ?? promptTokens + completionTokens,
		cachedTokens: usage.input_tokens_details?.cached_tokens ?? 0,
		cacheWriteTokens: 0,
		billingRoute: apiKey ? 'api' : 'subscription',
		...servedSpeed(servedTier, requestedSpeed),
		...(requestShape ? { requestShape } : {}),
	}
}

function buildRequest(
	params: ChatCompletionParams,
	model: string,
	targetRoute: ProviderRoute,
	profile: SubscriptionReasoningProfile | undefined,
	downgrade: SubscriptionDowngrade = NO_DOWNGRADE,
	apiKey = false,
	askSummary = false,
	verbosity?: Verbosity,
	searchSources = false,
): ResponseCreateParamsStreaming {
	if (apiKey && params.stop?.length) {
		throw new ProviderRequestError({
			kind: 'bad_request',
			providerId: 'openai',
			providerCode: 'stop_unsupported',
			detail: 'The Responses API does not support stop sequences. Omit `stop`.',
		})
	}
	const supportedEffort = profile?.levels
	if (
		params.effort !== undefined &&
		supportedEffort !== undefined &&
		!supportedEffort.includes(params.effort)
	) {
		throw new Error(
			`CodexProvider: effort "${params.effort}" is not supported by model "${model}". Supported levels: ${supportedEffort.join(', ')}. Choose one of those levels or omit \`effort\`.`,
		)
	}
	if (params.thinking?.type === 'enabled') {
		throw new Error(
			'CodexProvider: manual thinking budgets are not a Responses API capability. Use adaptive thinking or omit `thinking`.',
		)
	}
	if (params.thinking?.type === 'disabled' && params.effort !== 'none') {
		throw new Error(
			'CodexProvider: disabling reasoning requires `effort: "none"`; omitting that level would not prove reasoning was disabled.',
		)
	}
	// Only the system messages that open the conversation are the standing
	// instructions. The runtime places a step's preamble (changing guidance,
	// skills, turn notes) later in the list; hoisting it into `instructions`
	// put changing text at the very front of every request, so no request
	// shared a cache prefix with the one before it. Later system messages stay
	// where they were, as developer messages in the input.
	let openingRun = 0
	while (params.messages[openingRun]?.role === 'system') openingRun++
	// What the backend refused of the newer shape changes only the field it
	// named; it never moves text into `instructions`. A changing preamble
	// joined into `instructions` sits in front of the whole input, so the
	// next request shared nothing with it past the tools. A refused
	// `developer` item is sent as a `user` item in the same place instead.
	const instructions = params.messages
		.slice(0, openingRun)
		.filter((message) => !compactionItems(message, targetRoute))
		.map((message) => message.content)
		.join('\n\n')
	const choice = params.toolChoice ?? 'auto'
	const toolChoice: ResponseCreateParamsStreaming['tool_choice'] =
		typeof choice === 'string' ? choice : { type: 'function', name: choice.function.name }
	const format = params.responseFormat
		? params.responseFormat.type === 'json_schema'
			? { type: 'json_schema', ...params.responseFormat.json_schema }
			: { type: 'json_object' }
		: undefined
	const effort =
		params.effort === undefined || apiKey ? params.effort : wireEffort(params.effort, profile)
	const input: unknown[] = toCodexInput(
		params.messages,
		targetRoute,
		openingRun,
		downgrade.noDeveloper ? 'user' : 'developer',
	)
	// The service's own request to compact what stands before it.
	if (params.compactHistory) input.push({ type: 'compaction_trigger' })
	const request = {
		model,
		stream: true,
		store: false,
		instructions: instructions || undefined,
		input,
		// One key for the whole conversation routes every request to the same
		// cache; without it the backend keys on the request alone.
		...(params.cacheKey && !downgrade.noCacheKey ? { prompt_cache_key: params.cacheKey } : {}),
		// An API key reaches the public Responses endpoint, which has the member and
		// is told the budget the caller set.
		...(apiKey && params.maxTokens !== undefined ? { max_output_tokens: params.maxTokens } : {}),
		// The Codex subscription request schema deliberately has no
		// `max_output_tokens` member. `ChatCompletionParams.maxTokens` is a public
		// API control, but projecting it onto this route makes the whole request
		// invalid; the backend owns the output budget here.
		// The subscription Responses backend expects these three fields even for a
		// turn that exposes no tools.  The ordinary public Responses endpoint admits
		// their omission, which is why the generated client types all make them
		// optional; the Codex wire does not have the same defaulting contract.
		tools: toCodexTools(params, apiKey) ?? [],
		tool_choice: toolChoice,
		parallel_tool_calls: params.parallelToolCalls ?? true,
		// A hosted search names its sources only when asked to. Asked only on a request that
		// can search, so any other goes as before.
		include: searchSources
			? ['reasoning.encrypted_content', 'web_search_call.action.sources']
			: ['reasoning.encrypted_content'],
		// One `text` member carries both the answer length and the answer's format.
		...(verbosity || format
			? { text: { ...(verbosity ? { verbosity } : {}), ...(format ? { format } : {}) } }
			: {}),
		...(effort !== undefined
			? { reasoning: { effort, summary: 'auto' } }
			: params.thinking?.type === 'adaptive' || (askSummary && params.thinking === undefined)
				? { reasoning: { summary: 'auto' } }
				: {}),
	}
	// The installed client declaration predates the current advanced effort
	// vocabulary. The model-specific admission check above is the runtime
	// boundary; this cast only bridges that declaration lag.
	return request as unknown as ResponseCreateParamsStreaming
}

/**
 * What the subscription backend has refused of the newer request shape: the
 * `developer` input item, the `session_id` header, the `prompt_cache_key` body
 * field. Each is recorded only when the refusal named it, for the life of the
 * process, by the one resend that the refusal triggers; later requests go
 * straight to the older shape. A refusal that names none of them is not one.
 */
interface SubscriptionDowngrade {
	/** Later system messages go as `user` items, in the same place. */
	noDeveloper: boolean
	/** The `session_id` header is left off. */
	noSessionHeader: boolean
	/** The `prompt_cache_key` body field is left off. */
	noCacheKey: boolean
}

const NO_DOWNGRADE: SubscriptionDowngrade = {
	noDeveloper: false,
	noSessionHeader: false,
	noCacheKey: false,
}
const subscriptionDowngrade: SubscriptionDowngrade = { ...NO_DOWNGRADE }

/**
 * The account, endpoint and model whose `text.verbosity` the backend refused, for the life of the
 * process. Kept apart from the downgrade above: one model refusing it says nothing about another.
 */
const verbosityRefused = new Set<string>()

/** The endpoint, account and model that refused to name a search's sources, for the life of the process. */
const searchSourcesRefused = new Set<string>()

/** Test seam: forget a downgrade recorded earlier in this process. */
export function resetSubscriptionDowngrade(): void {
	Object.assign(subscriptionDowngrade, NO_DOWNGRADE)
	verbosityRefused.clear()
	searchSourcesRefused.clear()
}

function isBadRequest(error: unknown): error is object {
	if (typeof error !== 'object' || error === null) return false
	return error instanceof OpenAI.BadRequestError || (error as { status?: unknown }).status === 400
}

/**
 * The vendor client reads a refusal only from an `error` member. The subscription backend also
 * answers `{"detail": …}`, which would leave a bare "400 status code (no body)": the words are
 * kept on the error, so that a refused field can be read from them.
 */
class SubscriptionClient extends OpenAI {
	protected override makeStatusError(
		status: number,
		error: object,
		message: string | undefined,
		headers: Headers,
	) {
		const failure = super.makeStatusError(status, error, message, headers)
		const detail = record(error)?.detail
		if (detail === undefined) return failure
		return Object.assign(failure, {
			backendDetail: typeof detail === 'string' ? detail : JSON.stringify(detail),
		})
	}
}

/**
 * A bad-request answer that refuses the request's `text.verbosity`. A response schema with a
 * property of that name is not one.
 */
function refusedVerbosity(error: unknown): boolean {
	if (!isBadRequest(error)) return false
	const { message, param, backendDetail } = error as {
		message?: unknown
		param?: unknown
		backendDetail?: unknown
	}
	// Where the answer says which parameter it is about, that decides.
	if (typeof param === 'string' && param !== 'text') {
		return param === 'text.verbosity' || param === 'verbosity'
	}
	return [message, backendDetail].some(
		(words) =>
			typeof words === 'string' &&
			(words.includes('text.verbosity') ||
				(/\bverbosity\b/i.test(words) && !/\bschema\b/i.test(words))),
	)
}

/** A bad-request answer that refuses being asked for a search's sources. */
function refusedSearchSources(error: unknown): boolean {
	if (!isBadRequest(error)) return false
	const { message, param, backendDetail } = error as {
		message?: unknown
		param?: unknown
		backendDetail?: unknown
	}
	if (typeof param === 'string' && param.startsWith('include')) return true
	return [message, backendDetail].some(
		(words) => typeof words === 'string' && /web_search_call|action\.sources/.test(words),
	)
}

/**
 * A bad-request answer that names what the newer shape added, by the name of
 * the field or the role. Anything else (a different 400, a bad image at
 * `input[3].content`, any other status, a network failure) is not one: taking
 * it for one drops the cache key or moves the changing guidance for every
 * later request of the process, and the cache is lost with it.
 */
function refusedNewShape(error: unknown): Partial<SubscriptionDowngrade> | undefined {
	if (!isBadRequest(error)) return undefined
	const message = (error as { message?: unknown }).message
	if (typeof message !== 'string') return undefined
	const refused: Partial<SubscriptionDowngrade> = {}
	if (/\bdeveloper\b|input\[\d*\]\.role/i.test(message)) refused.noDeveloper = true
	if (/session_id/i.test(message)) refused.noSessionHeader = true
	if (/prompt_cache_key/i.test(message)) refused.noCacheKey = true
	return Object.keys(refused).length > 0 ? refused : undefined
}

/**
 * What an account's model listing said, kept for the life of the process so a
 * provider rebuilt around a refreshed token still honours an advertised tier.
 * Keyed by account and endpoint, never by token.
 */
const listingByAccount = new Map<
	string,
	{
		speedTiers: Map<string, readonly FastTier[]>
		reasoningProfiles: Map<string, SubscriptionReasoningProfile>
		windows: Map<string, number>
		compactLimits: Map<string, number>
		summaryModels: Set<string>
		verbosities: Map<string, Verbosity>
		toolModes: Map<string, ToolMode>
	}
>()

/**
 * The `client_version` the model list is asked with. It is a plain
 * `major.minor.patch`; a version above
 * every release reads as the newest client, so no model or field is held back for being too new.
 */
const MODELS_CLIENT_VERSION = '1.0.0'

/** The most a subscription listing may take before the window is left to the SDK's table. */
const WINDOW_LISTING_TIMEOUT_MS = 3_000
/** How long a failed listing is remembered, so a turn does not ask again every time. */
const WINDOW_LISTING_RETRY_MS = 5 * 60_000

/**
 * An API key for OpenAI's own Responses endpoint. The same request building,
 * streaming, tool-call and reasoning-item handling as the subscription
 * transport; only the address, the bearer and the account routing differ.
 */
export interface ResponsesApiConfig {
	apiKey: string
	model?: string
	baseURL?: string
	organization?: string
	project?: string
	timeout?: number
	defaultHeaders?: Record<string, string>
	maxRetries?: number
	/**
	 * The speed tiers the vendor's catalogue states for a model this build does not know;
	 * `undefined` where it states nothing.
	 */
	advertisedSpeedTiers?: (model: string) => readonly FastTier[] | undefined
}

export const RESPONSES_API_BASE_URL = 'https://api.openai.com/v1'

export class CodexProvider implements LLMProvider {
	readonly id: string
	readonly name: string
	readonly capabilities = CODEX_CAPABILITIES
	/** True when an API key (not a subscription) is the credential. */
	private readonly apiKeyRoute: boolean
	/** See {@link ResponsesApiConfig.advertisedSpeedTiers}. */
	private readonly advertisedSpeedTiers?: (model: string) => readonly FastTier[] | undefined

	private client: OpenAI
	private defaultModel?: string
	private reasoningProfiles = new Map<string, SubscriptionReasoningProfile>()
	/** The models whose listing entry allows asking for a summary. Empty until a listing has answered. */
	private summaryModels = new Set<string>()
	/** Per model, the answer length the listing says it is tuned for. */
	private verbosities = new Map<string, Verbosity>()
	private toolModes = new Map<string, ToolMode>()
	/** Ask for a summary where the call names no effort; see `CodexConfig.reasoningSummary`. */
	private readonly summaryByDefault: boolean
	/** Per model, the speed tiers the account's listing offers. Absent until a listing has answered. */
	private speedTiers?: Map<string, readonly FastTier[]>
	/** Per model, the window the account's listing states. Absent until a listing has answered. */
	private windows?: Map<string, number>
	/** Per model, the compaction threshold the account's listing states or implies. */
	private compactLimits?: Map<string, number>
	private windowListingRetryAt = 0
	/** The listing in flight, shared by callers that arrive while it runs. */
	private windowListing?: Promise<boolean>
	private readonly listingKey: string
	/**
	 * Where a lasting connection may go and for whom. Set for OpenAI's own two addresses only;
	 * any other keeps to HTTPS.
	 */
	private socket?: SocketScope
	/** The `fetch` the client takes when it is built, which its requests go through. */
	private readonly fetcher = globalThis.fetch

	constructor(config: CodexConfig | ({ responsesApi: true } & ResponsesApiConfig)) {
		if ('responsesApi' in config) {
			if (!config.apiKey) throw new Error('OpenAI API key is required.')
			this.id = 'openai'
			this.name = 'OpenAI'
			this.apiKeyRoute = true
			this.advertisedSpeedTiers = config.advertisedSpeedTiers
			this.client = new OpenAI({
				apiKey: config.apiKey,
				baseURL: config.baseURL ?? RESPONSES_API_BASE_URL,
				...(config.organization ? { organization: config.organization } : {}),
				...(config.project ? { project: config.project } : {}),
				...(config.timeout !== undefined ? { timeout: config.timeout } : {}),
				...(config.maxRetries !== undefined ? { maxRetries: config.maxRetries } : {}),
				defaultHeaders: config.defaultHeaders ?? {},
			})
			this.defaultModel = config.model
			this.listingKey = ''
			this.summaryByDefault = false
			this.socket = socketScope(this.client.baseURL, 'https://api.openai.com/v1', [
				config.apiKey,
				config.organization,
				config.project,
			])
			return
		}
		this.id = 'codex'
		this.name = 'OpenAI Codex'
		this.apiKeyRoute = false
		if (!config.accessToken) throw new Error('Codex access token is required.')
		if (!config.accountId) throw new Error('Codex ChatGPT account id is required.')
		this.client = new SubscriptionClient({
			apiKey: config.accessToken,
			baseURL: config.baseURL ?? DEFAULT_CODEX_BASE_URL,
			timeout: config.timeout,
			...(config.maxRetries !== undefined ? { maxRetries: config.maxRetries } : {}),
			defaultHeaders: {
				...codexRequestHeaders(config.accountId),
				...(config.defaultHeaders ?? {}),
			},
		})
		this.defaultModel = config.model
		this.socket = socketScope(this.client.baseURL, CODEX_DEFAULT_BASE_URL, [config.accountId])
		this.summaryByDefault = config.reasoningSummary === 'auto'
		this.listingKey = `${config.accountId}\u0000${config.baseURL ?? DEFAULT_CODEX_BASE_URL}`
		const known = listingByAccount.get(this.listingKey)
		if (known) {
			this.speedTiers = known.speedTiers
			this.reasoningProfiles = known.reasoningProfiles
			this.windows = known.windows
			this.compactLimits = known.compactLimits
			this.summaryModels = known.summaryModels
			this.verbosities = known.verbosities
			this.toolModes = known.toolModes
		}
	}

	private resolveModel(params: ChatCompletionParams): string {
		const model = params.model || this.defaultModel
		if (!model) throw new Error('CodexProvider: model is required.')
		return model
	}

	reasoningEffortLevelsFor(model: string): readonly ReasoningEffort[] | undefined {
		return this.reasoningProfiles.get(model.toLowerCase())?.levels
	}

	reasoningEffortDefaultFor(model: string): ReasoningEffort | undefined {
		return this.reasoningProfiles.get(model.toLowerCase())?.default
	}

	/**
	 * The speed tiers the account's listing offers for `model`. `undefined`
	 * until a listing has answered; once one has, a model it does not carry
	 * offers none.
	 */
	speedTiersFor(model: string): readonly FastTier[] | undefined {
		if (this.speedTiers === undefined) return undefined
		return this.speedTiers.get(model.toLowerCase()) ?? []
	}

	/**
	 * The window the runtime measures compaction against, as the account's model listing states
	 * it (scaled by the effective-percent the listing sends, when it sends one), or `undefined`
	 * when the listing states none, which leaves the SDK's table to answer.
	 *
	 * The listing is asked once per account and kept. A failure is remembered for a few minutes
	 * and a listing that hangs is cut short. Neither ever fails a turn; only the caller's own
	 * abort propagates.
	 */
	async resolveContextWindow(model: string, signal?: AbortSignal): Promise<number | undefined> {
		signal?.throwIfAborted()
		if (!this.windows) {
			if (Date.now() < this.windowListingRetryAt) return undefined
			this.windowListing ??= this.listForWindow().finally(() => {
				this.windowListing = undefined
			})
			const abandoned = new Promise<never>((_, reject) => {
				if (signal?.aborted) reject(signal.reason)
				signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
			})
			await Promise.race([this.windowListing, abandoned])
			signal?.throwIfAborted()
		}
		return this.windows?.get(model.toLowerCase())
	}

	/**
	 * The token count the account's listing says compaction starts at for `model`: its
	 * `auto_compact_token_limit` held to 90% of the window, or 90% of the window when it sends
	 * none. Shares the one listing `resolveContextWindow` asks for, with the same bounds.
	 */
	async resolveAutoCompactLimit(model: string, signal?: AbortSignal): Promise<number | undefined> {
		await this.resolveContextWindow(model, signal)
		return this.compactLimits?.get(model.toLowerCase())
	}

	/**
	 * How the account's listing says `model` is meant to use tools, or `undefined`
	 * when it states nothing. Shares the one listing `resolveContextWindow` asks
	 * for, with the same bounds.
	 */
	async resolveToolMode(model: string, signal?: AbortSignal): Promise<ToolMode | undefined> {
		await this.resolveContextWindow(model, signal)
		return this.toolModes.get(model.toLowerCase())
	}

	/** One bounded listing for every caller waiting on it; a failure is remembered, never thrown. */
	private async listForWindow(): Promise<boolean> {
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), WINDOW_LISTING_TIMEOUT_MS)
		try {
			await this.listModels(controller.signal)
			return true
		} catch {
			this.windowListingRetryAt = Date.now() + WINDOW_LISTING_RETRY_MS
			return false
		} finally {
			clearTimeout(timer)
		}
	}

	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		params.signal?.throwIfAborted()
		const model = this.resolveModel(params)
		const targetRoute = params.providerRoute ?? {
			providerId: this.id,
			model,
			chainIndex: 0,
		}
		const profile = this.reasoningProfiles.get(model.toLowerCase())
		const apiKey = this.apiKeyRoute
		// An API key has no older shape to fall back to; the shared downgrade
		// record belongs to the subscription backend.
		const downgradeState = apiKey ? NO_DOWNGRADE : subscriptionDowngrade
		const askSummary = this.summaryByDefault && this.summaryModels.has(model.toLowerCase())
		const refusalKey = `${this.listingKey}\u0000${model.toLowerCase()}`
		const sourcesKey = `${this.client.baseURL}\u0000${refusalKey}`
		const build = () =>
			buildRequest(
				params,
				model,
				targetRoute,
				profile,
				downgradeState,
				apiKey,
				askSummary,
				apiKey || verbosityRefused.has(refusalKey)
					? undefined
					: this.verbosities.get(model.toLowerCase()),
				params.webSearch !== undefined && !searchSourcesRefused.has(sourcesKey),
			)
		let built = build()
		// A tier the account's listing does not offer is refused here, before
		// transport: the backend would drop it and serve standard speed while
		// the caller believes the request was honoured.
		const fast =
			params.speed === 'fast' || params.speed === 'ultrafast'
				? assertFastModeAccepted({
						route: apiKey ? 'api' : 'subscription',
						model,
						tier: params.speed,
						advertised: apiKey ? this.advertisedSpeedTiers?.(model) : this.speedTiersFor(model),
						firstPartyEndpoint: true,
					})
				: undefined
		const withTier = (body: ResponseCreateParamsStreaming) =>
			(fast ? { ...body, service_tier: fast.wire } : body) as ResponseCreateParamsStreaming
		const requestedSpeed =
			params.speed === 'fast' || params.speed === 'ultrafast' ? params.speed : undefined
		// What the last request put on the wire, after any field the backend refused
		// was dropped: reported with the usage, so a record can say what was sent.
		let wire: RequestWireShape = { cacheKey: false, sessionHeader: false }
		const send = (body: ResponseCreateParamsStreaming, sessionHeader: boolean) => {
			wire = {
				cacheKey: Boolean((body as { prompt_cache_key?: unknown }).prompt_cache_key),
				sessionHeader: Boolean(sessionHeader && params.cacheKey),
				// Recorded from the downgrade state, not from the items built: a request
				// with no guidance to send is not a refusal.
				...(downgradeState.noDeveloper ? { developerRefused: true } : {}),
			}
			const headers = {
				...(fast?.header ?? {}),
				...(sessionHeader && params.cacheKey ? { session_id: params.cacheKey } : {}),
			}
			const sent = withTier(body)
			const socket = this.socket
			const https = () =>
				openAIEventStream(
					this.client.responses.create(sent, {
						signal: params.signal,
						...(Object.keys(headers).length ? { headers } : {}),
					}),
					this.id,
					this.client.timeout,
					params.onStreamActivity,
					(response) => {
						if (socket && response.url.startsWith(`${socket.address}/`)) {
							markAnswered(this.fetcher, socket.key)
						}
					},
				)
			// A connection is kept for a named conversation, and only while requests go through the
			// client's own resource: one put in its place is the caller's transport.
			if (
				!params.cacheKey ||
				!socket ||
				!mayConnect(this.fetcher, socket.key) ||
				!(this.client.responses instanceof OpenAI.Responses)
			)
				return https()
			return responsesStream({
				endpoint: socket.key,
				conversation: params.cacheKey,
				handshake: async () => {
					const { req, url } = await this.client.buildRequest({
						method: 'post',
						path: '/responses',
						headers,
					})
					return { url, headers: new Headers(req.headers) }
				},
				body: sent,
				https,
				providerId: this.id,
				idleMs: this.client.timeout,
				signal: params.signal,
				onData: params.onStreamActivity,
			})
		}
		/**
		 * Records what a refusal of the request just sent names, and only that. False where it
		 * names nothing that was sent and is still being sent.
		 */
		const dropRefused = (error: unknown): boolean => {
			let dropped = false
			if (
				built.include?.includes('web_search_call.action.sources') &&
				refusedSearchSources(error)
			) {
				searchSourcesRefused.add(sourcesKey)
				dropped = true
			}
			// An API key reaches the public endpoint, which has no older shape to fall back to.
			if (apiKey) return dropped
			if (built.text?.verbosity && refusedVerbosity(error)) {
				verbosityRefused.add(refusalKey)
				dropped = true
			}
			const refused = refusedNewShape(error)
			const newShapeSent =
				built.input !== undefined &&
				(Boolean(params.cacheKey) ||
					(Array.isArray(built.input) &&
						built.input.some((item) => 'role' in item && item.role === 'developer')))
			if (!refused || !newShapeSent) return dropped
			// Only what is still being sent can be what was refused.
			for (const key of [
				'noDeveloper',
				'noSessionHeader',
				'noCacheKey',
			] as const satisfies readonly (keyof SubscriptionDowngrade)[]) {
				if (!refused[key] || subscriptionDowngrade[key]) continue
				subscriptionDowngrade[key] = true
				dropped = true
			}
			return dropped
		}
		let stream: AsyncIterable<ResponseStreamEvent>
		try {
			// A refusal is answered before any output exists, so a resend without what it
			// named is safe. It is remembered, so no later request sends that again; each
			// resend leaves out something more, so this ends.
			for (;;) {
				try {
					stream = await send(built, !apiKey && !subscriptionDowngrade.noSessionHeader)
					break
				} catch (error) {
					if (params.signal?.aborted || !dropRefused(error)) throw error
					built = build()
				}
			}
		} catch (error) {
			params.signal?.throwIfAborted()
			if (isProviderRequestError(error)) throw error
			throw providerVendorError({ providerId: this.id, error })
		}

		if (params.compactHistory) {
			yield* this.compacted(stream, params, targetRoute, (usage, tier) =>
				responseUsage(usage, tier, requestedSpeed, wire, Boolean(apiKey)),
			)
			return
		}

		const callIndex = new Map<string, number>()
		// The subscription backend can leave response.completed.output empty.
		// Retain finalized items, including opaque reasoning, at their output index;
		// added items and deltas are not a complete native replay record.
		const completedItems = new Map<number, ResponseOutputItem>()
		const textItems = new Map<string, Omit<AssistantTextPart, 'text'>>()
		// Messages without a phase join into one reply: each is a paragraph of its own.
		let joined = ''
		let item = ''
		let parted = false
		// Reasoning summaries arrive in parts. What each part has already shown is
		// kept so its closing event adds only what no delta carried, and the last
		// part shown per item so a new one starts after a blank line.
		const summarySent = new Map<string, string>()
		const summaryPart = new Map<number, number>()
		// Reasoning items the service announced as they began, by output index.
		const announcedThoughts = new Set<number>()
		/**
		 * What goes back with the reply should it be ended now that a call has closed: the
		 * finished items up to the last closed call. Nothing while one of them is missing or
		 * unfinished.
		 */
		const stateThroughClosedCalls = (): CodexReplayState | undefined => {
			const through = Math.max(
				...[...completedItems]
					.filter(([, item]) => item.type === 'function_call')
					.map(([index]) => index),
			)
			const items: ResponseOutputItem[] = []
			for (let index = 0; index <= through; index++) {
				const item = completedItems.get(index)
				const status = (item as { status?: unknown } | undefined)?.status
				if (!item || status === 'incomplete' || status === 'in_progress') return undefined
				items.push(item)
			}
			const reply = replyOf(items)
			return {
				kind: 'namzu.codex.responses',
				version: 1,
				route: targetRoute,
				content: reply.content || null,
				...(reply.phased ? { textParts: reply.textParts } : {}),
				toolCalls: reply.calls,
				items,
				partial: true,
			}
		}
		const summaryChunk = (item: number, part: number, text: string): StreamChunk => {
			const key = `${item}:${part}`
			summarySent.set(key, (summarySent.get(key) ?? '') + text)
			const before = summaryPart.get(item)
			summaryPart.set(item, part)
			return {
				id: responseId,
				delta: {
					reasoning: {
						index: item,
						type: 'thinking',
						text: before !== undefined && before !== part ? `\n\n${text}` : text,
					},
				},
			}
		}
		let nextCallIndex = 0
		let responseId = 'codex-response'
		// A terminal event arrived. A stream that closes without one was cut by
		// the connection: what it carried is not a whole response.
		let finished = false
		try {
			for await (const event of stream) {
				params.signal?.throwIfAborted()
				switch (event.type) {
					case 'response.created':
						responseId = event.response.id
						break
					case 'response.output_text.delta': {
						const textPart = textItems.get(event.item_id)
						let content = event.delta
						if (!textPart && content) {
							if (item !== event.item_id) {
								item = event.item_id
								parted = true
							}
							if (parted && content.trim()) {
								content = joinText(joined, content).slice(joined.length)
								parted = false
							}
							joined += content
						}
						yield {
							id: responseId,
							delta: {
								content,
								...(textPart ? { textPart } : {}),
							},
						}
						break
					}
					case 'response.reasoning_summary_text.delta':
						if (event.delta)
							yield summaryChunk(event.output_index, event.summary_index, event.delta)
						break
					case 'response.reasoning_summary_text.done': {
						// The part is over, the block is not: more parts may follow.
						const sent = summarySent.get(`${event.output_index}:${event.summary_index}`) ?? ''
						const whole = event.text ?? ''
						if (whole.length > sent.length && whole.startsWith(sent))
							yield summaryChunk(event.output_index, event.summary_index, whole.slice(sent.length))
						break
					}
					case 'response.output_item.added':
						// The model has begun to think. A summary may follow, late or never,
						// so this says only that, and asks for nothing more.
						if (event.item.type === 'reasoning') {
							announcedThoughts.add(event.output_index)
							yield {
								id: responseId,
								delta: {
									reasoning: { index: event.output_index, type: 'thinking', transient: true },
								},
							}
						}
						if (
							event.item.type === 'message' &&
							(event.item.phase === 'commentary' || event.item.phase === 'final_answer')
						)
							textItems.set(event.item.id, {
								id: event.item.id,
								phase: event.item.phase,
							})
						if (event.item.type === 'web_search_call') {
							yield {
								id: responseId,
								delta: {
									hostedTool: {
										id: event.item.id,
										name: 'web_search',
										status: 'running',
										...webSearchDetail(event.item),
									},
								},
							}
						}
						if (event.item.type === 'function_call') {
							const index = nextCallIndex++
							callIndex.set(event.item.id ?? event.item.call_id, index)
							callIndex.set(event.item.call_id, index)
							yield {
								id: responseId,
								delta: {
									toolCalls: [
										{
											index,
											id: event.item.call_id,
											type: 'function',
											function: {
												name: event.item.name,
												arguments: event.item.arguments,
											},
										},
									],
								},
							}
						}
						break
					case 'response.function_call_arguments.delta': {
						const index = callIndex.get(event.item_id) ?? event.output_index
						yield {
							id: responseId,
							delta: {
								toolCalls: [{ index, function: { arguments: event.delta } }],
							},
						}
						break
					}
					case 'response.output_item.done':
						completedItems.set(event.output_index, event.item)
						// One close per reasoning block, and only for one that was announced
						// or showed text. Both records are cleared, whichever of them had it.
						if (event.item.type === 'reasoning') {
							const announced = announcedThoughts.delete(event.output_index)
							const showed = summaryPart.delete(event.output_index)
							if (announced || showed) {
								yield {
									id: responseId,
									delta: {
										reasoning: { index: event.output_index, type: 'thinking', done: true },
									},
								}
							}
						}
						if (event.item.type === 'web_search_call') {
							yield {
								id: responseId,
								delta: {
									hostedTool: {
										id: event.item.id,
										name: 'web_search',
										status: event.item.status === 'completed' ? 'completed' : 'failed',
										...webSearchDetail(event.item),
									},
								},
							}
						}
						if (event.item.type === 'function_call') {
							const replayState = stateThroughClosedCalls()
							yield {
								id: responseId,
								delta: {
									toolCallEnd: {
										index: callIndex.get(event.item.id ?? event.item.call_id) ?? event.output_index,
										id: event.item.call_id,
									},
								},
								...(replayState ? { replayState } : {}),
							}
						}
						break
					case 'response.completed': {
						// A populated final snapshot remains authoritative. Never concatenate
						// it with streamed items: that would replay the same tool call twice.
						const output = responseOutput(event.response.output, completedItems)
						const reply = replyOf(output)
						const { calls, textParts, phased } = reply
						let { content } = reply
						const sources = new Map<string, string>()
						for (const item of output) {
							if (item.type !== 'message') continue
							for (const part of item.content) {
								if (part.type !== 'output_text') continue
								for (const annotation of part.annotations ?? []) {
									if (
										annotation.type === 'url_citation' &&
										/^https?:\/\//i.test(annotation.url) &&
										!content.includes(annotation.url)
									) {
										sources.set(annotation.url, annotation.title)
									}
								}
							}
						}
						if (sources.size) {
							const links = [...sources]
								.map(
									([url, title]) =>
										`[${title.replace(/[\[\]\r\n]/g, ' ')}](<${url.replace(/[<>\s]/g, (c) => encodeURIComponent(c))}>)`,
								)
								.join(' · ')
							const suffix = `\n\nSources: ${links}`
							content += suffix
							let partIndex = textParts.length - 1
							for (let i = textParts.length - 1; i >= 0; i--) {
								if (textParts[i]?.phase === 'final_answer') {
									partIndex = i
									break
								}
							}
							const part = textParts[partIndex]
							if (part) textParts[partIndex] = { ...part, text: part.text + suffix }
							// The driver's text, not the model's.
							yield {
								id: responseId,
								delta: { content: suffix, contentOrigin: 'driver' },
							}
						}
						const replayState: CodexReplayState = {
							kind: 'namzu.codex.responses',
							version: 1,
							route: targetRoute,
							content: content || null,
							...(phased ? { textParts } : {}),
							toolCalls: calls,
							items: output,
						}
						finished = true
						yield {
							id: event.response.id,
							delta: {},
							...(phased ? { textParts } : {}),
							finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
							usage: responseUsage(
								event.response.usage ?? {},
								(event.response as { service_tier?: unknown }).service_tier,
								requestedSpeed,
								wire,
								Boolean(apiKey),
							),
							replayState,
						}
						break
					}
					case 'response.incomplete': {
						// The backend stopped the response early: its output budget or
						// a content filter. This event was not handled, so the stream
						// just ended with no finish reason — a length cut looked like
						// a dropped connection, auto-continuation never fired, and a
						// tool call it cut off could not be told from one it did not.
						// No replay state: the items are unfinished, and the message
						// is replayed from its content instead.
						const reason = event.response.incomplete_details?.reason
						finished = true
						yield {
							id: event.response.id,
							delta: {},
							finishReason: reason === 'content_filter' ? 'content_filter' : 'length',
							...(reason === 'content_filter' ? { refusal: {} } : {}),
							usage: responseUsage(
								event.response.usage ?? {},
								(event.response as { service_tier?: unknown }).service_tier,
								requestedSpeed,
								wire,
								Boolean(apiKey),
							),
						}
						break
					}
					case 'error':
					case 'response.failed':
						throw providerStreamError(
							this.id,
							event.type === 'error' ? event : event.response.error,
							apiKey ? 'the Responses stream failed' : 'the Codex Responses stream failed',
						)
				}
				// The response is over once its closing event is read. Waiting for the
				// connection to close as well lets a silent one turn a whole, billed
				// answer into a cut one that is asked for again.
				if (finished) break
			}
			params.signal?.throwIfAborted()
			if (!finished) {
				throw new ProviderRequestError({
					kind: 'network',
					providerId: this.id,
					detail: 'the connection closed before the response finished',
				})
			}
		} catch (error) {
			params.signal?.throwIfAborted()
			if (isProviderRequestError(error)) throw error
			throw providerVendorError({ providerId: this.id, error })
		}
	}

	/** Both sign-ins reach a Responses endpoint, which compacts a history on request. */
	compactsHistoryFor(): boolean {
		return true
	}

	/**
	 * The answer to a compaction request: one compaction item in a completed
	 * response. Anything else it wrote on the way is not part of the history. A
	 * response without that item carries no state, only what it cost, so the
	 * request is not repeated and the cost is counted.
	 */
	private async *compacted(
		stream: AsyncIterable<ResponseStreamEvent>,
		params: ChatCompletionParams,
		route: ProviderRoute,
		usageOf: (usage: Parameters<typeof responseUsage>[0], tier: unknown) => TokenUsage,
	): AsyncIterable<StreamChunk> {
		const completedItems = new Map<number, ResponseOutputItem>()
		try {
			for await (const event of stream) {
				params.signal?.throwIfAborted()
				if (event.type === 'response.output_item.done') {
					completedItems.set(event.output_index, event.item)
				} else if (event.type === 'error' || event.type === 'response.failed') {
					throw providerStreamError(
						this.id,
						event.type === 'error' ? event : event.response.error,
						'the compaction request failed',
					)
				} else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
					const items = responseOutput(event.response.output, completedItems).filter(
						isCompactionType,
					)
					const [item] = items
					const state: CodexCompactionState | undefined =
						event.type === 'response.completed' && items.length === 1 && isCompactionItem(item)
							? {
									kind: 'namzu.codex.compaction',
									version: 1,
									route,
									item: item as unknown as Record<string, unknown>,
								}
							: undefined
					yield {
						id: event.response.id,
						delta: {},
						...(state ? { compaction: { state } } : {}),
						finishReason: event.type === 'response.completed' ? 'stop' : 'length',
						usage: usageOf(
							event.response.usage ?? {},
							(event.response as { service_tier?: unknown }).service_tier,
						),
					}
					return
				}
			}
			params.signal?.throwIfAborted()
			throw new ProviderRequestError({
				kind: 'network',
				providerId: this.id,
				detail: 'the connection closed before the response finished',
			})
		} catch (error) {
			params.signal?.throwIfAborted()
			if (isProviderRequestError(error)) throw error
			throw providerVendorError({ providerId: this.id, error })
		}
	}

	async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
		signal?.throwIfAborted()
		const response = (await this.client.get(`/models?client_version=${MODELS_CLIENT_VERSION}`, {
			signal,
		})) as { models?: unknown }
		signal?.throwIfAborted()
		const profiles = new Map<string, SubscriptionReasoningProfile>()
		const tiersBySlug = new Map<string, readonly FastTier[]>()
		const windows = new Map<string, number>()
		const compactLimits = new Map<string, number>()
		const summaryModels = new Set<string>()
		const verbosities = new Map<string, Verbosity>()
		const toolModes = new Map<string, ToolMode>()
		const models = (Array.isArray(response.models) ? response.models : []).flatMap(
			(value): ModelInfo[] => {
				const item = record(value)
				if (typeof item?.slug !== 'string' || item.slug.length === 0) return []
				// A model left off the menu can still be the one in use: its levels are kept.
				const profile = subscriptionReasoningProfile(item)
				if (profile) profiles.set(item.slug.toLowerCase(), profile)
				if (item.visibility === 'hide' || item.visibility === 'hidden') return []
				if (subscriptionAllowsSummary(item)) summaryModels.add(item.slug.toLowerCase())
				const verbosity = subscriptionVerbosity(item)
				if (verbosity) verbosities.set(item.slug.toLowerCase(), verbosity)
				const toolMode = subscriptionToolMode(item)
				if (toolMode) toolModes.set(item.slug.toLowerCase(), toolMode)
				const speedTiers = subscriptionSpeedTiers(item)
				tiersBySlug.set(item.slug.toLowerCase(), speedTiers)
				const { contextWindow, autoCompactTokenLimit } = subscriptionLimits(item)
				if (contextWindow !== undefined) windows.set(item.slug.toLowerCase(), contextWindow)
				if (autoCompactTokenLimit !== undefined)
					compactLimits.set(item.slug.toLowerCase(), autoCompactTokenLimit)
				return [
					{
						id: item.slug,
						name: typeof item.display_name === 'string' ? item.display_name : item.slug,
						supportsToolUse: true,
						supportsStreaming: true,
						...(profile ? { reasoningEffortLevels: profile.levels } : {}),
						...(profile?.default !== undefined ? { reasoningEffortDefault: profile.default } : {}),
						speedTiers,
						...(contextWindow !== undefined ? { contextWindow } : {}),
						...(autoCompactTokenLimit !== undefined ? { autoCompactTokenLimit } : {}),
					},
				]
			},
		)
		this.reasoningProfiles = profiles
		this.speedTiers = tiersBySlug
		this.windows = windows
		this.compactLimits = compactLimits
		this.summaryModels = summaryModels
		this.verbosities = verbosities
		this.toolModes = toolModes
		listingByAccount.set(this.listingKey, {
			speedTiers: tiersBySlug,
			reasoningProfiles: profiles,
			windows,
			compactLimits,
			summaryModels,
			verbosities,
			toolModes,
		})
		return models
	}

	async probeCredential(signal?: AbortSignal): Promise<void> {
		await this.listModels(signal)
	}

	async healthCheck(): Promise<boolean> {
		try {
			await this.probeCredential()
			return true
		} catch {
			return false
		}
	}
}

interface SocketScope {
	readonly address: string
	/** One for each address and account. */
	readonly key: string
}

/** The scope of a lasting connection, or undefined where requests do not go to `address`. */
function socketScope(
	baseURL: string,
	address: string,
	account: readonly (string | undefined)[],
): SocketScope | undefined {
	try {
		if (new URL(baseURL).href.replace(/\/+$/, '') !== address) return undefined
	} catch {
		return undefined
	}
	const key = createHash('sha256')
		.update(JSON.stringify([address, account]))
		.digest('base64')
	return { address, key }
}

/** The addresses and titles of a search's results, for a host to link to. */
function searchSources(results: readonly unknown[]): { url: string; title?: string }[] {
	return results.flatMap((entry) => {
		const { url, title } = (entry ?? {}) as { url?: unknown; title?: unknown }
		return typeof url === 'string' && url
			? [{ url, ...(typeof title === 'string' && title ? { title } : {}) }]
			: []
	})
}

/**
 * What a hosted search call says about itself: its query, or the page it
 * opened, and how many sources it listed. Read defensively — the item on
 * `output_item.added` routinely has no action yet, and a field the service
 * leaves out stays absent rather than becoming an empty string or a zero.
 */
export function webSearchDetail(item: {
	readonly action?: unknown
}): {
	query?: string
	url?: string
	results?: number
	sources?: { url: string; title?: string }[]
	searches?: number
} {
	const action = item.action as
		| {
				readonly type?: unknown
				readonly query?: unknown
				readonly queries?: unknown
				readonly sources?: unknown
				readonly url?: unknown
		  }
		| null
		| undefined
	if (!action || typeof action !== 'object') return {}
	const queries = Array.isArray(action.queries)
		? action.queries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
		: []
	const query =
		typeof action.query === 'string' && action.query.trim().length > 0
			? action.query.trim()
			: queries[0]?.trim()
	const url = typeof action.url === 'string' && action.url.length > 0 ? action.url : undefined
	return {
		...(query ? { query } : {}),
		...(url && !query ? { url } : {}),
		...(Array.isArray(action.sources)
			? { results: action.sources.length, sources: searchSources(action.sources) }
			: {}),
		// One hosted item may run several queries; the count says so, the label names the first.
		...(queries.length > 1 ? { searches: queries.length } : {}),
	}
}
