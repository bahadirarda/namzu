/**
 * `~/.namzu/credentials.json` — the subscription credential namzu obtained itself.
 *
 * ## Why a file, said as a choice rather than a default
 *
 * The durable home a credential deserves is the operating system's own secret
 * store. namzu does not have one. The helper next door reads the macOS login
 * Keychain and belongs to a DIFFERENT product's entry — namzu borrows a token
 * from it — so writing namzu's own secret there would file our secret under
 * somebody else's name. On the platform this was asked for the store is not
 * that one at all, and no cross-platform binding exists in this package.
 *
 * So the options were: ship no durable credential, bind a native store per
 * platform, or own a file. This owns a file, and pays for it by making the
 * file's protection a CHECKED property rather than an assumption:
 *
 *  - it is created `0600` from birth (`wx` + mode, never a world-readable
 *    window), inside a `0700` directory;
 *  - after writing, the protection is READ BACK and asserted;
 *  - if the assertion cannot be made, the file is deleted and the write
 *    throws. A credential store that cannot prove it is private is a worse
 *    outcome than no credential store, and refusing is the rule this
 *    repository already holds ("refuse do not degrade").
 *
 * The assertion is per-platform because the underlying protection is:
 *
 *  - POSIX: `chmod 0600`, then `stat` and require no group/other bits.
 *  - Windows: POSIX modes do not exist — `fs.chmod` there only toggles the
 *    read-only attribute, so a `0600` that "succeeded" would prove nothing.
 *    The equivalent is a discretionary ACL, so inheritance is removed and a
 *    full-control entry is granted to the current user's SID; the ACL is then
 *    saved back as SDDL and checked for access by that user. An existing
 *    LocalSystem grant is permitted; grants to other accounts are refused.
 *
 * ## What is in the file
 *
 *   { "version": 1,
 *     "subscription": { "accessToken", "refreshToken", "expiresAt", "scopes" },
 *     "codexSubscription": { "accessToken", "refreshToken", "expiresAt", "accountId" } }
 *
 * Each sibling is owned by Namzu's corresponding login flow and conditionally
 * refreshed in place. Credentials borrowed from Claude or Codex remain in
 * their owners' files/keychain and are never copied here.
 */

import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
	accessSync,
	chmodSync,
	closeSync,
	constants as fsConstants,
	fsyncSync,
	linkSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	truncateSync,
	writeFileSync,
	writeSync,
} from 'node:fs'
import { hostname, platform, tmpdir } from 'node:os'
import { basename, dirname, join, toNamespacedPath } from 'node:path'

import { createAccountRegistry, inspectFileLock, renameResilientSync } from '@namzu/sdk'

import { cliLogger } from '../../logging.js'
import { createAccountActivityStore } from '../accounts/activity.js'
import { namzuHomePath } from '../state/home.js'
import { readAccountKeys, readAccountStartupKey } from './account-keys.js'
import { desktopCredentialsPath } from './desktop-sign-in.js'
import type { AgentOAuthCredential } from './keychain.js'

const FILE_MODE = 0o600
const DIR_MODE = 0o700

export const CREDENTIALS_FILE_VERSION = 1 as const

/**
 * Why a credential could not be stored privately, as a fixed code a log line and a plain sentence can
 * share. Never free text, never anything derived from a secret.
 *
 *  - `acl-timeout`: a Windows helper (icacls) did not finish in time
 *  - `acl-failed`: a Windows helper failed outright
 *  - `acl-unreadable`: the access list could not be read back, so privacy is unestablished
 *  - `acl-unconfirmed`: the finished file could not be proved again after the rename, for a reason that
 *    may pass; it was kept (its temporary file was proved private and a rename keeps the list)
 *  - `account-unknown`: the current account's identifier could not be determined
 *  - `foreign-grant`: another account can open the folder or file
 *  - `inherits`: the folder or file still inherits permissions from its parent
 *  - `no-access`: the access list grants this account nothing
 *  - `lock-held`: another writer, or a leftover lock that could not be recovered, holds the store
 *  - `lock-failed`: the store lock could not be prepared
 *  - `not-a-directory`: the folder is not a real folder (a link, a file)
 *  - `write-failed`: the file could not be written or put in place
 *  - `storage-off`: credential storage is turned off (`NAMZU_CREDENTIAL_STORE=none`), so nothing was kept
 *  - `os-store-unavailable`: `NAMZU_CREDENTIAL_STORE=os` is set and the operating system's store cannot be
 *    used (on Windows, the helper that calls it is missing), so nothing was kept and no plain file was written
 *  - `other`: anything else
 */
export type CredentialFailureReason =
	| 'acl-timeout'
	| 'acl-failed'
	| 'acl-unreadable'
	| 'acl-unconfirmed'
	| 'account-unknown'
	| 'foreign-grant'
	| 'inherits'
	| 'no-access'
	| 'lock-held'
	| 'lock-failed'
	| 'not-a-directory'
	| 'write-failed'
	| 'storage-off'
	| 'os-store-unavailable'
	| 'other'

/** Thrown when a credential could not be stored *privately*. Never carries a secret. */
export class CredentialStoreError extends Error {
	override readonly name = 'CredentialStoreError'
	/** The cause class; `other` when the thrower did not name one. */
	readonly reason: CredentialFailureReason
	/**
	 * True when Windows did not answer (a helper timed out, an answer could not be read back) as
	 * opposed to answering that another account has access. The first is worth asking again; the
	 * second is not.
	 */
	readonly transient: boolean
	/** For `lock-held`: the lock file to remove when no other Namzu is running. */
	readonly lockPath: string | undefined
	constructor(
		message: string,
		options: {
			readonly transient?: boolean
			readonly reason?: CredentialFailureReason
			readonly lockPath?: string
		} = {},
	) {
		super(message)
		this.transient = options.transient === true
		this.reason = options.reason ?? 'other'
		this.lockPath = options.lockPath
	}
}

export type ConditionalCredentialWrite =
	| { readonly replaced: true; readonly current: AgentOAuthCredential }
	| { readonly replaced: false; readonly current: AgentOAuthCredential | null }

export interface StoredCodexCredential extends AgentOAuthCredential {
	readonly accountId: string
}

export type ConditionalCodexCredentialWrite =
	| { readonly replaced: true; readonly current: StoredCodexCredential }
	| {
			readonly replaced: false
			readonly current: StoredCodexCredential | null
	  }

interface CredentialDocument {
	readonly version: typeof CREDENTIALS_FILE_VERSION
	readonly subscription?: AgentOAuthCredential
	readonly codexSubscription?: StoredCodexCredential
}

export function credentialsPath(home?: string): string {
	return join(namzuHomePath(home), 'credentials.json')
}

/** Kept separate from subscriptions so older credentials.json writers cannot erase it. */
export function googleApiKeyPath(home?: string): string {
	return join(namzuHomePath(home), 'gemini-api-key.json')
}

/**
 * Whether no entry exists at `path`. Looking a name up opens no handle to a
 * file's data, so a missing credential is answered without first proving its
 * directory private: on Windows that proof is two processes, and discovery
 * asks about several files that usually do not exist. A file that exists is
 * still proved, directory first, before it is opened.
 */
export function credentialEntryAbsent(path: string): boolean {
	try {
		lstatSync(path)
		return false
	} catch (error) {
		return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
	}
}

/** Return only a Namzu-owned, private Gemini API key. Never read a symlink. */
export function readStoredGeminiApiKey(home?: string): string | null {
	return readOwnGeminiApiKey(home) ?? readAccountStartupKey('google', home)
}

/** The Gemini key file alone, without the account fallback. */
export function readOwnGeminiApiKey(home?: string): string | null {
	const path = googleApiKeyPath(home)
	if (credentialEntryAbsent(path)) return null
	try {
		const entry = lstatSync(path)
		if (!entry.isFile() || entry.isSymbolicLink()) return null
		// The file itself is proved, never the Namzu home: a file an older build wrote inherits the
		// home's list and is tightened in place here.
		restrictToOwner(path)
		const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
		if (typeof parsed !== 'object' || parsed === null) return null
		const record = parsed as Record<string, unknown>
		return record.version === 1 && typeof record.apiKey === 'string' && record.apiKey.trim()
			? record.apiKey
			: null
	} catch {
		return null
	}
}

/** Atomically publish a verified-private key after a usable Google session opens. */
export function writeStoredGeminiApiKey(apiKey: string, home?: string): string {
	if (!apiKey.trim()) throw new CredentialStoreError('Cannot store an empty Gemini API key.')
	const path = googleApiKeyPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	return withCredentialStoreLock(path, () =>
		writeCredentialBodyUnlocked(`${JSON.stringify({ version: 1, apiKey })}\n`, path),
	)
}

/**
 * Remove Namzu's Gemini key without changing environment or Gemini CLI credentials.
 * The account that holds the same key goes with it, because the account is the
 * only other place startup reads it from; accounts holding another key stay.
 * Accounts go first, so a failure leaves the key file and the sign-in in step.
 */
export function clearStoredGeminiApiKey(home?: string): void {
	const path = googleApiKeyPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	const startup = readOwnGeminiApiKey(home) ?? readAccountStartupKey('google', home)
	if (startup !== null) forgetAccountsHolding('google', startup, home)
	withCredentialStoreLock(path, () => rmSync(path, { force: true }))
}

/**
 * Remove the Gemini key file only when it still holds `expected`, under the
 * store lock. Returns whether it was removed. Used to retire a duplicate.
 */
export function clearStoredGeminiApiKeyIf(expected: string, home?: string): boolean {
	const path = googleApiKeyPath(home)
	return withCredentialStoreLock(path, () => {
		if (readOwnGeminiApiKey(home) !== expected) return false
		rmSync(path, { force: true })
		return true
	})
}

/**
 * Namzu-owned API keys a person pasted for a provider, one file for all of them.
 * Gemini keeps its own file above so older writers stay readable; every other
 * provider that accepts a typed key lives here, written with the same
 * verified-private protection. Environment variables still win in discovery.
 */
