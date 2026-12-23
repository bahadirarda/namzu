import type { LLMProvider } from '@namzu/sdk'

/** How the credential behind a provider was obtained, which decides what can honestly be said about it. */
export type LimitsKind = 'sign-in' | 'key' | 'local'

export interface LimitsSource {
	readonly id: string
	readonly label: string
	readonly kind: LimitsKind
	/** Which account: one other than the usual sign-in, or the vendor's own id where known. */
	readonly account?: string
}

interface Held extends LimitsSource {
	readonly providers: Pick<LLMProvider, 'readLimits'>[]
}

/** Provider objects kept per id: a turn builds a few (replies, titles, summaries), the newest reading wins. */
const MAX_PER_PROVIDER = 8

const held = new Map<string, Held>()

let signIns = 0

/**
 * A provider was signed in or out: what was built for the earlier sign-in is let go. For a vendor
 * whose credential names no account, this count is what tells one sign-in from the next.
 */
export function noteLimitsSignIn(id: string): void {
	held.delete(id)
	signIns += 1
}

/** Changes whenever the accounts behind the readings may have changed. */
export function limitsSignInKey(): string {
	const accounts = [...held.values()].flatMap((source) =>
		source.account ? [`${source.id}:${source.account}`] : [],
	)
	return [signIns, ...accounts.sort()].join(' ')
}

/**
 * Notes a provider the process built, so the limits feed can ask it what its vendor says about the
 * account. Only a reference is kept, in memory: no credential and no reading is written anywhere.
 */
export function rememberLimitsSource(
	source: LimitsSource,
	provider: Pick<LLMProvider, 'readLimits'>,
): void {
	const known = held.get(source.id)
	// What one account's replies said is not another's: a change of account starts over.
	const same = known && known.account === source.account ? known.providers : []
	const providers = [provider, ...same.filter((item) => item !== provider)].slice(
		0,
		MAX_PER_PROVIDER,
	)
	held.set(source.id, { ...source, providers })
}

export function limitsSources(): readonly (LimitsSource & {
	readonly providers: readonly Pick<LLMProvider, 'readLimits'>[]
})[] {
	return [...held.values()]
}

/** For tests. */
export function forgetLimitsSources(): void {
	held.clear()
}
