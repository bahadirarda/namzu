/** What went wrong, at the coarsest granularity a caller can act on. */
export type ProviderErrorKind =
	| 'throttle'
	| 'network'
	| 'auth'
	| 'context_overflow'
	| 'bad_request'
	| 'server'
	/** HTTP 402: the account has no credit left. Resending cannot help until it is topped up. */
	| 'credits'
	/** HTTP 403 whose body says the input was flagged by moderation, as opposed to a refused key (`auth`). */
	| 'moderation'
	/** HTTP 404 whose body says no host can serve the request (for example "No endpoints found"). */
	| 'no_endpoints'

/**
 * Serializable provider-failure metadata carried by failed turns and events.
 *
 * No response body, URL, or `cause` belongs here. `detail` is the one thing
 * the provider itself said, and it arrives scrubbed. `providerCode` preserves
 * a bounded machine identifier independently of wording — see below.
 */
export interface ProviderErrorInfo {
	readonly kind: ProviderErrorKind
	readonly providerId: string
	/** Provider-defined machine code, preserved only when it is a bounded safe token. */
	readonly providerCode?: string
	readonly status?: number
	readonly retryAfterMs?: number
	/**
	 * What the provider said was wrong, truncated and scrubbed of anything
	 * credential-shaped.
	 *
	 * Carried here and not only on the error's `message` for the same reason
	 * `kind` is: a host rendering a failure should not have to parse a
	 * sentence to show one. It is the field that names the offending
	 * parameter, which is usually the whole diagnosis.
	 */
	readonly detail?: string
	/**
	 * What the failed attempt had already done when it was cut off, so a host
	 * knows what sending the request again would repeat. `hosted_tool`: a tool
	 * the service runs itself (a web search) had started, and its effect cannot
	 * be checked from here; do not send again without the person's decision.
	 * `shown_text`: part of the reply had been shown; sending again writes it
	 * anew. Absent: nothing of the attempt is known to outlast it.
	 */
	readonly replayRisk?: 'hosted_tool' | 'shown_text'
	/**
	 * Part of the reply had arrived when the attempt was cut, so the service was reached. Said apart
	 * from `replayRisk`, which names only the gravest thing a second request would repeat.
	 */
	readonly textShown?: true
}

export interface ProviderRequestErrorInit extends ProviderErrorInfo {
	/**
	 * Optional extra clause for the message.
	 *
	 * This used to be required to be text the codebase authored, never a
	 * fragment of a vendor error — and the constructor did not read the field
	 * at all, so nothing carried either kind of text. Providers may now pass
	 * their own complaint through `vendorDetail`, which truncates it and
	 * replaces anything credential-shaped. Text this codebase authored is
	 * still welcome; what is not welcome is a raw body passed straight in.
	 */
	readonly detail?: string
	/**
	 * The provider's own `x-should-retry` verdict, when it sent one. Only `false`
	 * is acted on: a provider that says the same request must not be sent again
	 * is believed over the status code, so the retry loop leaves it alone.
	 */
	readonly shouldRetry?: boolean
	/**
	 * Which part of the network path the request tripped on (a proxy that wants a
	 * sign-in, a certificate nobody trusts), when the vendor error's causes say.
	 * Data and not a `cause`: the raw error is never attached, but the diagnosis
	 * has to survive the wrapping or no one downstream can act on it.
	 */
	readonly transport?: import('./errors.js').TransportCause
	/**
	 * The request failed before it left this computer (the name did not resolve,
	 * no connection could be opened), so nothing was generated or billed. Data
	 * and not a `cause`, for the same reason as `transport`. A driver that builds
	 * its error by hand sets it only when it knows nothing was sent.
	 */
	readonly neverSent?: boolean
}
