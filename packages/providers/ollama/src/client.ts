import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { assertThinkingUnsupported } from '@namzu/sdk'
import type {
	ChatCompletionParams,
	LLMProvider,
	ModelInfo,
	ProviderCapabilities,
	ReasoningEffort,
	StreamChunk,
	TokenUsage,
} from '@namzu/sdk'
import { toolResultToText } from '@namzu/sdk'
import { isModelContentOmission } from '@namzu/sdk'
import {
	ProviderRequestError,
	isCallerAbortError,
	isProviderRequestError,
	providerVendorError,
} from '@namzu/sdk'
import {
	type AbortableAsyncIterator,
	type ChatResponse,
	Ollama,
	type Message as OllamaMessage,
} from 'ollama'
import { withRequestTimeout } from './request-timeout.js'
import type { OllamaConfig } from './types.js'

/** How long a request waits for the model information before going on. */
const MODEL_INFO_WAIT_MS = 5_000

/** The level names `think` may take that the kernel also has, lowest first. */
const THINK_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** What the server's model information says of how a model thinks. */
interface Thinking {
	/** Lowest first; `none` where thinking can be switched off. `[]`: nothing to choose. */
	readonly levels: readonly ReasoningEffort[]
	readonly standard?: ReasoningEffort
	/** The model thinks at all. */
	readonly thinks: boolean
}

/**
 * `thinking.values` and `thinking.default` of `/api/show`: the `think` values the model
 * accepts, booleans for on and off and strings for named levels. An answer without them
 * says nothing about the model.
 */
function listedThinking(info: unknown): Thinking | undefined {
	const listed = (info as { thinking?: { values?: unknown; default?: unknown } }).thinking
	const values = listed?.values
	if (!Array.isArray(values)) return undefined
	const named = THINK_LEVELS.filter((level) => values.includes(level))
	const thinks = named.length > 0 || values.includes(true)
	const levels = Object.freeze<ReasoningEffort[]>(
		thinks && values.includes(false) ? ['none', ...named] : [...named],
	)
	const unasked = listed?.default === false ? 'none' : listed?.default
	const standard = levels.find((level) => level === unasked)
	return { levels, thinks, ...(standard ? { standard } : {}) }
}

/**
 * Default capabilities. Only instances explicitly created for a tool-capable
 * model exchange function calls. A user message's image attachments and the
 * image blocks of a tool result go out as the message's `images` array.
 * Whether a given MODEL reads them is answered per model by
 * `supportsImageInputFor`, from the server's own model information.
 */
export const OLLAMA_CAPABILITIES: ProviderCapabilities = {
	supportsTools: false,
	supportsStreaming: true,
	supportsFunctionCalling: false,
	supportsVision: true,
	// Images only. A document degrades to a named placeholder.
	supportsDocuments: false,
	supportsToolResultImages: true,
	supportsToolResultDocuments: false,
}

const DEFAULT_HOST = 'http://localhost:11434'

/**
 * The signal of the chat request being sent. The vendor client connects its own
 * abort only once the response has started; this joins the caller's to the POST
 * from the start, so a cancelled request never leaves the server generating.
 */
const requestSignal = new AsyncLocalStorage<AbortSignal>()

function joinRequestSignal(base: typeof fetch | undefined): typeof fetch {
	return (input, init) => {
		const inner = base ?? fetch
		const caller = requestSignal.getStore()
		if (!caller) return inner(input, init)
		const signal = init?.signal ? AbortSignal.any([init.signal, caller]) : caller
		return inner(input, { ...init, signal })
	}
}

function resolveHost(config: OllamaConfig): string {
	if (config.host) return config.host
	const envHost = process.env.OLLAMA_HOST
	if (envHost && envHost.length > 0) return envHost
	return DEFAULT_HOST
}

