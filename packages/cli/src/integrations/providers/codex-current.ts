import { type StoredCodexRefreshOptions, ensureFreshStoredCodexCredential } from './codex-oauth.js'
import type { DetectedProvider } from './discover.js'
import { readCodexCredentialFile } from './harness-credentials.js'

/** A ChatGPT plan sign-in that is current now. Never logged. */
export interface CurrentCodexCredential {
	readonly accessToken: string
	readonly accountId: string
}

/** A borrowed sign-in with less than this left is treated as expired, as chat does. */
const EXPIRY_MARGIN_MS = 60_000

/** A borrowed sign-in ran out and only its owner can renew it. Trying again cannot help. */
export class CodexSignInExpiredError extends Error {}

/**
 * The ChatGPT plan's current access token and account id, obtained the way the chat provider
 * obtains them for whichever source the sign-in came from: Namzu's own stored sign-in is renewed
 * under its lock, the Codex app's file is reread (it renews itself; an expired one says so), and any
 * other source uses what discovery read. Every caller that needs the plan outside chat (quick
 * decisions, image generation) goes through this, so none reads a credential file on its own.
 */
export async function readCurrentCodexCredential(
	found: DetectedProvider,
	signal: AbortSignal,
	refresh?: StoredCodexRefreshOptions,
): Promise<CurrentCodexCredential | undefined> {
	signal.throwIfAborted()
	if (!found.codex) return undefined
	// An `/auth` account is read through its own reader, never as the usual sign-in.
	if (found.codex.reread) {
		const account = await found.codex.reread(signal)
		return {
			accessToken: account.accessToken,
			accountId: account.accountId ?? found.codex.accountId,
		}
	}
	if (found.codex.origin === 'stored') {
		const credential = await ensureFreshStoredCodexCredential(signal, refresh)
		return { accessToken: credential.accessToken, accountId: credential.accountId }
	}
	if (found.source.kind === 'codex-file') {
		const credential = readCodexCredentialFile(found.source.path)
		if (!credential) return undefined
		if (credential.expiresAt !== undefined && credential.expiresAt - Date.now() <= EXPIRY_MARGIN_MS)
			throw new CodexSignInExpiredError(
				'The Codex sign-in on this computer has expired. Run `codex login` to refresh it.',
			)
		return { accessToken: credential.accessToken, accountId: credential.accountId }
	}
	if (found.apiKey === undefined) return undefined
	const expiresAt = found.codex.expiresAt
	if (expiresAt !== undefined && expiresAt - Date.now() <= EXPIRY_MARGIN_MS)
		throw new CodexSignInExpiredError(
			'The ChatGPT sign-in on this computer has expired. Sign in again.',
		)
	return { accessToken: found.apiKey, accountId: found.codex.accountId }
}
