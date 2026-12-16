/**
 * Which Claude Code session Namzu reuses when the machine holds more than one
 * (a Windows home and a WSL home, or a file and the macOS Keychain), and what
 * happens when the chosen one is refused.
 *
 * Search order never decides. The session that is valid now wins; when none is
 * unexpired, the one that lapsed most recently (it is the likeliest to still
 * hold a refresh grant that works). The rest stay as alternatives, and a
 * request refused for auth or permission is retried once with each of them.
 * Nothing here logs or returns a token in text: only paths and expiry times.
 */

import type { LLMProvider } from '@namzu/sdk'
import { ProviderError } from '@namzu/sdk'
import type { AgentOAuthCredential } from './keychain.js'

const SKEW_MS = 60_000

export interface ClaudeSessionCandidate {
	/** An owner file path, or `keychain` for the macOS Keychain entry. */
	readonly label: string
	readonly credential: AgentOAuthCredential
}

export type ClaudeSessionReason =
	| 'only session found'
	| 'newest valid session'
	| 'newest session (none unexpired)'

/** Lower rank wins: unexpired by latest expiry, then no stated expiry, then expired by latest expiry. */
function rank(credential: AgentOAuthCredential, now: number): readonly [number, number] {
	const expiresAt = credential.expiresAt
	if (expiresAt === undefined) return [1, 0]
	if (expiresAt - now > SKEW_MS) return [0, -expiresAt]
	return [2, -expiresAt]
}

/** Order candidates best first. Ties keep the order given. */
export function rankClaudeSessions<T extends ClaudeSessionCandidate>(
	candidates: readonly T[],
	now = Date.now(),
): { readonly ordered: readonly T[]; readonly reason: ClaudeSessionReason } | null {
	if (candidates.length === 0) return null
	const ordered = candidates
		.map((candidate, index) => ({ candidate, index, key: rank(candidate.credential, now) }))
		.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.index - b.index)
		.map((entry) => entry.candidate)
	const reason: ClaudeSessionReason =
		candidates.length === 1
			? 'only session found'
			: rank(ordered[0]!.credential, now)[0] === 0
				? 'newest valid session'
				: 'newest session (none unexpired)'
	return { ordered, reason }
}

// ---- refusal failover ------------------------------------------------------

/** The session that last worked in this process; later clients start with it. */
let adoptedLabel: string | undefined

export function adoptedClaudeSession(): string | undefined {
	return adoptedLabel
}

export function resetAdoptedClaudeSession(): void {
	adoptedLabel = undefined
}

export interface FailoverSession {
	readonly label: string
	/** Build a client that sends this session's token. */
	readonly build: () => LLMProvider
}

function isAuthRefusal(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false
	const { status, code } = error as { status?: unknown; code?: unknown }
	return status === 401 || status === 403 || code === 'auth'
}

/**
 * Patch `chatStream` in place so a 401/403 that arrives before any output is
 * retried once with each other session. The session that works is tried first
 * for the rest of the process. Silent unless every session fails, then the
 * error names the sessions tried (paths only).
 */
export function withClaudeSessionFailover<T extends LLMProvider>(
	primary: T,
	primaryLabel: string,
	alternatives: readonly FailoverSession[],
): T {
	if (alternatives.length === 0) return primary
	type Stream = LLMProvider['chatStream']
	const original = primary.chatStream.bind(primary)
	const built = new Map<string, Stream>([[primaryLabel, original]])
	const streamOf = (session: FailoverSession): Stream => {
		let stream = built.get(session.label)
		if (!stream) {
			const provider = session.build()
			stream = provider.chatStream.bind(provider)
			built.set(session.label, stream)
		}
		return stream
	}
	let order: readonly FailoverSession[] = [
		{ label: primaryLabel, build: () => primary },
		...alternatives,
	]
	const patched: Stream = async function* (params) {
		const tried: string[] = []
		for (const session of order) {
			let yielded = false
			try {
				for await (const chunk of streamOf(session)(params)) {
					yielded = true
					yield chunk
				}
				adoptedLabel = session.label
				order = [session, ...order.filter((s) => s !== session)]
				return
			} catch (error) {
				if (yielded || !isAuthRefusal(error)) throw error
				tried.push(session.label)
				if (tried.length < order.length) continue
				const e = error as ProviderError
				throw new ProviderError({
					code: e.code ?? 'auth',
					providerId: e.providerId,
					status: e.status,
					message: `${e.message} Claude sessions tried: ${tried.join(', ')}.`,
					cause: error,
				})
			}
		}
	}
	;(primary as unknown as { chatStream: Stream }).chatStream = patched
	return primary
}
