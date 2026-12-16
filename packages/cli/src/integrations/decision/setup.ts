import {
	DecisionError,
	isLocalAddress,
	normalizeDecisionAddress,
	readableServiceText,
	refusesQuestionField,
} from '@namzu/decision'

import { setUserConfigValue } from '../../config/user-config.js'
import {
	type ConnectionOptions,
	type SavedConnection,
	clearDecisionKey,
	connectionToBlock,
	saveDecisionKey,
	writeConnection,
} from './connection.js'
import { type DecisionBuildDeps, maybeCreateDecisionModel, warmSubscriptionRoute } from './model.js'
import { OPENROUTER_DECISION_URL, sanitizeServiceText } from './openrouter.js'
import {
	SUBSCRIPTION_PRIVACY_LINE,
	type SubscriptionRouteId,
	resetSharedSubscriptionRoutes,
} from './subscription.js'

/** What the person gave the connect flow; the paste and the form steps fill it in. */
export interface SetupDraft {
	readonly kind: 'azure' | 'http' | 'openrouter' | 'local' | 'subscription' | 'openai'
	/** For `subscription`: which signed-in subscription answers. */
	readonly route?: SubscriptionRouteId
	readonly endpoint?: string
	readonly key?: string
	readonly deployment?: string
	readonly url?: string
	readonly model?: string
	/** A variable that already holds the key (OpenRouter); the key is then not saved at all. */
	readonly keyEnv?: string
}

export const CONNECTION_TEST_TIMEOUT_MS = 3000
/** A call through a subscription is a general model's answer, so its test waits a little longer. */
export const SUBSCRIPTION_TEST_TIMEOUT_MS = 5000

export type ConnectionTestResult =
	| {
			readonly ok: true
			readonly ms: number
			/** What the test cost in USD, when the service said. */
			readonly costUsd?: number
			/** The server answered but returns no probabilities, so decisions stay with the rules. */
			readonly uncalibrated?: true
	  }
	| {
			readonly ok: false
			readonly reason: string
			/** The model answered 400 to Namzu's questions: pick another, do not fall back. */
			readonly unsupportedModel?: true
	  }

export interface TimeoutHandle {
	readonly signal: AbortSignal
	readonly clear: () => void
}

export interface ConnectionTestDeps extends DecisionBuildDeps {
	readonly now?: () => number
	/** An abort signal that fires after `ms`; the test seam for the 3 s deadline. */
	readonly startTimeout?: (ms: number) => TimeoutHandle
}

function realTimeout(ms: number): TimeoutHandle {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), ms)
	return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

/**
 * A 400 that says the model wants another question shape: a missing or null `instructions` or
 * `criteria`, or a validator's issue naming either field (such as a type error on `criteria`).
 */
export function isQuestionShapeError(error: unknown): boolean {
	return refusesQuestionField(error, ['instructions', 'criteria'])
}

/** The plain reason a decision call failed, in words that say what to look at. */
export function explainConnectionFailure(
	error: unknown,
	timedOut: boolean,
	timeoutMs: number = CONNECTION_TEST_TIMEOUT_MS,
): string {
	const said = (e: DecisionError) => sanitizeServiceText(readableServiceText(e.message), 200)
	if (timedOut) return `no answer within ${timeoutMs / 1000} s`
	if (error instanceof DecisionError) {
		if (error.status === 401 || error.status === 403)
			return `the service refused the key (${error.status})`
		if (isQuestionShapeError(error))
			return `the model does not work with Namzu's questions (${said(error)})`
		if (error.status === 404) return 'nothing answered at that address or deployment (404)'
		if (error.status !== undefined) return `the service answered ${error.status}: ${said(error)}`
		return said(error)
	}
	const message = error instanceof Error ? error.message : String(error)
	if (/no credential|empty|token|api.?key/i.test(message)) return `no credential: ${message}`
	return `could not reach it (${message})`
}

