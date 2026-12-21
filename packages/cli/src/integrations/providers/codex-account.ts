/**
 * Reader for a Codex account that owns a private `CODEX_HOME`.
 *
 * A directory under `<NAMZU_HOME>/accounts/codex/<label>` holds the
 * `auth.json` that the official `codex login` wrote when it ran with
 * `CODEX_HOME` pointing there. Namzu is that directory's only reader, so it may
 * refresh the tokens in place. The pieces are the ones the single stored Codex
 * sign-in already uses: `readCodexCredentialFile` for the file shape,
 * `requestCodexRefresh` (the refresh call `ensureFreshStoredCodexCredential`
 * makes) for the grant, and the SDK's per-account refresh lock around the whole
 * read-refresh-write so two processes never spend one refresh token twice. The
 * rules every renewal follows are in `sign-in-renewal.ts`; the lock file is made
 * beside `auth.json`, so holding it also shows that the folder takes a new file.
 */

import {
	closeSync,
	fsyncSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import {
	type AccountCredentialReaders,
	CredentialWithdrawnError as AccountCredentialWithdrawnError,
	type ResolvedAccountCredential,
	withAccountRefreshLock,
} from '@namzu/sdk'
import { temporaryNameFor } from '../../temp-name.js'

import {
	codexCredentialIsDue,
	codexCredentialStillWorks,
	requestCodexRefresh,
} from './codex-oauth.js'
import {
	type CodexOAuthCredential,
	codexCredentialFromTokens,
	readCodexCredentialFile,
} from './harness-credentials.js'
import { CredentialRefreshRejectedError, CredentialWithdrawnError } from './oauth.js'
import {
	LOCK_ATTEMPTS,
	LOCK_ATTEMPTS_WHILE_USABLE,
	LOCK_PAUSE_MS,
	spendAndSave,
	waitUnlessCancelled,
} from './sign-in-renewal.js'

const MAX_AUTH_FILE_BYTES = 1024 * 1024

export interface CodexAccountReaderOptions {
	readonly fetch?: typeof fetch
	readonly authOrigin?: string
	readonly now?: () => number
	/** Waits between attempts to take the refresh lock; injected so a test never depends on the clock. */
	readonly wait?: (attempt: number) => Promise<void>
	/** How many times to try the refresh lock. A holder may be mid-refresh over the network. */
	readonly lockAttempts?: number
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null
}

function same(left: CodexOAuthCredential, right: CodexOAuthCredential): boolean {
	return left.accessToken === right.accessToken && left.refreshToken === right.refreshToken
}

function resolved(credential: CodexOAuthCredential): ResolvedAccountCredential {
	return {
		kind: 'oauth',
		accessToken: credential.accessToken,
		accountId: credential.accountId,
		...(credential.expiresAt === undefined ? {} : { expiresAt: credential.expiresAt }),
	}
}

/**
 * Replace the token fields of `path` with `replacement`, keeping every other
 * field of the file. The file is re-read first: if its tokens are no longer
 * `expected`, someone else rotated them and their file wins.
 */
function publish(
	path: string,
	expected: CodexOAuthCredential,
	replacement: CodexOAuthCredential,
	now: number,
): CodexOAuthCredential {
	const beforeWrite = readCodexCredentialFile(path)
	if (!beforeWrite || !same(beforeWrite, expected)) {
		if (!beforeWrite) throw new CredentialWithdrawnError()
		return beforeWrite
	}
	const info = statSync(path)
	if (!info.isFile() || info.size > MAX_AUTH_FILE_BYTES) throw new CredentialWithdrawnError()
	const root = asRecord(JSON.parse(readFileSync(path, 'utf8')))
	const tokens = asRecord(root?.tokens)
	if (!root || !tokens) throw new CredentialWithdrawnError()
	const updated = {
		...root,
		tokens: {
			...tokens,
			access_token: replacement.accessToken,
			...(replacement.refreshToken === undefined
				? {}
				: { refresh_token: replacement.refreshToken }),
		},
		last_refresh: new Date(now).toISOString(),
	}
	const temporary = temporaryNameFor(path)
	const fd = openSync(temporary, 'wx', 0o600)
	try {
		writeSync(fd, `${JSON.stringify(updated, null, 2)}\n`)
		fsyncSync(fd)
		closeSync(fd)
		renameSync(temporary, path)
	} catch (error) {
		try {
			closeSync(fd)
		} catch {
			// Already closed above; the original failure is the one to report.
		}
		try {
			unlinkSync(temporary)
		} catch {
			// A successful rename has consumed the temporary name.
		}
		throw error
	}
	return replacement
}

/**
 * The `codexHome` reader for `createAccountRegistry({ readers })`. A missing or
 * unusable `auth.json`, a refresh the server refuses, and a successor that
 * belongs to a different ChatGPT account all surface as the SDK's
 * `CredentialWithdrawnError` so the host can offer another account.
 */
export function createCodexHomeReader(
	options: CodexAccountReaderOptions = {},
): NonNullable<AccountCredentialReaders['codexHome']> {
	return async (account, signal) => {
		signal.throwIfAborted()
		const path = join(account.source.dir, 'auth.json')
		const withdrawn = (message: string) => new AccountCredentialWithdrawnError(account.id, message)
		const usable = (): CodexOAuthCredential | undefined => {
			const held = readCodexCredentialFile(path)
			const now = options.now?.() ?? Date.now()
			return held && codexCredentialStillWorks(held, now) ? held : undefined
		}
		const renew = async (): Promise<ResolvedAccountCredential> => {
			const current = readCodexCredentialFile(path)
			if (!current) {
				throw withdrawn(
					'This Codex account has no usable sign-in. Add it again with the Codex sign-in.',
				)
			}
			const now = options.now?.() ?? Date.now()
			if (!codexCredentialIsDue(current, now)) return resolved(current)
			// The last moment a cancel can still stop the renewal.
			signal.throwIfAborted()
			return resolved(
				await spendAndSave(
					{ lockPath: path, refreshToken: current.refreshToken ?? '' },
					async () => {
						const refreshed = await requestCodexRefresh(current, options)
						// The refresh call stamps the successor with the account it was asked
						// for, so a token that names another account is only visible in its claims.
						const claimed = codexCredentialFromTokens({ accessToken: refreshed.accessToken })
						if (claimed && claimed.accountId !== current.accountId) {
							throw withdrawn(
								'The refreshed sign-in belongs to a different account. Add this account again.',
							)
						}
						return refreshed
					},
					(refreshed) => publish(path, current, refreshed, now),
				),
			)
		}
		const work = withAccountRefreshLock(account.source.dir, renew, {
			attempts: options.lockAttempts ?? (usable() ? LOCK_ATTEMPTS_WHILE_USABLE : LOCK_ATTEMPTS),
			// Nothing is spent while waiting for the lock, so a cancel ends that wait.
			wait: options.wait ?? (() => pause(LOCK_PAUSE_MS, undefined, { signal })),
		}).catch((error: unknown) => {
			if (error instanceof AccountCredentialWithdrawnError) throw error
			if (
				error instanceof CredentialWithdrawnError ||
				error instanceof CredentialRefreshRejectedError
			) {
				throw withdrawn(error.message)
			}
			// Not renewed now (a busy lock, no connection), but the token it was for still works.
			const held = usable()
			if (held) return resolved(held)
			throw error
		})
		return waitUnlessCancelled(work, signal)
	}
}
