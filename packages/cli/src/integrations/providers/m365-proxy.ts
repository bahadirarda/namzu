/**
 * Microsoft 365 Copilot through a local proxy the person runs themselves.
 *
 * Namzu never signs in to Microsoft, never holds a Microsoft token and never
 * starts or reads the proxy. It talks to an OpenAI-style server on this
 * computer and nothing else: every address this file accepts is a loopback
 * address.
 *
 * Everything here is a pure helper over an injected `fetch`, so a test drives it
 * against a fake loopback server and no real proxy or Microsoft endpoint is
 * involved.
 */

import { ProviderRequestError, createAssistantMessage, createUserMessage } from '@namzu/sdk'
import type {
	ChatCompletionParams,
	LLMProvider,
	LLMToolSchema,
	Message,
	StreamChunk,
} from '@namzu/sdk'
import { M365_NOT_LOOPBACK_MESSAGE, normalizeProxyUrl } from './m365-url.js'

export const M365_PROVIDER_ID = 'm365copilot'
export const M365_LABEL = 'Microsoft 365 Copilot (local proxy)'

/** The ports the proxy documents: its library default and its README example. */
export const M365_PROXY_PORTS: readonly number[] = [4141, 4143]

export const M365_DEFAULT_BASE_URL = 'http://127.0.0.1:4141/v1'
export const M365_URL_ENV = 'NAMZU_M365_PROXY_URL'
export const M365_KEY_ENV = 'NAMZU_M365_PROXY_KEY'

/**
 * The window Namzu plans around. The proxy advertises 1,000,000 tokens, but one
 * reply is capped near 11-12k characters and a conversation at 600 messages, so
 * the advertised figure is not trusted. An estimate, not a measurement: change
 * it when a real tenant has been measured.
 */
export const M365_CONTEXT_WINDOW_TOKENS = 200_000

/** Output cap per reply, from the service's reply-length limit. Also an estimate. */
export const M365_MAX_OUTPUT_TOKENS = 3_000

/** Most tools offered at once: bigger toolsets make the service end the reply with nothing. */
export const M365_LEAN_TOOL_LIMIT = 8

/** A new conversation starts here, before the service's own limit of 600 messages. */
export const M365_MESSAGE_ROLLOVER = 550

/** Used when the proxy's own list cannot be read. */
export const M365_STATIC_MODELS: readonly [string, ...string[]] = [
	'gpt-5.5-think-deeper',
	'm365-copilot',
]

export { M365_NOT_LOOPBACK_MESSAGE, normalizeProxyUrl } from './m365-url.js'

export type ProxyVia = 'env' | 'config' | 'probe'

export type ProxyResolution =
	| { readonly kind: 'found'; readonly baseUrl: string; readonly via: ProxyVia }
	| { readonly kind: 'refused'; readonly via: ProxyVia; readonly message: string }
	| { readonly kind: 'none' }

type FetchFn = typeof fetch

async function probeHealth(origin: string, fetchFn: FetchFn, timeoutMs: number): Promise<boolean> {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	try {
		const res = await fetchFn(`${origin}/health`, {
			method: 'GET',
			redirect: 'error',
			signal: controller.signal,
		})
		return res.ok
	} catch {
		return false
	} finally {
		clearTimeout(timer)
	}
}

/**
 * Whether something answers at a configured proxy address: `/health` when the proxy has one,
 * otherwise any reply from `/models` (a 401 is an answer). A refused or silent connection is not.
 * An address the person named is trusted as given by {@link resolveProxy}; this is what lets the
 * row say Not found once the proxy has stopped.
 */
export async function proxyAnswers(
	baseUrl: string,
	options: { readonly fetch?: FetchFn; readonly timeoutMs?: number } = {},
): Promise<boolean> {
	const fetchFn = options.fetch ?? globalThis.fetch
	const timeoutMs = options.timeoutMs ?? 300
	if (await probeHealth(new URL(baseUrl).origin, fetchFn, timeoutMs)) return true
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	try {
		await fetchFn(`${baseUrl}/models`, {
			method: 'GET',
			redirect: 'error',
			signal: controller.signal,
		})
		return true
	} catch {
		return false
	} finally {
		clearTimeout(timer)
	}
}

