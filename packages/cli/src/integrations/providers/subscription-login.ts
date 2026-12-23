/**
 * Obtaining a subscription credential from inside namzu.
 *
 * namzu could already USE and REFRESH a plan-backed credential; it could not
 * get one. The only way in was to install another product, sign in there, and
 * let discovery borrow what that product had stored — which works on exactly
 * one operating system and requires the other product. This is the missing
 * half: an authorization-code exchange, run by namzu, that ends with a
 * credential in namzu's own store (`credential-store.ts`).
 *
 * ## The flow
 *
 * Authorization code with PKCE (RFC 7636, S256). Two redirects:
 *
 * - `loopback`: the browser returns to a listener on this machine
 *   (`loopback-callback.ts`), and a paste of the address or code works beside it.
 *   Whether the authorization server accepts this address for this client is
 *   not proven, so every surface that uses it keeps the second way one key away.
 * - otherwise: the platform callback registered for the owner client's public
 *   identity, which shows a code the operator copies back. Used over SSH,
 *   without a terminal, with `--no-browser`, and by choice.
 *
 * ## What never happens here
 *
 * No token is logged, printed, or put in an error. Failures name the status,
 * the endpoint and the stage; they never carry the response body, because a
 * token endpoint's body is where the token is. Nothing is written to the
 * store until an exchange has fully succeeded, so an abandoned or rejected
 * login leaves no partial credential behind.
 */

import { createHash, randomBytes } from 'node:crypto'

import { writeStoredSubscriptionCredential } from '../credentials/index.js'
import { credentialWorkFolder, credentialsPath } from './credential-store.js'
import type { DetectedProvider } from './discover.js'
import {
	AUTHORIZE_URL,
	MANUAL_REDIRECT_URI,
	OAUTH_CLIENT_ID,
	OAUTH_SCOPES,
	OAUTH_TOKEN_URL,
} from './identity.js'
import type { AgentOAuthCredential } from './keychain.js'
import {
	type BrowserAttempt,
	type SignInSurface,
	browserAttempt,
	listenForCallback,
	sameState,
} from './loopback-callback.js'
import { clearPendingLogin, readPendingLogin, writePendingLogin } from './pending-login.js'
import { PROVIDER_REGISTRY } from './registry.js'
import { reportStoreFailure, requireSignInStorage } from './store-failure.js'

/** What a completed attempt produced. Never carries a secret in `reason`. */
export type LoginOutcome =
	| {
			readonly ok: true
			/** The stored credential, so the caller can open a session without re-reading. */
			readonly credential: AgentOAuthCredential
			/** Where it landed, so a surface can say so without guessing the path. */
			readonly storedAt: string
	  }
	| { readonly ok: false; readonly reason: string }

export interface SubscriptionLogin {
	/** The page to open. Safe to print — it carries a challenge, never a secret. */
	readonly url: string
	readonly redirectUri: string
	/** Finish from a pasted redirect URL, `code#state`, or a bare code. */
	completeWithPastedCode(input: string): Promise<LoginOutcome>
	/**
	 * Keep this attempt (verifier, state, redirect) in an owner-only file for ten
	 * minutes so a later `namzu auth login claude --code` can finish it. Returns the path.
	 */
	savePending?(): string
	/** Set when the browser returns to this machine by itself; absent for the code page. */
	readonly browser?: BrowserAttempt<LoginOutcome>
	/** Withdraw the attempt. Safe to call twice, and safe to call after success. */
	cancel(): void
}

export interface SubscriptionLoginOptions {
	/** Override `homedir()` — tests, and an operator with a relocated home. */
	readonly home?: string
	/** Override the token-exchange transport (tests inject a stub). */
	readonly fetch?: typeof fetch
	/** Authority of the surface that started this attempt. */
	readonly signal?: AbortSignal
	/** Return to a listener on this machine instead of the code page, when one can start. */
	readonly loopback?: boolean
	/** How long the listener waits; the default is ten minutes. */
	readonly timeoutMs?: number
	/** Who is waiting, so the page in the browser names where to return. */
	readonly returnTo?: SignInSurface
}

