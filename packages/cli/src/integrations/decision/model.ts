import {
	DecisionError,
	type DecisionModel,
	type DecisionProviderConfig,
	createDecisionModel,
	createDecisionTool,
} from '@namzu/decision'
import type { ToolDefinition } from '@namzu/sdk'
import type { DecisionConfig } from '../../config/schema.js'
import { readStoredApiKey } from '../credentials/index.js'
import { readBoundDecisionKey, saveOpenAiModel } from './connection.js'
import { OPENAI_DECISION_ADDRESS, OPENAI_KEY_ENV, OPENAI_PROVIDER_ID } from './openai.js'
import {
	SUBSCRIPTION_DEADLINE_MS,
	SUBSCRIPTION_DECIDE_DEADLINE_MS,
	type SessionSource,
	type SubscriptionRoute,
	sessionSubscriptionRoute,
} from './subscription.js'
import { type RunAz, createAzureTokenSource } from './token.js'

/** What `buildDecisionProviderConfig` reads besides the config and the environment; every part is a test seam. */
export interface DecisionBuildDeps {
	/**
	 * The key saved for the decision model, for the address (endpoint or url) the block names,
	 * read lazily and once. Defaults to the private credential store, which answers only for the
	 * address the key was saved with.
	 */
	readonly readStoredKey?: (address: string) => string | null
	readonly fetch?: typeof fetch
	readonly now?: () => number
	/** The key saved for the openai provider; defaults to the credential store. */
	readonly readOpenAiKey?: () => string | null
	/** Keeps the model id the OpenAI driver settled on; defaults to the saved connection. */
	readonly saveModel?: (model: string) => void
	readonly runAz?: RunAz
	readonly findAz?: (env: NodeJS.ProcessEnv) => string | undefined
	/** The route a subscription connection uses; default is the session's shared one on the stored plan sign-in. */
	readonly subscriptionRoute?: SubscriptionRoute
	/**
	 * The session that asks, as an id or a function read at each call. A subscription route counts
	 * its calls and keeps its pause per session; absent, the calls belong to one unnamed session.
	 */
	readonly sessionId?: SessionSource
	/** The deadline of one subscription call when it is not the quick-decision default. */
	readonly subscriptionTimeoutMs?: number
	/** The standalone bar already owns its audio connection. Size completed tasks by text. */
	readonly screenTask?: { readonly expectedAccount?: string; readonly textOnly?: boolean }
}

/** The route a subscription connection uses for the session; absent for any other connection. */
export function subscriptionRouteFor(
	cfg: DecisionConfig,
	deps: DecisionBuildDeps = {},
): SubscriptionRoute | undefined {
	if (cfg.provider !== 'subscription') return undefined
	return (
		deps.subscriptionRoute ??
		sessionSubscriptionRoute(cfg, deps.sessionId, {
			...(cfg.model ? { savedModel: cfg.model } : {}),
			...(cfg.maxCallsPerSession !== undefined ? { maxCalls: cfg.maxCallsPerSession } : {}),
		})
	)
}

/**
 * Reads the stored sign-in and lists the plan's models when a subscription connection is made or a
 * session starts, so the first decision does not spend its deadline on them. Nothing for any other
 * connection, and nothing when the kill switch is set.
 */
export async function warmSubscriptionRoute(
	cfg: DecisionConfig | undefined,
	env: NodeJS.ProcessEnv,
	deps: DecisionBuildDeps = {},
): Promise<boolean> {
	if (!cfg || decisionSwitchedOff(env)) return false
	const route = subscriptionRouteFor(cfg, deps)
	return route ? route.warm() : false
}

/**
 * Map the declarative `decision` config block plus the environment to the
 * package's provider config. A variable the config names wins; with none named,
 * the key saved when the model was connected is used; an azure model with no key
 * at all uses a bearer token (`AZURE_FOUNDRY_TOKEN`, else `az`, kept until five
 * minutes before it expires). Credentials are read at call time, never stored here.
 */
