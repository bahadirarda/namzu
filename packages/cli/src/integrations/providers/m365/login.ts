/**
 * Signing in to Microsoft 365 Copilot from inside namzu.
 *
 * Authorization code with PKCE (RFC 7636, S256) against Microsoft's sign-in authority, redirected
 * to the one registered "native client" address. Two surfaces finish it: Namzu Desktop owns a
 * sign-in window that sees the redirect and hands the address over without a paste; a terminal
 * prints the address and takes the finished address back (see `commands/login.ts`).
 *
 * `beginM365Login` is pure: it opens no browser and sends nothing. Which browser or window to
 * use is the surface's business. Nothing is stored until the exchange has fully succeeded, so
 * an abandoned, cancelled or refused attempt leaves no file behind.
 */

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

import { cliLogger } from '../../../logging.js'
import { type CredentialFailureReason, CredentialStoreError } from '../credential-store.js'
import { clearPendingLogin, readPendingLogin, writePendingLogin } from '../pending-login.js'
import {
	type StoredM365Credential,
	m365CredentialFolder,
	writeStoredM365Credential,
} from './credential.js'
import { M365_CANCELLED_TEXT, plainRefusal } from './errors.js'
import {
	type M365Endpoints,
	M365_CLIENT_ID,
	M365_REQUEST_SCOPES,
	m365Endpoints,
} from './identity.js'
import { M365SignInError, exchangeAuthorizationCode } from './oauth.js'
import { parseNativeclientAddress } from './redirect.js'

/** What a finished attempt produced. A refusal's `reason` is a fixed sentence and never carries a secret. */
export type M365LoginOutcome =
	| {
			readonly ok: true
			readonly credential: StoredM365Credential
			readonly storedAt: string
	  }
	| { readonly ok: false; readonly reason: string }

export interface M365Login {
	/** The page to open. Safe to print: it carries a challenge, never a secret. */
	readonly url: string
	readonly redirectUri: string
	/** Finish from the finished address, its query, `code#state` or a bare code. */
	completeWithAddress(input: string): Promise<M365LoginOutcome>
	/** Keep this attempt in an owner-only file for ten minutes so `--code` can finish it. */
	savePending(): string
	/** Withdraw the attempt. Safe to call twice, and after success. */
	cancel(): void
}

export interface M365LoginOptions {
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly signal?: AbortSignal
	/** Tests only: a loopback origin standing in for Microsoft's. Anything else throws. */
	readonly origin?: string
	readonly now?: () => number
}

const PENDING_PROVIDER = 'm365copilot'

const WRONG_STATE =
	'The sign-in did not come back with the value Namzu sent, so it cannot be matched to this attempt. Nothing was stored. Start the sign-in again.'

function base64Url(bytes: Buffer): string {
	return bytes.toString('base64url')
}

function equal(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8')
	const right = Buffer.from(b, 'utf8')
	return left.length === right.length && timingSafeEqual(left, right)
}

function authorizeUrl(
	endpoints: M365Endpoints,
	challenge: string,
	state: string,
	requestId: string,
): string {
	const params = new URLSearchParams({
		client_id: M365_CLIENT_ID,
		scope: M365_REQUEST_SCOPES.join(' '),
		redirect_uri: endpoints.redirectUri,
		'client-request-id': requestId,
		response_mode: 'query',
		response_type: 'code',
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state,
		client_info: '1',
	})
	return `${endpoints.authorizeUrl}?${params.toString()}`
}

/** Finish an exchange and store the result, as a sentence either way. */
async function finish(
	code: string,
	verifier: string,
	endpoints: M365Endpoints,
	options: M365LoginOptions,
): Promise<M365LoginOutcome> {
	if (options.signal?.aborted) return { ok: false, reason: M365_CANCELLED_TEXT }
	const now = options.now ?? Date.now
	let credential: StoredM365Credential
	try {
		credential = await exchangeAuthorizationCode(
			{ code, verifier, endpoints, now },
			{
				...(options.fetch ? { fetch: options.fetch } : {}),
				...(options.signal ? { signal: options.signal } : {}),
			},
		)
	} catch (error) {
		return {
			ok: false,
			reason:
				error instanceof M365SignInError
					? error.message
					: 'The Microsoft sign-in failed. Nothing was stored.',
		}
	}
	// The last foreign await is behind us; re-check ownership at the durable boundary.
	if (options.signal?.aborted) return { ok: false, reason: M365_CANCELLED_TEXT }
	try {
		const storedAt = writeStoredM365Credential(credential, options.home)
		return { ok: true, credential, storedAt }
	} catch (error) {
		const reason = error instanceof CredentialStoreError ? error.reason : 'other'
		// The full cause goes to the engine's own log (the Desktop app keeps warnings and errors of
		// the engine). A store error never carries a secret; any other error is named by its class
		// and code only.
		cliLogger().warn(
			`m365 sign-in was not stored (reason=${reason}): ${
				error instanceof CredentialStoreError
					? error.message
					: `${error instanceof Error ? error.name : 'error'}${
							typeof (error as NodeJS.ErrnoException | undefined)?.code === 'string'
								? ` ${(error as NodeJS.ErrnoException).code}`
								: ''
						}`
			}`,
		)
		return {
			ok: false,
			reason: storeFailureSentence(reason, m365CredentialFolder(options.home)),
		}
	}
}

