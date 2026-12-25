/** Refresh for a Codex credential owned by Namzu's credential store. */

import {
	checkSignInWritable,
	readStoredCodexCredential,
	replaceStoredCodexCredential,
} from '../credentials/index.js'
import { CODEX_AUTH_ORIGIN, CODEX_OAUTH_CLIENT_ID } from './codex-device-login.js'
import { type StoredCodexCredential, sameCodexCredential } from './credential-store.js'
import { type CodexOAuthCredential, codexCredentialFromTokens } from './harness-credentials.js'
import {
	CredentialPublicationError,
	CredentialRefreshRejectedError,
	CredentialWithdrawnError,
	RENEWAL_MARGIN_MS,
} from './oauth.js'
import {
	CHATGPT_NOT_RENEWED,
	SignInRenewalError,
	noteDeadGrant,
	renewSignIn,
	renewalLockPath,
	spendAndSave,
	storeProblem,
	wasRefused,
} from './sign-in-renewal.js'

export interface StoredCodexRefreshOptions {
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly authOrigin?: string
	readonly now?: number
}

/** One renewal request, including its response body, may take this long. */
const REQUEST_LIMIT_MS = 30_000

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

async function withSignal<T>(operation: PromiseLike<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted()
	let rejectAbort: (reason: unknown) => void = () => {}
	const aborted = new Promise<never>((_resolve, reject) => {
		rejectAbort = reject
	})
	const onAbort = () => rejectAbort(signal.reason)
	signal.addEventListener('abort', onAbort, { once: true })
	try {
		return await Promise.race([operation, aborted])
	} finally {
		signal.removeEventListener('abort', onAbort)
	}
}

/** True when `credential` should be refreshed before use: it lapses soon, or the service refused it. */
export function codexCredentialIsDue(
	credential: Pick<CodexOAuthCredential, 'accessToken' | 'expiresAt'>,
	now: number = Date.now(),
): boolean {
	return (
		(credential.expiresAt !== undefined && credential.expiresAt - now <= RENEWAL_MARGIN_MS) ||
		wasRefused(credential.accessToken)
	)
}

/** Whether a renewal that cannot be made now may be skipped: the token it was for still works. */
export function codexCredentialStillWorks(
	credential: Pick<CodexOAuthCredential, 'accessToken' | 'expiresAt'>,
	now: number = Date.now(),
): boolean {
	return (
		(credential.expiresAt === undefined || credential.expiresAt > now) &&
		!wasRefused(credential.accessToken)
	)
}

/** Refusals that say this refresh token is spent or withdrawn, whatever a retry does. */
const DEAD_GRANT_CODES: ReadonlySet<unknown> = new Set([
	'invalid_grant',
	'refresh_token_reused',
	'refresh_token_invalidated',
])

/**
 * Spend `current`'s refresh grant at the authorization server and return the
 * successor, which must belong to the same ChatGPT account. Writes nothing:
 * the caller decides where the successor is published. Shared by the stored
 * credential and by a private per-account Codex home. It takes no caller
 * signal: once it is sent, only its own limit ends it (`sign-in-renewal.ts`).
 */
export async function requestCodexRefresh(
	current: CodexOAuthCredential,
	options: Pick<StoredCodexRefreshOptions, 'fetch' | 'authOrigin'> = {},
): Promise<CodexOAuthCredential> {
	if (!current.refreshToken) {
		throw new CredentialWithdrawnError(
			'The Codex subscription expired without a refresh grant. Sign in again.',
		)
	}
	const limit = AbortSignal.timeout(REQUEST_LIMIT_MS)
	let response: Response
	try {
		response = await withSignal(
			(options.fetch ?? globalThis.fetch)(
				`${(options.authOrigin ?? CODEX_AUTH_ORIGIN).replace(/\/$/, '')}/oauth/token`,
				{
					method: 'POST',
					headers: {
						'content-type': 'application/json',
						accept: 'application/json',
					},
					body: JSON.stringify({
						client_id: CODEX_OAUTH_CLIENT_ID,
						grant_type: 'refresh_token',
						refresh_token: current.refreshToken,
					}),
					signal: limit,
				},
			),
			limit,
		)
	} catch (error) {
		throw new SignInRenewalError(CHATGPT_NOT_RENEWED, { cause: error, unanswered: true })
	}
	if (!response.ok) {
		if (response.status === 400 || response.status === 401) {
			// The refusal has arrived; details cut off on the way change nothing about it.
			const failure = await refreshResponseBody(response, limit).catch(() => null)
			if (DEAD_GRANT_CODES.has(asRecord(failure?.error)?.code ?? failure?.error)) {
				throw new CredentialRefreshRejectedError('ChatGPT')
			}
		}
		if (response.status === 408 || response.status === 429 || response.status >= 500) {
			throw new SignInRenewalError(CHATGPT_NOT_RENEWED, { unanswered: true })
		}
		throw new CredentialWithdrawnError(
			`The Codex subscription could not be refreshed (HTTP ${response.status}). Sign in again.`,
		)
	}
	const body = await refreshResponseBody(response, limit)
	if (!body) {
		throw new CredentialWithdrawnError(
			'The Codex refresh service returned an invalid credential. Sign in again.',
		)
	}
	const accessToken = body.access_token
	const refreshToken = body.refresh_token
	// The credential below is stamped with the account asked for, so a token that names another
	// account is only visible in its claims.
	const claimed =
		typeof accessToken === 'string' ? codexCredentialFromTokens({ accessToken }) : null
	if (claimed && claimed.accountId !== current.accountId) {
		throw new CredentialWithdrawnError(
			'The refreshed sign-in belongs to a different account. Add this account again.',
		)
	}
	const refreshed =
		typeof accessToken === 'string'
			? codexCredentialFromTokens({
					accessToken,
					refreshToken: typeof refreshToken === 'string' ? refreshToken : current.refreshToken,
					accountId: current.accountId,
				})
			: null
	if (!refreshed || refreshed.accountId !== current.accountId) {
		throw new CredentialWithdrawnError(
			'The refreshed Codex credential did not belong to the signed-in account. Sign in again.',
		)
	}
	return refreshed
}