export function apiKeysPath(home?: string): string {
	return join(namzuHomePath(home), 'api-keys.json')
}

function readApiKeyDocument(home?: string): Record<string, string> {
	const path = apiKeysPath(home)
	if (credentialEntryAbsent(path)) return {}
	try {
		const entry = lstatSync(path)
		if (!entry.isFile() || entry.isSymbolicLink()) return {}
		restrictToOwner(path)
		// A read that fails for a moment (a lock, a rename in flight) is tried again, not taken
		// for a missing key.
		const read = readCredentialFile(path)
		if (read.kind !== 'parsed') return {}
		const parsed = read.value
		if (typeof parsed !== 'object' || parsed === null) return {}
		const record = parsed as { version?: unknown; keys?: unknown }
		if (record.version !== 1 || typeof record.keys !== 'object' || record.keys === null) return {}
		const keys: Record<string, string> = Object.create(null)
		for (const [id, value] of Object.entries(record.keys as Record<string, unknown>))
			if (typeof value === 'string' && value.trim()) keys[id] = value
		return keys
	} catch {
		return {}
	}
}

/** Every key in `api-keys.json` alone, from one read, without the account fallback. Never throws. */
export function readOwnStoredApiKeys(home?: string): Readonly<Record<string, string>> {
	return readApiKeyDocument(home)
}

/** The saved key for one provider id, or `null`. Never throws. */
export function readStoredApiKey(providerId: string, home?: string): string | null {
	return readApiKeyDocument(home)[providerId] ?? readAccountStartupKey(providerId, home)
}

/** The key in `api-keys.json` alone, without the account fallback. */
export function readOwnStoredApiKey(providerId: string, home?: string): string | null {
	return readApiKeyDocument(home)[providerId] ?? null
}

/**
 * Every saved key at once, from one read of the file, for a caller that asks
 * about several providers (discovery): each read proves the file private, which
 * on Windows is four processes. Never throws.
 */
export function readStoredApiKeys(home?: string): Readonly<Record<string, string>> {
	const keys = readApiKeyDocument(home)
	for (const entry of readAccountKeys(home))
		if (!(entry.provider in keys) && entry.provider !== 'google') keys[entry.provider] = entry.key
	return keys
}

/** Provider ids that have a saved key. Never carries a key. */
export function listStoredApiKeyProviders(home?: string): string[] {
	return Object.keys(readStoredApiKeys(home))
}

/** Save one provider's key, keeping the others. Throws `CredentialStoreError` if it cannot be made private. */
export function writeStoredApiKey(providerId: string, apiKey: string, home?: string): string {
	if (!apiKey.trim()) throw new CredentialStoreError('Cannot store an empty API key.')
	const path = apiKeysPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	return withCredentialStoreLock(path, () =>
		writeCredentialBodyUnlocked(
			`${JSON.stringify({ version: 1, keys: { ...readApiKeyDocument(home), [providerId]: apiKey } })}\n`,
			path,
		),
	)
}

function removeOwnKey(providerId: string, home: string | undefined, expected?: string): boolean {
	const path = apiKeysPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	return withCredentialStoreLock(path, () => {
		const { [providerId]: current, ...rest } = readApiKeyDocument(home)
		if (expected !== undefined && current !== expected) return false
		if (Object.keys(rest).length === 0) rmSync(path, { force: true })
		else writeCredentialBodyUnlocked(`${JSON.stringify({ version: 1, keys: rest })}\n`, path)
		return true
	})
}

/**
 * Remove one provider's saved key; the file goes when it was the last. The
 * plain `/auth` accounts that hold that same key go too, since leaving them
 * would keep the key; an account with a different key is not named by a
 * logout and stays. Accounts go first and a failure stops before the key file
 * is touched, so the two never end half done.
 */
export function clearStoredApiKey(providerId: string, home?: string): void {
	const startup = readOwnStoredApiKey(providerId, home) ?? readAccountStartupKey(providerId, home)
	if (startup !== null) forgetAccountsHolding(providerId, startup, home)
	removeOwnKey(providerId, home)
}

/**
 * Remove one provider's key from `api-keys.json` only when it still holds
 * `expected`, under the store lock; accounts are untouched. Returns whether it
 * was removed. Used to retire a duplicate of an account's key.
 */
export function clearStoredApiKeyIf(providerId: string, expected: string, home?: string): boolean {
	return removeOwnKey(providerId, home, expected)
}

/**
 * Remove every saved provider key at once (`/logout all`), and the plain
 * accounts that hold each provider's startup key. Gemini's key has its own
 * clear and is left to it.
 */
export function clearAllStoredApiKeys(home?: string): void {
	const path = apiKeysPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	const own = readApiKeyDocument(home)
	const providers = new Set([...Object.keys(own), ...readAccountKeys(home).map((e) => e.provider)])
	providers.delete('google')
	for (const provider of providers) {
		const startup = own[provider] ?? readAccountStartupKey(provider, home)
		if (startup !== null) forgetAccountsHolding(provider, startup, home)
	}
	withCredentialStoreLock(path, () => rmSync(path, { force: true }))
}

/**
 * Remove the plain API-key accounts of a provider whose key is `key`, with
 * their last-use records. Each is tried; if any fails, this throws after the
 * rest were tried and names how many remain, so the caller stops before it
 * removes the key file and the person is told.
 */
function forgetAccountsHolding(provider: string, key: string, home?: string): void {
	const entries = readAccountKeys(home).filter(
		(entry) => entry.provider === provider && entry.key === key,
	)
	if (entries.length === 0) return
	const base = home === undefined ? undefined : namzuHomePath(home)
	const registry = createAccountRegistry(base === undefined ? {} : { home: base })
	const activity = createAccountActivityStore(base === undefined ? {} : { home: base })
	const failed: string[] = []
	for (const entry of entries) {
		try {
			registry.remove(entry.accountId)
			activity.forget(entry.accountId)
		} catch {
			failed.push(entry.accountId)
		}
	}
	if (failed.length > 0)
		throw new CredentialStoreError(
			`Could not remove ${failed.length} saved account${failed.length === 1 ? '' : 's'} holding the ${provider} key; the saved key was kept.`,
		)
}

/**
 * The stored subscription credential, or `null` when there is none.
 *
 * Non-throwing on every shape of absence and corruption — a store that
 * refuses to parse is "no credential", which is what discovery can act on.
 * It does NOT swallow a permission error into `null` silently; that is still
 * absence from the reader's point of view, and the login path is what tells
 * the operator to try again.
 */
export function readStoredSubscriptionCredential(home?: string): AgentOAuthCredential | null {
	return heldCredential('subscription', home)?.credential ?? null
}

/** The Namzu-owned ChatGPT/Codex subscription, if one was obtained here. */
export function readStoredCodexCredential(home?: string): StoredCodexCredential | null {
	return heldCredential('codexSubscription', home)?.credential ?? null
}

type CredentialKey = 'subscription' | 'codexSubscription'

/** Where a stored sign-in lives: this home's file, or Namzu Desktop's on the paired Windows side. */
export interface StoredCredentialLocation {
	readonly path: string
	readonly shared: 'desktop' | null
}

/**
 * The credential `key` and the file that holds it. This home's own file always wins; the
 * paired Windows store (see `desktop-sign-in.ts`) is asked only for a provider the own file
 * does not hold, and only when the default home is in use.
 */
function heldCredential<K extends CredentialKey>(
	key: K,
	home?: string,
): {
	readonly credential: NonNullable<CredentialDocument[K]>
	readonly location: StoredCredentialLocation
} | null {
	const ownPath = credentialsPath(home)
	const own = readCredentialDocumentAt(ownPath)?.[key]
	if (own)
		return {
			credential: own as NonNullable<CredentialDocument[K]>,
			location: { path: ownPath, shared: null },
		}
	if (home !== undefined) return null
	const pairedPath = desktopCredentialsPath()
	if (pairedPath === null) return null
	const paired = readCredentialDocumentAt(pairedPath)?.[key]
	return paired
		? {
				credential: paired as NonNullable<CredentialDocument[K]>,
				location: { path: pairedPath, shared: 'desktop' },
			}
		: null
}

/** Which file holds the Namzu-owned Claude sign-in, for a surface that says where it came from. */
export function locateStoredSubscriptionCredential(home?: string): StoredCredentialLocation | null {
	return heldCredential('subscription', home)?.location ?? null
}

/** Which file holds the Namzu-owned Codex sign-in. */
export function locateStoredCodexCredential(home?: string): StoredCredentialLocation | null {
	return heldCredential('codexSubscription', home)?.location ?? null
}

/**
 * The store a conditional write must go to: the one that holds `expected`, so one credential
 * is read and written in one file for its whole life. Own file when it matches or when no
 * paired store applies; the paired Windows store when it holds `expected`, or when the own
 * file holds no such sign-in at all (so a rotation made on the Windows side is returned to
 * the caller rather than reported as a withdrawn sign-in).
 */
function storeForWrite<K extends CredentialKey>(
	key: K,
	home: string | undefined,
	matches: (current: CredentialDocument[K] | undefined) => boolean,
): StoredCredentialLocation {
	const ownPath = credentialsPath(home)
	const own = readCredentialDocumentAt(ownPath)?.[key]
	if (home !== undefined || matches(own)) return { path: ownPath, shared: null }
	const pairedPath = desktopCredentialsPath()
	if (pairedPath === null) return { path: ownPath, shared: null }
	const paired = readCredentialDocumentAt(pairedPath)?.[key]
	if (matches(paired) || (own === undefined && paired !== undefined)) {
		return { path: pairedPath, shared: 'desktop' }
	}
	return { path: ownPath, shared: null }
}

function readCredentialDocument(home?: string): CredentialDocument | null {
	return readCredentialDocumentAt(credentialsPath(home))
}