function encodedSize(base64: string): string {
	const bytes = Math.floor((base64.length * 3) / 4)
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** What stands in for a picture when the model is known not to read one. */
function imageMarker(mediaType: string, base64: string): string {
	return `[image omitted: the current model cannot read images (${mediaType}, ${encodedSize(base64)})]`
}

function withMarkers(text: string, markers: string[]): string {
	if (markers.length === 0) return text
	return text.length > 0 ? `${text}\n\n${markers.join('\n\n')}` : markers.join('\n\n')
}

/**
 * Ollama takes a message's pictures as an `images` array of base64 strings on
 * any role. A tool result's pictures go on the tool message itself. When the
 * model is known not to read pictures they become a short note instead, never
 * silently nothing.
 */
export function toOllamaMessages(
	messages: ChatCompletionParams['messages'],
	imagesReadable = true,
	enableTools = false,
): OllamaMessage[] {
	// Older Ollama versions link a result by tool_name, newer ones also carry the call id.
	const calls = new Map<string, string>()
	return messages.map((msg): OllamaMessage => {
		if (enableTools && msg.role === 'assistant' && msg.toolCalls?.length) {
			return {
				role: msg.role,
				content: msg.content ?? '',
				tool_calls: msg.toolCalls.map(({ id, function: fn }) => {
					calls.set(id, fn.name)
					return {
						id,
						function: { name: fn.name, arguments: JSON.parse(fn.arguments) },
					}
				}),
			}
		}
		const result =
			enableTools && msg.role === 'tool'
				? { tool_call_id: msg.toolCallId, tool_name: calls.get(msg.toolCallId) }
				: {}
		if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
			const images: string[] = []
			const markers: string[] = []
			for (const attachment of msg.attachments) {
				// Only inline images have a wire form. A document is a placeholder
				// by the runtime, a stored reference is resolved before this point,
				// and an image already withheld from the model stays withheld.
				if (attachment.type === 'stored' || attachment.type === 'document') continue
				if (isModelContentOmission(attachment.modelOmission)) continue
				if (imagesReadable) images.push(attachment.data)
				else markers.push(imageMarker(attachment.mediaType, attachment.data))
			}
			return {
				role: msg.role,
				content: withMarkers(msg.content, markers),
				...(images.length > 0 ? { images } : {}),
			}
		}
		if (msg.role === 'tool' && Array.isArray(msg.content)) {
			const images: string[] = []
			const parts: string[] = []
			for (const block of msg.content) {
				if (block.type === 'text') parts.push(block.text)
				else if (block.type === 'image') {
					if (isModelContentOmission(block.modelOmission)) continue
					if (imagesReadable) {
						images.push(block.data)
						parts.push(`[image: ${block.mediaType}, attached to this message]`)
					} else parts.push(imageMarker(block.mediaType, block.data))
				} else parts.push(toolResultToText([block]))
			}
			return {
				role: msg.role,
				content: parts.join('\n'),
				...result,
				...(images.length > 0 ? { images } : {}),
			}
		}
		return {
			role: msg.role,
			...result,
			// A tool result can be content BLOCKS now; this wire takes text, so
			// flatten rather than hand it an array it cannot read.
			content: typeof msg.content === 'string' ? msg.content : toolResultToText(msg.content ?? ''),
		}
	})
}

function carriesImages(messages: ChatCompletionParams['messages']): boolean {
	return messages.some(
		(msg) =>
			(msg.role === 'user' &&
				(msg.attachments ?? []).some((a) => a.type !== 'stored' && a.type !== 'document')) ||
			(msg.role === 'tool' &&
				Array.isArray(msg.content) &&
				msg.content.some((b) => b.type === 'image')),
	)
}

/**
 * Ollama's `done_reason` in the SDK's vocabulary. `length` is the one that
 * matters: it is what the iteration loop's auto-continuation branch reads.
 * Anything unrecognised stays 'stop' — the conservative answer, because claiming
 * a truncation that did not happen would trigger a pointless continuation.
 */
function mapDoneReason(reason: string | undefined): StreamChunk['finishReason'] {
	switch (reason) {
		case 'length':
			return 'length'
		case 'stop':
			return 'stop'
		default:
			return 'stop'
	}
}

function buildUsage(resp: Pick<ChatResponse, 'prompt_eval_count' | 'eval_count'>): TokenUsage {
	const promptTokens = resp.prompt_eval_count ?? 0
	const completionTokens = resp.eval_count ?? 0
	return {
		promptTokens,
		completionTokens,
		totalTokens: promptTokens + completionTokens,
		cachedTokens: 0,
		cacheWriteTokens: 0,
	}
}

/**
 * Race the initial POST/response-handshake against Stop.
 *
 * The ollama SDK creates its private AbortController inside the request and
 * exposes it only on the resolved iterator. If Stop wins before that point, the
 * caller still returns immediately; when the iterator eventually arrives, abort
 * it so the late connection is not left generating.
 */
