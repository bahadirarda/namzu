/**
 * The DPAPI file backend (Windows): each entry is protected with Windows data protection for the
 * current user, by the Windows helper, and kept as one small file in the private `secrets` folder.
 *
 * A file is `dpapi-<kind>[-<hash of the name>].json` holding `{ version, store: "dpapi", kind, name?, data }`
 * where `data` is the protected blob as base64. The kind and the name (a provider id, a server
 * address) are not secret and stay readable so `list` needs no helper; the value never is. Because the
 * blob opens only for this account on this machine, the file's access list is defence in depth: a
 * proof that fails is a logged warning, never a refusal (a plain file still refuses). Everything else
 * is what the other stores do: a private work folder, the store lock, a temporary file moved into
 * place by one rename, and a compare-and-swap for the rotating tokens.
 *
 * No helper means nothing is stored: a write says plainly that the Windows helper is missing and
 * keeps nothing (never a plain file). A read of what the helper cannot open finds nothing.
 *
 * Older Namzu builds do not know these files; they see no sign-in and ask to sign in again.
 */

import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { cliLogger } from '../../logging.js'
import {
	CredentialStoreError,
	probeCredentialWriteUnlocked,
	restrictToOwner,
	sameCodexCredential,
	sameCredential,
	withCredentialStoreLock,
	writeCredentialBodyUnlocked,
} from '../providers/credential-store.js'
import { sameM365Credential } from '../providers/m365/credential.js'
import { namzuHomePath } from '../state/home.js'
import { DpapiError, type DpapiHelper, createDpapiHelper } from './dpapi-helper.js'
import type {
	CredentialVault,
	NamedVaultKind,
	SwappableVaultKind,
	VaultInspection,
	VaultKind,
	VaultLocation,
	VaultSwap,
	VaultValues,
} from './vault.js'

export const DPAPI_FILE_VERSION = 1 as const

const FILE_PREFIX = 'dpapi-'
const NAMED = new Set<string>(['api-key', 'mcp-oauth'])
const SIGN_INS: readonly VaultKind[] = ['claude-sign-in', 'chatgpt-sign-in']

/** The private folder these files live in: the same `secrets` folder the Microsoft 365 file uses. */
export function dpapiFolder(home?: string): string {
	return join(namzuHomePath(home), 'secrets')
}

function slotOf(kind: VaultKind, name: string | undefined): string {
	if (!NAMED.has(kind)) return kind
	if (name === undefined || name === '') {
		throw new CredentialStoreError(`the credential vault needs a name for "${kind}"`)
	}
	return `${kind}-${createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 24)}`
}

export function dpapiFilePath(kind: VaultKind, name: string | undefined, home?: string): string {
	return join(dpapiFolder(home), `${FILE_PREFIX}${slotOf(kind, name)}.json`)
}

interface Envelope {
	readonly kind: string
	readonly name?: string
	readonly blob: Buffer
}

function parseEnvelope(text: string): Envelope | null {
	try {
		const value = JSON.parse(text) as Record<string, unknown>
		if (value.version !== DPAPI_FILE_VERSION || value.store !== 'dpapi') return null
		if (typeof value.kind !== 'string' || typeof value.data !== 'string') return null
		if (value.name !== undefined && typeof value.name !== 'string') return null
		const blob = Buffer.from(value.data, 'base64')
		if (blob.length === 0) return null
		return { kind: value.kind, ...(value.name !== undefined ? { name: value.name } : {}), blob }
	} catch {
		return null
	}
}

function validValue(kind: VaultKind, value: unknown): boolean {
	if (kind === 'api-key' || kind === 'gemini-api-key') return typeof value === 'string'
	return typeof value === 'object' && value !== null
}

function same(kind: SwappableVaultKind, held: unknown, expected: unknown): boolean {
	if (held === null || held === undefined) return false
	switch (kind) {
		case 'claude-sign-in':
			return sameCredential(
				held as VaultValues['claude-sign-in'],
				expected as VaultValues['claude-sign-in'],
			)
		case 'chatgpt-sign-in':
			return sameCodexCredential(
				held as VaultValues['chatgpt-sign-in'],
				expected as VaultValues['chatgpt-sign-in'],
			)
		case 'm365-sign-in':
			return sameM365Credential(
				held as VaultValues['m365-sign-in'],
				expected as VaultValues['m365-sign-in'],
			)
	}
}

