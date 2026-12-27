/**
 * The sign-in a named account gives a provider, in the shape discovery reports the usual one.
 *
 * Discovery only sees the usual sign-in. Everything that asks a provider a question on behalf of a
 * conversation bound to another account (its turns, its model list, its reasoning levels) has to
 * put that account's credential in first, or it is answered for the wrong account.
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
	ACCOUNTS_FILE_NAME,
	type Account,
	type ResolvedAccountCredential,
	parseAccountId,
} from '@namzu/sdk'

import { accountForProvider, isDefaultAccountId } from '../accounts/binding.js'
import { namingAccount } from '../accounts/log-names.js'
import { type CliAccounts, openCliAccounts, storedAccountSignedIn } from '../accounts/open.js'
import { namzuHomePath } from '../state/home.js'
import { heldCodexAccountCredential } from './codex-account.js'
import type { DetectedProvider } from './discover.js'
import type { ProviderChoice } from './preferences.js'
import { PROVIDER_REGISTRY, type ProviderId } from './registry.js'
import { isUnansweredRenewal } from './sign-in-renewal.js'

/** How long reading an account's credential may take. */
const ACCOUNT_READ_TIMEOUT_MS = 30_000

/**
 * Where an account that names no address of its own is asked: the vendor's. Said outright, because
 * a driver given no address reads one from the environment, and a base URL variable set for another
 * key must not take this one with it.
 */
const VENDOR_ADDRESS: Partial<Record<ProviderId, string>> = {
	anthropic: 'https://api.anthropic.com',
	openai: 'https://api.openai.com/v1',
}

/**
 * The host an account's requests go to when it is not the vendor's own; `null` when it is, and
 * `undefined` for the usual sign-in, whose host the environment names.
 */
export function accountHost(found: DetectedProvider | null): string | null | undefined {
	if (found?.account === undefined) return undefined
	const vendor = VENDOR_ADDRESS[found.entry.id]
	if (!found.baseUrl || !vendor) return null
	try {
		const host = new URL(found.baseUrl).host
		return host === new URL(vendor).host ? null : host
	} catch {
		return null
	}
}

/** {@link accountHost} for an account before it is signed in, read from where it is kept. */
export function savedAccountHost(
	accountId: string | undefined,
	accounts: () => CliAccounts = openCliAccounts,
): string | null | undefined {
	if (accountId === undefined || isDefaultAccountId(accountId)) return undefined
	try {
		const account = accounts().registry.get(accountId)
		const entry = account ? PROVIDER_REGISTRY[account.provider as ProviderId] : undefined
		if (!account || !entry) return undefined
		return accountHost({
			entry,
			account: account.id,
			source: { kind: 'session' },
			alternatives: [],
			...(account.baseUrl !== undefined ? { baseUrl: account.baseUrl } : {}),
		})
	} catch {
		return undefined
	}
}

/** The detected entry for a provider signed in as one named account. */
export function accountEntry(
	entry: DetectedProvider['entry'],
	account: Account,
	resolved: ResolvedAccountCredential,
	accounts: CliAccounts,
): DetectedProvider {
	const address = resolved.baseUrl ?? entry.defaultBaseUrl ?? VENDOR_ADDRESS[entry.id]
	return {
		entry,
		source: { kind: 'session' },
		account: account.id,
		apiKey: resolved.accessToken,
		...(address !== undefined ? { baseUrl: address } : {}),
		...(entry.id === 'codex' && resolved.accountId !== undefined
			? {
					codex: {
						accountId: resolved.accountId,
						...(resolved.expiresAt !== undefined ? { expiresAt: resolved.expiresAt } : {}),
						origin: 'stored' as const,
						reread: async (signal: AbortSignal) => {
							const next = await accounts.registry.resolve(account.id, signal)
							return {
								accessToken: next.accessToken,
								...(next.accountId === undefined ? {} : { accountId: next.accountId }),
							}
						},
					},
				}
			: {}),
		alternatives: [],
	}
}

/**
 * The account's credential, read now. A renewal that gets no answer is not a refusal: the
 * credential already held is used and its requests wait for the renewal.
 */
export async function readAccountCredential(
	account: Account,
	accounts: CliAccounts,
	signal?: AbortSignal,
): Promise<ResolvedAccountCredential> {
	const timeout = AbortSignal.timeout(ACCOUNT_READ_TIMEOUT_MS)
	try {
		return await accounts.registry.resolve(
			account.id,
			signal ? AbortSignal.any([signal, timeout]) : timeout,
		)
	} catch (err) {
		const held =
			account.source.kind === 'codex-home' &&
			(isUnansweredRenewal(err) || (err as Error | null)?.name === 'TimeoutError')
				? heldCodexAccountCredential(account.source.dir)
				: undefined
		if (held) return held
		throw err
	}
}

