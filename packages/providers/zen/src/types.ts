import type { ZenCatalogue } from './catalogue/catalogue.js'
import type { ZenProtocol } from './models.js'

export interface ZenConfig {
	/** The Zen API key, from opencode.ai/zen. Required; `public` is not a key. */
	apiKey?: string
	/** Stable conversation identity, shared by every turn and auxiliary request. */
	sessionId?: string
	/** Defaults to glm-5.3-flash. */
	model?: string
	/** Override the service base URL, primarily for a host-owned proxy. */
	baseURL?: string
	/** Whole request timeout in milliseconds. Defaults to 120000. */
	timeout?: number
	/**
	 * Longest silence, in milliseconds, a chat stream may have between two reads.
	 * Set, it replaces `timeout` for chat requests, so a long reply that is still
	 * arriving is not cut; listings keep `timeout`. Unset by default.
	 */
	streamIdleTimeout?: number
	/** Explicit wire format for a model absent from the catalogue. */
	protocol?: ZenProtocol
	/**
	 * A runtime catalogue, from `@namzu/zen/catalogue`, consulted before the
	 * bundled snapshot for every lookup: routing, model listing, context windows
	 * and effort levels. A catalogue cannot add a model the service does not route. A function is called
	 * at each lookup, so a host can swap in a fresher catalogue for providers it
	 * already built. Returning `undefined` means the bundled snapshot alone.
	 * Omitted, the provider uses the bundled snapshot and fetches nothing.
	 */
	catalogue?: ZenCatalogue | (() => ZenCatalogue | undefined)
}

/** Go subscriptions require a real API key. */
export interface ZenGoConfig extends ZenConfig {
	apiKey?: string
}

export interface ZenProviderConfig extends ZenConfig {
	type: 'zen'
}

export interface ZenGoProviderConfig extends ZenGoConfig {
	type: 'zen-go'
}
