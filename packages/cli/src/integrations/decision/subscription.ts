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

import { readCurrentCodexCredential } from '../providers/codex-current.js'
import type { StoredCodexRefreshOptions } from '../providers/codex-oauth.js'
import type { DetectedProvider } from '../providers/discover.js'
import {
	discoverProviders,
	findDetected,
	signedInSubscriptionProviders,
} from '../providers/discover.js'
import { codexPlanType } from '../providers/harness-credentials.js'
import { PROVIDER_REGISTRY } from '../providers/registry.js'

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

/** Said to the person where a subscription is chosen, and before the first decision call. */
export const SUBSCRIPTION_PRIVACY_LINE =
	'Short excerpts of your conversations are sent to your ChatGPT plan to answer quick questions about them.'
/** How long a plan that said it has no room is left alone before the route tries again. */
export const SUBSCRIPTION_PAUSE_MS = 10 * 60_000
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

/**
 * The subscriptions a decision model can use now, in the order the providers were found. A plan
 * counts whenever chat can use its sign-in, whichever way Namzu was signed in (its own stored
 * sign-in, the Codex app's file, a keychain entry): the route gets its token through the same
 * function chat does, so the two never disagree.
 */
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
 * One plain line saying why "Through your subscription" is not offered although a subscription is
 * connected for chat, or `undefined` when it is offered or nothing is connected. With every
 * ChatGPT plan sign-in accepted this names the only remaining case: another plan is connected.
 */
export function noDecisionSubscriptionReason(
	detected: readonly DetectedProvider[],
): string | undefined {
	if (signedInDecisionSubscriptions(detected).length > 0) return undefined
	if (signedInSubscriptionProviders(detected).length === 0) return undefined
	return 'Quick decisions can only run on a ChatGPT plan; the plan connected for conversations cannot be used for them. Sign in to ChatGPT to use one.'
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
	/** What the listing says the model is for, when it says. */
	readonly description?: string
}

/** A model the listing names for decisions or classification (by id, name or description). */
const MADE_FOR_DECISIONS = /(?:classif|decision|triage|router|routing)/u

/**
 * The plan's listed chat models, best first: a model meant for decisions or classification leads
 * (read from its id, name or listing description), then ids that name a small size (in the order of
 * {@link SIZE_HINTS}), then the rest in the order the plan listed them. Nothing here names one
 * model: a plan that lists none of the hints still gets its own first model tried.
 */
export function rankSmallModels(models: readonly ListedModel[]): readonly string[] {
	const usable = models.filter(
		(model) => model.id.length > 0 && !NOT_CHAT.test(model.id.toLowerCase()),
	)
	const rank = (model: ListedModel): number => {
		const label = `${model.id} ${model.name ?? ''} ${model.description ?? ''}`.toLowerCase()
		if (MADE_FOR_DECISIONS.test(label)) return -1
		const lower = model.id.toLowerCase()
		const index = SIZE_HINTS.findIndex((hint) => lower.includes(hint))
		return index < 0 ? SIZE_HINTS.length : index
	}
	return usable
		.map((model, order) => ({ id: model.id, order, rank: rank(model) }))
		.sort((a, b) => a.rank - b.rank || a.order - b.order)
		.map((entry) => entry.id)
}

function orderedModels(models: readonly ListedModel[], saved?: string): readonly string[] {
	const ranked = rankSmallModels(models)
	return saved && ranked.includes(saved) ? [saved, ...ranked.filter((id) => id !== saved)] : ranked
}

// --- the transport --------------------------------------------------------------------