/**
 * One read of a credential file. `absent`: there is no such file. `unreadable`: the file is
 * there but could not be read or parsed right now (a lock held by another process or a scan,
 * a rename in flight, a half-written file). A caller that treats `unreadable` as `absent`
 * reports a sign-in that exists as missing.
 */
type CredentialFileRead =
	| { readonly kind: 'absent' }
	| { readonly kind: 'unreadable' }
	| { readonly kind: 'parsed'; readonly value: unknown }

/** Waits between the reads of a file that failed for a reason that may pass. */
export const CREDENTIAL_READ_RETRY_MS: readonly number[] = [15, 40, 100]

function pauseSync(ms: number): void {
	try {
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
	} catch {
		// A thread that may not block simply reads again at once.
	}
}

function readCredentialFileOnce(path: string): CredentialFileRead {
	let raw: string
	try {
		raw = readFileSync(path, 'utf8')
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | undefined)?.code
		return code === 'ENOENT' || code === 'ENOTDIR' ? { kind: 'absent' } : { kind: 'unreadable' }
	}
	try {
		return { kind: 'parsed', value: JSON.parse(raw) }
	} catch {
		// An empty file is a store with nothing in it; any other text that does not parse is a
		// write caught half way.
		return raw.trim() === '' ? { kind: 'absent' } : { kind: 'unreadable' }
	}
}

/**
 * Files this process proved private on Windows, with the identity they had then (file id, creation
 * and write time, size), so a file is not proved again while it is the very same one. A file an
 * older build rewrote, or any later write, has another identity and is proved afresh.
 */
const provenCredentialFiles = new Map<string, string>()

/** Forget what was proved (a test starts from a machine that has proved nothing). */
export function forgetProvenCredentialFiles(): void {
	provenCredentialFiles.clear()
}

/**
 * Windows only: prove the file itself private before a byte of it is read, and tighten it in place
 * when an older build left it with the Namzu home's list. Never the home: Windows would rewrite the
 * access list of everything below it. `false` when the proof cannot be made (the file is then
 * `unreadable`, never taken for absent). POSIX reads are not changed.
 */
function proveCredentialFileForRead(path: string): boolean {
	if (platform() !== 'win32') return true
	try {
		// lstat, never stat: an access-list change made through a link lands on the link's target.
		const entry = lstatSync(path, { bigint: true })
		if (!entry.isFile() || entry.isSymbolicLink()) return false
		const identity = `${entry.dev}:${entry.ino}:${entry.birthtimeNs}:${entry.mtimeNs}:${entry.size}`
		if (provenCredentialFiles.get(path) === identity) return true
		restrictToOwner(path)
		provenCredentialFiles.set(path, identity)
		return true
	} catch {
		return false
	}
}

function readCredentialFile(path: string): CredentialFileRead {
	if (!credentialEntryAbsent(path) && !proveCredentialFileForRead(path))
		return { kind: 'unreadable' }
	let result = readCredentialFileOnce(path)
	for (const wait of CREDENTIAL_READ_RETRY_MS) {
		if (result.kind !== 'unreadable') break
		pauseSync(wait)
		result = readCredentialFileOnce(path)
	}
	return result
}

/**
 * Whether the sign-in `key` is usable, absent, or may exist but cannot be read right now. Only
 * `absent` may be reported as "not set up".
 */
function inspectCredential(key: CredentialKey, home?: string): 'usable' | 'unreadable' | 'absent' {
	const paths = [credentialsPath(home)]
	if (home === undefined) {
		const paired = desktopCredentialsPath()
		if (paired !== null) paths.push(paired)
	}
	let state: 'usable' | 'unreadable' | 'absent' = 'absent'
	for (const path of paths) {
		const read = readCredentialFile(path)
		if (read.kind === 'unreadable') state = 'unreadable'
		else if (read.kind === 'parsed') {
			const document = readCredentialDocumentAt(path)
			if (document?.[key]) return 'usable'
			const record = (read.value as Record<string, unknown> | null)?.[key]
			if (typeof record === 'object' && record !== null && state === 'absent') state = 'unreadable'
		}
	}
	return state
}

/** The state of the stored Claude sign-in: usable, absent, or present but unreadable now. */
export function inspectStoredSubscriptionCredential(home?: string) {
	return inspectCredential('subscription', home)
}

/** The state of the stored Codex sign-in. */
export function inspectStoredCodexCredential(home?: string) {
	return inspectCredential('codexSubscription', home)
}

function readCredentialDocumentAt(path: string): CredentialDocument | null {
	const read = readCredentialFile(path)
	if (read.kind !== 'parsed') return null
	const parsed = read.value
	if (typeof parsed !== 'object' || parsed === null) return null
	const root = parsed as {
		subscription?: unknown
		codexSubscription?: unknown
	}
	const subscription = parseCredential(root.subscription)
	const codexBase = parseCredential(root.codexSubscription)
	const codexRecord =
		typeof root.codexSubscription === 'object' && root.codexSubscription !== null
			? (root.codexSubscription as Record<string, unknown>)
			: null
	const accountId = codexRecord?.accountId
	const codexSubscription =
		codexBase && typeof accountId === 'string' && accountId.length > 0
			? { ...codexBase, accountId }
			: undefined
	if (!subscription && !codexSubscription) return null
	return {
		version: CREDENTIALS_FILE_VERSION,
		...(subscription ? { subscription } : {}),
		...(codexSubscription ? { codexSubscription } : {}),
	}
}

function parseCredential(value: unknown): AgentOAuthCredential | null {
	if (typeof value !== 'object' || value === null) return null
	const rec = value as Record<string, unknown>
	const accessToken = rec.accessToken
	if (typeof accessToken !== 'string' || accessToken.length === 0) return null
	return {
		accessToken,
		refreshToken: typeof rec.refreshToken === 'string' ? rec.refreshToken : undefined,
		expiresAt: typeof rec.expiresAt === 'number' ? rec.expiresAt : undefined,
		scopes: Array.isArray(rec.scopes)
			? (rec.scopes.filter((s) => typeof s === 'string') as string[])
			: undefined,
	}
}

/**
 * Write the credential, privately, or throw having written nothing that lasts.
 *
 * Ordering matters and is the whole point: the temporary file is created with
 * the restrictive mode, secured, asserted, and only then renamed into place.
 * A file that appears at the final path and is tightened afterwards has a
 * window in which it is readable, and that window is the defect this ordering
 * removes.
 */
export function writeStoredSubscriptionCredential(
	cred: AgentOAuthCredential,
	home?: string,
): string {
	const path = credentialsPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	return withCredentialStoreLock(path, () => {
		const current = readCredentialDocument(home)
		return writeCredentialDocumentUnlocked(
			{ version: CREDENTIALS_FILE_VERSION, ...current, subscription: cred },
			path,
		)
	})
}

export function writeStoredCodexCredential(cred: StoredCodexCredential, home?: string): string {
	const path = credentialsPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	return withCredentialStoreLock(path, () => {
		const current = readCredentialDocument(home)
		return writeCredentialDocumentUnlocked(
			{
				version: CREDENTIALS_FILE_VERSION,
				...current,
				codexSubscription: cred,
			},
			path,
		)
	})
}

export function replaceStoredCodexCredential(
	expected: StoredCodexCredential,
	replacement: StoredCodexCredential,
	home?: string,
): ConditionalCodexCredentialWrite {
	const store = storeForWrite('codexSubscription', home, (held) =>
		sameCodexCredential(held ?? null, expected),
	)
	return inStore(store, (path) => {
		const document = readCredentialDocumentAt(path)
		const current = document?.codexSubscription ?? null
		if (!sameCodexCredential(current, expected)) return { replaced: false, current }
		writeCredentialDocumentUnlocked(
			{
				version: CREDENTIALS_FILE_VERSION,
				...document,
				codexSubscription: replacement,
			},
			path,
			store.shared !== null,
		)
		return { replaced: true, current: replacement }
	})
}

/**
 * Run `operation` under the store lock of the chosen file. The own home's directory is
 * created on demand; the paired Windows directory is never created or changed by the terminal,
 * and a lock that cannot be taken there is said in terms of Desktop rather than a bare
 * "another owner".
 */
function inStore<T>(store: StoredCredentialLocation, operation: (path: string) => T): T {
	if (store.shared === null) {
		mkdirSync(dirname(store.path), { recursive: true, mode: DIR_MODE })
		return withCredentialStoreLock(store.path, () => operation(store.path))
	}
	try {
		// The paired folder is Desktop's own: no folder of ours is added to it.
		return withCredentialStoreLock(store.path, () => operation(store.path), { inPlace: true })
	} catch (error) {
		if (error instanceof CredentialStoreError) {
			throw new CredentialStoreError(
				`the sign-in shared from Namzu Desktop on Windows could not be updated safely (${error.message}). Namzu Desktop keeps it current while it runs; or sign in on this terminal to keep a sign-in of its own.`,
				{ reason: error.reason, transient: error.transient, lockPath: error.lockPath },
			)
		}
		throw error
	}
}

/**
 * Replace exactly the credential a refresh was derived from.
 *
 * Comparison and rename happen under the same store-owned cross-process lock.
 * A changed record is returned to the caller and is never overwritten. This is
 * the durable authority boundary a post-network plain reread cannot provide:
 * without the lock, another writer can still rotate the credential between
 * the comparison and the rename.
 */
export function replaceStoredSubscriptionCredential(
	expected: AgentOAuthCredential,
	replacement: AgentOAuthCredential,
	home?: string,
): ConditionalCredentialWrite {
	const store = storeForWrite('subscription', home, (held) =>
		sameCredential(held ?? null, expected),
	)
	return inStore(store, (path) => {
		const document = readCredentialDocumentAt(path)
		const current = document?.subscription ?? null
		if (!sameCredential(current, expected)) return { replaced: false, current }
		writeCredentialDocumentUnlocked(
			{
				version: CREDENTIALS_FILE_VERSION,
				...document,
				subscription: replacement,
			},
			path,
			store.shared !== null,
		)
		return { replaced: true, current: replacement }
	})
}

