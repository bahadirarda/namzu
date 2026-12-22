/**
 * The credential vault: one interface for the sign-ins and keys Namzu stores itself.
 *
 * What it is for: every place that keeps or reads a stored sign-in goes through it, so there is one
 * answer to "where does this live" and one place to turn storage off. It is deliberately small and
 * synchronous, like the stores it wraps. A backend decides how an entry is kept; the vault never
 * decides what a sign-in means.
 *
 * Backends in this build:
 *  - `file`: today's owner-only files, unchanged (same paths, locks, proofs and errors).
 *  - `memory`: entries in this process only (tests, and a way to hold a sign-in that must not reach disk).
 *  - `os`: the macOS Keychain or the Linux Secret Service, chosen on purpose (on Windows the choice
 *    selects `dpapi`).
 *  - `none`: storage is off; nothing is kept and nothing is read.
 *  - `dpapi`: Windows only. Each entry is protected with Windows data protection (current user) by the
 *    Windows helper and kept as a file in the private secrets folder.
 *
 * Nothing in this module carries a secret except the values handed to and from `get` and `put`.
 */

import type { OAuthRecord as McpOAuthRecord } from '../mcp/oauth-store.js'
import type { StoredCodexCredential } from '../providers/credential-store.js'
import type { AgentOAuthCredential } from '../providers/keychain.js'
import type { StoredM365Credential } from '../providers/m365/credential.js'

/** The kinds of entry the vault keeps, and the value each holds. */
export interface VaultValues {
	/** Namzu's own Claude subscription sign-in. */
	'claude-sign-in': AgentOAuthCredential
	/** Namzu's own ChatGPT (Codex) subscription sign-in. */
	'chatgpt-sign-in': StoredCodexCredential
	/** The Microsoft 365 Copilot sign-in. */
	'm365-sign-in': StoredM365Credential
	/** A typed API key; the name is the provider id. */
	'api-key': string
	/** The Google (Gemini) API key. */
	'gemini-api-key': string
	/** One MCP server's sign-in state; the name is the server's address. */
	'mcp-oauth': McpOAuthRecord
}

export type VaultKind = keyof VaultValues

/** Kinds whose entries are told apart by a name (a provider id, a server address). */
export type NamedVaultKind = 'api-key' | 'mcp-oauth'

/** Kinds that hold a rotating token a refresher replaces by compare-and-swap. */
export type SwappableVaultKind = 'claude-sign-in' | 'chatgpt-sign-in' | 'm365-sign-in'

export type VaultBackendId = 'file' | 'memory' | 'os' | 'none' | 'dpapi'

/**
 * How an entry is protected where it lives, in the words `namzu auth status` uses.
 *  - `owner-only-file`: a plain file only this account can open (mode 0600, or an access list on Windows)
 *  - `process-memory`: held in this process only
 *  - `windows-dpapi`: encrypted with Windows data protection for this account, kept as a file
 *  - `os-keychain`: the macOS Keychain (a large value is in an encrypted file, its key in the Keychain)
 *  - `os-secret-service`: the Linux Secret Service (the same overflow arrangement)
 */
export type VaultProtection =
	| 'owner-only-file'
	| 'process-memory'
	| 'windows-dpapi'
	| 'os-keychain'
	| 'os-secret-service'

/** Where one entry lives. Never carries a secret. */
export interface VaultLocation {
	readonly backend: Exclude<VaultBackendId, 'none'>
	readonly protection: VaultProtection
	/** The file, or `null` for memory. For an OS store, the encrypted file when the value is too large to keep inline. */
	readonly path: string | null
	/** `desktop` when the entry is Namzu Desktop's, read in place from Windows. */
	readonly shared: 'desktop' | null
}

/** The outcome of a compare-and-swap: the entry now held is `current`. */
export type VaultSwap<V> =
	| { readonly replaced: true; readonly current: V }
	| { readonly replaced: false; readonly current: V | null }