/** One cheap yes/no call with a 3 s deadline: "Connected" with its latency, or the reason. */
export async function testDecisionConnection(
	cfg: SavedConnection & { readonly points?: unknown },
	env: NodeJS.ProcessEnv,
	deps: ConnectionTestDeps = {},
): Promise<ConnectionTestResult> {
	const now = deps.now ?? Date.now
	const { points: _points, ...block } = cfg
	// The kill switch is for the running session, not for the person checking their own connection.
	// The cost rides in the body (`usage.cost`); the driver does not surface it, so it is read off a copy.
	const cost: { usd?: number } = {}
	const baseFetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init))
	const model = maybeCreateDecisionModel(
		block as SavedConnection,
		{ ...env, NAMZU_NO_DECISION: '' },
		{
			...deps,
			// The test waits as long as the connection test does, not only as long as a quick decision.
			subscriptionTimeoutMs: SUBSCRIPTION_TEST_TIMEOUT_MS,
			fetch: async (input, init) => {
				const res = await baseFetch(input, init)
				try {
					const body = (await res.clone().json()) as { usage?: { cost?: unknown } }
					if (typeof body.usage?.cost === 'number') cost.usd = body.usage.cost
				} catch {
					// No cost to show.
				}
				return res
			},
		},
	)
	if (!model) return { ok: false, reason: 'nothing is configured' }
	// A model on this computer is loaded on its first question, which takes seconds. Load it first
	// so the test measures what every later question costs, not the start.
	if (block.provider === 'local' && 'warm' in model && typeof model.warm === 'function') {
		await (model as { warm: () => Promise<boolean> }).warm()
	}
	const timeoutMs =
		block.provider === 'subscription' ? SUBSCRIPTION_TEST_TIMEOUT_MS : CONNECTION_TEST_TIMEOUT_MS
	const timeout = (deps.startTimeout ?? realTimeout)(timeoutMs)
	const started = now()
	try {
		const answer = await model.yesno('ok', 'Is this a connection test?', {
			signal: timeout.signal,
			criteria: 'Yes when the text is a short plain word.',
		})
		return {
			ok: true,
			ms: Math.max(0, Math.round(now() - started)),
			...(cost.usd !== undefined ? { costUsd: cost.usd } : {}),
			...(answer.calibrated === false ? { uncalibrated: true as const } : {}),
		}
	} catch (error) {
		return {
			ok: false,
			reason: explainConnectionFailure(error, timeout.signal.aborted, timeoutMs),
			...(!timeout.signal.aborted && isQuestionShapeError(error)
				? { unsupportedModel: true as const }
				: {}),
		}
	} finally {
		timeout.clear()
	}
}

/**
 * Loads a model that runs on this computer, which takes seconds to a minute the first time. It is
 * its own step so a screen can say "Loading the model" and then test what a question costs.
 */
export async function warmDecisionConnection(
	cfg: SavedConnection & { readonly points?: unknown },
	env: NodeJS.ProcessEnv,
	deps: ConnectionTestDeps = {},
): Promise<boolean> {
	const { points: _points, ...block } = cfg
	const model = maybeCreateDecisionModel(
		block as SavedConnection,
		{ ...env, NAMZU_NO_DECISION: '' },
		deps,
	)
	if (!model) return false
	// The sign-in is read and the plan's models listed now, so the first decision pays for neither.
	if (block.provider === 'subscription') {
		return warmSubscriptionRoute(block as SavedConnection, { ...env, NAMZU_NO_DECISION: '' }, deps)
	}
	if (block.provider !== 'local') return true
	if (!('warm' in model) || typeof model.warm !== 'function') return true
	return (model as { warm: () => Promise<boolean> }).warm()
}

/** Deployment names the resource lists for this key, or none when it does not list them. */
export async function listAzureDeployments(
	endpoint: string,
	key: string,
	deps: {
		readonly fetch?: typeof fetch
		readonly startTimeout?: (ms: number) => TimeoutHandle
	} = {},
): Promise<string[]> {
	const timeout = (deps.startTimeout ?? realTimeout)(CONNECTION_TEST_TIMEOUT_MS)
	try {
		const res = await (deps.fetch ?? globalThis.fetch)(
			`${endpoint}/openai/deployments?api-version=2023-03-15-preview`,
			{ headers: { 'api-key': key }, signal: timeout.signal },
		)
		if (!res.ok) return []
		const body = (await res.json()) as { data?: unknown }
		if (!Array.isArray(body.data)) return []
		return body.data
			.map((item) => (item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined))
			.filter((id): id is string => typeof id === 'string' && id.length > 0)
	} catch {
		return []
	} finally {
		timeout.clear()
	}
}

