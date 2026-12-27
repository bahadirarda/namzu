/** Gemini API credentials or a host-owned Gemini CLI OAuth token refresher. */
export interface GoogleConfig {
	apiKey?: string
	/**
	 * Where the API key is sent instead of Google's Gemini API, for a key that belongs to another
	 * address. An address with no path is read as that host's `/v1beta`; a path is used as given.
	 * The Gemini CLI sign-in (`getAccessToken`) is Google's own and never goes there.
	 */
	baseURL?: string
	getAccessToken?: (signal?: AbortSignal) => Promise<string>
	projectId?: string
	model?: string
	/** Streaming timeout in ms for setup or a pending body read. Default: 120000. */
	timeoutMs?: number
	fetch?: typeof globalThis.fetch
}
export interface GoogleProviderConfig extends GoogleConfig {
	type: 'google'
}