async function awaitStreamStart(
	operation: Promise<AbortableAsyncIterator<ChatResponse>>,
	signal?: AbortSignal,
): Promise<AbortableAsyncIterator<ChatResponse>> {
	if (!signal) return operation

	let onAbort: (() => void) | undefined
	const aborted = new Promise<never>((_resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason)
			return
		}
		onAbort = () => reject(signal.reason)
		signal.addEventListener('abort', onAbort, { once: true })
	})

	void operation.then(
		(stream) => {
			if (signal.aborted) stream.abort()
		},
		() => undefined,
	)

	try {
		return await Promise.race([operation, aborted])
	} finally {
		if (onAbort) signal.removeEventListener('abort', onAbort)
	}
}

export class OllamaProvider implements LLMProvider {
	readonly id = 'ollama'
	readonly name = 'Ollama'
	readonly capabilities: ProviderCapabilities

	private client: Ollama
	private config: OllamaConfig

	constructor(config: OllamaConfig = {}) {
		this.config = config
		this.capabilities = config.enableTools
			? {
					...OLLAMA_CAPABILITIES,
					supportsTools: true,
					supportsFunctionCalling: true,
				}
			: OLLAMA_CAPABILITIES
		this.client = new Ollama({
			host: resolveHost(config),
			fetch: joinRequestSignal(withRequestTimeout(config.fetch, config.timeout)),
		})
	}

	private buildOptions(params: ChatCompletionParams): Record<string, number | string[]> {
		const options: Record<string, number | string[]> = {}
		if (params.temperature !== undefined) options.temperature = params.temperature
		if (params.topP !== undefined) options.top_p = params.topP
		if (params.topK !== undefined) options.top_k = params.topK
		if (params.maxTokens !== undefined) options.num_predict = params.maxTokens
		if (params.stop) options.stop = params.stop
		return options
	}

	/**
	 * Whether each model reads pictures (`capabilities` includes `vision`) and how it
	 * thinks, as the server's own model information said. Read once per model and kept;
	 * a server that does not say, or an answer that failed, leaves the model unknown,
	 * which counts as "reads pictures" and as no level to offer.
	 */
	private readonly vision = new Map<string, boolean>()
	private readonly thinking = new Map<string, Thinking>()
	private readonly infoReads = new Map<string, Promise<void>>()

	private infoOf(model: string): Promise<void> {
		let read = this.infoReads.get(model)
		if (!read) {
			read = this.client.show({ model }).then(
				(info) => {
					if (Array.isArray(info.capabilities)) {
						this.vision.set(model, info.capabilities.includes('vision'))
					}
					const thinking = listedThinking(info)
					if (thinking) this.thinking.set(model, thinking)
				},
				() => {
					// Unknown, not "no": a failed read must not blind a vision model.
					this.infoReads.delete(model)
				},
			)
			this.infoReads.set(model, read)
		}
		return read
	}

	private async waitForInfo(model: string, signal?: AbortSignal): Promise<void> {
		const read = this.infoOf(model)
		let onAbort: (() => void) | undefined
		let timer: ReturnType<typeof setTimeout> | undefined
		const aborted = new Promise<never>((_resolve, reject) => {
			if (!signal) return
			if (signal.aborted) return reject(signal.reason)
			onAbort = () => reject(signal.reason)
			signal.addEventListener('abort', onAbort, { once: true })
		})
		// A server whose information endpoint never answers must not stall the
		// request: give up waiting, leave the model unknown (it counts as
		// "reads pictures") and let the next picture request ask again.
		const gaveUp = new Promise<void>((resolve) => {
			timer = setTimeout(() => {
				this.infoReads.delete(model)
				resolve()
			}, MODEL_INFO_WAIT_MS)
		})
		try {
			await Promise.race([read, aborted, gaveUp])
		} catch (err) {
			throw signal?.reason ?? err
		} finally {
			if (timer) clearTimeout(timer)
			if (onAbort) signal?.removeEventListener('abort', onAbort)
		}
	}

	/**
	 * `false` only when the server's model information was read and does not
	 * list vision. Until it was read (or when the server does not say) the
	 * answer is `true`. This never asks the server: the read starts only on
	 * the first request that carries a picture, so a conversation without
	 * pictures costs no extra call.
	 */
	supportsImageInputFor(model: string): boolean {
		return this.vision.get(model) ?? true
	}

