import type { DecisionModel } from './contract.js'
import { AzureFoundryDecisionModel } from './drivers/azure-foundry.js'
import { HttpDecisionModel } from './drivers/http.js'
import { LocalDecisionModel, type LocalWire } from './drivers/local.js'
import {
	SubscriptionChatDecisionModel,
	type SubscriptionComplete,
} from './drivers/subscription-chat.js'
import { OpenAiDecisionModel } from './drivers/openai.js'

/**
 * Azure AI Foundry (hosted Microsoft-Decision-1). The host passes a `getToken`
 * that returns an Entra bearer; this keeps the package free of an Azure SDK,
 * matching how `@namzu/files` and `@namzu/sandbox` take Azure credentials.
 */
export interface AzureDecisionProviderConfig {
	provider: 'azure'
	endpoint: string
	deployment: string
	/** An Entra bearer token. Not needed when `getApiKey` is given. */
	getToken?: () => Promise<string>
	/** An API key, for a resource that allows key authentication. Wins over `getToken`. */
	getApiKey?: () => string | Promise<string>
	fetch?: typeof fetch
}

/** A local or self-hosted decision server reached over plain HTTP. */
export interface HttpDecisionProviderConfig {
	provider: 'http'
	url: string
	model?: string
	apiKey?: string
	headers?: Record<string, string>
	fetch?: typeof fetch
}

/**
 * A model running on this computer (Ollama, LM Studio, llama.cpp, vLLM). `wire` picks the decision
 * wire (`/v1/systemone`), the chat wire (`/v1/chat/completions`), or `auto` (the default): try the
 * decision wire and remember which one answered.
 */
export interface LocalDecisionProviderConfig {
	provider: 'local'
	url: string
	model: string
	wire?: LocalWire
	timeoutMs?: number
	apiKey?: string
	fetch?: typeof fetch
}

/**
 * A small general model reached through a subscription the person already pays for. The host
 * injects `complete`, which holds the sign-in; this package never sees a credential.
 */
export interface SubscriptionDecisionProviderConfig {
	provider: 'subscription'
	complete: SubscriptionComplete
	timeoutMs?: number
}

/** The OpenAI Decisions API, with an API key (not a ChatGPT plan sign-in). */
export interface OpenAiDecisionProviderConfig {
	provider: 'openai'
	apiKey: string | (() => string | Promise<string>)
	model?: string
	baseUrl?: string
	timeoutMs?: number
	fetch?: typeof fetch
	/** Called once when the other known model id answered, so a host may save it. */
	onModelChange?: (model: string) => void
}

export type DecisionProviderConfig =
	| AzureDecisionProviderConfig
	| HttpDecisionProviderConfig
	| LocalDecisionProviderConfig
	| SubscriptionDecisionProviderConfig
	| OpenAiDecisionProviderConfig

/** The provider keys a host may configure. Grows by one case per new driver. */
export type DecisionProvider = DecisionProviderConfig['provider']

/**
 * Build a {@link DecisionModel} from a provider config. One switch, one case
 * per driver — adding a service is a new driver file plus a case here, and the
 * agent-facing side never changes.
 */
export function createDecisionModel(config: DecisionProviderConfig): DecisionModel {
	switch (config.provider) {
		case 'azure':
			return new AzureFoundryDecisionModel({
				endpoint: config.endpoint,
				deployment: config.deployment,
				...(config.getToken ? { getToken: config.getToken } : {}),
				...(config.getApiKey ? { getApiKey: config.getApiKey } : {}),
				...(config.fetch ? { fetch: config.fetch } : {}),
			})
		case 'http':
			return new HttpDecisionModel({
				url: config.url,
				...(config.model ? { model: config.model } : {}),
				...(config.apiKey ? { apiKey: config.apiKey } : {}),
				...(config.headers ? { headers: config.headers } : {}),
				...(config.fetch ? { fetch: config.fetch } : {}),
			})
		case 'local':
			return new LocalDecisionModel({
				url: config.url,
				model: config.model,
				...(config.wire ? { wire: config.wire } : {}),
				...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
				...(config.apiKey ? { apiKey: config.apiKey } : {}),
				...(config.fetch ? { fetch: config.fetch } : {}),
			})
		case 'subscription':
			return new SubscriptionChatDecisionModel({
				complete: config.complete,
				...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
			})
		case 'openai':
			return new OpenAiDecisionModel({
				apiKey: config.apiKey,
				...(config.model ? { model: config.model } : {}),
				...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
				...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
				...(config.fetch ? { fetch: config.fetch } : {}),
				...(config.onModelChange ? { onModelChange: config.onModelChange } : {}),
			})
		default: {
			const unknown: never = config
			throw new Error(
				`Unknown decision provider: ${JSON.stringify((unknown as { provider?: unknown }).provider)}`,
			)
		}
	}
}
