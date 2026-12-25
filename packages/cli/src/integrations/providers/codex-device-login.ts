/** Namzu-owned ChatGPT/Codex device authorization for machines without Codex installed. */

import { writeStoredCodexCredential } from '../credentials/index.js'
import { credentialWorkFolder, credentialsPath } from './credential-store.js'
import { type CodexOAuthCredential, codexCredentialFromTokens } from './harness-credentials.js'
import { SignInNotStartedError, reportStoreFailure, requireSignInStorage } from './store-failure.js'

export const CODEX_OAUTH_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
export const CODEX_AUTH_ORIGIN = 'https://auth.openai.com'

export type CodexDeviceLoginOutcome =
	| {
			readonly ok: true
			readonly credential: CodexOAuthCredential
			readonly storedAt: string
	  }
	| { readonly ok: false; readonly reason: string }

export interface CodexDeviceLogin {
	readonly url: string
	readonly userCode: string
	waitForCompletion(): Promise<CodexDeviceLoginOutcome>
	cancel(): void
}

export interface CodexDeviceLoginOptions {
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
	readonly authOrigin?: string
	readonly pollTimeoutMs?: number
	/** A short note while the wait is having trouble, `null` when it is well again. */
	readonly onTrouble?: (note: string | null) => void
}

interface UserCodeResponse {
	readonly deviceAuthId: string
	readonly userCode: string
	readonly intervalMs: number
}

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

async function parseJson(
	response: Response,
	signal: AbortSignal,
): Promise<Record<string, unknown>> {
	const value = asRecord(await withSignal(response.json(), signal))
	if (!value) throw new Error('The sign-in service returned an invalid response.')
	return value
}

/** The first request of a sign-in may take this long, its body included. */
const START_LIMIT_MS = 30_000

/** Why ChatGPT gave no code, from the status alone: a body is never shown. */
function refusedStart(status: number): string {
	return status === 408 || status === 429 || status >= 500
		? 'ChatGPT is busy or having problems just now. Try again in a minute.'
		: 'ChatGPT refused to start the sign-in. Device code sign-in may need to be switched on in your ChatGPT security settings; signing in with `codex login` also works.'
}

async function requestUserCode(
	fetchFn: typeof fetch,
	origin: string,
	signal: AbortSignal,
): Promise<UserCodeResponse> {
	const limit = AbortSignal.timeout(START_LIMIT_MS)
	const bounded = AbortSignal.any([signal, limit])
	let response: Response
	let body: Record<string, unknown>
	try {
		response = await withSignal(
			fetchFn(`${origin}/api/accounts/deviceauth/usercode`, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json',
				},
				body: JSON.stringify({ client_id: CODEX_OAUTH_CLIENT_ID }),
				signal: bounded,
			}),
			bounded,
		)
		if (!response.ok) throw new SignInNotStartedError(refusedStart(response.status))
		body = await parseJson(response, bounded)
	} catch (error) {
		signal.throwIfAborted()
		if (error instanceof SignInNotStartedError) throw error
		throw new SignInNotStartedError(
			limit.aborted
				? 'ChatGPT did not answer in time. Check your connection and try again.'
				: 'Namzu could not reach ChatGPT. Check your connection and try again.',
		)
	}
	const deviceAuthId = body.device_auth_id
	const userCode = body.user_code ?? body.usercode
	const seconds = Number(body.interval)
	if (
		typeof deviceAuthId !== 'string' ||
		deviceAuthId.length === 0 ||
		typeof userCode !== 'string' ||
		userCode.length === 0 ||
		!Number.isFinite(seconds) ||
		seconds < 0
	) {
		throw new Error('The Codex device sign-in service returned an incomplete response.')
	}
	return { deviceAuthId, userCode, intervalMs: Math.max(10, seconds * 1_000) }
}

async function delay(ms: number, signal: AbortSignal): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		await withSignal(
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, ms)
			}),
			signal,
		)
	} finally {
		if (timer !== undefined) clearTimeout(timer)
	}
}

/** One check of whether the code was approved may take this long. */
const POLL_LIMIT_MS = 20_000
/** Added to the pause after `slow_down` or 429, and after each failed check. */
const PAUSE_STEP_MS = 5_000
const MAX_BACKOFF_MS = 30_000

