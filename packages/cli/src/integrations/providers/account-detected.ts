/**
 * The sign-in a named account gives a provider, in the shape discovery reports the usual one.
 *
 * Discovery only sees the usual sign-in. Everything that asks a provider a question on behalf of a
 * conversation bound to another account (its turns, its model list, its reasoning levels) has to
 * put that account's credential in first, or it is answered for the wrong account.
 */

import { createHash } from 'node:crypto'
import { type Account, type ResolvedAccountCredential, parseAccountId } from '@namzu/sdk'

import { isDefaultAccountId } from '../accounts/binding.js'
import { type CliAccounts, openCliAccounts } from '../accounts/open.js'
import { heldCodexAccountCredential } from './codex-account.js'
import type { DetectedProvider } from './discover.js'
import type { ProviderId } from './registry.js'
import { isUnansweredRenewal } from './sign-in-renewal.js'

/** How long reading an account's credential may take. */
const ACCOUNT_READ_TIMEOUT_MS = 30_000

/** The detected entry for a provider signed in as one named account. */
export function accountEntry(
	entry: DetectedProvider['entry'],
	account: Account,
	resolved: ResolvedAccountCredential,
	accounts: CliAccounts,
): DetectedProvider {
	return {
		entry,
		source: { kind: 'session' },
		account: account.id,
		apiKey: resolved.accessToken,
		...(resolved.baseUrl !== undefined ? { baseUrl: resolved.baseUrl } : {}),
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
			`Namzu could not use the account ${account.label}. Sign in to it again, or choose another account.`,
			{ cause: err },
		)
	}
}