export interface DpapiVaultOptions {
	/** The helper that protects; the one the environment names when omitted. */
	readonly helper?: DpapiHelper
}

/** The vault over Windows data protection. `home` is the Namzu home to use, as every store takes it. */
export function createDpapiFileVault(
	home?: string,
	options: DpapiVaultOptions = {},
): CredentialVault {
	const helper = options.helper ?? createDpapiHelper()
	const warned = new Set<string>()
	const warnOnce = (key: string, message: string, reason: string): void => {
		if (warned.has(key)) return
		warned.add(key)
		cliLogger().warn(message, { 'namzu.credential.store.reason': reason })
	}
	// Unlocked reads of an unchanged file reuse the last answer, so a refresh loop does not start the
	// helper for every read. The stamp changes with every replacement (a rename gives a new file).
	const cache = new Map<string, { stamp: string; value: unknown }>()

	const proveOrWarn = (path: string): void => {
		try {
			restrictToOwner(path)
		} catch (error) {
			if (!(error instanceof CredentialStoreError)) throw error
			warnOnce(
				`acl:${path}`,
				'A sign-in protected with Windows data protection could not be proved private by its access list; it was kept because only this account can open it',
				error.reason,
			)
		}
	}
	const lockOptions = {
		onFolderProofFailure: (error: CredentialStoreError) =>
			warnOnce(
				'acl:folder',
				'The private folder for protected sign-ins could not be proved private by its access list; work went on because only this account can open the sign-ins',
				error.reason,
			),
	}

	const ensureFolder = (): void => {
		const folder = dpapiFolder(home)
		mkdirSync(folder, { recursive: true, mode: 0o700 })
		const entry = lstatSync(folder)
		if (entry.isSymbolicLink() || !entry.isDirectory()) {
			throw new CredentialStoreError(`credential directory must be a real directory: ${folder}`, {
				reason: 'not-a-directory',
			})
		}
	}

	/** The entry at `path`: its state, and its value when usable. Never throws. */
	const read = (
		kind: VaultKind,
		path: string,
	): { state: VaultInspection; value: unknown | null } => {
		let stamp: string
		let text: string
		try {
			const entry = lstatSync(path, { bigint: true })
			if (!entry.isFile() || entry.isSymbolicLink()) return { state: 'unreadable', value: null }
			stamp = `${entry.ino}:${entry.size}:${entry.mtimeNs}`
			const hit = cache.get(path)
			if (hit?.stamp === stamp) return { state: 'usable', value: structuredClone(hit.value) }
			text = readFileSync(path, 'utf8')
		} catch (error) {
			return (error as NodeJS.ErrnoException).code === 'ENOENT'
				? { state: 'absent', value: null }
				: { state: 'unreadable', value: null }
		}
		const envelope = parseEnvelope(text)
		if (envelope === null || envelope.kind !== kind) return { state: 'unreadable', value: null }
		try {
			const value: unknown = JSON.parse(helper.unprotect(envelope.blob).toString('utf8'))
			if (!validValue(kind, value)) return { state: 'unreadable', value: null }
			cache.set(path, { stamp, value: structuredClone(value) })
			return { state: 'usable', value }
		} catch (error) {
			if (error instanceof DpapiError) {
				warnOnce(
					`read:${error.reason}:${path}`,
					`A stored sign-in could not be read: ${error.message}`,
					error.reason,
				)
			}
			return { state: 'unreadable', value: null }
		}
	}

	const get = <K extends VaultKind>(kind: K, name?: string): VaultValues[K] | null =>
		(read(kind, dpapiFilePath(kind, name, home)).value ?? null) as VaultValues[K] | null

	/** Protect and place one entry. The caller holds the lock. */
	const writeUnlocked = (
		kind: VaultKind,
		value: unknown,
		name: string | undefined,
		path: string,
	): string => {
		let blob: Buffer
		try {
			blob = helper.protect(Buffer.from(JSON.stringify(value), 'utf8'))
		} catch (error) {
			if (error instanceof DpapiError) {
				throw new CredentialStoreError(error.message, {
					reason: error.reason === 'protect-failed' ? 'write-failed' : 'os-store-unavailable',
				})
			}
			throw error
		}
		const body = `${JSON.stringify({
			version: DPAPI_FILE_VERSION,
			store: 'dpapi',
			kind,
			...(name !== undefined ? { name } : {}),
			data: blob.toString('base64'),
		})}\n`
		return writeCredentialBodyUnlocked(body, path, false, { prove: proveOrWarn })
	}

	/** Refuse before taking a lock or writing anything when no helper can protect. */
	const requireHelper = (): void => {
		if (helper.path() === undefined) {
			// Ask for the plain reason (not Windows, or the helper is missing) through the adapter.
			try {
				helper.protect(Buffer.alloc(1))
			} catch (error) {
				if (error instanceof DpapiError) {
					throw new CredentialStoreError(error.message, { reason: 'os-store-unavailable' })
				}
				throw error
			}
		}
	}

	const inEntry = <T>(path: string, operation: () => T): T => {
		ensureFolder()
		return withCredentialStoreLock(path, operation, lockOptions)
	}

	const filesOf = (kinds: readonly VaultKind[]): Array<{ kind: VaultKind; file: string }> => {
		let names: string[]
		try {
			names = readdirSync(dpapiFolder(home))
		} catch {
			return []
		}
		const found: Array<{ kind: VaultKind; file: string }> = []
		for (const kind of kinds) {
			const exact = `${FILE_PREFIX}${kind}.json`
			const family = `${FILE_PREFIX}${kind}-`
			for (const name of names) {
				if (
					name === exact ||
					(NAMED.has(kind) && name.startsWith(family) && name.endsWith('.json'))
				) {
					found.push({ kind, file: join(dpapiFolder(home), name) })
				}
			}
		}
		return found
	}

	const nameOf = (file: string): string | undefined => {
		try {
			return parseEnvelope(readFileSync(file, 'utf8'))?.name
		} catch {
			return undefined
		}
	}

	const removeFile = (path: string): boolean => {
		inEntry(path, () => rmSync(path, { force: true }))
		cache.delete(path)
		return true
	}

	const location = (path: string): VaultLocation => ({
		backend: 'dpapi',
		protection: 'windows-dpapi',
		path,
		shared: null,
	})

	return {
		backend: 'dpapi',
		get,
		put(kind, value, name) {
			requireHelper()
			const path = dpapiFilePath(kind, name, home)
			return inEntry(path, () => writeUnlocked(kind, value, name, path))
		},
		remove(kind, name) {
			const path = dpapiFilePath(kind, name, home)
			let present = true
			try {
				lstatSync(path)
			} catch {
				present = false
			}
			if (present) removeFile(path)
			return present
		},
		removeIf(kind, expected, name) {
			const path = dpapiFilePath(kind, name, home)
			return inEntry(path, () => {
				if (read(kind, path).value !== expected) return false
				rmSync(path, { force: true })
				cache.delete(path)
				return true
			})
		},
		removeAll(family) {
			const kinds: readonly VaultKind[] = family === 'sign-ins' ? SIGN_INS : ['api-key']
			for (const { file } of filesOf(kinds)) removeFile(file)
		},
		replaceIf<K extends SwappableVaultKind>(
			kind: K,
			expected: VaultValues[K],
			replacement: VaultValues[K],
		): VaultSwap<VaultValues[K]> {
			requireHelper()
			const path = dpapiFilePath(kind, undefined, home)
			return inEntry(path, () => {
				const current = read(kind, path).value as VaultValues[K] | null
				if (!same(kind, current, expected)) return { replaced: false, current }
				writeUnlocked(kind, replacement, undefined, path)
				return { replaced: true, current: structuredClone(replacement) }
			})
		},
		checkWritable(kind) {
			requireHelper()
			const path = dpapiFilePath(kind, undefined, home)
			inEntry(path, () => probeCredentialWriteUnlocked(path))
		},
		readAll() {
			const all: Record<string, string> = Object.create(null)
			for (const { kind, file } of filesOf(['api-key'])) {
				const name = nameOf(file)
				const value = read(kind, file).value
				if (name !== undefined && typeof value === 'string') all[name] = value
			}
			return all
		},
		list(kind: NamedVaultKind) {
			return filesOf([kind])
				.map(({ file }) => nameOf(file))
				.filter((name): name is string => name !== undefined)
				.sort()
		},
		inspect(kind, name): VaultInspection {
			return read(kind, dpapiFilePath(kind, name, home)).state
		},
		where(kind, name) {
			const path = dpapiFilePath(kind, name, home)
			try {
				return statSync(path).isFile() ? location(path) : null
			} catch {
				return null
			}
		},
	}
}