	/**
	 * The levels `think` takes for `model`, once its information was read; `undefined`
	 * until then, and when the server states none. Asks nothing: `listModels` reads it
	 * for the configured model, and a request that names a level reads its own.
	 */
	reasoningEffortLevelsFor(model: string): readonly ReasoningEffort[] | undefined {
		return this.thinking.get(model)?.levels
	}

	/** The level `think` runs at when a request names none, when the server states it. */
	reasoningEffortDefaultFor(model: string): ReasoningEffort | undefined {
		return this.thinking.get(model)?.standard
	}

	/**
	 * The `think` value for this request, or `undefined` to leave the server's own.
	 *
	 * A level the model does not list is lowered to the nearest listed level below it,
	 * or the lowest above it: the rule the kernel applies when a request moves between
	 * models. A model that only switches thinking on and off is switched on by any
	 * level. A level for a model with no stated thinking is refused, not dropped.
	 */
	private thinkFor(
		model: string,
		{ effort, thinking }: ChatCompletionParams,
	): boolean | string | undefined {
		const known = this.thinking.get(model)
		const off = known?.levels.includes('none') === true
		if (effort === undefined) return thinking?.type === 'disabled' && off ? false : undefined
		const named: readonly ReasoningEffort[] =
			known?.levels.filter((level) => level !== 'none') ?? []
		if (effort === 'none' && known) return off ? false : named[0]
		if (!known?.thinks) {
			throw new Error(
				`OllamaProvider: effort "${effort}" cannot be sent: the server states no thinking levels for model "${model}". Drop \`effort\` for this model.`,
			)
		}
		if (named.length === 0) return off ? true : undefined
		if (named.includes(effort)) return effort
		const rank = (level: string) => (THINK_LEVELS as readonly string[]).indexOf(level)
		// `ultra` is above every named level.
		const wanted = effort === 'ultra' ? THINK_LEVELS.length : rank(effort)
		const below = named.filter((level) => rank(level) < wanted)
		return below[below.length - 1] ?? named[0]
	}

	private resolveModel(params: ChatCompletionParams): string {
		const model = params.model || this.config.model
		if (!model) {
			throw new Error(
				'OllamaProvider: no model specified. Pass `model` on the chat params or set a default via config.',
			)
		}
		return model
	}

	async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		assertThinkingUnsupported('OllamaProvider', { thinking: params.thinking })
		const model = this.resolveModel(params)
		// A request without pictures or a level never waits on, or asks for, model information.
		if (
			(carriesImages(params.messages) && this.vision.get(model) === undefined) ||
			(params.effort !== undefined && !this.thinking.has(model))
		) {
			await this.waitForInfo(model, params.signal)
		}
		const think = this.thinkFor(model, params)
		const messages = toOllamaMessages(
			params.messages,
			this.vision.get(model) !== false,
			this.config.enableTools,
		)
		const tools = this.config.enableTools && params.toolChoice !== 'none' ? params.tools : undefined
		const options = this.buildOptions(params)

		// The ollama SDK's `checkOk` promotes the response body's `error` field into
		// `ResponseError.message`, so an upstream that echoes a credential back has
		// already put it in the vendor error before this code runs. Classify from
		// the status, then drop the vendor error entirely — no re-throw, no `cause`.
		let stream: AbortableAsyncIterator<ChatResponse>
		try {
			params.signal?.throwIfAborted()
			const chat = () =>
				this.client.chat({
					model,
					messages,
					stream: true,
					...(tools?.length ? { tools } : {}),
					...(Object.keys(options).length > 0 ? { options } : {}),
					// The client's types name three levels; the server takes the model's own.
					...(think !== undefined ? { think: think as boolean } : {}),
				})
			stream = await awaitStreamStart(
				params.signal ? requestSignal.run(params.signal, chat) : chat(),
				params.signal,
			)
		} catch (err) {
			if (isCallerAbortError(err, params.signal)) throw params.signal?.reason ?? err
			if (isProviderRequestError(err)) throw err
			throw providerVendorError({ providerId: 'ollama', error: err })
		}

		// Wire the caller abort to the iterator's real teardown: `stream.abort()`
		// calls the underlying AbortController so the fetch is cancelled and the
		// ollama server stops generating. A bare for-await `.return()` does NOT
		// release the connection (the SDK's reader loop has no teardown), so
		// without this a Stop leaves the model generating. No-op / byte-identical
		// when the signal never aborts.
		const signal = params.signal
		const onAbort = () => stream.abort()
		if (signal?.aborted) stream.abort()
		else signal?.addEventListener('abort', onAbort, { once: true })

