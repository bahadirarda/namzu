/**
 * The token endpoint: the code exchange that ends a sign-in, and the refresh that keeps it.
 *
 * Nothing here logs, prints or throws a token. A failure names a stage and carries one of the
 * sentences from `errors.ts`; the body of a token response is read only for its `error` and
 * `error_codes`, and never repeated, because a success body is where the token is.
 */

import type { StoredM365Credential } from './credential.js'
import {
	M365_EXPIRED_TEXT,
	M365_NOT_A_TOKEN_TEXT,
	M365_NO_LICENCE_TEXT,
	M365_NO_REFRESH_TEXT,
	M365_PERSONAL_ACCOUNT_TEXT,
	plainRefusal,
} from './errors.js'
import {
	type M365Endpoints,
	M365_CLIENT_ID,
	M365_CONSUMER_TENANT,
	M365_REQUEST_SCOPES,
} from './identity.js'

const REQUEST_DEADLINE_MS = 30_000
const SYDNEY_AUDIENCE = 'https://substrate.office.com/sydney'

/** A token response that could not be turned into a credential, with a sentence safe to show. */
export class M365SignInError extends Error {
	override readonly name = 'M365SignInError'
	/**
	 * `refused`: Microsoft turned the request down (a person problem, never retried).
	 * `expired`: the stored sign-in cannot be renewed; the person signs in again.
	 * `transient`: the service could not be reached or answered 5xx; try again later.
	 */
	readonly kind: 'refused' | 'expired' | 'transient'
	constructor(kind: 'refused' | 'expired' | 'transient', message: string) {
		super(message)
		this.kind = kind
	}
}

interface TokenFailure {
	readonly status: number
	readonly error?: string
	readonly description?: string
	readonly codes?: unknown
}

type TokenAnswer =
	| { readonly ok: true; readonly data: Record<string, unknown> }
	| { readonly ok: false; readonly failure: TokenFailure }

export interface TokenRequestOptions {
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
}

async function postForm(
	url: string,
	form: Record<string, string>,
	options: TokenRequestOptions,
): Promise<TokenAnswer> {
	const fetchFn = options.fetch ?? globalThis.fetch
	const deadline = AbortSignal.timeout(REQUEST_DEADLINE_MS)
	const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
	signal.throwIfAborted()
	let aborted: (reason: unknown) => void = () => {}
	const abortion = new Promise<never>((_resolve, reject) => {
		aborted = reject
	})
	const onAbort = () => aborted(signal.reason)
	signal.addEventListener('abort', onAbort, { once: true })
	try {
		const response = await Promise.race([
			fetchFn(url, {
				method: 'POST',
				headers: {
					'content-type': 'application/x-www-form-urlencoded',
					accept: 'application/json',
				},
				body: new URLSearchParams(form).toString(),
				// A refresh token or a code is in this body: a redirect would carry it to another address.
				redirect: 'error',
				signal,
			}),
			abortion,
		])
		let body: Record<string, unknown> = {}
		try {
			const parsed: unknown = await Promise.race([response.json(), abortion])
			if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>
		} catch {
			if (signal.aborted) throw signal.reason
		}
		if (response.ok) return { ok: true, data: body }
		return {
			ok: false,
			failure: {
				status: response.status,
				...(typeof body.error === 'string' ? { error: body.error } : {}),
				...(typeof body.error_description === 'string'
					? { description: body.error_description }
					: {}),
				...(body.error_codes !== undefined ? { codes: body.error_codes } : {}),
			},
		}
	} finally {
		signal.removeEventListener('abort', onAbort)
	}
}

/** Claims of a JWT payload. No signature check: the token came from the token endpoint over TLS. */
export function decodeJwtClaims(token: unknown): Record<string, unknown> | null {
	if (typeof token !== 'string') return null
	const parts = token.split('.')
	if (parts.length < 2 || !parts[1]) return null
	try {
		const parsed: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
		return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null
	} catch {
		return null
	}
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** A name from a token, with terminal control characters removed: the row prints it as written. */
function label(value: unknown): string | undefined {
	if (typeof value !== 'string') return text(value)
	// biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
	return text(value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ''))
}

/** "Ada Lovelace (ada@contoso.com)", the name alone, the address alone, or a plain fallback. */
export function accountLabel(
	access: Record<string, unknown>,
	identity: Record<string, unknown> | null,
): string {
	const name = label(access.name) ?? label(identity?.name)
	const address =
		label(access.upn) ?? label(identity?.preferred_username) ?? label(access.unique_name)
	if (name && address && name !== address) return `${name} (${address})`
	return address ?? name ?? 'Microsoft account'
}

/** A transport or timeout failure as a sentence, never the underlying message. */
function unreachable(signal?: AbortSignal): M365SignInError {
	if (signal?.aborted) {
		return new M365SignInError(
			'refused',
			'The sign-in was cancelled before it could be stored. Nothing was stored.',
		)
	}
	return new M365SignInError(
		'transient',
		'Could not reach Microsoft’s sign-in service. Check your connection and try again. Nothing was stored.',
	)
}