/**
 * Begin a login. Returns the page to open plus the paste-completion handle.
 *
 * Deliberately does NOT open a browser. Which of `open`, `xdg-open` or a
 * Windows protocol handler to spawn — and whether spawning anything is even
 * appropriate — is a property of the surface the operator is sitting in front
 * of, not of the protocol. A module that reached for a browser would be
 * unusable from the one place that most needs it: a machine that has none.
 *
 * Throws `SignInNotStartedError` when the sign-in it would obtain could not be kept.
 */
export async function beginSubscriptionLogin(
	options: SubscriptionLoginOptions = {},
): Promise<SubscriptionLogin> {
	options.signal?.throwIfAborted()
	requireSignInStorage('claude-sign-in', options.home)
	const cancelController = new AbortController()
	const attemptSignal = options.signal
		? AbortSignal.any([options.signal, cancelController.signal])
		: cancelController.signal
	const exchangeOptions: SubscriptionLoginOptions = {
		...options,
		signal: attemptSignal,
	}
	const verifier = base64Url(randomBytes(32))
	const challenge = base64Url(createHash('sha256').update(verifier).digest())
	// An independent value, not the verifier reused.
	//
	// Reusing the verifier as `state` is a thing implementations do, and it
	// undoes PKCE: `state` travels in the authorization URL, so the verifier
	// would sit in the address bar, the browser history and any referrer along
	// the way — and the secret PKCE exists to keep out of that URL is exactly
	// the verifier.
	// 32 bytes, like the verifier: the sign-in endpoint refuses a shorter state as an invalid request.
	const state = base64Url(randomBytes(32))

	const listener = options.loopback
		? await listenForCallback({
				ports: [0],
				path: '/callback',
				state,
				signal: attemptSignal,
				...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
				...(options.returnTo ? { returnTo: options.returnTo } : {}),
			})
		: null
	const redirectUri = listener ? `http://localhost:${listener.port}/callback` : MANUAL_REDIRECT_URI

	let settled = false
	const exchangeOnce = async (code: string, seenState: string): Promise<LoginOutcome> => {
		if (settled) return { ok: false, reason: 'This login was already completed.' }
		if (!sameState(seenState, state)) {
			return {
				ok: false,
				reason:
					'The sign-in did not come back with the value namzu sent, so it cannot be matched to this attempt. Nothing was stored. Start the login again.',
			}
		}
		settled = true
		return exchange(code, state, verifier, redirectUri, exchangeOptions)
	}

	const browser = listener
		? browserAttempt<LoginOutcome>({
				listener,
				state,
				signal: attemptSignal,
				parse: parsePastedInput,
				exchange: (code) => exchangeOnce(code, state),
				failed: (reason) => ({ ok: false, reason }),
			})
		: undefined
	const cancel = () => {
		cancelController.abort(new Error('The sign-in attempt was cancelled.'))
		listener?.close()
	}

	return {
		url: authorizeUrl(challenge, state, redirectUri),
		redirectUri,
		...(browser ? { browser } : {}),
		completeWithPastedCode: async (input) => {
			const parsed = parsePastedInput(input)
			if (!parsed.code) {
				return {
					ok: false,
					reason:
						'That does not contain an authorization code. Paste the whole address the browser finished on, or the code it showed you.',
				}
			}
			return exchangeOnce(parsed.code, parsed.state ?? state)
		},
		// A loopback address is dead once this process is gone, so only the code page is kept.
		...(listener
			? {}
			: {
					savePending: () =>
						writePendingLogin(
							{ verifier, state, redirectUri, createdAt: Date.now() },
							options.home,
						),
				}),
		cancel,
	}
}

/**
 * Finish a sign-in that an earlier run left waiting (see `savePending`).
 *
 * Refuses a missing, expired or state-mismatched one without touching the
 * network. Once an exchange has been attempted the pending file is removed,
 * whatever the result: the code is single-use, so a retry needs a new address.
 */
