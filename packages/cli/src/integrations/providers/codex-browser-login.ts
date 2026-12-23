/**
 * ChatGPT/Codex sign-in that returns by itself: authorization code with PKCE
 * (S256) and a separate random state, redirected to a listener on this machine.
 *
 * The ports are the ones the official Codex login registers for this client:
 * 1455, then 1457. When both are taken the attempt still works by pasting the
 * address the browser ends on. No real sign-in from Namzu has confirmed these
 * values yet.
 */

import { createHash, randomBytes } from 'node:crypto'

import {
	CODEX_AUTH_ORIGIN,
	CODEX_OAUTH_CLIENT_ID,
	type CodexDeviceLoginOutcome,
	redeemCodexCode,
} from './codex-device-login.js'
import {
	type BrowserAttempt,
	type SignInSurface,
	browserAttempt,
	listenForCallback,
} from './loopback-callback.js'
import { requireSignInStorage } from './store-failure.js'
import { parsePastedInput } from './subscription-login.js'

const PORTS = [1455, 1457] as const
const CALLBACK_PATH = '/auth/callback'
const SCOPES = 'openid profile email offline_access'

export interface CodexBrowserLogin {
	/** The page to open. It carries a challenge and the state, never a secret. */
	readonly url: string
	readonly redirectUri: string
	readonly browser: BrowserAttempt<CodexDeviceLoginOutcome>
	cancel(): void
}

export interface CodexBrowserLoginOptions {
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
	readonly authOrigin?: string
	/** How long the listener waits; the default is ten minutes. */
	readonly timeoutMs?: number
	/** Who is waiting, so the page in the browser names where to return. */
	readonly returnTo?: SignInSurface
}

/** Throws `SignInNotStartedError` when the sign-in it would obtain could not be kept. */
export async function beginCodexBrowserLogin(
	options: CodexBrowserLoginOptions = {},
): Promise<CodexBrowserLogin> {
	options.signal?.throwIfAborted()
	requireSignInStorage('chatgpt-sign-in', options.home)
	const owner = new AbortController()
	const signal = options.signal ? AbortSignal.any([options.signal, owner.signal]) : owner.signal
	const origin = (options.authOrigin ?? CODEX_AUTH_ORIGIN).replace(/\/$/, '')
	const verifier = randomBytes(32).toString('base64url')
	const state = randomBytes(32).toString('base64url')
	const listener = await listenForCallback({
		ports: PORTS,
		path: CALLBACK_PATH,
		cancelPath: '/cancel',
		state,
		signal,
		...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
		...(options.returnTo ? { returnTo: options.returnTo } : {}),
	})
	const redirectUri = `http://127.0.0.1:${listener?.port ?? PORTS[0]}${CALLBACK_PATH}`
	const query = new URLSearchParams({
		response_type: 'code',
		client_id: CODEX_OAUTH_CLIENT_ID,
		redirect_uri: redirectUri,
		scope: SCOPES,
		code_challenge: createHash('sha256').update(verifier).digest('base64url'),
		code_challenge_method: 'S256',
		state,
		id_token_add_organizations: 'true',
		codex_cli_simplified_flow: 'true',
		originator: 'namzu',
	})
	const browser = browserAttempt<CodexDeviceLoginOutcome>({
		listener,
		state,
		signal,
		parse: parsePastedInput,
		exchange: (code) =>
			redeemCodexCode({
				code,
				verifier,
				redirectUri,
				origin,
				signal,
				...(options.fetch ? { fetch: options.fetch } : {}),
				...(options.home === undefined ? {} : { home: options.home }),
			}),
		failed: (reason) => ({ ok: false, reason }),
	})
	return {
		url: `${origin}/oauth/authorize?${query.toString()}`,
		redirectUri,
		browser,
		cancel: () => {
			owner.abort(new Error('The Codex sign-in attempt was cancelled.'))
			listener?.close()
		},
	}
}
