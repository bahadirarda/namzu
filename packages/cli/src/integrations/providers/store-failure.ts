/**
 * What a person is told when a sign-in was obtained but could not be stored privately, and what the
 * engine's own log keeps. One place for every sign-in (Claude, ChatGPT, Microsoft 365), so each names
 * the cause class the same way. Nothing here carries a secret.
 */

import { cliLogger } from '../../logging.js'
import { type CredentialFailureReason, CredentialStoreError } from './credential-store.js'

/** One plain, secret-free sentence naming the class of cause. Nothing was kept in every case. */
export function storeFailureSentence(
	reason: CredentialFailureReason,
	folder: string,
	lead = 'Signed in',
): string {
	const tail = 'Nothing was kept.'
	switch (reason) {
		case 'acl-timeout':
			return `${lead}, but Windows did not finish securing the sign-in folder (${folder}) in time. ${tail} Try the sign-in again.`
		case 'acl-failed':
		case 'acl-unreadable':
		case 'account-unknown':
			return `${lead}, but Windows would not confirm that the sign-in folder (${folder}) is private. ${tail} Try the sign-in again.`
		case 'foreign-grant':
			return `${lead}, but another account can open the sign-in folder (${folder}). ${tail} Remove that account from the folder's Security tab and sign in again.`
		case 'inherits':
		case 'no-access':
			return `${lead}, but the access list of the sign-in folder (${folder}) is not one Namzu can keep a sign-in in. ${tail}`
		case 'lock-held':
		case 'lock-failed':
			return `${lead}, but a sign-in is already being saved (or an earlier save did not finish). ${tail} Try again in a moment.`
		case 'not-a-directory':
			return `${lead}, but ${folder} is not a plain folder. ${tail}`
		case 'storage-off':
			return `${lead}, but it was not stored because credential storage is turned off (NAMZU_CREDENTIAL_STORE=none). Nothing was kept; use an environment variable instead.`
		case 'os-store-unavailable':
			return `${lead}, but the operating system store (NAMZU_CREDENTIAL_STORE=os) could not be used. On Windows it needs the Windows helper that Namzu Desktop installs; on macOS and Linux it needs the Keychain or the Secret Service to be reachable (`namzu auth status` names the cause). Nothing was kept and no plain file was written; set NAMZU_CREDENTIAL_STORE=file to keep a plain file instead.`
		case 'write-failed':
			return `${lead}, but the sign-in file could not be written in ${folder}. ${tail}`
		default:
			return `${lead}, but the sign-in could not be stored privately (${folder}). ${tail}`
	}
}

/**
 * Log why a sign-in was not stored (the Desktop app keeps the engine's warnings and errors) and
 * return the sentence for the person. A store error never carries a secret; any other error is named
 * by its class and code only.
 */
export function reportStoreFailure(
	error: unknown,
	options: { readonly sign: string; readonly folder: string; readonly lead?: string },
): string {
	const reason: CredentialFailureReason =
		error instanceof CredentialStoreError ? error.reason : 'other'
	const detail =
		error instanceof CredentialStoreError
			? error.message
			: `${error instanceof Error ? error.name : 'error'}${
					typeof (error as NodeJS.ErrnoException | undefined)?.code === 'string'
						? ` ${(error as NodeJS.ErrnoException).code}`
						: ''
				}`
	cliLogger().warn('sign-in was not stored', {
		'namzu.credential.store.sign': options.sign,
		'namzu.credential.store.reason': reason,
		'exception.message': detail,
	})
	return storeFailureSentence(reason, options.folder, options.lead)
}