export async function completePendingSubscriptionLogin(
	input: string,
	options: SubscriptionLoginOptions = {},
): Promise<LoginOutcome> {
	const read = readPendingLogin(options.home)
	if (read.kind === 'missing') {
		return {
			ok: false,
			reason:
				'There is no sign-in waiting for a code. Run `namzu auth login claude` to get a new address.',
		}
	}
	if (read.kind === 'expired') {
		clearPendingLogin(options.home)
		return {
			ok: false,
			reason:
				'The waiting sign-in expired (they last 10 minutes). Run `namzu auth login claude` to get a new address.',
		}
	}
	const parsed = parsePastedInput(input)
	if (!parsed.code) {
		return {
			ok: false,
			reason:
				'That does not contain an authorization code. Give the code the browser showed, `code#state`, or the whole finished address.',
		}
	}
	const { pending } = read
	if (parsed.state !== undefined && !sameState(parsed.state, pending.state)) {
		return {
			ok: false,
			reason:
				'The code did not come back with the value namzu sent, so it cannot be matched to the waiting sign-in. Nothing was stored. Run `namzu auth login claude` to start again.',
		}
	}
	try {
		return await exchange(
			parsed.code,
			pending.state,
			pending.verifier,
			pending.redirectUri,
			options,
		)
	} finally {
		clearPendingLogin(options.home)
	}
}

/**
 * The detected-provider record a completed sign-in produces.
 *
 * Shaped exactly like a discovered one — the same shape `discoverProviders`
 * would return on the NEXT launch, having read the file this login just
 * wrote — so every downstream path treats it identically and nothing has to
 * learn that a session began with a login. It carries `origin: 'stored'`, so
 * the between-turn refresh writes back to the file rather than to a Keychain
 * this machine may not have.
 */
export function subscriptionDetectedProvider(
	credential: AgentOAuthCredential,
	storedAt: string,
): DetectedProvider {
	return {
		entry: PROVIDER_REGISTRY.anthropic,
		source: { kind: 'stored', path: storedAt },
		apiKey: credential.accessToken,
		oauth: {
			refreshToken: credential.refreshToken,
			expiresAt: credential.expiresAt,
			origin: 'stored',
		},
		alternatives: [],
	}
}

function authorizeUrl(challenge: string, state: string, redirectUri: string): string {
	const params = new URLSearchParams({
		code: 'true',
		client_id: OAUTH_CLIENT_ID,
		response_type: 'code',
		redirect_uri: redirectUri,
		scope: OAUTH_SCOPES,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state,
	})
	return `${AUTHORIZE_URL}?${params.toString()}`
}

/**
 * Bound a foreign promise even when its implementation ignores `signal`.
 *
 * Supplying an AbortSignal to fetch is only a cooperation request. A custom
 * transport or response body can keep its promise pending after abort, so the
 * caller also owns this independent settlement boundary.
 */
async function awaitWithSignal<T>(operation: PromiseLike<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted()
	let rejectAbort: (reason: unknown) => void = () => {}
	const aborted = new Promise<never>((_resolve, reject) => {
		rejectAbort = reject
	})
	const onAbort = () => rejectAbort(signal.reason)
	signal.addEventListener('abort', onAbort, { once: true })
	if (signal.aborted) onAbort()
	try {
		return await Promise.race([operation, aborted])
	} finally {
		signal.removeEventListener('abort', onAbort)
	}
}

/**
 * Exchange the code, and store the result only once it is whole.
 *
 * The store write is the LAST thing. A response missing an access token, a
 * non-2xx, a transport failure and a malformed body all return before it, so
 * there is no path on which a failed login leaves a file behind.
 */