/**
 * Prove that a subscription sign-in could be kept now, and change nothing: take the store's lock and
 * make, write and remove a file where the next version of the store would be made. Throws the
 * `CredentialStoreError` a write would throw. `held` is the sign-in about to be renewed, so the file
 * that is checked is the one its successor goes to; without it, the one a new sign-in goes to.
 */
export function checkSubscriptionStoreWritable(
	home?: string,
	held?:
		| { readonly kind: 'claude'; readonly credential: AgentOAuthCredential }
		| { readonly kind: 'chatgpt'; readonly credential: StoredCodexCredential },
): void {
	const store: StoredCredentialLocation =
		held === undefined
			? { path: credentialsPath(home), shared: null }
			: held.kind === 'claude'
				? storeForWrite('subscription', home, (current) =>
						sameCredential(current ?? null, held.credential),
					)
				: storeForWrite('codexSubscription', home, (current) =>
						sameCodexCredential(current ?? null, held.credential),
					)
	inStore(store, (path) => probeCredentialWriteUnlocked(path, store.shared !== null))
}

/** Make, write and remove a temporary file beside `path`'s store. The caller holds the store lock. */
export function probeCredentialWriteUnlocked(path: string, inPlace = false): void {
	const probe = join(
		credentialWorkFolder(path, inPlace),
		`${basename(path)}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`,
	)
	try {
		// The finished file is renamed into this folder, which is not the one the probe is made in.
		accessSync(dirname(path), fsConstants.W_OK)
		const fd = openSync(probe, 'wx', FILE_MODE)
		try {
			writeSync(fd, Buffer.alloc(4096, 0x20))
			fsyncSync(fd)
		} finally {
			closeSync(fd)
		}
	} catch (error) {
		throw new CredentialStoreError(
			`could not write ${path}: ${error instanceof Error ? error.message : String(error)}`,
			{ reason: 'write-failed' },
		)
	} finally {
		removeQuietly(probe)
	}
}

/** What a test replaces: the proof of a file, and the waiting between two tries of it. */
export interface CredentialWriteSeams {
	readonly prove?: (path: string) => void
	readonly wait?: (ms: number) => void
}

/** The pauses between the tries of the final proof after a rename (a helper that did not answer). */
export const CREDENTIAL_FINAL_PROOF_RETRY_MS: readonly number[] = [100, 300, 800]

function removeQuietly(path: string): void {
	try {
		rmSync(path, { force: true })
	} catch {
		// A leftover recovery copy is removed by the next lock holder.
	}
}

/**
 * Windows: a recovery copy of the document about to be replaced, inside the private folder beside
 * the temporary file. Only a file proved private itself is kept (a hard link shares its list; a
 * private copy is the fallback). Returns the copy's path, or nothing when there is no previous
 * file or it could not be kept safely.
 */
function keepPreviousDocument(
	path: string,
	tmp: string,
	prove: (path: string) => void,
): string | undefined {
	try {
		if (!lstatSync(path).isFile()) return undefined
	} catch {
		return undefined
	}
	const copy = join(
		dirname(tmp),
		`${basename(path)}.prev.${process.pid}.${randomBytes(6).toString('hex')}`,
	)
	try {
		prove(path)
		try {
			linkSync(path, copy)
		} catch {
			const bytes = readFileSync(path)
			const fd = openSync(copy, 'wx', FILE_MODE)
			try {
				prove(copy)
				writeSync(fd, bytes, 0, bytes.length)
				fsyncSync(fd)
			} finally {
				closeSync(fd)
			}
		}
		return copy
	} catch {
		removeQuietly(copy)
		return undefined
	}
}

/**
 * Windows: the finished file is proved again. A try that failed for a reason that may pass (a helper
 * that timed out, a list that could not be read, an account not yet known) is made again a bounded
 * number of times; still unanswered, the file is kept (its temporary file was proved private and a
 * rename keeps the list) and a later read proves it again. Only a positive finding (another account
 * granted, inheritance on, not a regular file) removes the new file and puts the previous document back.
 */
function settleWindowsFinish(
	path: string,
	previous: string | undefined,
	prove: (path: string) => void,
	wait: (ms: number) => void,
): void {
	let finding: unknown
	let transient: unknown
	for (let attempt = 0; attempt <= CREDENTIAL_FINAL_PROOF_RETRY_MS.length; attempt++) {
		try {
			if (!lstatSync(path).isFile()) {
				throw new CredentialStoreError(`${path} is not a regular file.`, { reason: 'other' })
			}
			prove(path)
			return
		} catch (err) {
			if (err instanceof CredentialStoreError && !err.transient) {
				finding = err
				break
			}
			transient = err
			const pause = CREDENTIAL_FINAL_PROOF_RETRY_MS[attempt]
			if (pause !== undefined) wait(pause)
		}
	}
	if (finding === undefined) {
		cliLogger().warn('A stored sign-in file could not be proved private again; it was kept', {
			'namzu.credential.store.reason': 'acl-unconfirmed',
			'namzu.credential.store.cause':
				transient instanceof CredentialStoreError ? transient.reason : 'other',
		})
		return
	}
	let restored = false
	if (previous) {
		try {
			renameResilientSync(previous, path, { cleanup: true })
			restored = true
		} catch {
			restored = false
		}
	}
	let gone = restored
	if (!restored) {
		try {
			rmSync(path, { force: true })
			gone = true
		} catch {
			try {
				truncateSync(path, 0)
				gone = true
			} catch {
				gone = false
			}
		}
	}
	const reason = finding instanceof CredentialStoreError ? finding.reason : 'other'
	throw new CredentialStoreError(
		`the new sign-in was not kept: ${path} was found open to another account or not private (${finding instanceof Error ? finding.message : String(finding)}). ${restored ? 'The earlier sign-ins are intact.' : gone ? 'It was removed; no earlier file existed to put back.' : 'It could NOT be removed or emptied; delete it by hand.'}`,
		{ reason },
	)
}

function writeCredentialDocumentUnlocked(
	document: CredentialDocument,
	path: string,
	pairedWindowsStore = false,
): string {
	const body = `${JSON.stringify(serializeDocument(document), null, 2)}\n`
	return writeCredentialBodyUnlocked(body, path, pairedWindowsStore)
}

/**
 * `pairedWindowsStore` is the Windows side's file reached through the mounted drive. That
 * drive reports every file as mode 0777, so the POSIX owner-only proof cannot be made and
 * would refuse every write; the file's protection is the Windows profile's access list,
 * which the temp file inherits from the directory the Windows side made private.
 */
export function writeCredentialBodyUnlocked(
	body: string,
	path: string,
	pairedWindowsStore = false,
	seams: CredentialWriteSeams = {},
): string {
	const prove = seams.prove ?? restrictToOwner
	const wait = seams.wait ?? pauseSync
	// The temporary file lives in the private work folder, never in the Namzu home (see
	// `credentialWorkFolder`); the lock that guards it has already proved that folder.
	const tmp = join(
		credentialWorkFolder(path, pairedWindowsStore),
		`${basename(path)}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`,
	)

	let fd: number | undefined
	let placing = false
	let previous: string | undefined
	try {
		// `wx` — refuse an existing path rather than truncate one, so a name
		// collision can never hand us a file somebody else already opened.
		fd = openSync(tmp, 'wx', FILE_MODE)
		// On Windows, `0600` does not govern the ACL. Prove the still-empty
		// file is private before putting a credential into it.
		if (!pairedWindowsStore) prove(tmp)
		const bytes = Buffer.from(body, 'utf8')
		for (let offset = 0; offset < bytes.length; ) {
			const written = writeSync(fd, bytes, offset, bytes.length - offset)
			if (written <= 0 || written > bytes.length - offset) {
				throw new Error('credential write did not make progress')
			}
			offset += written
		}
		fsyncSync(fd)
		closeSync(fd)
		fd = undefined
		// Re-check after the write, before the name becomes discoverable.
		if (!pairedWindowsStore) prove(tmp)
		// Windows: the previous document stays recoverable in the private folder until the new file
		// is final, so a failed last proof can put it back instead of leaving nothing.
		if (!pairedWindowsStore && platform() === 'win32') {
			previous = keepPreviousDocument(path, tmp, prove)
		}
		placing = true
		renameResilientSync(tmp, path, { cleanup: true })
	} catch (err) {
		if (previous) removeQuietly(previous)
		if (fd !== undefined) {
			try {
				closeSync(fd)
			} catch {
				// A failed close may already have closed the descriptor. Remove the
				// temporary name in either case and report if that also fails.
			}
		}
		let cleanupError: unknown
		try {
			rmSync(tmp, { force: true })
		} catch (error) {
			cleanupError = error
		}
		throw new CredentialStoreError(
			`could not ${placing ? 'place' : 'write'} ${path}: ${err instanceof Error ? err.message : String(err)}${cleanupError ? `; temporary file ${tmp} could not be removed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}` : ''}`,
			{ reason: 'write-failed' },
		)
	}
	// The file at its old path is private by its own list (a rename on one volume keeps it), and
	// that is proved here on the file itself, never on the home.
	if (!pairedWindowsStore) {
		if (platform() === 'win32') {
			settleWindowsFinish(path, previous, prove, wait)
		} else {
			try {
				prove(path)
			} catch (err) {
				// A file that cannot be proved is removed rather than left where an older build or
				// another account could read it.
				let removed = true
				try {
					rmSync(path, { force: true })
				} catch {
					removed = false
				}
				// A file that cannot be removed is at least emptied, so no secret stays in it.
				let emptied = removed
				if (!removed) {
					try {
						truncateSync(path, 0)
						emptied = true
					} catch {
						emptied = false
					}
				}
				throw new CredentialStoreError(
					`${path} could not be proved private after it was put in place, so ${removed ? 'it was removed and nothing was kept' : emptied ? 'it could not be removed but was emptied, nothing was kept; delete it by hand' : 'it could NOT be removed or emptied; delete it by hand'} (${err instanceof Error ? err.message : String(err)}).`,
					{
						reason: err instanceof CredentialStoreError ? err.reason : 'other',
						transient: err instanceof CredentialStoreError && err.transient,
					},
				)
			}
		}
	}
	if (previous) removeQuietly(previous)
	return path
}

