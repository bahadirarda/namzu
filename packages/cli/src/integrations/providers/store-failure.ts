/**
 * What a person is told when a sign-in was obtained but could not be stored privately, and what the
 * engine's own log keeps. One place for every sign-in (Claude, ChatGPT, Microsoft 365), so each names
 * the cause class the same way. Nothing here carries a secret.
 */

import { cliLogger } from '../../logging.js'
import { checkSignInWritable } from '../credentials/index.js'
import { CREDENTIAL_STORE_ENV, credentialStoreSelection } from '../credentials/mode.js'
import type { SwappableVaultKind } from '../credentials/vault.js'
import { namzuHomePath } from '../state/home.js'
import {
	type CredentialFailureReason,
	CredentialStoreError,
	credentialWorkFolder,
	credentialsPath,
} from './credential-store.js'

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
			return `${lead}, but the operating system store (NAMZU_CREDENTIAL_STORE=os) could not be used. On Windows it needs the Windows helper that Namzu Desktop installs; on macOS and Linux it needs the Keychain or the Secret Service to be reachable (namzu auth status names the cause). Nothing was kept and no plain file was written; set NAMZU_CREDENTIAL_STORE=file to keep a plain file instead.`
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

/** A sign-in that was not begun because its result could not be kept. The message is for the person. */
export class SignInNotStartedError extends Error {
	override readonly name = 'SignInNotStartedError'
}

/** The one sentence for a sign-in asked for while credential storage is switched off. */
export function storageOffSentence(): string {
	const where =
		credentialStoreSelection().source === 'environment'
			? `${CREDENTIAL_STORE_ENV}=none`
			: 'the credentialStore setting is none'
	return `Credential storage is switched off (${where}), so a sign-in could not be kept. Switch it on, or use an API key from an environment variable.`
}

function notKeptSentence(error: CredentialStoreError, home: string | undefined): string {
	switch (error.reason) {
		case 'storage-off':
			return storageOffSentence()
		case 'lock-held':
			return `Another Namzu is using the sign-in store. Try again in a moment.${
				error.lockPath ? ` If no other Namzu is running, delete ${error.lockPath}.` : ''
			}`
		case 'os-store-unavailable':
			return `The operating system store (${CREDENTIAL_STORE_ENV}=os) cannot be used now, so a sign-in could not be kept. Run namzu auth status to see why, or choose file instead of os.`
		case 'write-failed':
		case 'lock-failed':
		case 'not-a-directory':
			return `Namzu cannot write in its own folder, ${namzuHomePath(home)}, so a sign-in could not be kept. Check who may write there and the free space on the disk.`
		default:
			return `Namzu could not confirm that ${credentialWorkFolder(credentialsPath(home))} is private to your account, so a sign-in could not be kept there.${
				error.transient ? ' Try again in a moment.' : ''
			}`
	}
}

/**
 * Refuse a sign-in whose result could not be kept, before anything is sent or a browser opens. Throws
 * `SignInNotStartedError`.
 */
export function requireSignInStorage(kind: SwappableVaultKind, home?: string): void {
	try {
		checkSignInWritable(kind, { home })
	} catch (error) {
		const refusal =
			error instanceof CredentialStoreError
				? error
				: new CredentialStoreError('could not prepare the store', { reason: 'write-failed' })
		cliLogger().debug('sign-in was not started', {
			'namzu.credential.store.sign': kind,
			'namzu.credential.store.reason': refusal.reason,
		})
		throw new SignInNotStartedError(notKeptSentence(refusal, home))
	}
}