/** `usable`: read fine. `unreadable`: there, but not readable right now. `absent`: not there. */
export type VaultInspection = 'usable' | 'unreadable' | 'absent'

export interface CredentialVault {
	readonly backend: VaultBackendId

	/** The entry, or `null` when there is none, it is unreadable, or storage is off. Never throws for absence. */
	get<K extends VaultKind>(kind: K, name?: string): VaultValues[K] | null
	/**
	 * Keep an entry, replacing any held one. Returns where it went (`null` for memory).
	 * Throws `CredentialStoreError` when it cannot be kept (privately, on a file backend) or storage is off.
	 */
	put<K extends VaultKind>(kind: K, value: VaultValues[K], name?: string): string | null
	/**
	 * Remove an entry. Absence is not an error. Returns false only when the backend can tell that
	 * nothing was held; a store that cannot say without an extra read answers true once it is gone.
	 */
	remove(kind: VaultKind, name?: string): boolean
	/** Remove an entry only while it still holds `expected` (a string kind). Returns whether it was removed. */
	removeIf(kind: 'api-key' | 'gemini-api-key', expected: string, name?: string): boolean
	/** Remove every entry of a family in one store change: both subscription sign-ins, or every typed key. */
	removeAll(family: 'sign-ins' | 'api-keys'): void
	/**
	 * Replace the entry only while it still holds `expected` (compare-and-swap), so a refresher that
	 * lost a race keeps the winner's token. The answer carries what is held now.
	 */
	replaceIf<K extends SwappableVaultKind>(
		kind: K,
		expected: VaultValues[K],
		replacement: VaultValues[K],
	): VaultSwap<VaultValues[K]>
	/**
	 * Prove that an entry could be kept now, and change nothing. Throws the `CredentialStoreError`
	 * `put` or `replaceIf` would throw. Asked before a browser is opened for a sign-in and before a
	 * refresh token is spent; `held` is the entry about to be renewed.
	 */
	checkWritable<K extends SwappableVaultKind>(kind: K, held?: VaultValues[K]): void
	/** Every typed key at once, from one read. */
	readAll(kind: 'api-key'): Readonly<Record<string, string>>
	/** The names held for a named kind, never a value. */
	list(kind: NamedVaultKind): string[]
	/** Whether an entry can be read, without handing it over. */
	inspect(kind: VaultKind, name?: string): VaultInspection
	/** Where an entry lives, or `null` when none is held. */
	where(kind: VaultKind, name?: string): VaultLocation | null
}

/**
 * The words for where an entry lives, shared by `namzu auth status` and the Desktop Settings rows.
 * A path is named only for a file; nothing here is a secret.
 */
export function storedInSentence(where: VaultLocation): string {
	if (where.protection === 'process-memory') return 'in memory only (not saved to disk)'
	if (where.protection === 'windows-dpapi') {
		return `Windows credential protection (DPAPI), file ${where.path}`
	}
	if (where.protection === 'os-keychain' || where.protection === 'os-secret-service') {
		const store = where.protection === 'os-keychain' ? 'macOS Keychain' : 'Secret Service'
		return where.path === null
			? store
			: `${store}, with the larger part encrypted in ${where.path} and its key in the ${store}`
	}
	const place =
		where.shared === 'desktop' ? `${where.path} (Namzu Desktop's file on Windows)` : where.path
	return `plain file, owner-only (${place})`
}

/** The one line `namzu auth status` ends with, so the plain-file fact is never hidden. */
export const PLAIN_FILE_NOTE =
	'This build keeps sign-ins in a plain file only your account can open. They are not encrypted.'

/** What `namzu auth status` ends with when the operating system's store is the one chosen. */
export const OS_STORE_NOTE =
	"This build keeps sign-ins in your operating system's own store, as you chose (NAMZU_CREDENTIAL_STORE=os), and writes no plain file for them. On macOS and Linux a value too large for the store is kept encrypted in a file, with its key in the store."