function serializeDocument(document: CredentialDocument): Record<string, unknown> {
	const credential = (value: AgentOAuthCredential) => ({
		accessToken: value.accessToken,
		...(value.refreshToken ? { refreshToken: value.refreshToken } : {}),
		...(value.expiresAt ? { expiresAt: value.expiresAt } : {}),
		...(value.scopes ? { scopes: value.scopes } : {}),
	})
	return {
		version: CREDENTIALS_FILE_VERSION,
		...(document.subscription ? { subscription: credential(document.subscription) } : {}),
		...(document.codexSubscription
			? {
					codexSubscription: {
						...credential(document.codexSubscription),
						accountId: document.codexSubscription.accountId,
					},
				}
			: {}),
	}
}

/** Remove the stored credential. Absence is success. */
export function clearStoredSubscriptionCredential(home?: string): void {
	const path = credentialsPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	withCredentialStoreLock(path, () => {
		const current = readCredentialDocument(home)
		if (!current?.codexSubscription) {
			rmSync(path, { force: true })
			return
		}
		writeCredentialDocumentUnlocked(
			{
				version: CREDENTIALS_FILE_VERSION,
				codexSubscription: current.codexSubscription,
			},
			path,
		)
	})
}

/** Remove only the Namzu-owned Codex subscription; borrowed harness auth is untouched. */
export function clearStoredCodexCredential(home?: string): void {
	const path = credentialsPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	withCredentialStoreLock(path, () => {
		const current = readCredentialDocument(home)
		if (!current?.subscription) {
			rmSync(path, { force: true })
			return
		}
		writeCredentialDocumentUnlocked(
			{ version: CREDENTIALS_FILE_VERSION, subscription: current.subscription },
			path,
		)
	})
}

/** Remove every credential Namzu owns in one store mutation. */
export function clearAllStoredCredentials(home?: string): void {
	const path = credentialsPath(home)
	mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE })
	withCredentialStoreLock(path, () => rmSync(path, { force: true }))
}

export function sameCredential(
	left: AgentOAuthCredential | null,
	right: AgentOAuthCredential,
): boolean {
	if (!left) return false
	if (
		left.accessToken !== right.accessToken ||
		left.refreshToken !== right.refreshToken ||
		left.expiresAt !== right.expiresAt
	) {
		return false
	}
	const leftScopes = left.scopes ?? []
	const rightScopes = right.scopes ?? []
	return (
		leftScopes.length === rightScopes.length &&
		leftScopes.every((scope, index) => scope === rightScopes[index])
	)
}

export function sameCodexCredential(
	left: StoredCodexCredential | null,
	right: StoredCodexCredential,
): boolean {
	return left?.accountId === right.accountId && sameCredential(left, right)
}

/**
 * Run one synchronous store mutation with cross-process exclusion.
 *
 * The lock is held only across local read/rename work, never across a network
 * request, so another writer is waited for, but only briefly ({@link STORE_LOCK_WAIT_MS}).
 * A lock left by a process that died on this machine is taken over (see
 * `recoverAbandonedLock`). Any other present lock is a refusal until an operator
 * proves no process owns the store and removes it.
 */
export function withCredentialStoreLock<T>(
	path: string,
	operation: () => T,
	options: {
		readonly inPlace?: boolean
		/**
		 * For a store whose secrets are already bound to the account by encryption (Windows data
		 * protection): a failed privacy proof of the work folder is handed here and the work goes on,
		 * instead of refusing. Absent, a failed proof refuses, as it always did.
		 */
		readonly onFolderProofFailure?: (error: CredentialStoreError) => void
	} = {},
): T {
	const folder = credentialWorkFolder(path, options.inPlace === true)
	try {
		prepareCredentialWorkFolder(path, folder)
	} catch (error) {
		if (!(error instanceof CredentialStoreError) || options.onFolderProofFailure === undefined) {
			throw error
		}
		// Only a failed proof is tolerated: a folder that is not a real folder still refuses.
		if (error.reason === 'not-a-directory') throw error
		options.onFolderProofFailure(error)
	}
	const token = storeLockToken()
	// Two locks when the work folder is not the file's own folder. A build before the private
	// folder existed locks `<path>.lock` in the home and does not know the new lock; if this build
	// took only the new one, an old and a new build could write the same file at once. So the old
	// name is taken first and the new one second, everywhere, which also rules out a deadlock.
	const lockPaths =
		folder === dirname(path)
			? [`${path}.lock`]
			: [`${path}.lock`, join(folder, `${basename(path)}.lock`)]
	const held: string[] = []
	const release = () => {
		// Release in reverse. Do not remove a successor's lock if an external actor replaced the file.
		for (const lockPath of held.reverse()) {
			try {
				if (readFileSync(lockPath, 'utf8') === token) rmSync(lockPath, { force: true })
			} catch {
				// The mutation already has its result. A missing/replaced lock is not
				// evidence that the credential itself failed to publish.
			}
		}
	}
	try {
		for (const lockPath of lockPaths) {
			const published = acquireStoreLock(lockPath, token, options.inPlace !== true)
			if (!published.acquired) {
				throw new CredentialStoreError(
					`could not acquire the credential-store lock for ${path}: another owner or an unrecovered process lock is present (${published.error instanceof Error ? published.error.message : String(published.error)}). Refusing concurrent mutation; after proving no Namzu process is using this credential store, remove ${lockPath} and retry.`,
					{ reason: 'lock-held', lockPath },
				)
			}
			held.push(lockPath)
		}
		removeCredentialTempsUnlocked(path, folder)
		return operation()
	} finally {
		release()
	}
}

function storeLockToken(): string {
	return `${process.pid}:${Date.now()}:${randomBytes(12).toString('hex')}:${THIS_MACHINE}`
}

function releaseStoreLock(lockPath: string, token: string): void {
	try {
		if (readFileSync(lockPath, 'utf8') === token) rmSync(lockPath, { force: true })
	} catch {
		// The work already has its result. A missing or replaced lock is not its failure.
	}
}

/**
 * One try at a lock of work that outlasts a store write, such as renewing a sign-in: how to let it
 * go, or `undefined` while another owner holds it. It is owned and recovered as a store lock is, so
 * a holder on the other side of a shared home is never taken for gone.
 */
export function tryStoreLock(lockPath: string): (() => void) | undefined {
	mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 })
	const token = storeLockToken()
	let published = publishLockAtomically(lockPath, token)
	if (!published.acquired) {
		if ((published.error as NodeJS.ErrnoException | undefined)?.code !== 'EEXIST')
			throw published.error
		if (recoverAbandonedLock(lockPath)) published = publishLockAtomically(lockPath, token)
		if (!published.acquired) return undefined
	}
	return () => releaseStoreLock(lockPath, token)
}

/** The pauses between the tries to take a store lock: another writer holds it for milliseconds. */
export const STORE_LOCK_WAIT_MS: readonly number[] = [20, 40, 80, 160, 200]

/**
 * Which process list the number in a lock belongs to. The same folder can be open from Windows and
 * WSL, or from a container, and each has its own numbers: there, "no such process" says nothing
 * about the owner. macOS renames itself with the network it is on, so its host name is left out.
 */
const THIS_MACHINE = createHash('sha256')
	.update(`${platform()}\u0000${platform() === 'darwin' ? '' : hostname()}`)
	.digest('hex')
	.slice(0, 8)

/** Windows and WSL open each other's files, and neither sees the other's process numbers. */
function reachedByAnotherSystem(path: string): boolean {
	if (platform() === 'win32') return true
	if (platform() !== 'linux') return false
	return Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP || path.startsWith('/mnt/'))
}

type LockPublication =
	| { readonly acquired: true }
	| { readonly acquired: false; readonly error: unknown }

function acquireStoreLock(lockPath: string, token: string, mayRecover: boolean): LockPublication {
	let published = publishLockAtomically(lockPath, token)
	for (const pause of STORE_LOCK_WAIT_MS) {
		if (published.acquired) break
		if ((published.error as NodeJS.ErrnoException | undefined)?.code !== 'EEXIST') break
		if (!mayRecover || !recoverAbandonedLock(lockPath)) pauseSync(pause)
		published = publishLockAtomically(lockPath, token)
	}
	return published
}

/**
 * Remove a lock whose owner died, and say whether the name is free again.
 *
 * Only the very lock that passed the checks here is removed: another writer may have recovered it
 * and a third taken the name meanwhile. Recoverers are serialised by the guard file the SDK's own
 * recoverers use, and the lock is read again under it. A lock that names no process, or was made on another
 * machine, is left alone. So is one with this process's own number, unless it is older than the
 * process (the number was used before). And so is one that names no machine where Windows and WSL
 * can reach the same file: an older Namzu writes such a lock, on either side.
 */
function recoverAbandonedLock(lockPath: string): boolean {
	let body: string
	try {
		body = readFileSync(lockPath, 'utf8')
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT'
	}
	const [pid, takenAt, , machine] = body.split(':')
	if (machine === undefined ? reachedByAnotherSystem(lockPath) : machine !== THIS_MACHINE)
		return false
	const startedAt = Date.now() - process.uptime() * 1_000
	if (Number(pid) === process.pid && !(Number(takenAt) < startedAt - 1_000)) return false
	try {
		const seen = inspectFileLock(lockPath)
		if (seen.state !== 'stale' || seen.pid === undefined) return seen.state === 'free'
		if (!removeLockAsRead(lockPath, body)) return false
	} catch {
		return false
	}
	cliLogger().info('A credential store lock left by a process that ended was removed')
	return true
}

/** A recoverer holds its guard for two file reads: one this old was left behind. */
const ABANDONED_GUARD_MS = 30_000