export interface ResolveProxyOptions {
	readonly env?: NodeJS.ProcessEnv
	/** `providers.m365copilot.baseUrl` from settings. */
	readonly configBaseUrl?: string
	readonly fetch?: FetchFn
	readonly probeTimeoutMs?: number
	/** Leave the port probe out (tests, offline mode). An explicit address still resolves. */
	readonly skipProbes?: boolean
}

/**
 * Where the proxy is, first hit wins: the environment, then settings, then a
 * probe of the two documented ports. A configured address is trusted as given
 * (the person named it); only a probe asks the network, and only loopback.
 */
export async function resolveProxy(options: ResolveProxyOptions = {}): Promise<ProxyResolution> {
	const env = options.env ?? process.env
	const explicit: readonly [ProxyVia, string | undefined][] = [
		['env', env[M365_URL_ENV]],
		['config', options.configBaseUrl],
	]
	for (const [via, value] of explicit) {
		if (value === undefined || value.trim() === '') continue
		const baseUrl = normalizeProxyUrl(value)
		return baseUrl
			? { kind: 'found', baseUrl, via }
			: { kind: 'refused', via, message: M365_NOT_LOOPBACK_MESSAGE }
	}
	if (options.skipProbes) return { kind: 'none' }
	const fetchFn = options.fetch ?? globalThis.fetch
	const timeoutMs = options.probeTimeoutMs ?? 300
	const answers = await Promise.all(
		M365_PROXY_PORTS.map((port) => probeHealth(`http://127.0.0.1:${port}`, fetchFn, timeoutMs)),
	)
	const index = answers.findIndex(Boolean)
	const port = index === -1 ? undefined : M365_PROXY_PORTS[index]
	return port === undefined
		? { kind: 'none' }
		: { kind: 'found', baseUrl: `http://127.0.0.1:${port}/v1`, via: 'probe' }
}

export interface ProxyModelList {
	readonly models: readonly [string, ...string[]]
	/** False when the proxy's own list could not be read and the short built-in one is shown. */
	readonly listed: boolean
	/**
	 * Set when the proxy answered 401: `key` means it wants its key (missing or wrong),
	 * `sign-in` means its own Microsoft sign-in ran out.
	 */
	readonly problem?: 'key' | 'sign-in'
}

async function errorCodeOf(res: Response): Promise<string | undefined> {
	try {
		const body = (await res.json()) as { error?: { code?: unknown } } | null
		const code = body?.error?.code
		return typeof code === 'string' ? code : undefined
	} catch {
		return undefined
	}
}

/**
 * The proxy's model list, or the short built-in one when it cannot be read. The
 * proxy key goes along when one is set; a 401 comes back as `problem`, so the
 * row can say what to do instead of showing an empty list.
 */
export async function listProxyModels(
	baseUrl: string,
	options: { readonly fetch?: FetchFn; readonly key?: string; readonly timeoutMs?: number } = {},
): Promise<ProxyModelList> {
	const fetchFn = options.fetch ?? globalThis.fetch
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000)
	try {
		const res = await fetchFn(`${baseUrl}/models`, {
			method: 'GET',
			redirect: 'error',
			signal: controller.signal,
			...(options.key ? { headers: { Authorization: `Bearer ${options.key}` } } : {}),
		})
		if (res.status === 401) {
			const code = await errorCodeOf(res)
			return {
				models: M365_STATIC_MODELS,
				listed: false,
				problem: code === 'authentication_required' ? 'sign-in' : 'key',
			}
		}
		if (res.ok) {
			const body = (await res.json()) as { data?: unknown }
			const ids = Array.isArray(body.data)
				? body.data
						.map((entry) => (entry as { id?: unknown } | null)?.id)
						.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
				: []
			const unique = [...new Set(ids)]
			const [first, ...rest] = unique
			if (first !== undefined) return { models: [first, ...rest], listed: true }
		}
	} catch {
		// fall through to the built-in list
	} finally {
		clearTimeout(timer)
	}
	return { models: M365_STATIC_MODELS, listed: false }
}

