import { readCurrentCodexCredential } from './codex-current.js'
import { codexCredentialIsDue } from './codex-oauth.js'
import type { DetectedProvider } from './discover.js'
import { codexCredentialFromTokens } from './harness-credentials.js'
import {
	CredentialWithdrawnError,
	ensureFreshAnthropicCredential,
	readSubscriptionCredential,
} from './oauth.js'
import { CLAUDE_NOT_RENEWED, SignInRenewalError } from './sign-in-renewal.js'

/** The ChatGPT sign-in discovery found, read again (and renewed, when it is Namzu's own) once it is due. */
async function currentCodex(
	detected: DetectedProvider,
	codex: NonNullable<DetectedProvider['codex']>,
	signal: AbortSignal,
): Promise<DetectedProvider> {
	const accessToken = detected.apiKey ?? ''
	if (!codexCredentialIsDue({ accessToken, expiresAt: codex.expiresAt })) return detected
	const current = await readCurrentCodexCredential(detected, signal)
	if (!current) {
		throw new CredentialWithdrawnError(
			'You are signed out of ChatGPT. Run /login to sign in again.',
		)
	}
	return {
		...detected,
		apiKey: current.accessToken,
		codex: {
			...codex,
			accountId: current.accountId,
			expiresAt: codexCredentialFromTokens(current)?.expiresAt,
		},
	}
}

/** Serialize rotations and reread the admitted owner when an auxiliary client is built. */
export function createCurrentCredentialReader() {
	let tail: Promise<void> = Promise.resolve()
	return (
		detected: DetectedProvider | null,
		signal?: AbortSignal,
	): Promise<DetectedProvider | null> => {
		if (detected?.entry.id === 'codex' && detected.codex) {
			return currentCodex(detected, detected.codex, signal ?? new AbortController().signal)
		}
		if (detected?.entry.id !== 'anthropic' || !detected.oauth) {
			signal?.throwIfAborted()
			return Promise.resolve(detected)
		}
		const oauth = detected.oauth
		const work = tail.then(async () => {
			signal?.throwIfAborted()
			const origin = oauth.origin ?? 'keychain'
			const credential = readSubscriptionCredential(origin, oauth.sourcePath)
			if (!credential) throw new CredentialWithdrawnError()
			// Keychain credentials remain owner-refreshed; only reread that source.
			let unanswered = false
			const current =
				origin === 'keychain'
					? credential
					: await ensureFreshAnthropicCredential(
							credential.accessToken,
							{ ...oauth, ...credential, origin },
							signal,
							undefined,
							() => {
								unanswered = true
							},
						)
			signal?.throwIfAborted()
			if (current.expiresAt !== undefined && current.expiresAt <= Date.now()) {
				// A sign-in Namzu keeps itself that did not renew has not been withdrawn: the renewal
				// did not get an answer (offline, a timeout, a server error). Say that, not "sign in again".
				if (origin !== 'keychain') {
					throw new SignInRenewalError(CLAUDE_NOT_RENEWED, { unanswered })
				}
				throw new CredentialWithdrawnError(
					'The subscription credential is still expired after renewal. Retry when its owner has refreshed it, or sign in with /login.',
				)
			}
			return {
				...detected,
				apiKey: current.accessToken,
				oauth: {
					origin,
					sourcePath: oauth.sourcePath,
					refreshToken: current.refreshToken,
					expiresAt: current.expiresAt,
					scopes: current.scopes,
				},
			}
		})
		tail = work.then(
			() => {},
			() => {},
		)
		return work
	}
}