		const id = randomUUID()
		// The server's final message arrived. A stream that closes without it
		// was cut by the connection.
		let finished = false
		let callCount = 0
		// A thinking model's reasoning, one block per unbroken stretch of it.
		let thinkingBlock = 0
		let thinkingOpen = false

		try {
			for await (const chunk of stream) {
				signal?.throwIfAborted()
				params.onStreamActivity?.()
				const content = chunk.message?.content
				const thought = chunk.message?.thinking
				if (thought) {
					thinkingOpen = true
					yield {
						id,
						delta: { reasoning: { index: thinkingBlock, type: 'thinking', text: thought } },
					}
				}
				if (thinkingOpen && (content || chunk.message?.tool_calls?.length || chunk.done)) {
					thinkingOpen = false
					yield {
						id,
						delta: { reasoning: { index: thinkingBlock++, type: 'thinking', done: true } },
					}
				}
				if (content && content.length > 0) {
					yield {
						id,
						delta: { content },
					}
				}

				// Each native tool call is complete, even when several arrive in one chunk.
				if (tools?.length) {
					for (const call of chunk.message?.tool_calls ?? []) {
						const index = callCount++
						const callId =
							'id' in call && typeof call.id === 'string' && call.id ? call.id : randomUUID()
						const fn = {
							name: call.function.name,
							arguments: JSON.stringify(call.function.arguments),
						}
						yield {
							id,
							delta: {
								toolCalls: [{ index, id: callId, type: 'function', function: fn }],
							},
						}
						// Its thinking is not sent back, so the call stands alone.
						yield { id, delta: { toolCallEnd: { index, id: callId, standsAlone: true } } }
					}
				}
				if (chunk.done === true) {
					finished = true
					const usage = buildUsage(chunk)
					yield {
						id,
						delta: {},
						// `done_reason` was ignored and every finish reported as 'stop', so a
						// length-truncated answer was indistinguishable from a finished one.
						// The consumer that starves on this is real: the iteration loop's
						// auto-continuation only fires on `finishReason === 'length'`, so it
						// could never fire for Ollama. The field is in the vendor's own
						// typings, so this needs no cast.
						finishReason:
							callCount && chunk.done_reason !== 'length'
								? 'tool_calls'
								: mapDoneReason(chunk.done_reason),
						usage,
					}
				}
			}
			if (!finished) {
				throw new ProviderRequestError({
					kind: 'network',
					providerId: 'ollama',
					detail: 'the connection closed before the response finished',
				})
			}
		} catch (err) {
			if (isCallerAbortError(err, signal)) throw signal?.reason ?? err
			if (isProviderRequestError(err)) throw err
			throw providerVendorError({ providerId: 'ollama', error: err })
		} finally {
			signal?.removeEventListener('abort', onAbort)
		}
	}

	/**
	 * A local server takes no credential, so this establishes reachability
	 * rather than authorisation — which is the whole of what "does this work?"
	 * can mean here. Declared so the answer comes from the driver rather than
	 * from a listing call that happened to throw.
	 */
	async probeCredential(signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted()
		await this.client.list()
		signal?.throwIfAborted()
	}

	async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
		signal?.throwIfAborted()
		const resp = await this.client.list()
		signal?.throwIfAborted()
		// The list states no levels; the configured model's own information does.
		const configured = this.config.model
		if (configured) await this.waitForInfo(configured, signal)
		const thinking = configured ? this.thinking.get(configured) : undefined
		return resp.models.map((m) => ({
			id: m.name,
			name: m.name,
			// A price this driver KNOWS, not a placeholder for one it does not.
			// Ollama serves a server the operator runs locally and bills per
			// token exactly never, so zero is the true rate. Absence would say
			// "nobody knows" — the one thing that is untrue of it — and a
			// consumer is right to read `0` here as free. See
			// `ModelInfo.inputPrice`.
			inputPrice: 0,
			outputPrice: 0,
			supportsToolUse: this.config.enableTools === true && this.config.model === m.name,
			supportsStreaming: true,
			...(thinking && (m.name === configured || m.name === `${configured}:latest`)
				? {
						reasoningEffortLevels: thinking.levels,
						...(thinking.standard ? { reasoningEffortDefault: thinking.standard } : {}),
					}
				: {}),
		}))
	}

	async healthCheck(): Promise<boolean> {
		try {
			await this.client.list()
			return true
		} catch {
			return false
		}
	}
}