/** One plain, secret-free sentence naming the class of cause. Nothing was kept in every case. */
export function storeFailureSentence(reason: CredentialFailureReason, folder: string): string {
	const tail = 'Nothing was kept.'
	switch (reason) {
		case 'acl-timeout':
			return `Signed in, but Windows did not finish securing the sign-in folder (${folder}) in time. ${tail} Try the sign-in again.`
		case 'acl-failed':
		case 'acl-unreadable':
		case 'account-unknown':
			return `Signed in, but Windows would not confirm that the sign-in folder (${folder}) is private. ${tail} Try the sign-in again.`
		case 'foreign-grant':
			return `Signed in, but another account can open the sign-in folder (${folder}). ${tail} Remove that account from the folder's Security tab and sign in again.`
		case 'inherits':
		case 'no-access':
			return `Signed in, but the access list of the sign-in folder (${folder}) is not one Namzu can keep a sign-in in. ${tail}`
		case 'lock-held':
		case 'lock-failed':
			return `Signed in, but a sign-in is already being saved (or an earlier save did not finish). ${tail} Try again in a moment.`
		case 'not-a-directory':
			return `Signed in, but ${folder} is not a plain folder. ${tail}`
		case 'write-failed':
			return `Signed in, but the sign-in file could not be written in ${folder}. ${tail}`
		default:
			return `Signed in, but the sign-in could not be stored privately (${folder}). ${tail}`
	}
}

function refusal(address: ReturnType<typeof parseNativeclientAddress>): M365LoginOutcome | null {
	if (address.kind === 'invalid') return { ok: false, reason: address.reason }
	if (address.kind === 'error') {
		return { ok: false, reason: plainRefusal(address.error, address.description) }
	}
	return null
}

export function beginM365Login(options: M365LoginOptions = {}): M365Login {
	options.signal?.throwIfAborted()
	const endpoints = m365Endpoints(options.origin)
	const cancelController = new AbortController()
	const signal = options.signal
		? AbortSignal.any([options.signal, cancelController.signal])
		: cancelController.signal
	const attempt: M365LoginOptions = { ...options, signal }
	const verifier = base64Url(randomBytes(32))
	const challenge = base64Url(createHash('sha256').update(verifier).digest())
	// Independent of the verifier: `state` travels in the address, the verifier must not.
	const state = base64Url(randomBytes(32))
	const url = authorizeUrl(endpoints, challenge, state, randomUUID())
	let settled = false
	return {
		url,
		redirectUri: endpoints.redirectUri,
		completeWithAddress: async (input) => {
			if (settled) return { ok: false, reason: 'This sign-in was already completed.' }
			const address = parseNativeclientAddress(input, endpoints.redirectUri)
			const refused = refusal(address)
			if (refused) {
				// A redirect that carried an error ends the attempt; a pasted wrong thing does not.
				if (address.kind === 'error') settled = true
				return refused
			}
			if (address.kind !== 'code') return { ok: false, reason: WRONG_STATE }
			if (address.state !== undefined && !equal(address.state, state)) {
				return { ok: false, reason: WRONG_STATE }
			}
			settled = true
			return finish(address.code, verifier, endpoints, attempt)
		},
		savePending: () =>
			writePendingLogin(
				{
					verifier,
					state,
					redirectUri: endpoints.redirectUri,
					createdAt: (options.now ?? Date.now)(),
				},
				options.home,
				PENDING_PROVIDER,
			),
		cancel: () => {
			cancelController.abort(new Error('The sign-in attempt was cancelled.'))
		},
	}
}

/**
 * Finish a sign-in that an earlier run kept (`savePending`). Refuses a missing, expired or
 * mismatched one without touching the network. Once an exchange was attempted the file goes,
 * whatever the result: the code is single use.
 */
export async function completePendingM365Login(
	input: string,
	options: M365LoginOptions = {},
): Promise<M365LoginOutcome> {
	const read = readPendingLogin(options.home, (options.now ?? Date.now)(), PENDING_PROVIDER)
	if (read.kind === 'missing') {
		return {
			ok: false,
			reason:
				'There is no sign-in waiting for a code. Run `namzu auth login m365` to get a new address.',
		}
	}
	if (read.kind === 'expired') {
		clearPendingLogin(options.home, PENDING_PROVIDER)
		return {
			ok: false,
			reason:
				'The waiting sign-in expired (they last 10 minutes). Run `namzu auth login m365` to get a new address.',
		}
	}
	const endpoints = m365Endpoints(options.origin)
	const { pending } = read
	try {
		const address = parseNativeclientAddress(input, pending.redirectUri)
		const refused = refusal(address)
		if (refused) return refused
		if (address.kind !== 'code') return { ok: false, reason: WRONG_STATE }
		if (address.state !== undefined && !equal(address.state, pending.state)) {
			return { ok: false, reason: WRONG_STATE }
		}
		return await finish(address.code, pending.verifier, endpoints, options)
	} finally {
		clearPendingLogin(options.home, PENDING_PROVIDER)
	}
}
