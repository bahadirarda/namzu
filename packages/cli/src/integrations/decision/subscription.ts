/**
 * The decision model "through your subscription": the host side.
 *
 * `@namzu/decision` holds no credential. It asks an injected `complete(request)`; this file builds
 * that function for the ChatGPT plan out of the pieces Namzu already has for chat: the credential
 * the person signed in with (renewed, under its per-account lock, before every call), and the plan's
 * Responses route. It picks the smallest fast model the signed-in plan lists, never a fixed id, and
 * keeps the calls from using up the plan: a cap per session, and a quiet stop for the rest of the
 * session when the plan says it has no room.
 */

import type {
	SubscriptionComplete,
	SubscriptionCompleteRequest,
	SubscriptionCompleteResult,
} from '@namzu/decision'

import {
	type StoredCodexRefreshOptions,
	ensureFreshStoredCodexCredential,
} from '../providers/codex-oauth.js'
import type { DetectedProvider } from '../providers/discover.js'
import { signedInSubscriptionProviders } from '../providers/discover.js'

/** The subscriptions a decision model can run through. The Claude subscription and Microsoft 365 are not offered. */
export const SUBSCRIPTION_ROUTE_IDS = ['codex'] as const
export type SubscriptionRouteId = (typeof SUBSCRIPTION_ROUTE_IDS)[number]

export function isSubscriptionRouteId(value: unknown): value is SubscriptionRouteId {
	return (SUBSCRIPTION_ROUTE_IDS as readonly unknown[]).includes(value)
}

export const SUBSCRIPTION_ROUTE_LABELS: Readonly<Record<SubscriptionRouteId, string>> = {
	codex: 'ChatGPT plan',
}

/** How long a quick decision may take on a subscription: the plan route is slower than a typed API. */
export const SUBSCRIPTION_DEADLINE_MS = 4_000
/** The `decide` tool waits a little longer, because the agent is waiting on it anyway. */
export const SUBSCRIPTION_DECIDE_DEADLINE_MS = 5_000
/** Calls one session may make before the route steps aside, quietly. Setting `decision.subscription.maxCallsPerSession`. */
export const SUBSCRIPTION_DEFAULT_MAX_CALLS = 60

/** Said to the person where a subscription is chosen. */
export const SUBSCRIPTION_PRIVACY_LINE =
	'Short excerpts of your chats are sent to your ChatGPT plan to answer yes/no questions.'
export const SUBSCRIPTION_PLACE_LABEL = 'Through your ChatGPT plan'
export const SUBSCRIPTION_STATUS_LABEL = 'Decision model: your ChatGPT plan'
export const SUBSCRIPTION_OFFER_TITLE = 'Use your ChatGPT plan for quick decisions?'
export const SUBSCRIPTION_OFFER_NOTICE = 'Small calls, no extra key, no download.'

export function subscriptionRouteLabel(route: SubscriptionRouteId): string {
	return SUBSCRIPTION_ROUTE_LABELS[route]
}

/** The words of the route's place in `/status` and in the setup list. */
export function subscriptionPlaceLabel(route: SubscriptionRouteId): string {
	return route === 'codex'
		? SUBSCRIPTION_PLACE_LABEL
		: `Through your ${SUBSCRIPTION_ROUTE_LABELS[route]}`
}

/** The signed-in subscriptions a decision model can use now, in the order the providers were found. */
export function signedInDecisionSubscriptions(
	detected: readonly DetectedProvider[],
): readonly SubscriptionRouteId[] {
	const signedIn = signedInSubscriptionProviders(detected)
	const found: SubscriptionRouteId[] = []
	for (const provider of signedIn) {
		const id = provider.entry.id
		if (isSubscriptionRouteId(id) && !found.includes(id)) found.push(id)
	}
	return found
}

/**
 * The subscription a new connection should use: the one the active chat model already runs on, when
 * it can serve decisions (nothing new sees the text), else the first signed-in one.
 */
export function chooseSubscriptionRoute(input: {
	readonly signedIn: readonly SubscriptionRouteId[]
	readonly activeProviderId?: string
}): { readonly route: SubscriptionRouteId; readonly sameAsChat: boolean } | undefined {
	const same = input.signedIn.find((id) => id === input.activeProviderId)
	if (same) return { route: same, sameAsChat: true }
	const first = input.signedIn[0]
	return first ? { route: first, sameAsChat: false } : undefined
}

// --- picking the model ---------------------------------------------------------------

/** Words a model id uses for its small, fast size, smallest first. Matched anywhere in the id. */
const SIZE_HINTS = ['nano', 'luna', 'mini', 'spark', 'flash', 'haiku', 'lite', 'small'] as const
/** Ids that are not chat models. */
const NOT_CHAT =
	/(?:audio|realtime|transcribe|whisper|tts|image|dall-e|embed|moderation|search-preview|computer-use)/u

export interface ListedModel {
	readonly id: string
	readonly name?: string
}

/**
 * The plan's listed chat models, smallest and fastest first: ids that name a small size lead (in
 * the order of {@link SIZE_HINTS}), the rest follow in the order the plan listed them. Nothing here
 * names one model: a plan that lists none of the hints still gets its own first model tried.
 */