type Poll =
	| { readonly kind: 'approved'; readonly body: Record<string, unknown> }
	| { readonly kind: 'pending'; readonly slower?: boolean }
	| { readonly kind: 'trouble'; readonly note: string; readonly slower?: boolean }
	| { readonly kind: 'refused'; readonly status: number }

/** The service's short error code. Read to decide, never shown. */
async function errorCode(response: Response, signal: AbortSignal): Promise<unknown> {
	try {
		const error = (await parseJson(response, signal)).error
		return asRecord(error)?.code ?? error
	} catch {
		return undefined
	}
}

/** Ask once. Asking again is harmless, so anything passing keeps the wait alive. */
async function poll(
	code: UserCodeResponse,
	fetchFn: typeof fetch,
	origin: string,
	signal: AbortSignal,
): Promise<Poll> {
	const bounded = AbortSignal.any([signal, AbortSignal.timeout(POLL_LIMIT_MS)])
	try {
		const response = await withSignal(
			fetchFn(`${origin}/api/accounts/deviceauth/token`, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json',
				},
				body: JSON.stringify({
					device_auth_id: code.deviceAuthId,
					user_code: code.userCode,
				}),
				signal: bounded,
			}),
			bounded,
		)
		if (response.ok) return { kind: 'approved', body: await parseJson(response, bounded) }
		const status = response.status
		const named = await errorCode(response, bounded)
		if (status === 429) {
			return { kind: 'trouble', note: 'ChatGPT asked Namzu to slow down.', slower: true }
		}
		if (named === 'slow_down') return { kind: 'pending', slower: true }
		if (status === 403 || status === 404 || named === 'deviceauth_authorization_pending') {
			return { kind: 'pending' }
		}
		if (status === 408 || status >= 500) {
			return { kind: 'trouble', note: 'ChatGPT is having problems just now.' }
		}
		return { kind: 'refused', status }
	} catch {
		signal.throwIfAborted()
		return { kind: 'trouble', note: 'ChatGPT could not be reached just now.' }
	}
}

/**
 * Exchange an authorization code for a sign-in and store it. Sent once: the code
 * is single use, so a failed exchange is never repeated.
 */
export async function redeemCodexCode(grant: {
	readonly code: string
	readonly verifier: string
	readonly redirectUri: string
	readonly origin: string
	readonly signal: AbortSignal
	readonly fetch?: typeof fetch
	readonly home?: string
}): Promise<CodexDeviceLoginOutcome> {
	const { signal } = grant
	const limit = AbortSignal.timeout(START_LIMIT_MS)
	const bounded = AbortSignal.any([signal, limit])
	try {
		const form = new URLSearchParams({
			grant_type: 'authorization_code',
			code: grant.code,
			redirect_uri: grant.redirectUri,
			client_id: CODEX_OAUTH_CLIENT_ID,
			code_verifier: grant.verifier,
		})
		const exchanged = await withSignal(
			(grant.fetch ?? globalThis.fetch)(`${grant.origin}/oauth/token`, {
				method: 'POST',
				headers: {
					'content-type': 'application/x-www-form-urlencoded',
					accept: 'application/json',
				},
				body: form.toString(),
				signal: bounded,
			}),
			bounded,
		)
		if (!exchanged.ok) {
			return {
				ok: false,
				reason: `The Codex token exchange was refused (HTTP ${exchanged.status}). Nothing was stored.`,
			}
		}
		const tokens = await parseJson(exchanged, bounded)
		const accessToken = tokens.access_token
		const refreshToken = tokens.refresh_token
		const credential =
			typeof accessToken === 'string'
				? codexCredentialFromTokens({
						accessToken,
						...(typeof refreshToken === 'string' ? { refreshToken } : {}),
					})
				: null
		if (!credential) {
			return {
				ok: false,
				reason: 'The Codex token exchange did not identify an account. Nothing was stored.',
			}
		}
		signal.throwIfAborted()
		try {
			const storedAt = writeStoredCodexCredential(credential, grant.home)
			return { ok: true, credential, storedAt }
		} catch (error) {
			return {
				ok: false,
				reason: reportStoreFailure(error, {
					sign: 'chatgpt',
					folder: credentialWorkFolder(credentialsPath(grant.home)),
					lead: 'Signed in to Codex',
				}),
			}
		}
	} catch (error) {
		return failedSignIn(error, signal, limit)
	}
}

