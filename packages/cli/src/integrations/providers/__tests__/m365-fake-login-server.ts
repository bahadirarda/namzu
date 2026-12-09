/**
 * A stand-in for Microsoft's sign-in authority: node:http on an ephemeral loopback port. It never
 * reaches Microsoft. It checks what a real authority checks (client id, S256 challenge, state,
 * redirect, scope, a single-use code, the PKCE verifier) so a test that passes here has sent a
 * well-formed request, and it hands out tokens shaped like the real ones (JWT access token for
 * the chat audience, a rotating refresh token).
 */

import { createHash, randomBytes } from 'node:crypto'
import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export const FAKE_CLIENT_ID = 'c0ab8ce9-e9a0-42e7-b064-33d422df41f1'
export const FAKE_TENANT = '11111111-2222-3333-4444-555555555555'
export const CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'

export interface FakeLoginSwitches {
	/** The tenant the access token names. */
	tenant: string
	/** Leave `refresh_token` out of the code exchange. */
	omitRefreshToken: boolean
	/** What the code exchange answers instead of tokens. */
	exchangeFailure?: { status: number; body: Record<string, unknown> }
	/** What a refresh answers instead of tokens. */
	refreshFailure?: { status: number; body: Record<string, unknown> }
	/** The authorize step redirects with this error instead of a code. */
	authorizeError?: { error: string; description: string }
	/** Token lifetime in seconds. */
	expiresIn: number
	/** Scope string the token response claims. */
	grantedScope?: string
	/** Answer the first tenant-endpoint refresh with a "tenant not found" refusal. */
	tenantNotFoundOnce: boolean
}

export interface TokenCall {
	readonly path: string
	readonly form: Record<string, string>
	readonly headers: Record<string, string | string[] | undefined>
}

export interface FakeLoginServer {
	readonly origin: string
	readonly redirectUri: string
	readonly switches: FakeLoginSwitches
	/** Every request to a token endpoint, in order. */
	readonly tokenCalls: TokenCall[]
	/** Every authorize query that passed validation. */
	readonly authorizeQueries: URLSearchParams[]
	/** The access tokens handed out, so a leak test can hunt for them. */
	readonly issuedAccessTokens: string[]
	readonly issuedRefreshTokens: string[]
	/** Play the browser: GET the authorize address, read the redirect's Location. */
	browse(authorizeUrl: string): Promise<string>
	close(): Promise<void>
}

function b64(value: unknown): string {
	return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export function fakeJwt(claims: Record<string, unknown>): string {
	return `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.${randomBytes(6).toString('base64url')}`
}

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = []
		req.on('data', (chunk: Buffer) => chunks.push(chunk))
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
	})
}

