/**
 * The Microsoft 365 Copilot sign-in, kept on this machine.
 *
 * One private file, `m365-credential.json` in Namzu's home, apart from `credentials.json`. Older
 * Namzu builds rewrite `credentials.json` from a fixed list of keys and would erase one they do
 * not know; a file of its own survives them (the Google key file is the precedent). The file is
 * written the way the other stores are: verified private before a byte goes in, published by a
 * rename, under the store lock, and read back only when it is a real file owned by this account.
 *
 * The refresh token rotates, so a change is a compare-and-swap: a writer that refreshed from a
 * token another process already replaced is told so and keeps the newer one.
 */

import { lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { namzuHomePath } from '../../state/home.js'
import {
	CredentialStoreError,
	credentialEntryAbsent,
	protectCredentialParentOnWindows,
	restrictToOwner,
	withCredentialStoreLock,
	writeCredentialBodyUnlocked,
} from '../credential-store.js'
import { clearPendingLogin } from '../pending-login.js'

export const M365_CREDENTIAL_VERSION = 1 as const

export interface StoredM365Credential {
	readonly accessToken: string
	readonly refreshToken: string
	/** Epoch milliseconds. */
	readonly expiresAt: number
	/** The directory (tenant) the account belongs to. Refresh goes to this tenant's endpoint. */
	readonly tenantId: string
	/** What the Settings row calls the account: the sign-in name, or the display name. */
	readonly account: string
	readonly scopes: readonly string[]
	/** Epoch milliseconds of the sign-in that created this record (kept across refreshes). */
	readonly signedInAt: number
}

export type ConditionalM365Write =
	| { readonly replaced: true; readonly current: StoredM365Credential }
	| { readonly replaced: false; readonly current: StoredM365Credential | null }

export function m365CredentialPath(home?: string): string {
	return join(namzuHomePath(home), 'm365-credential.json')
}

function parse(value: unknown): StoredM365Credential | null {
	if (typeof value !== 'object' || value === null) return null
	const record = value as Record<string, unknown>
	if (record.version !== M365_CREDENTIAL_VERSION) return null
	const { accessToken, refreshToken, expiresAt, tenantId, account, scopes, signedInAt } = record
	if (
		typeof accessToken !== 'string' ||
		!accessToken ||
		typeof refreshToken !== 'string' ||
		!refreshToken ||
		typeof expiresAt !== 'number' ||
		!Number.isFinite(expiresAt) ||
		typeof tenantId !== 'string' ||
		!tenantId ||
		typeof account !== 'string' ||
		typeof signedInAt !== 'number' ||
		!Array.isArray(scopes) ||
		!scopes.every((scope) => typeof scope === 'string')
	)
		return null
	return {
		accessToken,
		refreshToken,
		expiresAt,
		tenantId,
		account,
		scopes: scopes as string[],
		signedInAt,
	}
}

/** The stored sign-in, or null when there is none, it is not a plain private file, or it is damaged. */
export function readStoredM365Credential(home?: string): StoredM365Credential | null {
	const path = m365CredentialPath(home)
	if (credentialEntryAbsent(path)) return null
	try {
		protectCredentialParentOnWindows(path)
		const entry = lstatSync(path)
		if (!entry.isFile() || entry.isSymbolicLink()) return null
		restrictToOwner(path)
		return parse(JSON.parse(readFileSync(path, 'utf8')))
	} catch {
		return null
	}
}

function body(credential: StoredM365Credential): string {
	return `${JSON.stringify({ version: M365_CREDENTIAL_VERSION, ...credential }, null, 2)}\n`
}

function same(left: StoredM365Credential | null, right: StoredM365Credential): boolean {
	return (
		left !== null &&
		left.accessToken === right.accessToken &&
		left.refreshToken === right.refreshToken &&
		left.expiresAt === right.expiresAt
	)
}

/** Store a fresh sign-in. Throws `CredentialStoreError` when the file cannot be proven private. */
export function writeStoredM365Credential(credential: StoredM365Credential, home?: string): string {
	const path = m365CredentialPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	return withCredentialStoreLock(path, () => writeCredentialBodyUnlocked(body(credential), path))
}

/** Replace the record only while it still holds `expected`; the answer carries what is stored. */
export function replaceStoredM365Credential(
	expected: StoredM365Credential,
	replacement: StoredM365Credential,
	home?: string,
): ConditionalM365Write {
	const path = m365CredentialPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	return withCredentialStoreLock(path, () => {
		const current = readStoredM365Credential(home)
		if (!same(current, expected)) return { replaced: false, current }
		writeCredentialBodyUnlocked(body(replacement), path)
		return { replaced: true, current: replacement }
	})
}

/** Sign out: remove the file. Returns whether there was one. */
export function clearStoredM365Credential(home?: string): boolean {
	const path = m365CredentialPath(home)
	// A sign-in kept for `--code` holds the verifier of an attempt; signing out ends it too.
	clearPendingLogin(home, 'm365copilot')
	if (credentialEntryAbsent(path)) return false
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
	return withCredentialStoreLock(path, () => {
		if (credentialEntryAbsent(path)) return false
		try {
			rmSync(path, { force: true })
		} catch (error) {
			throw new CredentialStoreError(
				`could not remove ${path}: ${error instanceof Error ? error.message : String(error)}`,
			)
		}
		return true
	})
}