function failureError(failure: TokenFailure, refresh: boolean): M365SignInError {
	if (failure.status >= 500) {
		return new M365SignInError(
			'transient',
			'Microsoft’s sign-in service had a problem. Try again in a few minutes. Nothing was stored.',
		)
	}
	const sentence = plainRefusal(failure.error, failure.description, failure.codes)
	const kind =
		refresh && (sentence === M365_EXPIRED_TEXT || failure.error === 'invalid_grant')
			? 'expired'
			: 'refused'
	return new M365SignInError(kind, kind === 'expired' ? M365_EXPIRED_TEXT : sentence)
}

export interface TokenResult {
	readonly accessToken: string
	readonly refreshToken?: string
	readonly expiresAt: number
	readonly tenantId: string
	readonly scopes: readonly string[]
	readonly account: string
}

/** Check a token response and read what the credential needs. Throws a refusal sentence. */
export function readTokenResponse(data: Record<string, unknown>, now: number): TokenResult {
	const accessToken = text(data.access_token)
	if (!accessToken) throw new M365SignInError('refused', M365_NOT_A_TOKEN_TEXT)
	const claims = decodeJwtClaims(accessToken)
	if (
		!claims ||
		typeof claims.aud !== 'string' ||
		!claims.aud.startsWith(SYDNEY_AUDIENCE) ||
		typeof claims.oid !== 'string' ||
		typeof claims.tid !== 'string' ||
		typeof claims.exp !== 'number'
	) {
		throw new M365SignInError('refused', M365_NOT_A_TOKEN_TEXT)
	}
	if (claims.tid.toLowerCase() === M365_CONSUMER_TENANT) {
		throw new M365SignInError('refused', M365_PERSONAL_ACCOUNT_TEXT)
	}
	const granted = text(data.scope)?.split(/\s+/) ?? []
	if (
		granted.length > 0 &&
		!granted.some((scope) => scope.includes('substrate.office.com/sydney'))
	) {
		throw new M365SignInError('refused', M365_NO_LICENCE_TEXT)
	}
	const refreshToken = text(data.refresh_token)
	return {
		accessToken,
		...(refreshToken ? { refreshToken } : {}),
		expiresAt:
			typeof data.expires_in === 'number' && Number.isFinite(data.expires_in)
				? now + data.expires_in * 1_000
				: claims.exp * 1_000,
		tenantId: claims.tid,
		scopes: granted.length > 0 ? granted : M365_REQUEST_SCOPES.slice(),
		account: accountLabel(claims, decodeJwtClaims(data.id_token)),
	}
}

export interface ExchangeInput {
	readonly code: string
	readonly verifier: string
	readonly endpoints: M365Endpoints
	readonly now: () => number
}

/** Exchange an authorization code for the stored record. Throws `M365SignInError`. */
export async function exchangeAuthorizationCode(
	input: ExchangeInput,
	options: TokenRequestOptions = {},
): Promise<StoredM365Credential> {
	let answer: TokenAnswer
	try {
		answer = await postForm(
			input.endpoints.tokenUrl,
			{
				client_id: M365_CLIENT_ID,
				scope: M365_REQUEST_SCOPES.join(' '),
				grant_type: 'authorization_code',
				code: input.code,
				redirect_uri: input.endpoints.redirectUri,
				code_verifier: input.verifier,
				client_info: '1',
			},
			options,
		)
	} catch {
		throw unreachable(options.signal)
	}
	if (!answer.ok) throw failureError(answer.failure, false)
	const now = input.now()
	const result = readTokenResponse(answer.data, now)
	if (!result.refreshToken) throw new M365SignInError('refused', M365_NO_REFRESH_TEXT)
	return {
		accessToken: result.accessToken,
		refreshToken: result.refreshToken,
		expiresAt: result.expiresAt,
		tenantId: result.tenantId,
		account: result.account,
		scopes: result.scopes,
		signedInAt: now,
	}
}

/**
 * Renew a stored sign-in. The new refresh token replaces the old one (Microsoft rotates it);
 * a response without one keeps the old. The tenant's own endpoint is asked first, and the
 * common one when the tenant is not found.
 */
export async function refreshStoredCredential(
	current: StoredM365Credential,
	endpoints: M365Endpoints,
	now: number,
	options: TokenRequestOptions = {},
): Promise<StoredM365Credential> {
	const form = {
		client_id: M365_CLIENT_ID,
		scope: M365_REQUEST_SCOPES.join(' '),
		grant_type: 'refresh_token',
		refresh_token: current.refreshToken,
		client_info: '1',
	}
	const ask = async (url: string): Promise<TokenAnswer> => {
		try {
			return await postForm(url, form, options)
		} catch {
			throw unreachable(options.signal)
		}
	}
	let answer = await ask(endpoints.tokenUrlFor(current.tenantId))
	if (!answer.ok && aadTenantMissing(answer.failure)) answer = await ask(endpoints.tokenUrl)
	if (!answer.ok) throw failureError(answer.failure, true)
	const result = readTokenResponse(answer.data, now)
	return {
		accessToken: result.accessToken,
		refreshToken: result.refreshToken ?? current.refreshToken,
		expiresAt: result.expiresAt,
		tenantId: result.tenantId,
		account: current.account,
		scopes: result.scopes,
		signedInAt: current.signedInAt,
	}
}

function aadTenantMissing(failure: TokenFailure): boolean {
	return failure.status === 400 && /AADSTS90002\b/.test(failure.description ?? '')
}