// Discovery populates baseUrl even when the person has never set an override.
export function usesChatGPTService(found: DetectedProvider): boolean {
	return (
		found.entry.id === 'codex' &&
		!found.customEndpoint &&
		(!found.baseUrl || found.baseUrl === PROVIDER_REGISTRY.codex.defaultBaseUrl)
	)
}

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
		readonly interactive?: boolean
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
			return listed.map((model) => {
				const description = (model as { description?: unknown }).description
				return {
					id: model.id,
					name: model.name,
					...(typeof description === 'string' ? { description } : {}),
				}
			})
		},
		async run(request) {
			const { createSystemMessage, createUserMessage } = await import('@namzu/sdk')
			const p = await provider()
			let text = ''
			for await (const chunk of p.chatStream({
				model: request.model,
				...(request.interactive && p.reasoningEffortLevelsFor?.(request.model)?.includes('low')
					? { effort: 'low' as const }
					: {}),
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
	| {
			readonly state: 'limit'
			readonly calls: number
			readonly model?: string
			/** When the route tries again, in milliseconds since the epoch. */
			readonly resumesAt: number
	  }

/** Thrown, with no network call, while the route has stepped aside. */
export class SubscriptionRouteOffError extends Error {
	readonly status?: number
	readonly safeReason: string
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
		this.safeReason = this.message
		if (status !== undefined) this.status = status
	}
}

/** Milliseconds one model listing may take, whatever the caller's own deadline is. */
export const SUBSCRIPTION_LISTING_DEADLINE_MS = 8_000

interface AccountListing {
	ranked?: readonly string[]
	pending?: Promise<readonly string[]>
}

/** Only sessions of the same ChatGPT account can share a listing or a pending request. */
export interface SubscriptionListingCache {
	accounts?: Map<string, AccountListing>
}

function accountListing(
	cache: SubscriptionListingCache,
	{ accountId, baseURL }: Pick<SubscriptionCredential, 'accountId' | 'baseURL'>,
): AccountListing {
	// Only the built-in service can use the shared catalogue. Never store an endpoint or a bearer.
	if (!accountId.trim() || baseURL) return {}
	cache.accounts ??= new Map()
	let entry = cache.accounts.get(accountId)
	if (!entry) {
		entry = {}
		cache.accounts.set(accountId, entry)
	}
	return entry
}

export interface SubscriptionRouteDeps {
	/** The listing this route reads and fills. Default: its own. */
	readonly listing?: SubscriptionListingCache
	/** A sign-in that is current now. Default: the one chat uses, obtained the way chat obtains it. */
	readonly credential?: (signal: AbortSignal) => Promise<SubscriptionCredential>
	/** Where the stored sign-in lives and how it is renewed; a test points it at a scratch home. */
	readonly refresh?: StoredCodexRefreshOptions
	/** The providers found on this machine, read live. Default: a fresh discovery without network probes. */
	readonly detect?: () => Promise<readonly DetectedProvider[]>
	readonly transport?: (credential: SubscriptionCredential) => SubscriptionTransport
	/** The model the connection saved, tried first while the plan still lists it. */
	readonly savedModel?: string
	readonly maxCalls?: number
	readonly now?: () => number
	/** Milliseconds a plan that said it has no room is left alone. Default {@link SUBSCRIPTION_PAUSE_MS}. */
	readonly pauseMs?: number
	/** Called once per pause, with a plain sentence, when the route steps aside. Never carries a secret. */
	readonly onOff?: (reason: 'capped' | 'limit', sentence: string) => void
}

export interface SubscriptionRoute {
	readonly complete: SubscriptionComplete
	readonly completeScreenTask?: (
		request: SubscriptionCompleteRequest,
		expectedAccount?: string,
		textOnly?: boolean,
	) => Promise<SubscriptionCompleteResult>
	/**
	 * Reads the sign-in and lists the plan's models now, so the first decision does not pay for
	 * them. Never throws; `false` when it could not.
	 */
	warm(signal?: AbortSignal): Promise<boolean>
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

/** An error that carries a short, plain reason the decision log and the screen may show. */
function withReason(error: unknown, safeReason: string): Error {
	const wrapped = error instanceof Error ? error : new Error(String(error))
	return Object.assign(wrapped, { safeReason })
}

export function createSubscriptionRoute(deps: SubscriptionRouteDeps = {}): SubscriptionRoute {
	const readCredential =
		deps.credential ??
		(async (signal: AbortSignal): Promise<SubscriptionCredential> => {
			const detected = await (
				deps.detect ??
				(() =>
					discoverProviders({
						skipProbes: true,
						...(deps.refresh?.home !== undefined ? { home: deps.refresh.home } : {}),
					}))
			)()
			const found = findDetected(detected, 'codex')
			const current =
				found && usesChatGPTService(found)
					? await readCurrentCodexCredential(found, signal, deps.refresh)
					: undefined
			if (!current) throw new Error('No ChatGPT sign-in is available')
			return current
		})
	const makeTransport = deps.transport ?? createCodexTransport
	const now = deps.now ?? Date.now
	const pauseMs = deps.pauseMs ?? SUBSCRIPTION_PAUSE_MS
	const maxCalls = Math.max(1, Math.floor(deps.maxCalls ?? SUBSCRIPTION_DEFAULT_MAX_CALLS))
	/** Every HTTP request to the plan: a model listing, a chat call and each retry on another model. */
	let calls = 0
	let pendingListings = 0
	let off: 'capped' | 'limit' | undefined
	let resumesAt = 0
	const listingCache: SubscriptionListingCache = deps.listing ?? {}
	let working: { listing: AccountListing; model: string } | undefined

	// Calls that arrive together share one renewal: a second request with the same refresh grant
	// would be refused, and the stored sign-in must not be spent twice. The renewal is not tied to
	// one caller's signal, so a caller that gives up does not fail the others.
	let renewing: Promise<SubscriptionCredential> | undefined
	const currentCredential = async (signal: AbortSignal): Promise<SubscriptionCredential> => {
		if (!renewing) {
			const own = new AbortController()
			const timer = setTimeout(() => own.abort(), 30_000)
			renewing = readCredential(own.signal)
				.catch((error: unknown) => {
					throw withReason(error, 'The ChatGPT sign-in is missing or out of date')
				})
				.finally(() => {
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
		resumesAt = now() + pauseMs
		deps.onOff?.(
			reason,
			reason === 'capped'
				? 'Quick decisions on your ChatGPT plan paused for this session: the call limit was reached.'
				: 'Quick decisions on your ChatGPT plan paused for this session: the plan has no room right now.',
		)
	}

	/** A pause ends by itself after the pause time; a lifted cap starts counting again. */
	const liftExpiredPause = (): void => {
		if (!off || now() < resumesAt) return
		if (off === 'capped') calls = 0
		off = undefined
	}

	/** Throws without any network call while the route is off or its allowance is used. */
	const checkAllowance = (): void => {
		liftExpiredPause()
		if (off) throw new SubscriptionRouteOffError(off, off === 'limit' ? 429 : undefined)
		if (calls >= maxCalls) {
			stepAside('capped')
			throw new SubscriptionRouteOffError('capped')
		}
		// A listing on another account can still be in flight after a sign-in change.
		// Reserve its slot until it succeeds or fails without spending it on an abort.
		if (calls + pendingListings >= maxCalls) throw new SubscriptionRouteOffError('capped')
	}

	/** Takes one request out of the session's allowance, or throws without any network call. */
	const spend = (): void => {
		checkAllowance()
		calls += 1
	}

	const rank = async (
		listing: AccountListing,
		transport: SubscriptionTransport,
		signal: AbortSignal,
	): Promise<readonly string[]> => {
		if (listing.ranked) return listing.ranked
		if (!listing.pending) {
			checkAllowance()
			pendingListings += 1
			// Its own deadline: a caller that gives up does not cancel the listing for the others, and an
			// abort does not spend the allowance. A listing is counted once, when it succeeds.
			const own = new AbortController()
			const timer = setTimeout(() => own.abort(), SUBSCRIPTION_LISTING_DEADLINE_MS)
			const pending = (async () => {
				const models = await transport.listModels(own.signal)
				calls += 1
				const result = orderedModels(models, deps.savedModel)
				listing.ranked = result
				return result
			})().finally(() => {
				pendingListings -= 1
				clearTimeout(timer)
				if (listing.pending === pending) listing.pending = undefined
			})
			listing.pending = pending
		}
		const shared = listing.pending
		signal.throwIfAborted()
		return await new Promise<readonly string[]>((resolve, reject) => {
			const onAbort = () => reject(signal.reason)
			signal.addEventListener('abort', onAbort, { once: true })
			shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
		})
	}

	const planLimit = (error: unknown): never => {
		if (isPlanLimit(error)) {
			stepAside('limit')
			throw new SubscriptionRouteOffError('limit', 429)
		}
		throw error
	}

	// Remember a failed negotiation for this session and account, without retaining a bearer.
	let unsupported: { accountId: string; until: number } | undefined
	const complete = async (
		request: SubscriptionCompleteRequest,
		screenTask?: { expectedAccount?: string; textOnly?: boolean },
	): Promise<SubscriptionCompleteResult> => {
		liftExpiredPause()
		if (off) throw new SubscriptionRouteOffError(off, off === 'limit' ? 429 : undefined)
		try {
			// A fresh token every call: the stored one is renewed under its lock when it is due.
			const credential = await currentCredential(request.signal)
			request.signal.throwIfAborted()
			// An implicit connection belongs to the account already handling chat.
			// A renewed or replaced sign-in cannot silently move the task to a different one.
			const plan = screenTask && codexPlanType(credential.accessToken)
			if (
				screenTask?.expectedAccount !== undefined &&
				(credential.accountId !== screenTask.expectedAccount ||
					!plan ||
					plan === 'free' ||
					credential.baseURL)
			)
				throw new Error('The plan the conversation uses changed')
			if (
				!screenTask?.textOnly &&
				plan &&
				plan !== 'free' &&
				!credential.baseURL &&
				credential.accountId &&
				credential.accessToken &&
				(!unsupported ||
					unsupported.accountId !== credential.accountId ||
					now() >= unsupported.until)
			) {
				checkAllowance()
				// The live voice wire is no part of a start: it is loaded by the first screen task.
				const { ScreenTaskDeclined, classifyScreenTask } = await import('./realtime-screen.js')
				request.signal.throwIfAborted()
				try {
					const result = await classifyScreenTask(credential, request, spend)
					request.signal.throwIfAborted()
					return result
				} catch (error) {
					// Never retry an abort, an exhausted allowance or a plan limit on another wire.
					request.signal.throwIfAborted()
					if (
						error instanceof ScreenTaskDeclined ||
						error instanceof SubscriptionRouteOffError ||
						isPlanLimit(error) ||
						statusOf(error) === 401
					)
						throw error
					unsupported = {
						accountId: credential.accountId,
						until: now() + pauseMs,
					}
				}
			}
			const transport = makeTransport(credential)
			const listing = accountListing(listingCache, credential)
			const list = await rank(listing, transport, request.signal)
			if (list.length === 0) {
				throw withReason(
					new Error('The plan lists no model for quick decisions'),
					'The plan lists no model for quick decisions',
				)
			}
			const preferred = working?.listing === listing ? working.model : undefined
			const order = preferred ? [preferred, ...list.filter((id) => id !== preferred)] : list
			let lastError: unknown
			for (const model of order.slice(0, 3)) {
				try {
					spend()
					const result = await transport.run({
						model,
						...(screenTask?.textOnly ? { interactive: true } : {}),
						system: request.system,
						user: request.user,
						maxTokens: request.maxTokens,
						signal: request.signal,
					})
					working = { listing, model }
					return result
				} catch (error) {
					lastError = error
					if (request.signal.aborted || !isModelRefusal(error)) throw error
				}
			}
			throw lastError
		} catch (error) {
			return planLimit(error)
		}
	}

	const warm = async (signal?: AbortSignal): Promise<boolean> => {
		const own = new AbortController()
		const timer = setTimeout(() => own.abort(), 15_000)
		const stop = () => own.abort()
		signal?.addEventListener('abort', stop, { once: true })
		try {
			const credential = await currentCredential(own.signal)
			const list = await rank(
				accountListing(listingCache, credential),
				makeTransport(credential),
				own.signal,
			)
			return list.length > 0
		} catch {
			return false
		} finally {
			clearTimeout(timer)
			signal?.removeEventListener('abort', stop)
		}
	}

	return {
		complete: (request) => complete(request),
		completeScreenTask: (request, expectedAccount, textOnly) =>
			complete(request, { expectedAccount, textOnly }),
		warm,
		status: () => {
			liftExpiredPause()
			const model = working ? { model: working.model } : {}
			if (off === 'limit') return { state: 'limit', calls, ...model, resumesAt }
			return { state: off === 'capped' ? 'capped' : 'ready', calls, ...model }
		},
	}
}

// --- one route per connection and session, for the life of the process ----------------------

const routes = new Map<string, SubscriptionRoute>()
const listings = new Map<string, SubscriptionListingCache>()

/** The model listing shared by every session of one connection. */
export function sharedSubscriptionListing(cfg: {
	readonly route: string
	readonly model?: string
}): SubscriptionListingCache {
	const key = `${cfg.route}\u0000${cfg.model ?? ''}`
	let cache = listings.get(key)
	if (!cache) {
		cache = {}
		listings.set(key, cache)
	}
	return cache
}

/** Reuse a live model list the screen operator already obtained on this plan.
 * Decisions still read the current sign-in and spend their own allowance on every request. */
export function primeSubscriptionListing(
	cfg: { readonly route: 'codex'; readonly model?: string },
	found: DetectedProvider,
	models: readonly ListedModel[],
): void {
	const accountId = found.codex?.accountId
	if (!accountId || !usesChatGPTService(found)) return
	const listing = accountListing(sharedSubscriptionListing(cfg), { accountId })
	if (listing.ranked || listing.pending) return
	const ordered = orderedModels(models, cfg.model)
	if (ordered.length > 0) listing.ranked = ordered
}

/** Which session asks: a fixed id, or a function read at each call (a window can move between sessions). */
export type SessionSource = string | (() => string | undefined) | undefined

function sessionIdOf(session: SessionSource): string {
	return (typeof session === 'function' ? session() : session) ?? ''
}

/**
 * The key a session's route is kept under: the same connection and the same session always reach
 * the same counter, and another session reaches its own.
 */
export function subscriptionRouteKey(
	cfg: {
		readonly route: string
		readonly model?: string
		readonly maxCallsPerSession?: number
	},
	sessionId?: string,
): string {
	return `${cfg.route}\u0000${cfg.model ?? ''}\u0000${cfg.maxCallsPerSession ?? ''}\u0000${sessionId ?? ''}`
}

/** The route kept under one key; created on first use. */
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

/**
 * The route a session uses. A session builds its decision model in several places (the points, the
 * `decide` tool, routing); they all reach the same counter, so the cap and a pause the plan asked
 * for belong to that session and stop none of the others.
 */
export function sessionSubscriptionRoute(
	cfg: {
		readonly route: string
		readonly model?: string
		readonly maxCallsPerSession?: number
	},
	session: SessionSource,
	deps: SubscriptionRouteDeps = {},
): SubscriptionRoute {
	const own = () =>
		sharedSubscriptionRoute(subscriptionRouteKey(cfg, sessionIdOf(session)), {
			listing: sharedSubscriptionListing(cfg),
			...deps,
		})
	return {
		complete: (request) => own().complete(request),
		completeScreenTask: (request, expectedAccount, textOnly) => {
			const route = own()
			return (route.completeScreenTask ?? route.complete)(request, expectedAccount, textOnly)
		},
		warm: (signal) => own().warm(signal),
		status: () => own().status(),
	}
}

/** Forget the shared routes; a new connection or a test starts counting again. */
export function resetSharedSubscriptionRoutes(): void {
	routes.clear()
	listings.clear()
}

export function subscriptionRouteStatus(
	cfg: {
		readonly route: string
		readonly model?: string
		readonly maxCallsPerSession?: number
	},
	sessionId?: string,
): SubscriptionRouteState | undefined {
	return routes.get(subscriptionRouteKey(cfg, sessionId))?.status()
}

/** The one line `/status` adds when the route has stepped aside, or `undefined` while it works. */
export function subscriptionPausedLine(
	state: SubscriptionRouteState | undefined,
	now: number = Date.now(),
): string | undefined {
	if (!state || state.state === 'ready') return undefined
	if (state.state === 'capped')
		return `Quick decisions paused for this session (${state.calls} calls)`
	const minutes = Math.max(1, Math.ceil((state.resumesAt - now) / 60_000))
	return `Quick decisions paused for this session (the plan has no room, trying again in ${minutes} min)`
}
