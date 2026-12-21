/**
 * The Microsoft 365 Copilot sign-in, kept on this machine.
 *
 * One private file, `m365-credential.json` in the `secrets` folder of Namzu's home, apart from
 * `credentials.json`. The folder is small and holds only secrets, so proving it private on Windows
 * (an ACL change that Windows pushes through everything below the folder) never walks the home with
 * its sessions and caches. Before 68.15 the file sat in the home itself; a file left there is moved
 * on first use. Older
 * Namzu builds rewrite `credentials.json` from a fixed list of keys and would erase one they do
 * not know; a file of its own survives them (the Google key file is the precedent). The file is
 * written the way the other stores are: verified private before a byte goes in, published by a
 * rename, under the store lock, and read back only when it is a real file owned by this account.
 *
 * The refresh token rotates, so a change is a compare-and-swap: a writer that refreshed from a
 * token another process already replaced is told so and keeps the newer one.
 */

import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { platform } from 'node:os'
import { dirname, join } from 'node:path'

import { namzuHomePath } from '../../state/home.js'
import {
	CredentialStoreError,
	credentialEntryAbsent,
	probeCredentialWriteUnlocked,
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

/** The private folder that holds the sign-in. Never the home itself: see the file comment. */
export function m365CredentialFolder(home?: string): string {
	return join(namzuHomePath(home), 'secrets')
}

export function m365CredentialPath(home?: string): string {
	return join(m365CredentialFolder(home), 'm365-credential.json')
}

/** Where builds before the folder kept the file: the home itself. Read once, then removed. */
export function legacyM365CredentialPath(home?: string): string {
	return join(namzuHomePath(home), 'm365-credential.json')
}

/**
 * Create the folder and refuse anything that is not a real folder. On Windows the privacy proof is
 * made under the store lock (`protectCredentialParentOnWindows`); elsewhere the mode is read back here.
 */
function ensureCredentialFolder(path: string): void {
	const folder = dirname(path)
	mkdirSync(folder, { recursive: true, mode: 0o700 })
	const entry = lstatSync(folder)
	if (entry.isSymbolicLink() || !entry.isDirectory()) {
		throw new CredentialStoreError(`credential directory must be a real directory: ${folder}`, {
			reason: 'not-a-directory',
		})
	}
	if (platform() !== 'win32') {
		chmodSync(folder, 0o700)
		restrictToOwner(folder)
	}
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

/** Read one file after the proofs; null when it is absent, not a plain private file, or damaged. */
function readAt(path: string, proveParent: boolean): StoredM365Credential | null {
	if (credentialEntryAbsent(path)) return null
	try {
		if (proveParent) protectCredentialParentOnWindows(path)
		const entry = lstatSync(path)
		if (!entry.isFile() || entry.isSymbolicLink()) return null
		restrictToOwner(path)
		return parse(JSON.parse(readFileSync(path, 'utf8')))
	} catch {
		return null
	}
}

/**
 * Move a sign-in an earlier build left in the home into the folder, and remove the old file.
 * The old file is proved private on its own (never its folder: that is the whole home) before a
 * byte of it is trusted. A newer file in the folder wins and the old one is just removed. When the
 * move cannot be made (the folder cannot be proved private now) the old sign-in is still returned,
 * and the old file stays for the next try. Never takes the store lock itself: callers inside it
 * read with `readAt`.
 */
function migrateLegacy(home?: string): StoredM365Credential | null {
	const legacy = legacyM365CredentialPath(home)
	if (credentialEntryAbsent(legacy)) return null
	const path = m365CredentialPath(home)
	if (!credentialEntryAbsent(path)) {
		try {
			rmSync(legacy, { force: true })
		} catch {
			// A leftover that cannot be removed now is removed on a later start.
		}
		return null
	}
	const old = readAt(legacy, false)
	if (old === null) return null
	try {
		ensureCredentialFolder(path)
		withCredentialStoreLock(path, () => {
			if (credentialEntryAbsent(path)) writeCredentialBodyUnlocked(body(old), path)
		})
		rmSync(legacy, { force: true })
	} catch {
		// Kept where it is; the sign-in still works from the old file.
	}
	return old
}

/** The stored sign-in, or null when there is none, it is not a plain private file, or it is damaged. */
export function readStoredM365Credential(home?: string): StoredM365Credential | null {
	const current = readAt(m365CredentialPath(home), true)
	if (current === null) return migrateLegacy(home)
	// The file in the folder wins; an old one beside it is only a stale copy.
	const legacy = legacyM365CredentialPath(home)
	if (!credentialEntryAbsent(legacy)) {
		try {
			rmSync(legacy, { force: true })
		} catch {
			// Removed on a later read.
		}
	}
	return current
}

function body(credential: StoredM365Credential): string {
	return `${JSON.stringify({ version: M365_CREDENTIAL_VERSION, ...credential }, null, 2)}\n`
}

export function sameM365Credential(
	left: StoredM365Credential | null,
	right: StoredM365Credential,
): boolean {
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
	ensureCredentialFolder(path)
	const stored = withCredentialStoreLock(path, () =>
		writeCredentialBodyUnlocked(body(credential), path),
	)
	// The new sign-in replaces any old one; the file an earlier build left in the home goes.
	try {
		rmSync(legacyM365CredentialPath(home), { force: true })
	} catch {
		// The new sign-in is stored; a leftover that cannot be removed now is dropped on a later read.
	}
	return stored
}

/** Replace the record only while it still holds `expected`; the answer carries what is stored. */
export function replaceStoredM365Credential(
	expected: StoredM365Credential,
	replacement: StoredM365Credential,
	home?: string,
): ConditionalM365Write {
	const path = m365CredentialPath(home)
	migrateLegacy(home)
	ensureCredentialFolder(path)
	return withCredentialStoreLock(path, () => {
		const current = readAt(path, false)
		if (!sameM365Credential(current, expected)) return { replaced: false, current }
		writeCredentialBodyUnlocked(body(replacement), path)
		return { replaced: true, current: replacement }
	})
}

/** Prove that a sign-in could be kept now, and change nothing. Throws what a write would throw. */
export function checkM365StoreWritable(home?: string): void {
	const path = m365CredentialPath(home)
	ensureCredentialFolder(path)
	withCredentialStoreLock(path, () => probeCredentialWriteUnlocked(path))
}

/** Sign out: remove the file. Returns whether there was one. */
export function clearStoredM365Credential(home?: string): boolean {
	const path = m365CredentialPath(home)
	// A sign-in kept for `--code` holds the verifier of an attempt; signing out ends it too.
	clearPendingLogin(home, 'm365copilot')
	// Whatever an earlier build left in the home goes too; signing out must not leave a sign-in behind.
	const legacy = legacyM365CredentialPath(home)
	const hadLegacy = !credentialEntryAbsent(legacy)
	if (hadLegacy) rmSync(legacy, { force: true })
	if (credentialEntryAbsent(path)) return hadLegacy
	ensureCredentialFolder(path)
	return withCredentialStoreLock(path, () => {
		if (credentialEntryAbsent(path)) return hadLegacy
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