async function refreshResponseBody(
	response: Response,
	limit: AbortSignal,
): Promise<Record<string, unknown> | null> {
	try {
		return asRecord(await withSignal(response.json(), limit))
	} catch (error) {
		// Text that is not JSON arrived whole. Anything else cut the answer off,
		// so nothing has been said about the sign-in.
		if (error instanceof SyntaxError) return null
		throw new SignInRenewalError(CHATGPT_NOT_RENEWED, {
			cause: error,
			unanswered: true,
		})
	}
}

export async function ensureFreshStoredCodexCredential(
	signal?: AbortSignal,
	options: StoredCodexRefreshOptions = {},
): Promise<StoredCodexCredential> {
	signal?.throwIfAborted()
	const { home, now } = options
	const read = (): StoredCodexCredential => {
		const stored = readStoredCodexCredential(home)
		if (stored) return stored
		throw new CredentialWithdrawnError(
			'The Codex subscription Namzu stored was removed. Sign in again or choose another provider.',
		)
	}
	const found = read()
	if (!codexCredentialIsDue(found, now)) return found
	const lockPath = renewalLockPath('chatgpt', { home })

	const renew = async (): Promise<StoredCodexCredential> => {
		// Read with the lock held: another process may have renewed it a moment ago.
		let current = read()
		for (let attempt = 0; ; attempt++) {
			if (!codexCredentialIsDue(current, now)) return current
			if (current.refreshToken) {
				const held = current
				const problem = await storeProblem(() =>
					checkSignInWritable('chatgpt-sign-in', { home, held }),
				)
				if (problem) {
					if (codexCredentialStillWorks(current, now)) return current
					throw problem
				}
			}
			// The last moment a cancel can still stop the renewal.
			signal?.throwIfAborted()
			const spent = current
			try {
				return await spendAndSave(
					{ lockPath, refreshToken: spent.refreshToken ?? '' },
					() => requestCodexRefresh(spent, options),
					(refreshed) => publishRefreshed(spent, refreshed, home),
				)
			} catch (error) {
				if (error instanceof SignInRenewalError && codexCredentialStillWorks(current, now)) {
					return current
				}
				if (!(error instanceof CredentialRefreshRejectedError)) throw error
				const latest = readStoredCodexCredential(home)
				if (latest && sameCodexCredential(latest, current)) {
					noteDeadGrant('chatgpt', spent.refreshToken ?? '', home)
				}
				if (!latest || sameCodexCredential(latest, current)) throw error
				if (!codexCredentialIsDue(latest, now)) return latest
				if (attempt === 1 || !latest.refreshToken || latest.refreshToken === current.refreshToken) {
					throw error
				}
				current = latest
			}
		}
	}
	return renewSignIn({
		lockPath,
		signal,
		stillUsable: () => {
			const current = readStoredCodexCredential(home)
			return current && codexCredentialStillWorks(current, now) ? current : undefined
		},
		run: renew,
	})
}

function publishRefreshed(
	expected: StoredCodexCredential,
	refreshed: CodexOAuthCredential,
	home: string | undefined,
): StoredCodexCredential {
	let result: ReturnType<typeof replaceStoredCodexCredential>
	try {
		result = replaceStoredCodexCredential(expected, refreshed, home)
	} catch (error) {
		throw new CredentialPublicationError({ cause: error })
	}
	if (!result.replaced) {
		if (!result.current) {
			throw new CredentialWithdrawnError(
				'You are signed out of ChatGPT. Run /login to sign in again.',
			)
		}
		return result.current
	}
	return refreshed
}