/** Remove `lockPath` only while it still holds `body`, under the recoverers' guard. */
function removeLockAsRead(lockPath: string, body: string): boolean {
	const guard = `${lockPath}.reclaim`
	let fd: number
	try {
		fd = openSync(guard, 'wx', FILE_MODE)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
		// Removed for the next try; this one leaves the lock alone.
		if (Date.now() - statSync(guard).mtimeMs > ABANDONED_GUARD_MS) rmSync(guard, { force: true })
		return false
	}
	try {
		try {
			writeSync(fd, `${process.pid}`)
		} finally {
			closeSync(fd)
		}
		if (readFileSync(lockPath, 'utf8') !== body) return false
		rmSync(lockPath, { force: true })
		return true
	} finally {
		rmSync(guard, { force: true })
	}
}

const SECRETS_FOLDER = 'secrets'

/**
 * The folder a store's lock and temporary file live in. A credential file stays at its old path in
 * the Namzu home (an older build reads it there), but the home is large, and on Windows making a
 * folder private pushes the change through everything below it, which can outlast the time the
 * proof is given. So the lock and the temporary file are made in the small `secrets` folder beside
 * the file, and the finished file is renamed into the home: a rename on one volume keeps the
 * file's own protected list. `inPlace` (the paired Windows store, which is not Namzu's to add
 * folders to) and a file already inside a folder named `secrets` use their own folder.
 */
export function credentialWorkFolder(path: string, inPlace = false): string {
	const parent = dirname(path)
	return inPlace || basename(parent) === SECRETS_FOLDER ? parent : join(parent, SECRETS_FOLDER)
}

/**
 * Make the work folder ready and prove it private before any child of it opens (Windows hands out
 * access when a handle is opened, so a later tightening cannot revoke it). The home itself is only
 * checked to be a real folder, never changed.
 */
function prepareCredentialWorkFolder(path: string, folder: string): void {
	const parent = dirname(path)
	if (folder === parent) {
		protectCredentialParentOnWindows(path)
		return
	}
	assertRealCredentialFolder(parent)
	mkdirSync(folder, { recursive: true, mode: DIR_MODE })
	assertRealCredentialFolder(folder)
	if (platform() !== 'win32') chmodSync(folder, DIR_MODE)
	restrictToOwner(folder)
}

export function assertRealCredentialFolder(folder: string): void {
	const entry = lstatSync(folder)
	if (entry.isSymbolicLink() || !entry.isDirectory()) {
		throw new CredentialStoreError(`credential directory must be a real directory: ${folder}`, {
			reason: 'not-a-directory',
		})
	}
}

/** Protect the directory before opening any child of it on Windows. */
export function protectCredentialParentOnWindows(path: string): void {
	if (platform() !== 'win32') return
	// Windows grants access when a handle is opened. Tightening an empty temp
	// later cannot revoke another account's already-open handle. The parent
	// must be private before even the lock candidate or credential file opens.
	const parent = dirname(path)
	assertRealCredentialFolder(parent)
	restrictToOwner(parent)
}