export function buildDecisionProviderConfig(
	cfg: DecisionConfig,
	env: NodeJS.ProcessEnv,
	deps: DecisionBuildDeps = {},
): DecisionProviderConfig {
	if (cfg.provider === 'subscription') {
		const route = subscriptionRouteFor(cfg, deps) as SubscriptionRoute
		const classify = deps.screenTask && route.completeScreenTask
		return {
			provider: 'subscription',
			complete: classify
				? (request) =>
						classify(request, deps.screenTask?.expectedAccount, deps.screenTask?.textOnly)
				: route.complete,
			timeoutMs: deps.subscriptionTimeoutMs ?? SUBSCRIPTION_DEADLINE_MS,
		}
	}
	const address =
		cfg.provider === 'azure'
			? cfg.endpoint
			: cfg.provider === 'openai'
				? OPENAI_DECISION_ADDRESS
				: cfg.url
	const readStored = deps.readStoredKey ?? readBoundDecisionKey
	const read = () => readStored(address)
	// One read of the private file per run: on Windows each read proves the file private.
	let stored: string | null | undefined
	const storedKey = (): string | null => {
		if (stored === undefined) {
			try {
				stored = read()
			} catch {
				stored = null
			}
		}
		return stored
	}
	const fetchPart = deps.fetch ? { fetch: deps.fetch } : {}
	if (cfg.provider === 'azure') {
		const named = cfg.apiKeyEnv
		const keyed = named !== undefined || (cfg.tokenEnv === undefined && storedKey() !== null)
		return {
			provider: 'azure',
			endpoint: cfg.endpoint,
			deployment: cfg.deployment,
			...fetchPart,
			// A key, read at each call, or a bearer token; never both (the loader refuses a config naming both).
			...(keyed
				? { getApiKey: () => (named ? (env[named] ?? '') : (storedKey() ?? '')) }
				: {
						getToken: createAzureTokenSource(cfg.tokenEnv, {
							env,
							...(deps.now ? { now: deps.now } : {}),
							...(deps.runAz ? { runAz: deps.runAz } : {}),
							...(deps.findAz ? { findAz: deps.findAz } : {}),
						}),
					}),
		}
	}
	if (cfg.provider === 'openai') {
		const named = cfg.apiKeyEnv
		const readOpenAi = deps.readOpenAiKey ?? (() => readStoredApiKey(OPENAI_PROVIDER_ID))
		return {
			provider: 'openai',
			...(cfg.model !== undefined ? { model: cfg.model } : {}),
			...(cfg.timeoutMs !== undefined ? { timeoutMs: cfg.timeoutMs } : {}),
			...fetchPart,
			onModelChange: (model) => {
				try {
					;(deps.saveModel ?? saveOpenAiModel)(model)
				} catch {
					// A model id that could not be saved is asked again next run; the answer is not lost.
				}
			},
			// Read at each call. A named variable is the only source; otherwise the variable the
			// openai provider reads, the key saved for it, then one saved for this connection.
			apiKey: () => {
				let key: string | null | undefined
				if (named) key = env[named]
				else {
					key = env[OPENAI_KEY_ENV]
					if (!key) {
						try {
							key = readOpenAi()
						} catch {
							key = null
						}
					}
					if (!key) key = storedKey()
				}
				if (!key) throw new DecisionError('No OpenAI API key is available for the decision model')
				return key
			},
		}
	}
	if (cfg.provider === 'local') {
		const named = cfg.apiKeyEnv
		const key = named ? env[named] : undefined
		return {
			provider: 'local',
			url: cfg.url,
			model: cfg.model,
			...(cfg.wire !== undefined ? { wire: cfg.wire } : {}),
			...(cfg.timeoutMs !== undefined ? { timeoutMs: cfg.timeoutMs } : {}),
			...(key ? { apiKey: key } : {}),
			...fetchPart,
		}
	}
	const named = cfg.apiKeyEnv
	if (named) {
		return {
			provider: 'http',
			url: cfg.url,
			...(cfg.model !== undefined ? { model: cfg.model } : {}),
			...fetchPart,
			apiKey: env[named],
		}
	}
	// A saved key is attached when a request is made, so a launch that never asks reads nothing.
	const baseFetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init))
	return {
		provider: 'http',
		url: cfg.url,
		...(cfg.model !== undefined ? { model: cfg.model } : {}),
		fetch: (input, init) => {
			const key = storedKey()
			if (!key) return baseFetch(input, init)
			const headers = new Headers(init?.headers)
			headers.set('Authorization', `Bearer ${key}`)
			return baseFetch(input, { ...init, headers })
		},
	}
}

/** `NAMZU_NO_DECISION=1` turns every use of the decision model off, whatever the config says. */
export const DECISION_KILL_SWITCH = 'NAMZU_NO_DECISION'

function decisionSwitchedOff(env: NodeJS.ProcessEnv): boolean {
	return env[DECISION_KILL_SWITCH] === '1'
}

/**
 * The optional `decide` tool, or `undefined` when no provider is configured.
 * Absent config means the tool is simply not mounted; a configured model that
 * fails at call time is handled inside the tool (fail-open).
 */
export function maybeCreateDecisionTool(
	cfg: DecisionConfig | undefined,
	env: NodeJS.ProcessEnv,
	deps: DecisionBuildDeps = {},
): ToolDefinition | undefined {
	if (!cfg || decisionSwitchedOff(env)) return undefined
	const built = buildDecisionProviderConfig(cfg, env, deps)
	// The agent is waiting on this call, so a subscription gets the longer deadline.
	return createDecisionTool(
		createDecisionModel(
			built.provider === 'subscription'
				? { ...built, timeoutMs: SUBSCRIPTION_DECIDE_DEADLINE_MS }
				: built,
		),
	)
}

/**
 * The decision model itself, or `undefined` when no provider is configured.
 * Auto model routing calls this directly (its `yesno` and `score` methods)
 * and handles failure itself; the fail-open `decide` tool is for the agent
 * mid-turn, not for the host choosing which model runs the turn.
 */
export function maybeCreateDecisionModel(
	cfg: DecisionConfig | undefined,
	env: NodeJS.ProcessEnv,
	deps: DecisionBuildDeps = {},
): DecisionModel | undefined {
	if (!cfg || decisionSwitchedOff(env)) return undefined
	return createDecisionModel(buildDecisionProviderConfig(cfg, env, deps))
}