/** The proxy's error codes, as plain sentences. */
const M365_THROTTLED_TEXT =
	'Microsoft is slowing this account down. Wait about an hour before sending more. Namzu will not retry on its own.'

export const M365_ERROR_TEXT: Readonly<Record<string, string>> = Object.freeze({
	m365_throttled: M365_THROTTLED_TEXT,
	// A proxy that holds a turn back to avoid a throttle answers with this code instead.
	m365_throttle_hold: M365_THROTTLED_TEXT,
	m365_not_served:
		'Your Microsoft 365 account does not include this model, or its Copilot credits are used up. Pick another model, or ask your administrator.',
	m365_turn_rejected:
		'Microsoft refused this message. Try rephrasing it, or start a new conversation.',
	m365_disengaged:
		'Microsoft ended the reply without an answer. This often happens when too many tools are offered. Namzu will use fewer tools in a new turn.',
	// The proxy held the turn back on purpose, so Microsoft would not slow the account further.
	m365_turn_budget:
		'The proxy did not send this message, to keep Microsoft from slowing this account down. Wait a little before sending more.',
	m365_invalid_request:
		'Microsoft refused this request as not valid. Try rephrasing it, or start a new conversation.',
	context_length_exceeded:
		'This conversation is too long for Microsoft 365 Copilot. Compact it or start a new conversation.',
	model_not_found:
		'Microsoft 365 Copilot does not offer this model now. Pick another model from the list.',
})

/** The proxy's own Microsoft sign-in ran out; a different thing from a wrong proxy key. */
export const M365_SIGNIN_TEXT =
	'The proxy needs you to sign in to Microsoft again. Do that in the proxy, not in Namzu.'
export const M365_KEY_TEXT =
	'The proxy did not accept its key. Paste the key you started it with, then try again.'
export const M365_UNREACHABLE_TEXT =
	'No Microsoft 365 proxy is running on this computer. Start it, then try again.'

/**
 * A provider failure in the proxy's own words, or the error unchanged when it
 * is not one of the proxy's. A mapped error is never retried: retrying a
 * throttle extends the lockout.
 */
export function mapProxyError(error: unknown): unknown {
	if (!(error instanceof ProviderRequestError)) return error
	const code = error.providerCode
	const text =
		code !== undefined && Object.hasOwn(M365_ERROR_TEXT, code)
			? M365_ERROR_TEXT[code]
			: code === 'authentication_required'
				? M365_SIGNIN_TEXT
				: code === 'invalid_api_key' || error.status === 401
					? M365_KEY_TEXT
					: undefined
	if (text === undefined) return error
	return new ProviderRequestError({
		kind: error.kind,
		providerId: M365_PROVIDER_ID,
		...(code === undefined ? {} : { providerCode: code }),
		...(error.status === undefined ? {} : { status: error.status }),
		detail: text,
		shouldRetry: false,
	})
}

const LEAN_PRIORITY: readonly string[] = [
	'bash',
	'shell',
	'read',
	'read_file',
	'grep',
	'glob',
	'search',
	'edit',
	'write',
	'write_file',
	'mcp',
]

/**
 * At most `limit` tools: the shell, reading, searching and editing ones first, in
 * a fixed order, then anything else in the order given.
 */
export function leanTools(
	tools: readonly LLMToolSchema[],
	limit: number = M365_LEAN_TOOL_LIMIT,
): LLMToolSchema[] {
	if (tools.length <= limit) return [...tools]
	const rank = (tool: LLMToolSchema) => {
		const index = LEAN_PRIORITY.indexOf(tool.function.name)
		return index === -1 ? LEAN_PRIORITY.length : index
	}
	return tools
		.map((tool, order) => ({ tool, order }))
		.sort((a, b) => rank(a.tool) - rank(b.tool) || a.order - b.order)
		.slice(0, limit)
		.map(({ tool }) => tool)
}

export interface M365ProfileOptions {
	/** Offer at most {@link M365_LEAN_TOOL_LIMIT} tools. Default true. */
	readonly leanTools?: boolean
	/** Model ids the proxy lists as unable to use tools: they run as plain chat. */
	readonly chatOnlyModels?: readonly string[]
}