/** Why an account could not stand in for a provider's usual sign-in. */
export class AccountUnavailableError extends Error {
	override readonly name = 'AccountUnavailableError'
}

/**
 * A name for the sign-in behind a provider: it changes with the account and the endpoint and holds
 * nothing secret, so a list kept under it is never shown to another account. `undefined` where
 * there is nothing to tell apart (a local server).
 */
export function signInName(
	found: DetectedProvider,
	accountId: string | undefined,
	accounts: () => CliAccounts = openCliAccounts,
): string | undefined {
	const named =
		accountId !== undefined &&
		!isDefaultAccountId(accountId) &&
		parseAccountId(accountId)?.provider === found.entry.id
			? accountId
			: undefined
	// A label can be removed and set up again with another key or endpoint: the record says which.
	let record: Account | undefined
	try {
		record = named ? accounts().registry.get(named) : undefined
	} catch {
		record = undefined
	}
	const who =
		(named ? JSON.stringify([named, record?.createdAt, record?.display]) : undefined) ??
		found.codex?.accountId ??
		// An access token and a helper's key are renewed for the same account.
		(found.oauth
			? `${found.oauth.origin ?? ''} ${found.oauth.sourcePath ?? ''}`
			: found.keyHelper
				? 'key helper'
				: found.apiKey)
	if (who === undefined) return undefined
	return createHash('sha256')
		.update(JSON.stringify([who, (named ? record?.baseUrl : found.baseUrl) ?? null]))
		.digest('hex')
		.slice(0, 16)
}

/**
 * `found` as it must be asked with for a conversation bound to `accountId`: unchanged for the usual
 * sign-in or an account of another provider, else that account's sign-in. Never the usual one in
 * its place: an account that cannot be read is an error.
 */
export async function detectedForAccount(
	found: DetectedProvider,
	accountId: string | undefined,
	options: {
		readonly accounts?: () => CliAccounts
		readonly signal?: AbortSignal
	} = {},
): Promise<DetectedProvider> {
	const provider: ProviderId = found.entry.id
	if (accountId === undefined || isDefaultAccountId(accountId)) return found
	if (parseAccountId(accountId)?.provider !== provider || found.account === accountId) return found
	const accounts = (options.accounts ?? openCliAccounts)()
	const account = accounts.registry.get(accountId)
	if (!account || account.provider !== provider) {
		throw new AccountUnavailableError('That account is no longer set up. Choose another account.')
	}
	try {
		const resolved = await readAccountCredential(account, accounts, options.signal)
		return accountEntry(found.entry, account, resolved, accounts)
	} catch (err) {
		if (options.signal?.aborted) throw options.signal.reason
		throw new AccountUnavailableError(
			namingAccount(
				account.label,
				(name) =>
					`Namzu could not use the account ${name}. Sign in to it again, or choose another account.`,
			),
			{ cause: err },
		)
	}
}

/** Whether `accountId` is a named account that is still set up and signed in. */
export function accountUsable(
	accountId: string | undefined,
	accounts: () => CliAccounts = openCliAccounts,
): boolean {
	if (accountId === undefined || isDefaultAccountId(accountId)) return false
	try {
		const account = accounts().registry.get(accountId)
		return account !== undefined && storedAccountSignedIn(account)
	} catch {
		return false
	}
}

/** Whether a named account has since been removed. A registry that cannot be read does not say. */
export function accountRemoved(
	accountId: string,
	accounts: () => CliAccounts = openCliAccounts,
): boolean {
	if (isDefaultAccountId(accountId)) return false
	try {
		return accounts().registry.get(accountId) === undefined
	} catch {
		return false
	}
}

/**
 * The providers `detected` has no usual sign-in for and one of `accountIds` does serve, each signed
 * in as the first such account: what a menu needs to list them and ask them. An account that cannot
 * be used adds nothing.
 */
