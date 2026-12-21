/**
 * A provider whose sign-in is checked before every model request, not only before a turn.
 *
 * One reply can make model requests for longer than a token lives. The technique is the one for a key
 * from a helper command (`createHelperProvider`): an outer object that stays the same for the whole
 * reply, around a client that is replaced when the token changes. The check itself reads nothing but
 * the expiry held in memory; the store is read only when that time is near, or when the service
 * refuses the token before it has sent anything back.
 */

import type { LLMProvider } from '@namzu/sdk'

import type { DetectedProvider } from './discover.js'
import { RENEWAL_MARGIN_MS } from './oauth.js'
import { noteRefusedToken } from './sign-in-renewal.js'

/** After a renewal that did not work, a token that still works is used this long before the next try. */
const RETRY_AFTER_MS = 60_000

/** Whether the credential is a sign-in that ends, so its client has to be kept current. */
export function signInEnds(credential: DetectedProvider | null): boolean {
	return credential?.oauth !== undefined || credential?.codex !== undefined
}

export function signInExpiry(
	credential: Pick<DetectedProvider, 'oauth' | 'codex'> | null | undefined,
): number | undefined {
	return credential?.oauth?.expiresAt ?? credential?.codex?.expiresAt
}

export interface RenewingProviderOptions {
	/** The client built with the token as it stands. */
	readonly client: () => LLMProvider
	readonly token: () => string | undefined
	readonly expiresAt: () => number | undefined
	/**
	 * Read the sign-in again, renew it when due, and have `client`, `token` and `expiresAt` answer with
	 * the result. Throws when there is no sign-in to go on with.
	 */
	readonly renew: (signal?: AbortSignal) => Promise<void>
}

function isRefusedToken(error: unknown): boolean {
	const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown }
	return status === 401 || statusCode === 401
}

export function createRenewingProvider(options: RenewingProviderOptions): LLMProvider {
	const { client, token, expiresAt, renew } = options
	let triedAt = Number.NEGATIVE_INFINITY
	/** The token a refusal led to. Refused as well, it says the sign-in is the problem, not its age. */
	let afterRefusal: string | undefined

	const beforeRequest = async (signal?: AbortSignal): Promise<void> => {
		const ends = expiresAt()
		const now = Date.now()
		if (ends === undefined || ends - now > RENEWAL_MARGIN_MS) return
		if (ends > now && now - triedAt < RETRY_AFTER_MS) return
		triedAt = now
		try {
			await renew(signal)
		} catch (error) {
			signal?.throwIfAborted()
			// A token that still works carries this reply on. The check before the next turn is strict.
			if (ends <= Date.now()) throw error
		}
	}

	const chatStream: LLMProvider['chatStream'] = async function* (params) {
		await beforeRequest(params.signal)
		const used = token()
		let answered = false
		try {
			for await (const chunk of client().chatStream(params)) {
				answered = true
				yield chunk
			}
			return
		} catch (error) {
			if (answered || !isRefusedToken(error) || used === undefined) throw error
			if (params.signal?.aborted || used === afterRefusal) throw error
			// Another program may have renewed it already; else it is renewed here, once.
			if (token() === used) {
				noteRefusedToken(used)
				try {
					await renew(params.signal)
				} catch {
					params.signal?.throwIfAborted()
					throw error
				}
				if (token() === used) throw error
			}
			afterRefusal = token()
		}
		yield* client().chatStream(params)
	}

	return new Proxy({ chatStream } as LLMProvider, {
		get(target, property) {
			if (property === 'chatStream') return target.chatStream
			const inner = client()
			const value = Reflect.get(inner, property)
			return typeof value === 'function' ? value.bind(inner) : value
		},
		has(_target, property) {
			return property === 'chatStream' || property in client()
		},
	})
}

/**
 * The same for a client that belongs to one conversation or one delegated agent: it holds its own
 * credential, `read` answers with the current one, and `build` makes the client again when it changed.
 */
export function keepSignInCurrent(options: {
	readonly credential: DetectedProvider | null
	readonly build: (credential: DetectedProvider | null) => LLMProvider
	readonly read: (signal?: AbortSignal) => Promise<DetectedProvider | null>
}): LLMProvider {
	let held = options.credential
	let client = options.build(held)
	if (!signInEnds(held)) return client
	return createRenewingProvider({
		client: () => client,
		token: () => held?.apiKey,
		expiresAt: () => signInExpiry(held),
		async renew(signal) {
			const next = await options.read(signal)
			if (next?.apiKey !== held?.apiKey) client = options.build(next)
			held = next
		},
	})
}