/** How many of the newest messages carry over into a fresh upstream conversation. */
const ROLLOVER_KEEP = 40

/**
 * What to send upstream: the history from the start of the current upstream
 * conversation. The service ends a conversation at 600 messages, so before that
 * (see {@link shouldRollConversation}) the window moves forward to a user message
 * near the end, which the proxy sees as a different conversation. Namzu's own
 * session keeps every message. Worked out from the history alone, so a provider
 * built again for the next turn lands on the same window and no extra
 * conversation is started.
 */
export function conversationWindow(messages: readonly Message[]): Message[] {
	const head = messages.findIndex((message) => message.role !== 'system')
	const lead = head === -1 ? messages.length : head
	let start = lead
	while (shouldRollConversation(messages.length - start)) {
		let next = -1
		for (let i = start + M365_MESSAGE_ROLLOVER - ROLLOVER_KEEP; i < messages.length; i++) {
			if (messages[i]?.role === 'user') {
				next = i
				break
			}
		}
		if (next === -1) break
		start = next
	}
	return start === lead ? [...messages] : [...messages.slice(0, lead), ...messages.slice(start)]
}

function shape(params: ChatCompletionParams, options: M365ProfileOptions): ChatCompletionParams {
	const chatOnly = params.model !== undefined && options.chatOnlyModels?.includes(params.model)
	const { tools, toolChoice: _toolChoice, ...rest } = params
	const base: ChatCompletionParams = {
		...(chatOnly ? rest : params),
		messages: conversationWindow(params.messages),
		maxTokens: Math.min(params.maxTokens ?? M365_MAX_OUTPUT_TOKENS, M365_MAX_OUTPUT_TOKENS),
	}
	if (chatOnly || tools === undefined) return base
	return {
		...base,
		tools: options.leanTools === false ? tools : leanTools(tools),
		// Only the first call in a reply runs, so none is asked for in parallel.
		parallelToolCalls: false,
	}
}

export const M365_CONTINUE_REQUEST =
	'Continue exactly where you stopped. Do not repeat what you already wrote.'

/**
 * The profile's stream: one request, and when the service cut the reply at its
 * length cap with only text written, one short request to carry on. A second cut
 * is left to the turn loop. Errors come out in the proxy's own words.
 */
async function* streamWithContinue(
	send: (params: ChatCompletionParams) => AsyncIterable<StreamChunk>,
	params: ChatCompletionParams,
): AsyncIterable<StreamChunk> {
	let written = ''
	let sawTool = false
	let cut = false
	for await (const chunk of send(params)) {
		written += chunk.delta.content ?? ''
		if (chunk.delta.toolCalls?.length) sawTool = true
		if (chunk.finishReason === 'length' && chunk.finishDetail === undefined) {
			cut = true
			const { finishReason: _finish, ...kept } = chunk
			yield kept
			continue
		}
		yield chunk
	}
	if (!cut) return
	if (sawTool || written === '') {
		// Nothing a plain continue could pick up: report the cut as it was.
		yield { id: 'm365-length', delta: {}, finishReason: 'length' }
		return
	}
	yield* send({
		...params,
		messages: [
			...params.messages,
			createAssistantMessage(written),
			createUserMessage(M365_CONTINUE_REQUEST),
		],
	})
}

/**
 * The proxy's profile on one provider: the short toolset, one tool call at a
 * time, the reply-length cap with one continue, a window that moves on before
 * the conversation limit, and the proxy's errors in plain words. Patched in
 * place so a host that keys state on the provider object keeps finding it.
 */
export function withM365Profile<T extends LLMProvider>(
	provider: T,
	options: M365ProfileOptions = {},
): T {
	const target = provider as unknown as Record<string, unknown>
	const chatStream = provider.chatStream.bind(provider)
	target.chatStream = async function* (params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		try {
			yield* streamWithContinue(chatStream, shape(params, options))
		} catch (error) {
			throw mapProxyError(error)
		}
	}
	return provider
}

/** Whether a conversation of `messageCount` messages should start a new one. */
export function shouldRollConversation(messageCount: number): boolean {
	return messageCount >= M365_MESSAGE_ROLLOVER
}