export async function startFakeLoginServer(
	overrides: Partial<FakeLoginSwitches> = {},
): Promise<FakeLoginServer> {
	const switches: FakeLoginSwitches = {
		tenant: FAKE_TENANT,
		omitRefreshToken: false,
		expiresIn: 3600,
		tenantNotFoundOnce: false,
		...overrides,
	}
	const codes = new Map<string, { challenge: string; redirectUri: string }>()
	const refreshTokens = new Set<string>()
	const tokenCalls: TokenCall[] = []
	const authorizeQueries: URLSearchParams[] = []
	const issuedAccessTokens: string[] = []
	const issuedRefreshTokens: string[] = []
	let origin = ''

	const issue = (withRefresh: boolean): Record<string, unknown> => {
		const accessToken = fakeJwt({
			aud: 'https://substrate.office.com/sydney',
			oid: 'oid-ada',
			tid: switches.tenant,
			exp: Math.floor(Date.now() / 1000) + switches.expiresIn,
			name: 'Ada Lovelace',
			upn: 'ada@contoso.example',
		})
		issuedAccessTokens.push(accessToken)
		const body: Record<string, unknown> = {
			token_type: 'Bearer',
			access_token: accessToken,
			expires_in: switches.expiresIn,
			scope:
				switches.grantedScope ??
				'https://substrate.office.com/sydney/M365Chat.Read https://substrate.office.com/sydney/sydney.readwrite openid profile',
			id_token: fakeJwt({ preferred_username: 'ada@contoso.example', name: 'Ada Lovelace' }),
		}
		if (withRefresh && !switches.omitRefreshToken) {
			const refresh = `refresh-${randomBytes(9).toString('hex')}`
			refreshTokens.add(refresh)
			issuedRefreshTokens.push(refresh)
			body.refresh_token = refresh
		}
		return body
	}

	const server: Server = createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', origin)
		const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
			res.writeHead(status, { 'content-type': 'application/json', ...headers })
			res.end(JSON.stringify(body))
		}
		if (req.method === 'GET' && url.pathname === '/common/oauth2/v2.0/authorize') {
			const q = url.searchParams
			const scope = (q.get('scope') ?? '').split(' ')
			const state = q.get('state') ?? ''
			const problems: string[] = []
			if (q.get('client_id') !== FAKE_CLIENT_ID) problems.push('client_id')
			if (q.get('response_type') !== 'code') problems.push('response_type')
			if (q.get('code_challenge_method') !== 'S256') problems.push('code_challenge_method')
			if (!q.get('code_challenge')) problems.push('code_challenge')
			if (state.length < 32) problems.push('state')
			if (q.get('redirect_uri') !== `${origin}/common/oauth2/nativeclient`)
				problems.push('redirect_uri')
			for (const need of [
				'https://substrate.office.com/sydney/M365Chat.Read',
				'https://substrate.office.com/sydney/sydney.readwrite',
				'offline_access',
			]) {
				if (!scope.includes(need)) problems.push(`scope:${need}`)
			}
			if (problems.length > 0) return send(400, { error: 'invalid_request', problems })
			authorizeQueries.push(q)
			const redirect = new URL(q.get('redirect_uri') as string)
			if (switches.authorizeError) {
				redirect.searchParams.set('error', switches.authorizeError.error)
				redirect.searchParams.set('error_description', switches.authorizeError.description)
			} else {
				const code = `code-${randomBytes(9).toString('hex')}`
				codes.set(code, {
					challenge: q.get('code_challenge') as string,
					redirectUri: q.get('redirect_uri') as string,
				})
				redirect.searchParams.set('code', code)
			}
			redirect.searchParams.set('state', state)
			res.writeHead(302, { location: redirect.href })
			return res.end()
		}
		const tokenPath = /^\/([^/]+)\/oauth2\/v2\.0\/token$/.exec(url.pathname)
		if (req.method === 'POST' && tokenPath) {
			const form = Object.fromEntries(new URLSearchParams(await readBody(req)))
			tokenCalls.push({ path: url.pathname, form, headers: req.headers })
			if (form.client_id !== FAKE_CLIENT_ID) return send(400, { error: 'invalid_client' })
			if (form.grant_type === 'authorization_code') {
				if (switches.exchangeFailure) {
					return send(switches.exchangeFailure.status, switches.exchangeFailure.body)
				}
				const issuedFor = form.code ? codes.get(form.code) : undefined
				if (!issuedFor || !form.code) {
					return send(400, {
						error: 'invalid_grant',
						error_codes: [54005],
						error_description: 'AADSTS54005: used',
					})
				}
				codes.delete(form.code)
				const challenge = createHash('sha256')
					.update(form.code_verifier ?? '')
					.digest('base64url')
				if (challenge !== issuedFor.challenge || form.redirect_uri !== issuedFor.redirectUri) {
					return send(400, {
						error: 'invalid_grant',
						error_codes: [70008],
						error_description: 'AADSTS70008: pkce',
					})
				}
				return send(200, issue(true))
			}
			if (form.grant_type === 'refresh_token') {
				if (switches.tenantNotFoundOnce && tokenPath[1] !== 'common') {
					switches.tenantNotFoundOnce = false
					return send(400, {
						error: 'invalid_request',
						error_description: 'AADSTS90002: tenant not found',
					})
				}
				if (switches.refreshFailure) {
					return send(switches.refreshFailure.status, switches.refreshFailure.body)
				}
				if (!form.refresh_token || !refreshTokens.delete(form.refresh_token)) {
					return send(400, {
						error: 'invalid_grant',
						error_codes: [700082],
						error_description: 'AADSTS700082: spent',
					})
				}
				return send(200, issue(true))
			}
			return send(400, { error: 'unsupported_grant_type' })
		}
		send(404, { error: 'not_found' })
	})
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
	return {
		origin,
		redirectUri: `${origin}/common/oauth2/nativeclient`,
		switches,
		tokenCalls,
		authorizeQueries,
		issuedAccessTokens,
		issuedRefreshTokens,
		browse: async (authorizeUrl) => {
			const response = await fetch(authorizeUrl, { redirect: 'manual' })
			const location = response.headers.get('location')
			if (!location)
				throw new Error(`the fake authority answered ${response.status}, not a redirect`)
			return location
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections()
				server.close(() => resolve())
			}),
	}
}
