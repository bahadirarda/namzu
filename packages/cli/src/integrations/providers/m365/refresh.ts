/**
 * Keeping the stored Microsoft sign-in fresh.
 *
 * One refresh at a time per home inside a process (callers share the promise), and a
 * compare-and-swap across processes: a refresh token is single use, so when another process
 * already renewed, this one takes what it stored instead of spending the old token a second time.
 * A sign-in that cannot be renewed is kept (the row can then say "Sign in again" with the account
 * still shown); a network failure never counts as a withdrawn sign-in.
 */

import { readStoredM365Credential, replaceStoredM365Credential } from '../../credentials/index.js'
import type { StoredM365Credential } from './credential.js'
import { M365_EXPIRED_TEXT } from './errors.js'
import { type M365Endpoints, m365Endpoints } from './identity.js'
import { M365SignInError, refreshStoredCredential } from './oauth.js'

/** A token is renewed when it has this long or less to live. */
export const M365_REFRESH_WINDOW_MS = 5 * 60_000

export interface EnsureFreshOptions {
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
	readonly now?: () => number
	readonly endpoints?: M365Endpoints
}

export function m365CredentialIsDue(credential: StoredM365Credential, now: number): boolean {
	return credential.expiresAt - now <= M365_REFRESH_WINDOW_MS
}

const inFlight = new Map<string, Promise<StoredM365Credential>>()

/**
 * The stored sign-in, renewed first when it is due. Throws `M365SignInError`:
 * `expired` when there is nothing stored or Microsoft will not renew it, `transient` when the
 * service could not be reached.
 */
export function ensureFreshM365Credential(
	options: EnsureFreshOptions = {},
): Promise<StoredM365Credential> {
	const now = (options.now ?? Date.now)()
	const current = readStoredM365Credential(options.home)
	if (!current) {
		return Promise.reject(
			new M365SignInError(
				'expired',
				'You are not signed in to Microsoft 365 Copilot. Sign in first.',
			),
		)
	}
	if (!m365CredentialIsDue(current, now)) return Promise.resolve(current)
	const key = options.home ?? ''
	const running = inFlight.get(key)
	if (running) return running
	const request = renew(current, options, now).finally(() => inFlight.delete(key))
	inFlight.set(key, request)
	return request
}

async function renew(
	current: StoredM365Credential,
	options: EnsureFreshOptions,
	now: number,
): Promise<StoredM365Credential> {
	const refreshed = await refreshStoredCredential(
		current,
		options.endpoints ?? m365Endpoints(),
		now,
		{
			...(options.fetch ? { fetch: options.fetch } : {}),
			...(options.signal ? { signal: options.signal } : {}),
		},
	)
	const written = replaceStoredM365Credential(current, refreshed, options.home)
	if (written.replaced) return written.current
	// Someone else renewed first, or signed out, or signed in as another account.
	if (written.current) return written.current
	throw new M365SignInError('expired', M365_EXPIRED_TEXT)
}