/** Only a store-lock owner may remove crash leftovers, never an active writer. */
function removeCredentialTempsUnlocked(path: string, folder: string): void {
	const prefixes = [`${basename(path)}.tmp.`, `${basename(path)}.prev.`]
	// The work folder, and the file's own folder where a build before the private folder left one.
	const folders = folder === dirname(path) ? [folder] : [folder, dirname(path)]
	try {
		for (const directory of folders) {
			for (const entry of readdirSync(directory)) {
				const prefix = prefixes.find((candidate) => entry.startsWith(candidate))
				if (!prefix || !/^\d+\.[0-9a-f]{12}$/u.test(entry.slice(prefix.length))) continue
				rmSync(join(directory, entry), { force: true })
			}
		}
	} catch (error) {
		throw new CredentialStoreError(
			`could not remove temporary credential files for ${path}: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
}

/**
 * Publish a complete owner record at the canonical name in one filesystem op.
 *
 * Creating the canonical file and then writing its token has a fatal crash
 * window: an empty lock names no owner and can never be reclaimed safely. The
 * candidate is completed and synced first; `linkSync` is the exclusive claim.
 * A pre-link crash can leave candidate debris, but it never blocks the store.
 */
function publishLockAtomically(lockPath: string, token: string): LockPublication {
	const candidatePath = `${lockPath}.candidate.${process.pid}.${randomBytes(12).toString('hex')}`
	let fd: number | undefined
	try {
		fd = openSync(candidatePath, 'wx', FILE_MODE)
		writeFileSync(fd, token, 'utf8')
		fsyncSync(fd)
		closeSync(fd)
		fd = undefined
	} catch (error) {
		if (fd !== undefined) closeSync(fd)
		rmSync(candidatePath, { force: true })
		throw new CredentialStoreError(
			`could not prepare the credential-store lock: ${error instanceof Error ? error.message : String(error)}`,
			{ reason: 'lock-failed' },
		)
	}

	try {
		linkSync(candidatePath, lockPath)
		return { acquired: true }
	} catch (error) {
		return { acquired: false, error }
	} finally {
		try {
			rmSync(candidatePath, { force: true })
		} catch {
			// Candidate debris is non-canonical and cannot block another owner.
			// Once the hard link succeeds, cleanup must not erase that acquisition
			// result and skip the token-checked canonical release path.
		}
	}
}
/**
 * Make `path` private to the current account, and PROVE it. Windows may retain
 * access for the operating system's LocalSystem account. Throws
 * `CredentialStoreError` when the proof cannot be produced.
 *
 * Exported because it is the load-bearing half of this module and a security
 * property nobody can check by reading the caller.
 */
export function restrictToOwner(path: string, options?: RestrictOptions): void {
	restrictToOwnerWith(path, false, undefined, options)
}

/** What a caller knows about the path it wants private. */
export interface RestrictOptions {
	/**
	 * The caller made this directory just now. It has no list of its own to read first, so on
	 * Windows it is written and proved without that read.
	 */
	readonly created?: boolean
}

/**
 * `restrictToOwner` for a generated state directory that is opened again and again in one run. A
 * directory this process already proved private, and that is still the same directory (device,
 * file id, creation time), is not proved again on Windows, where each proof is a process.
 * Credential files and the directories that hold them never use this: they are proved at every
 * read and write.
 */
export function restrictToOwnerOnce(path: string, options?: RestrictOptions): void {
	restrictToOwnerWith(path, true, undefined, options)
}

/** The longest one Windows helper process (icacls, whoami) is waited for by the credential proof. */
const ACL_PROCESS_TIMEOUT_MS = 10_000

/**
 * `restrictToOwner` for a caller that must not hold the engine's loop for long (the settings
 * save): each Windows helper process is waited for at most `processTimeoutMs`. A helper that
 * does not answer in that time is a transient refusal, exactly as a helper that failed.
 */
export function restrictToOwnerBounded(path: string, processTimeoutMs: number): void {
	restrictToOwnerWith(path, false, processTimeoutMs)
}

/**
 * `restrictToOwnerBounded` for a folder the caller opens again and again (the settings folder): a
 * folder this process already proved private, and that is still the same directory, is not proved
 * again. Never used for a credential file or the folder that holds one.
 */
export function restrictToOwnerOnceBounded(path: string, processTimeoutMs: number): void {
	restrictToOwnerWith(path, true, processTimeoutMs)
}

function restrictToOwnerWith(
	path: string,
	once: boolean,
	processTimeoutMs = ACL_PROCESS_TIMEOUT_MS,
	options: RestrictOptions = {},
): void {
	if (platform() === 'win32') {
		restrictToOwnerWindows(path, once, processTimeoutMs, options)
		return
	}
	// POSIX. `openSync` already asked for the mode; a umask cannot loosen it,
	// but an inherited ACL or an exotic filesystem can, so this reads it back
	// instead of trusting the request.
	let mode: number
	try {
		mode = statSync(path).mode
	} catch (err) {
		throw new CredentialStoreError(
			`could not read back the permissions of ${path}: ${err instanceof Error ? err.message : String(err)}`,
		)
	}
	assertOwnerOnlyMode(mode, path)
}

/**
 * Require a POSIX mode to grant nothing to group or other.
 *
 * Split out for the same reason `assertSoleOwnerSddl` is: it is the actual
 * assertion, and one that only ever executes on some platforms is one most
 * contributors never see fail. As a pure function it is checked everywhere,
 * including by whoever is on the operating system where the branch that calls
 * it is unreachable.
 */
export function assertOwnerOnlyMode(mode: number, path: string): void {
	if ((mode & 0o077) !== 0) {
		throw new CredentialStoreError(
			`${path} is readable beyond its owner (mode ${(mode & 0o777).toString(8)}) and the filesystem would not tighten it — refusing to keep a credential there.`,
		)
	}
}

/**
 * The Windows half: remove inheritance, grant the current user's SID full
 * control, then read the resulting ACL back as SDDL. A directory whose list
 * already reads as that is left as it is. Existing explicit grants
 * survive `/inheritance:r` and `/grant:r`; only LocalSystem may remain beside
 * the current account. Directory grants propagate to children, so Windows does
 * not substitute the creator token's default ACL for new state partitions.
 * Directory protection also removes the built-in Administrators grant; it does
 * not accept that group as private. Other account grants are refused.
 *
 * Both helpers are invoked by absolute path under `%SystemRoot%\System32`.
 * Resolving them through `PATH` is how a same-named executable earlier on the
 * path gets to answer a security question on our behalf, and on a developer
 * machine `PATH` routinely carries a POSIX toolchain that shadows these names.
 */
function restrictToOwnerWindows(
	path: string,
	once: boolean,
	processTimeoutMs: number,
	options: RestrictOptions,
): void {
	const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
	// `whoami /user /fo csv /nh` prints  "DOMAIN\user","S-1-5-21-…"
	const sid = currentUserSid(processTimeoutMs)
	if (!sid) {
		throw new CredentialStoreError(
			`could not determine the current account’s security identifier, so the protection of ${path} cannot be established.`,
			{ transient: true, reason: 'account-unknown' },
		)
	}
	const stat = statSync(path, { bigint: true })
	const icaclsFailed = (err: unknown) =>
		new CredentialStoreError(
			`icacls.exe could not secure ${path} (${err instanceof Error ? err.message : String(err)}). namzu will not keep a credential in a file it cannot prove is private.`,
			{
				transient: true,
				reason:
					(err as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
						? 'acl-timeout'
						: 'acl-failed',
			},
		)
	restrictToOwnerWindowsWith(path, once, {
		sid,
		created: options.created === true,
		marker: grantMarker(path),
		directory: stat.isDirectory(),
		// A replaced directory has another identity and is proved afresh.
		identity: `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`,
		runIcacls: (args) => {
			try {
				execFileSync(join(system32, 'icacls.exe'), [...args], {
					encoding: 'utf8',
					timeout: processTimeoutMs,
					stdio: ['ignore', 'pipe', 'ignore'],
					windowsHide: true,
				})
			} catch (err) {
				throw icaclsFailed(err)
			}
		},
		readSddl: () => {
			try {
				return saveAclSddl(path, processTimeoutMs)
			} catch (err) {
				// An icacls that did not answer is not asked to write as well: that would hold the
				// caller for a second time limit.
				if ((err as NodeJS.ErrnoException).code === 'ETIMEDOUT') throw icaclsFailed(err)
				return null
			}
		},
	})
}

/** Left in a directory while its list is being written; see `restrictToOwnerWindowsWith`. */
export const UNFINISHED_GRANT_FILE = '.namzu-protecting'

function grantMarker(folder: string): WindowsAclIo['marker'] {
	const file = join(folder, UNFINISHED_GRANT_FILE)
	return {
		present: () => {
			try {
				return lstatSync(file, { throwIfNoEntry: false }) !== undefined
			} catch {
				// Not known, so the list is written once more.
				return true
			}
		},
		leave: () => {
			try {
				writeFileSync(file, '', { flag: 'wx', mode: FILE_MODE })
			} catch {
				// Already there, or a folder this account cannot write to yet: the grant goes on.
			}
		},
		remove: () => {
			try {
				rmSync(file, { force: true })
			} catch {
				// Another program holds it: it stays, and the next call writes once more.
			}
		},
	}
}

/** What the Windows proof needs from the machine; a test supplies a fake. */
export interface WindowsAclIo {
	readonly sid: string
	readonly directory: boolean
	readonly identity: string
	/** The directory was made by the caller just now; see `RestrictOptions`. */
	readonly created?: boolean
	/** The file that says a grant on this directory has not been proved yet. */
	readonly marker: {
		readonly present: () => boolean
		readonly leave: () => void
		readonly remove: () => void
	}
	readonly runIcacls: (args: readonly string[]) => void
	readonly readSddl: () => string | null
}

/**
 * The icacls arguments that make `path` private: no inheritance, full control for the current
 * account, and the built-in Administrators group removed. A new file in a folder with nothing to
 * inherit gets the creator token's default list, which names that group explicitly, and
 * `/inheritance:r` drops only inherited entries, so the explicit removal is needed on a file too.
 * Never reset the ACL through a potentially wider parent descriptor.
 */
export function icaclsPrivateArgs(path: string, sid: string, directory: boolean): string[] {
	return [
		toNamespacedPath(path),
		'/inheritance:r',
		'/grant:r',
		`*${sid}:${directory ? '(OI)(CI)F' : 'F'}`,
		'/remove:g',
		'*S-1-5-32-544',
	]
}

const noticedAdministrators = new Set<string>()

/** Exported for its tests: the Windows proof with the machine behind `io`. */
export function restrictToOwnerWindowsWith(path: string, once: boolean, io: WindowsAclIo): void {
	const { sid, directory, identity, created = false } = io
	// For generated state only (`once`): a directory this process already proved private, and that
	// is still the very same directory, is not proved again. State partitions are opened many
	// times in one run.
	if (once && directory && provenPrivateDirectories.has(path, identity)) return
	// A directory is read before it is written. One that already holds what the grant below would
	// leave is proved by that read alone: one Windows process instead of two, at every start of
	// every engine. Nothing is carried between processes, so there is nothing that can go old: the
	// list is the directory's own, read now. A new directory, one somebody else widened and one
	// whose list cannot be read all take the grant and the proof below.
	//
	// Windows sets the directory's own list first and carries it down to what is already inside
	// after that. Cut short in between (a time limit, a PC switched off), the directory reads as
	// private while files in it do not. So a marker is left before the grant and removed once it is
	// proved, and a directory that still holds one is written again. A directory just made holds
	// nothing to carry the list down to.
	if (directory && !created) {
		const found = io.readSddl()
		// The list first, then the marker: whoever wrote the list just read left its marker before
		// writing, so a grant that is still running in another process is seen here too.
		if (found !== null && isPrivateDirectorySddl(found, sid) && !io.marker.present()) {
			if (once) provenPrivateDirectories.remember(path, identity)
			return
		}
		io.marker.leave()
	}
	io.runIcacls(icaclsPrivateArgs(path, sid, directory))

	let saved = io.readSddl()
	if (saved === null) {
		throw new CredentialStoreError(
			`could not read back the access-control list of ${path}, so its privacy is unestablished.`,
			{ transient: true, reason: 'acl-unreadable' },
		)
	}
	if (!directory) {
		// A new file in a folder with nothing to inherit can carry other explicit entries from the
		// creator token's default list (a logon session, a group). Remove each, then read again.
		const stray = strayFileTrustees(saved, sid)
		if (stray.length > 0) {
			io.runIcacls([toNamespacedPath(path), '/remove:g', ...stray.map((s) => `*${s}`)])
			saved = io.readSddl()
			if (saved === null) {
				throw new CredentialStoreError(
					`could not read back the access-control list of ${path}, so its privacy is unestablished.`,
					{ transient: true, reason: 'acl-unreadable' },
				)
			}
		}
	}
	const proof = assertSoleOwnerSddl(saved, sid, path, { file: !directory })
	if (proof.administratorsAccepted && !noticedAdministrators.has(path)) {
		noticedAdministrators.add(path)
		// Last resort: the removal above did not take (a policy or an endpoint agent put the group
		// back). Members of that group can take ownership of the file anyway, so a file keeps its
		// protection from every other account; say so once per path instead of failing every start.
		// A plain stderr line (rare, once per path) rather than a channel the screen could redraw over.
		process.stderr.write(
			`namzu: ${path} also grants ${proof.administratorName ?? 'BUILTIN\\Administrators (BA)'}; other accounts have no access. Administrators can take ownership of a file regardless.\n`,
		)
	}
	if (directory) io.marker.remove()
	if (once && directory) provenPrivateDirectories.remember(path, identity)
}

const ALIAS_SIDS: Readonly<Record<string, string>> = {
	WD: 'S-1-1-0',
	AU: 'S-1-5-11',
	BU: 'S-1-5-32-545',
	BA: 'S-1-5-32-544',
	CO: 'S-1-3-0',
	IU: 'S-1-5-4',
	AN: 'S-1-5-7',
	LS: 'S-1-5-19',
	NS: 'S-1-5-20',
}

/**
 * The security identifiers of explicit allow entries on a file that are neither the current
 * account nor LocalSystem, so they can be removed by name. The alias table is deliberately
 * partial: an alias with no fixed identifier (such as DA) is left out of the removal, and the
 * proof refuses the file afterwards naming it. `icacls /save` prints full identifiers, so that
 * path is not reached in practice.
 */
export function strayFileTrustees(sddl: string, sid: string): string[] {
	const body = sddl.match(/D:[A-Z]*(.*?)(?=[OGS]:|[\r\n]|$)/u)?.[1] ?? ''
	const out = new Set<string>()
	for (const m of body.matchAll(/\(([^()]*)\)/g)) {
		const ace = (m[1] ?? '').split(';')
		if (ace.length !== 6 || ace[0] !== 'A' || /IO|ID/iu.test(ace[1] ?? '')) continue
		const raw = (ace[5] ?? '').toUpperCase()
		const resolved = ALIAS_SIDS[raw] ?? raw
		if (!/^S-1-[0-9-]+$/u.test(resolved)) continue
		if (resolved === sid.toUpperCase() || resolved === 'S-1-5-18') continue
		out.add(resolved)
	}
	return [...out]
}

/**
 * Directories this process has already proved private, by path and by the directory's identity
 * (device, inode, creation time), so a path that now names a different directory is not trusted.
 * It remembers a proof only after the read-back succeeded, never a failure, and holds a bounded
 * number of entries. Exported for its tests; the proof itself stays in `restrictToOwnerWindows`.
 */
export function createDirectoryProofCache(limit = 256) {
	const proven = new Map<string, string>()
	return {
		has: (path: string, identity: string): boolean => proven.get(path) === identity,
		remember(path: string, identity: string): void {
			if (!proven.has(path) && proven.size >= limit) proven.clear()
			proven.set(path, identity)
		},
		forget: (path: string): void => {
			proven.delete(path)
		},
		get size(): number {
			return proven.size
		},
	}
}
const provenPrivateDirectories = createDirectoryProofCache()

/**
 * The file's discretionary access-control list, as SDDL, or `null`.
 *
 * `null` off Windows and on any failure to read. Exported so a test can make
 * the Windows arm a real assertion instead of "the write did not throw" —
 * without it, deleting the entire protection step would kill no test on the
 * platform the protection is FOR, and the only coverage would be the POSIX
 * branch running somewhere else.
 *
 * `icacls /save` writes a UTF-16 file whose second line is the descriptor.
 * SDDL names principals by security identifier, so nothing here depends on
 * the machine's display language.
 */
export function readAclSddl(
	path: string,
	processTimeoutMs = ACL_PROCESS_TIMEOUT_MS,
): string | null {
	if (platform() !== 'win32') return null
	try {
		return saveAclSddl(path, processTimeoutMs)
	} catch {
		return null
	}
}

/** `readAclSddl` on Windows, with the failure left for the caller to tell apart. */
function saveAclSddl(path: string, processTimeoutMs: number): string {
	const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
	const aclPath = join(tmpdir(), `namzu-acl-${randomBytes(6).toString('hex')}`)
	try {
		execFileSync(
			join(system32, 'icacls.exe'),
			[toNamespacedPath(path), '/save', toNamespacedPath(aclPath)],
			{
				encoding: 'utf8',
				timeout: processTimeoutMs,
				stdio: ['ignore', 'pipe', 'ignore'],
				windowsHide: true,
			},
		)
		return readFileSync(aclPath, 'utf16le')
	} finally {
		rmSync(aclPath, { force: true })
	}
}

/** The current account's security identifier, or `null` off Windows / on failure. */
export function currentUserSid(processTimeoutMs = ACL_PROCESS_TIMEOUT_MS): string | null {
	if (platform() !== 'win32') return null
	// The account a process runs as does not change while it runs, and asking costs a Windows
	// process each time. Only an answer is kept; a failure is asked again.
	if (knownUserSid) return knownUserSid
	const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
	try {
		const out = execFileSync(join(system32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
			encoding: 'utf8',
			timeout: processTimeoutMs,
			stdio: ['ignore', 'pipe', 'ignore'],
			windowsHide: true,
		})
		knownUserSid = out.match(/"(S-1-[0-9-]+)"/)?.[1]
		return knownUserSid ?? null
	} catch {
		return null
	}
}
let knownUserSid: string | undefined

const SID_NAMES: Readonly<Record<string, string>> = {
	WD: 'Everyone (WD)',
	'S-1-1-0': 'Everyone (WD)',
	AU: 'Authenticated Users (AU)',
	'S-1-5-11': 'Authenticated Users (AU)',
	BU: 'Users (BU)',
	'S-1-5-32-545': 'Users (BU)',
	BA: 'BUILTIN\\Administrators (BA)',
	'S-1-5-32-544': 'BUILTIN\\Administrators (BA)',
	CO: 'CREATOR OWNER (CO)',
	'S-1-3-0': 'CREATOR OWNER (CO)',
	IU: 'Interactive (IU)',
	'S-1-5-4': 'Interactive (IU)',
	AN: 'Anonymous (AN)',
	'S-1-5-7': 'Anonymous (AN)',
	LS: 'Local Service (LS)',
	NS: 'Network Service (NS)',
	DA: 'Domain Admins (DA)',
	LA: 'the local Administrator account (LA)',
	DU: 'Domain Users (DU)',
}

function describeTrustee(trustee: string): string {
	const upper = trustee.toUpperCase()
	const named = SID_NAMES[upper]
	if (named) return named
	if (upper.startsWith('S-1-5-5-')) return `a logon session (${trustee})`
	return `${trustee}`
}

/**
 * Accounts every Windows profile already trusts with its files: the built-in Administrators
 * group, the machine's and the domain's administrator groups, and TrustedInstaller. Their members
 * can take ownership of any file, so refusing them protects nothing and made a company machine
 * whose default list names them unusable.
 */
function isAdministratorGroup(normalized: string): boolean {
	if (normalized === 'S-1-5-32-544' || normalized === 'DA' || normalized === 'EA') return true
	if (normalized === 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464') return true
	return isRelativeId(normalized, 512) || isRelativeId(normalized, 519)
}

/** True when `sid` is a machine or domain account identifier ending in the relative id `rid`. */
function isRelativeId(sid: string, rid: number): boolean {
	return new RegExp(`^S-1-5-21(?:-\\d+){3}-${rid}$`, 'iu').test(sid.trim())
}

/**
 * Require a protected SDDL discretionary ACL that grants the current account
 * access, with no other allowed principal except Windows LocalSystem.
 *
 * With `{ file: true}` the built-in Administrators group (`BA`) is also
 * tolerated, and only as a plain non-inheriting entry with rights. The owner is not
 * examined: `icacls /save` does not write one. Its members can
 * take ownership of any file, so refusing it protects nothing, while it made a
 * company machine whose default list names the group unusable. A directory
 * never accepts it. Everything else stays refused.
 *
 * Split out from the spawning above because it is the actual assertion, and
 * an assertion that can only run on one operating system is an assertion
 * nobody checks. Every entry is examined, not just the first: an ACL reading
 * `(A;;FA;;;US)(A;;FA;;;WD)` grants us AND everyone, and a check that stopped
 * at a match would call that private.
 */
export function assertSoleOwnerSddl(
	sddl: string,
	sid: string,
	path: string,
	options: { readonly file?: boolean } = {},
): { administratorsAccepted: boolean; administratorName?: string | undefined } {
	const dacl = sddl.match(/D:([A-Z]*)(.*?)(?=[OGS]:|[\r\n]|$)/u)
	const flags = dacl?.[1] ?? ''
	const body = dacl?.[2] ?? ''
	if (!dacl || !/^(?:\([^()]*\))+$/u.test(body)) {
		throw new CredentialStoreError(
			`the access-control list of ${path} could not be read back, so its privacy is unestablished.`,
			{ reason: 'acl-unreadable' },
		)
	}
	if (!flags.includes('P')) {
		throw new CredentialStoreError(
			`${path} still inherits permissions from its parent folder, so accounts other than yours may read it.`,
			{ reason: 'inherits' },
		)
	}
	const aces = [...body.matchAll(/\(([^)]*)\)/g)].map((m) => (m[1] ?? '').split(';'))
	if (aces.length === 0) {
		throw new CredentialStoreError(
			`the access-control list of ${path} could not be read back, so its privacy is unestablished.`,
			{ reason: 'acl-unreadable' },
		)
	}
	let grantsCurrentAccount = false
	let administratorsAccepted = false
	let administratorName: string | undefined
	for (const ace of aces) {
		const type = ace[0] ?? ''
		const trustee = ace[5] ?? ''
		// Object/conditional ACEs need a different parser. They cannot be
		// classified as harmless merely because their type is not plain A.
		if (ace.length !== 6 || (type !== 'A' && type !== 'D') || ace[3] || ace[4]) {
			throw new CredentialStoreError(
				`the access-control list of ${path} contains an unsupported entry, so its privacy is unestablished.`,
				{ reason: 'acl-unreadable' },
			)
		}
		if (type === 'D') continue
		const normalized = normalizeSddlTrustee(trustee, sid)
		const currentAccount = normalized === normalizeSddlTrustee(sid, sid)
		const administrators =
			options.file === true &&
			isAdministratorGroup(normalized) &&
			Boolean(ace[2]) &&
			!/OI|CI|IO|ID/iu.test(ace[1] ?? '')
		if (administrators) {
			administratorsAccepted = true
			administratorName ??= describeTrustee(trustee)
			continue
		}
		if (!currentAccount && normalized !== 'S-1-5-18') {
			throw new CredentialStoreError(
				`${path} grants access to an account other than yours (${describeTrustee(trustee)}) — refusing to keep a credential there. Remove that account from the Security tab of the file or folder, or run namzu as an account that owns its home folder (set NAMZU_HOME to a folder only you can reach).`,
				{ reason: 'foreign-grant' },
			)
		}
		// An inherit-only grant applies to descendants, not this path. A
		// SYSTEM-only list likewise says nothing about the current user's access.
		if (currentAccount && !(ace[1] ?? '').includes('IO') && ace[2]) {
			grantsCurrentAccount = true
		}
	}
	if (!grantsCurrentAccount) {
		throw new CredentialStoreError(
			`${path} ended with no access granted to your account, which is not a credential store — refusing.`,
			{ reason: 'no-access' },
		)
	}
	return { administratorsAccepted, administratorName }
}

/**
 * True when a directory's list is already what `icaclsPrivateArgs` leaves, so writing it again
 * changes nothing. Stricter than the proof on purpose: it must pass the proof, hold no deny entry,
 * and give the current account full control that new files and folders inherit. A list that only
 * passes the proof (a narrower grant, or one a new file would not inherit) is granted again.
 */
export function isPrivateDirectorySddl(sddl: string, sid: string): boolean {
	try {
		assertSoleOwnerSddl(sddl, sid, '')
	} catch {
		return false
	}
	const body = sddl.match(/D:[A-Z]*(.*?)(?=[OGS]:|[\r\n]|$)/u)?.[1] ?? ''
	const aces = [...body.matchAll(/\(([^)]*)\)/g)].map((m) => (m[1] ?? '').toUpperCase().split(';'))
	if (aces.some((ace) => ace[0] !== 'A')) return false
	return aces.some((ace) => {
		const flags = ace[1] ?? ''
		return (
			normalizeSddlTrustee(ace[5] ?? '', sid) === normalizeSddlTrustee(sid, sid) &&
			flags.includes('OI') &&
			flags.includes('CI') &&
			!flags.includes('IO') &&
			!flags.includes('NP') &&
			(ace[2] === 'FA' || ace[2] === '0X1F01FF')
		)
	})
}

/**
 * A trustee as SDDL writes it, as the identifier it stands for where that is fixed. The built-in
 * Administrator account (relative id 500) is written as `LA` in SDDL, the built-in Guest (501) as
 * `LG`. When that account is the one running namzu, `LA` names the current account itself, not
 * another one: the machine's first account is this one on a fresh install, and a runner or a
 * single-user machine runs as it.
 */
function normalizeSddlTrustee(value: string, sid: string): string {
	const upper = value.toUpperCase()
	if (upper === 'SY') return 'S-1-5-18'
	if (upper === 'BA') return 'S-1-5-32-544'
	if (upper === 'LA' && isRelativeId(sid, 500)) return sid.toUpperCase()
	if (upper === 'LG' && isRelativeId(sid, 501)) return sid.toUpperCase()
	return upper
}