function failedSignIn(
	error: unknown,
	signal: AbortSignal,
	limit?: AbortSignal,
): CodexDeviceLoginOutcome {
	if (signal.aborted) {
		return { ok: false, reason: 'The Codex sign-in was cancelled. Nothing was stored.' }
	}
	if (limit?.aborted) {
		return {
			ok: false,
			reason: 'ChatGPT did not answer in time. Nothing was stored. Check your connection.',
		}
	}
	return {
		ok: false,
		reason:
			error instanceof TypeError
				? 'Namzu lost the connection to ChatGPT while signing in. Nothing was stored. Check your connection and try again.'
				: 'ChatGPT sent an answer Namzu could not use. Nothing was stored.',
	}
}

async function complete(
	code: UserCodeResponse,
	options: CodexDeviceLoginOptions,
	signal: AbortSignal,
): Promise<CodexDeviceLoginOutcome> {
	const fetchFn = options.fetch ?? globalThis.fetch
	const origin = (options.authOrigin ?? CODEX_AUTH_ORIGIN).replace(/\/$/, '')
	const deadlineAt = Date.now() + (options.pollTimeoutMs ?? 15 * 60_000)
	let authorization: Record<string, unknown> | null = null
	let slowed = 0
	let backoff = 0
	let troubled = false
	while (Date.now() < deadlineAt) {
		signal.throwIfAborted()
		const answer = await poll(code, fetchFn, origin, signal)
		if (answer.kind === 'approved') {
			authorization = answer.body
			break
		}
		if (answer.kind === 'refused') {
			return {
				ok: false,
				reason: `The Codex device sign-in was refused (HTTP ${answer.status}). Nothing was stored.`,
			}
		}
		if (answer.slower) slowed += PAUSE_STEP_MS
		if (answer.kind === 'trouble') {
			if (!answer.slower) backoff = Math.min(backoff + PAUSE_STEP_MS, MAX_BACKOFF_MS)
			troubled = true
			options.onTrouble?.(`${answer.note} Still waiting; the code stays valid.`)
		} else {
			backoff = 0
			if (troubled) options.onTrouble?.(null)
			troubled = false
		}
		const left = deadlineAt - Date.now()
		if (left <= 0) break
		await delay(Math.min(code.intervalMs + slowed + backoff, left), signal)
	}
	if (!authorization) {
		return {
			ok: false,
			reason: 'The Codex device code expired. Nothing was stored.',
		}
	}
	const authorizationCode = authorization.authorization_code
	const verifier = authorization.code_verifier
	if (
		typeof authorizationCode !== 'string' ||
		authorizationCode.length === 0 ||
		typeof verifier !== 'string' ||
		verifier.length === 0
	) {
		return {
			ok: false,
			reason: 'The Codex device sign-in returned no exchange code. Nothing was stored.',
		}
	}
	return redeemCodexCode({
		code: authorizationCode,
		verifier,
		redirectUri: `${origin}/deviceauth/callback`,
		origin,
		signal,
		fetch: fetchFn,
		...(options.home === undefined ? {} : { home: options.home }),
	})
}

export async function beginCodexDeviceLogin(
	options: CodexDeviceLoginOptions = {},
): Promise<CodexDeviceLogin> {
	options.signal?.throwIfAborted()
	requireSignInStorage('chatgpt-sign-in', options.home)
	const owner = new AbortController()
	const signal = options.signal ? AbortSignal.any([options.signal, owner.signal]) : owner.signal
	const origin = (options.authOrigin ?? CODEX_AUTH_ORIGIN).replace(/\/$/, '')
	const userCode = await requestUserCode(options.fetch ?? globalThis.fetch, origin, signal)
	let completion: Promise<CodexDeviceLoginOutcome> | undefined
	return {
		url: `${origin}/codex/device`,
		userCode: userCode.userCode,
		waitForCompletion: () => {
			completion ??= complete(userCode, options, signal).catch((error) =>
				failedSignIn(error, signal),
			)
			return completion
		},
		cancel: () => owner.abort(new Error('The Codex sign-in attempt was cancelled.')),
	}
}