export function rankSmallModels(models: readonly ListedModel[]): readonly string[] {
	const usable = models.filter(
		(model) => model.id.length > 0 && !NOT_CHAT.test(model.id.toLowerCase()),
	)
	const rank = (id: string): number => {
		const lower = id.toLowerCase()
		const index = SIZE_HINTS.findIndex((hint) => lower.includes(hint))
		return index < 0 ? SIZE_HINTS.length : index
	}
	return usable
		.map((model, order) => ({ id: model.id, order, rank: rank(model.id) }))
		.sort((a, b) => a.rank - b.rank || a.order - b.order)
		.map((entry) => entry.id)
}

// --- the transport --------------------------------------------------------------------

export interface SubscriptionCredential {
	readonly accessToken: string
	readonly accountId: string
	readonly baseURL?: string
}

/** What a route needs of the plan's Responses transport; the real one wraps the Codex driver. */
export interface SubscriptionTransport {
	listModels(signal: AbortSignal): Promise<readonly ListedModel[]>
	run(request: {
		readonly model: string
		readonly system: string
		readonly user: string
		readonly maxTokens: number
		readonly signal: AbortSignal
	}): Promise<SubscriptionCompleteResult>
}

/** The Codex driver over the plan's Responses route. Imported when first used, like every driver. */
export function createCodexTransport(credential: SubscriptionCredential): SubscriptionTransport {
	let providerPromise: Promise<import('@namzu/sdk').LLMProvider> | undefined
	const provider = async () => {
		providerPromise ??= import('@namzu/openai').then(
			(mod) =>
				new mod.CodexProvider({
					accessToken: credential.accessToken,
					accountId: credential.accountId,
					...(credential.baseURL ? { baseURL: credential.baseURL } : {}),
					maxRetries: 0,
				}),
		)
		return providerPromise
	}
	return {
		async listModels(signal) {
			const p = await provider()
			const listed = (await p.listModels?.(signal)) ?? []
			return listed.map((model) => ({ id: model.id, name: model.name }))
		},
		async run(request) {
			const { createSystemMessage, createUserMessage } = await import('@namzu/sdk')
			const p = await provider()
			let text = ''
			for await (const chunk of p.chatStream({
				model: request.model,
				messages: [createSystemMessage(request.system), createUserMessage(request.user)],
				signal: request.signal,
			})) {
				if (chunk.delta.content) text += chunk.delta.content
			}
			return { text }
		},
	}
}

// --- the route -------------------------------------------------------------------------

export type SubscriptionRouteState =
	| { readonly state: 'ready'; readonly calls: number; readonly model?: string }
	| { readonly state: 'capped'; readonly calls: number; readonly model?: string }
	| { readonly state: 'limit'; readonly calls: number; readonly model?: string }

/** Thrown, with no network call, once the route has stepped aside for the session. */
export class SubscriptionRouteOffError extends Error {
	readonly status?: number
	constructor(
		readonly reason: 'capped' | 'limit',
		status?: number,
	) {
		super(
			reason === 'capped'
				? 'The decision calls for this session are used up'
				: 'The plan has no room for decision calls right now',
		)
		this.name = 'SubscriptionRouteOffError'
		if (status !== undefined) this.status = status
	}
}

export interface SubscriptionRouteDeps {
	/** A sign-in that is current now. Default: Namzu's own stored one, renewed under its lock. */
	readonly credential?: (signal: AbortSignal) => Promise<SubscriptionCredential>
	/** Where the stored sign-in lives and how it is renewed; a test points it at a scratch home. */
	readonly refresh?: StoredCodexRefreshOptions
	readonly transport?: (credential: SubscriptionCredential) => SubscriptionTransport
	/** The model the connection saved, tried first while the plan still lists it. */
	readonly savedModel?: string
	readonly maxCalls?: number
	/** Called once, with a plain sentence, when the route steps aside. Never carries a secret. */
	readonly onOff?: (reason: 'capped' | 'limit', sentence: string) => void
}

export interface SubscriptionRoute {
	readonly complete: SubscriptionComplete
	status(): SubscriptionRouteState
}

function statusOf(error: unknown): number | undefined {
	if (typeof error !== 'object' || error === null) return undefined
	const status = (error as { status?: unknown }).status
	return typeof status === 'number' ? status : undefined
}

function isPlanLimit(error: unknown): boolean {
	if (statusOf(error) === 429) return true
	const text =
		error instanceof Error ? `${error.message} ${(error as { code?: unknown }).code ?? ''}` : ''
	return /usage_limit|rate.?limit|active.?limit/iu.test(text)
}

/** A model the plan refused (or does not serve) for this call: the next listed one is tried. */
function isModelRefusal(error: unknown): boolean {
	const status = statusOf(error)
	return status === 400 || status === 404
}