export async function accountOnlyProviders(
	detected: readonly DetectedProvider[],
	accountIds: readonly (string | undefined)[],
	options: {
		readonly accounts?: () => CliAccounts
		readonly signal?: AbortSignal
	} = {},
): Promise<readonly DetectedProvider[]> {
	// The accounts of each provider discovery has nothing for, in the order given.
	const wanted = new Map<ProviderId, Set<string>>()
	for (const id of accountIds) {
		if (id === undefined || isDefaultAccountId(id)) continue
		const provider = parseAccountId(id)?.provider as ProviderId | undefined
		if (!provider || !PROVIDER_REGISTRY[provider]) continue
		if (detected.some((item) => item.entry.id === provider)) continue
		wanted.set(provider, (wanted.get(provider) ?? new Set()).add(id))
	}
	const signInFirst = async (
		provider: ProviderId,
		ids: ReadonlySet<string>,
	): Promise<DetectedProvider | undefined> => {
		const entry = PROVIDER_REGISTRY[provider]
		for (const id of ids) {
			try {
				const account = (options.accounts ?? openCliAccounts)().registry.get(id)
				if (!account) continue
				const signedIn = await detectedForAccount(
					{ entry, source: { kind: 'session' }, alternatives: [] },
					id,
					options,
				)
				return {
					...signedIn,
					// Where it is kept, so no menu calls a saved account a key typed for this run.
					source:
						account.source.kind === 'codex-home'
							? { kind: 'stored', path: account.source.dir }
							: { kind: 'stored-api-key', path: join(namzuHomePath(), ACCOUNTS_FILE_NAME) },
				}
			} catch (error) {
				if (!(error instanceof AccountUnavailableError)) throw error
			}
		}
		return undefined
	}
	// Providers side by side: a renewal that gets no answer holds up no other.
	const added = await Promise.all([...wanted].map(([provider, ids]) => signInFirst(provider, ids)))
	return added.filter((item): item is DetectedProvider => item !== undefined)
}

/** The sign-ins a provider chain is served with. */
export interface ChainSignIns {
	/**
	 * What discovery found, with every provider the chain runs under an account signed in as that
	 * account; a provider whose account cannot be used is left out. For every request that is not a
	 * chain member's own: delegated agents, side questions, a routed model.
	 */
	readonly detected: readonly DetectedProvider[]
	/** The sign-in one member of the chain is asked with. */
	of(member: ProviderChoice): DetectedProvider | null
	/** Why a member's account cannot be used. */
	unavailable(member: ProviderChoice): string | undefined
}

function namedAccount(member: ProviderChoice): string | undefined {
	const id = member.account
	if (id === undefined || isDefaultAccountId(id)) return undefined
	return parseAccountId(id)?.provider === member.id ? id : undefined
}

/**
 * Sign every member of a chain in as the account it names. A member that names none is asked with
 * the usual sign-in, or with the head's account where it is on the head's provider. Never the usual
 * sign-in in an account's place.
 */
export async function chainSignIns(
	members: readonly ProviderChoice[],
	detected: readonly DetectedProvider[],
	options: {
		readonly accounts?: () => CliAccounts
		readonly signal?: AbortSignal
	} = {},
): Promise<ChainSignIns> {
	const named = new Map<string, ProviderChoice['id']>()
	for (const member of members) {
		const id = namedAccount(member)
		if (id !== undefined && PROVIDER_REGISTRY[member.id]) named.set(id, member.id)
	}
	const found = new Map<string, DetectedProvider | AccountUnavailableError>()
	// Side by side: a renewal that gets no answer is waited for once, not once for each account.
	await Promise.all(
		[...named].map(async ([id, provider]) => {
			const entry = PROVIDER_REGISTRY[provider]
			const known = detected.find((item) => item.entry.id === provider && item.account === id)
			try {
				found.set(
					id,
					known ??
						(await detectedForAccount(
							{ entry, source: { kind: 'session' }, alternatives: [] },
							id,
							options,
						)),
				)
			} catch (error) {
				if (!(error instanceof AccountUnavailableError)) throw error
				found.set(id, error)
			}
		}),
	)
	const signedInAs = (
		list: readonly DetectedProvider[],
		provider: ProviderId,
		account: string,
	): readonly DetectedProvider[] => {
		const next = found.get(account)
		const others = list.filter((item) => item.entry.id !== provider)
		return next && !(next instanceof AccountUnavailableError) ? [...others, next] : others
	}
	const head = members[0]
	const headAccount = head ? namedAccount(head) : undefined
	// What a member that names no account of its own is asked with.
	const usual = head && headAccount ? signedInAs(detected, head.id, headAccount) : detected
	let all = usual
	for (const member of members) {
		// The head's provider follows the head: a fallback's account is never what the head runs on.
		if (member.id === head?.id) continue
		const pinned = accountForProvider({ providers: members }, member.id)
		if (pinned && found.has(pinned)) all = signedInAs(all, member.id, pinned)
	}
	return {
		detected: all,
		of(member) {
			const id = namedAccount(member)
			if (id === undefined) return usual.find((item) => item.entry.id === member.id) ?? null
			const next = found.get(id)
			return next && !(next instanceof AccountUnavailableError) ? next : null
		},
		unavailable(member) {
			const id = namedAccount(member)
			const next = id === undefined ? undefined : found.get(id)
			return next instanceof AccountUnavailableError ? next.message : undefined
		},
	}
}