export function draftToConnection(draft: SetupDraft): SavedConnection | undefined {
	if (draft.kind === 'subscription') {
		return draft.route
			? {
					provider: 'subscription',
					route: draft.route,
					...(draft.model ? { model: draft.model } : {}),
				}
			: undefined
	}
	if (draft.kind === 'azure') {
		return draft.endpoint && draft.deployment
			? { provider: 'azure', endpoint: draft.endpoint, deployment: draft.deployment }
			: undefined
	}
	if (draft.kind === 'openrouter') {
		return draft.model
			? {
					provider: 'http',
					url: OPENROUTER_DECISION_URL,
					model: draft.model,
					...(draft.keyEnv ? { apiKeyEnv: draft.keyEnv } : {}),
				}
			: undefined
	}
	if (draft.kind === 'openai') {
		return {
			provider: 'openai',
			...(draft.model ? { model: draft.model } : {}),
			...(draft.keyEnv ? { apiKeyEnv: draft.keyEnv } : {}),
		}
	}
	if (draft.kind === 'local') {
		const url = draft.url ? normalizeDecisionAddress(draft.url) : undefined
		return url && draft.model ? { provider: 'local', url, model: draft.model } : undefined
	}
	return draft.url
		? { provider: 'http', url: draft.url, ...(draft.model ? { model: draft.model } : {}) }
		: undefined
}

export interface SaveOutcome {
	readonly connection: SavedConnection
	readonly configFile: string
}

/**
 * Save a connection: the key to the private credential store, the rest to the saved
 * connection and the user config's `decision` block (with the default points). A key
 * is never written to a config file.
 */
export function saveConnection(
	draft: SetupDraft,
	opts: ConnectionOptions & {
		/** Keep the routes a test just warmed: a subscription is tested before it is saved. */
		readonly keepRoutes?: boolean
	} = {},
): SaveOutcome {
	const connection = draftToConnection(draft)
	if (!connection) throw new Error('The connection is missing its address.')
	// No key typed means no key: one saved for an earlier connection must not carry over to this one.
	if (draft.key) saveDecisionKey(draft.key, opts)
	else clearDecisionKey(opts)
	writeConnection(connection, opts)
	// A new connection counts its calls from zero.
	if (!opts.keepRoutes) resetSharedSubscriptionRoutes()
	const configFile = setUserConfigValue(['decision'], connectionToBlock(connection), {
		...(opts.home ? { home: opts.home } : {}),
		...(opts.env ? { env: opts.env } : {}),
	})
	return { connection, configFile }
}

/** What a connection's questions reach: a server on this computer, or a service over the network. */
export function decisionPrivacyNote(conn: SavedConnection): string {
	if (conn.provider === 'subscription') return SUBSCRIPTION_PRIVACY_LINE
	if (conn.provider === 'local' && isThisComputer(conn.url)) {
		return 'The decision model runs on this computer: nothing leaves it.'
	}
	if (conn.provider === 'openai') {
		return 'The decision model sees short excerpts of a turn, sent to OpenAI with your API key.'
	}
	return 'The decision model sees short excerpts of a turn, sent to the address you connected.'
}

/** Whether an address names this computer: a loopback address or `localhost`. */
export function isThisComputer(address: string): boolean {
	return isLocalAddress(address)
}

/** `1.8 s`: a latency in words a person reads. */
export function secondsText(ms: number): string {
	return `${(Math.max(0, ms) / 1000).toFixed(1)} s`
}

export function connectedNotice(result: ConnectionTestResult, conn?: SavedConnection): string {
	if (conn?.provider === 'subscription' && result.ok) {
		return `Connected · answered in ${secondsText(result.ms)}`
	}
	if (result.ok && result.uncalibrated) {
		return 'Connected, but this server returns no probabilities, so decisions stay with the rules.'
	}
	return result.ok
		? `Connected · ${result.ms} ms${result.costUsd === undefined ? '' : ` · test cost ${formatCost(result.costUsd)}`}`
		: `Saved, but not connected: ${result.reason}`
}

/** A USD amount for a fraction-of-a-cent call: `$0.0000021`, or `no charge`. */
export function formatCost(usd: number): string {
	if (usd <= 0) return 'no charge'
	return `$${usd.toFixed(Math.min(10, Math.max(4, 1 - Math.floor(Math.log10(usd)))))}`
}