async function exchange(
	code: string,
	state: string,
	verifier: string,
	redirectUri: string,
	options: SubscriptionLoginOptions,
): Promise<LoginOutcome> {
	const cancelled = (): LoginOutcome => ({
		ok: false,
		reason: 'The sign-in was cancelled before it could be stored. Nothing was stored.',
	})
	if (options.signal?.aborted) return cancelled()
	const fetchFn = options.fetch ?? globalThis.fetch
	const deadline = AbortSignal.timeout(30_000)
	const requestSignal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
	const timedOut = (): LoginOutcome => ({
		ok: false,
		reason: 'The sign-in service did not answer within 30 seconds. Nothing was stored.',
	})
	let res: Response
	try {
		res = await awaitWithSignal(
			fetchFn(OAUTH_TOKEN_URL, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json',
				},
				body: JSON.stringify({
					grant_type: 'authorization_code',
					client_id: OAUTH_CLIENT_ID,
					code,
					state,
					redirect_uri: redirectUri,
					code_verifier: verifier,
				}),
				signal: requestSignal,
			}),
			requestSignal,
		)
	} catch {
		if (options.signal?.aborted) return cancelled()
		if (deadline.aborted) return timedOut()
		return {
			ok: false,
			reason:
				'Namzu could not reach the Claude sign-in service. Nothing was stored. Check your connection and try again.',
		}
	}
	if (options.signal?.aborted) return cancelled()
	if (!res.ok) {
		// The status, never the body. A token endpoint answers failures with a
		// document that can contain the very thing this module must not leak.
		return {
			ok: false,
			reason:
				res.status === 408 || res.status === 429 || res.status >= 500
					? 'The Claude sign-in service is busy or having problems just now. Nothing was stored. Try again in a minute.'
					: `The sign-in service refused the exchange (HTTP ${res.status}). The code may have already been used, or expired. Nothing was stored.`,
		}
	}
	let data: {
		access_token?: unknown
		refresh_token?: unknown
		expires_in?: unknown
		scope?: unknown
	}
	try {
		data = (await awaitWithSignal(res.json(), requestSignal)) as typeof data
	} catch {
		if (options.signal?.aborted) return cancelled()
		if (deadline.aborted) return timedOut()
		return {
			ok: false,
			reason:
				'The sign-in service answered with something that is not a token. Nothing was stored.',
		}
	}
	if (options.signal?.aborted) return cancelled()
	if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
		return {
			ok: false,
			reason: 'The sign-in service answered without a token. Nothing was stored.',
		}
	}
	const credential: AgentOAuthCredential = {
		accessToken: data.access_token,
		...(typeof data.refresh_token === 'string' && data.refresh_token.length > 0
			? { refreshToken: data.refresh_token }
			: {}),
		...(typeof data.expires_in === 'number'
			? { expiresAt: Date.now() + data.expires_in * 1_000 }
			: {}),
		...(typeof data.scope === 'string'
			? { scopes: data.scope.split(' ').filter(Boolean) }
			: { scopes: OAUTH_SCOPES.split(' ') }),
	}
	let storedAt: string
	try {
		// The last foreign await was response-body parsing. Re-check ownership at
		// the durable boundary so a surface that withdrew the attempt cannot get
		// a credential file later. The synchronous write is the success terminal.
		if (options.signal?.aborted) return cancelled()
		storedAt = writeStoredSubscriptionCredential(credential, options.home)
	} catch (err) {
		// The store refused to prove the file private, so there is no file. Say
		// what happened; the credential is dropped with the process.
		return {
			ok: false,
			reason: reportStoreFailure(err, {
				sign: 'claude',
				folder: credentialWorkFolder(credentialsPath(options.home)),
			}),
		}
	}
	return { ok: true, credential, storedAt }
}

/**
 * Pull a code (and a state, when there is one) out of whatever got pasted.
 *
 * Four spellings reach this in practice: the full redirect address, its query
 * string alone, the `code#state` pair a consent screen offers for copying,
 * and a bare code. Anything else yields no code and is refused by the caller
 * — guessing at a fifth shape would send an arbitrary string to a token
 * endpoint as if it were an authorization code.
 */
export function parsePastedInput(input: string): {
	code?: string
	state?: string
} {
	const value = input.trim()
	if (value.length === 0) return {}

	if (/^https?:\/\//i.test(value)) {
		try {
			const url = new URL(value)
			// The sign-in address itself, not the one the browser finished on: it carries `code=true`.
			if (url.searchParams.has('code_challenge')) return {}
			return {
				code: url.searchParams.get('code') ?? undefined,
				state: url.searchParams.get('state') ?? undefined,
			}
		} catch {
			return {}
		}
	}
	if (value.includes('code=')) {
		const params = new URLSearchParams(value.replace(/^\?/, ''))
		return {
			code: params.get('code') ?? undefined,
			state: params.get('state') ?? undefined,
		}
	}
	if (value.includes('#')) {
		const [code, state] = value.split('#', 2)
		return { code: code || undefined, state: state || undefined }
	}
	// A bare code. Whitespace already ruled out by the trim + the checks above
	// only when it contained a separator, so reject an obviously-wrong paste
	// (a sentence, a wrapped line) rather than posting it.
	if (/\s/.test(value)) return {}
	return { code: value }
}

function base64Url(bytes: Buffer): string {
	return bytes.toString('base64url')
}