export function createSubscriptionRoute(deps: SubscriptionRouteDeps = {}): SubscriptionRoute {
	const readCredential =
		deps.credential ??
		(async (signal: AbortSignal): Promise<SubscriptionCredential> => {
			const stored = await ensureFreshStoredCodexCredential(signal, deps.refresh)
			return { accessToken: stored.accessToken, accountId: stored.accountId }
		})
	const makeTransport = deps.transport ?? createCodexTransport
	const maxCalls = Math.max(1, Math.floor(deps.maxCalls ?? SUBSCRIPTION_DEFAULT_MAX_CALLS))
	let calls = 0
	let off: 'capped' | 'limit' | undefined
	let ranked: readonly string[] | undefined
	let working: string | undefined
	let listing: Promise<readonly string[]> | undefined

	// Calls that arrive together share one renewal: a second request with the same refresh grant
	// would be refused, and the stored sign-in must not be spent twice. The renewal is not tied to
	// one caller's signal, so a caller that gives up does not fail the others.
	let renewing: Promise<SubscriptionCredential> | undefined
	const currentCredential = async (signal: AbortSignal): Promise<SubscriptionCredential> => {
		if (!renewing) {
			const own = new AbortController()
			const timer = setTimeout(() => own.abort(), 30_000)
			renewing = readCredential(own.signal).finally(() => {
				clearTimeout(timer)
				renewing = undefined
			})
		}
		const shared = renewing
		signal.throwIfAborted()
		return await new Promise<SubscriptionCredential>((resolve, reject) => {
			const onAbort = () => reject(signal.reason)
			signal.addEventListener('abort', onAbort, { once: true })
			shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
		})
	}

	const stepAside = (reason: 'capped' | 'limit'): void => {
		if (off) return
		off = reason
		deps.onOff?.(
			reason,
			reason === 'capped'
				? 'Quick decisions on your ChatGPT plan paused for this session: the call limit was reached.'
				: 'Quick decisions on your ChatGPT plan paused for this session: the plan has no room right now.',
		)
	}

	const complete: SubscriptionComplete = async (request: SubscriptionCompleteRequest) => {
		if (off) throw new SubscriptionRouteOffError(off)
		if (calls >= maxCalls) {
			stepAside('capped')
			throw new SubscriptionRouteOffError('capped')
		}
		calls += 1
		try {
			// A fresh token every call: the stored one is renewed under its lock when it is due.
			const credential = await currentCredential(request.signal)
			const transport = makeTransport(credential)
			if (!ranked) {
				listing ??= transport
					.listModels(request.signal)
					.then((models) => {
						const order = rankSmallModels(models)
						const saved = deps.savedModel
						return saved && order.includes(saved)
							? [saved, ...order.filter((id) => id !== saved)]
							: order
					})
					.finally(() => {
						listing = undefined
					})
				ranked = await listing
			}
			if (ranked.length === 0) throw new Error('The plan lists no model for quick decisions')
			const order = working ? [working, ...ranked.filter((id) => id !== working)] : ranked
			let lastError: unknown
			for (const model of order.slice(0, 3)) {
				try {
					const result = await transport.run({
						model,
						system: request.system,
						user: request.user,
						maxTokens: request.maxTokens,
						signal: request.signal,
					})
					working = model
					return result
				} catch (error) {
					lastError = error
					if (request.signal.aborted || !isModelRefusal(error)) throw error
				}
			}
			throw lastError
		} catch (error) {
			if (isPlanLimit(error)) {
				stepAside('limit')
				throw new SubscriptionRouteOffError('limit', 429)
			}
			throw error
		}
	}

	return {
		complete,
		status: () => ({
			state: off === 'capped' ? 'capped' : off === 'limit' ? 'limit' : 'ready',
			calls,
			...(working ? { model: working } : {}),
		}),
	}
}

// --- one route per connection, for the life of the process ------------------------------

const routes = new Map<string, SubscriptionRoute>()

/** The key a connection's shared route is kept under: the same block always reaches the same counter. */
export function subscriptionRouteKey(cfg: {
	readonly route: string
	readonly model?: string
	readonly maxCallsPerSession?: number
}): string {
	return `${cfg.route}\u0000${cfg.model ?? ''}\u0000${cfg.maxCallsPerSession ?? ''}`
}

/**
 * The route the running session shares. A session builds its decision model in several places (the
 * points, the `decide` tool, routing); they all reach the same counter, so the cap is per session and
 * a limit the plan reported stops every one of them.
 */
export function sharedSubscriptionRoute(
	key: string,
	deps: SubscriptionRouteDeps = {},
): SubscriptionRoute {
	let route = routes.get(key)
	if (!route) {
		route = createSubscriptionRoute(deps)
		routes.set(key, route)
	}
	return route
}

/** Forget the shared routes; a new connection, a test, or a new session starts counting again. */
export function resetSharedSubscriptionRoutes(): void {
	routes.clear()
}

export function subscriptionRouteStatus(key: string): SubscriptionRouteState | undefined {
	return routes.get(key)?.status()
}

/** The one line `/status` adds when the route has stepped aside, or `undefined` while it works. */
export function subscriptionPausedLine(
	state: SubscriptionRouteState | undefined,
): string | undefined {
	if (!state || state.state === 'ready') return undefined
	return state.state === 'capped'
		? `Quick decisions paused for this session (${state.calls} calls)`
		: 'Quick decisions paused for this session (the plan has no room)'
}
