/**
 * The OS backend: the vault over the operating system's secret store.
 *
 * What is kept. All entries are one JSON document, held as one item in the store (service
 * `namzu-credentials`, account `vault`). When the document is small enough for the store
 * (`driver.maxValueBytes`) the item is the document. When it is larger, or the store says it is too
 * large, the document is encrypted into a file in the private `secrets` folder (AES-256-GCM, a fresh
 * 12-byte IV per write, a 16-byte tag, written atomically) and the item holds only the key and a
 * pointer. The key is made once and kept, so a reader that sees the item always finds a file that
 * opens with it; it is dropped with the last entry. The file alone is useless without the store.
 *
 * What it refuses. Nothing here falls back to a plain file: if the store cannot be reached the read
 * finds nothing (the reason is kept for `problem()`), and a write throws `CredentialStoreError` in
 * plain words. Every write is read back and compared before it is reported kept.
 *
 * MCP server sign-ins are not held by the store: `mcp` is the vault that takes them. Production passes one
 * that refuses, so `os` never leaves a plain file (the MCP sign-in store refuses first); tests pass a memory vault.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import {
	CredentialStoreError,
	withCredentialStoreLock,
	writeCredentialBodyUnlocked,
} from '../providers/credential-store.js'
import { namzuHomePath } from '../state/home.js'
import { sameSwappable } from './memory-backend.js'
import { type OsKeyDriver, OsStoreError } from './os-store.js'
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

export const OS_VAULT_ACCOUNT = 'vault'
const DOCUMENT_VERSION = 1
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const AAD = Buffer.from('namzu-credential-vault-v1', 'utf8')
const NAMED = new Set<string>(['api-key'])
const KINDS = new Set<string>([
	'claude-sign-in',
	'chatgpt-sign-in',
	'm365-sign-in',
	'api-key',
	'gemini-api-key',
])

/** Where the encrypted document lives when it is too large for the store. */
export function osVaultFilePath(home?: string): string {
	return join(namzuHomePath(home), 'secrets', 'os-vault.enc')
}

/** The service name, apart for any home that is not the default one. */
export function osVaultService(home?: string): string {
	const resolved = namzuHomePath(home)
	if (resolved === namzuHomePath()) return 'namzu-credentials'
	// A short tag of the folder's path: another home keeps its own item.
	return `namzu-credentials-${createHash('sha256').update(resolved).digest('hex').slice(0, 8)}`
}

export interface OsVault extends CredentialVault {
	/** The plain sentence for the last time the store could not be reached or read, or `null`. */
	problem(): string | null
}

export interface OsVaultOptions {
	readonly driver: OsKeyDriver
	readonly mcp: CredentialVault
	readonly home?: string
	/** Test seam: where the encrypted file lives. */
	readonly file?: string
	/** Test seam: where the item is kept. */
	readonly service?: string
	/** Test seam: the random bytes for keys and IVs. */
	readonly random?: (size: number) => Buffer
}

type Entry = { readonly kind: string; readonly name: string | null; readonly value: unknown }

/** JSON with every non-ASCII character escaped, so the store only ever holds printable text. */
function asciiJson(value: unknown): string {
	return JSON.stringify(value).replace(
		/[\u007f-￿]/gu,
		(ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
	)
}

const slot = (kind: string, name: string | null | undefined): string =>
	NAMED.has(kind) ? `${kind}\u0000${name ?? ''}` : kind

function needName(kind: string, name: string | undefined): string {
	if (name === undefined || name === '') {
		throw new CredentialStoreError(`the credential vault needs a name for "${kind}"`)
	}
	return name
}

function encrypt(plain: string, key: Buffer, random: (size: number) => Buffer): string {
	const iv = random(IV_BYTES)
	const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES })
	cipher.setAAD(AAD)
	const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
	return `${JSON.stringify({
		v: DOCUMENT_VERSION,
		alg: ALGORITHM,
		iv: iv.toString('base64'),
		tag: cipher.getAuthTag().toString('base64'),
		data: data.toString('base64'),
	})}\n`
}

function decrypt(body: string, key: Buffer): string | null {
	try {
		const parsed = JSON.parse(body) as Record<string, unknown>
		if (parsed.v !== DOCUMENT_VERSION || parsed.alg !== ALGORITHM) return null
		const iv = Buffer.from(String(parsed.iv), 'base64')
		const tag = Buffer.from(String(parsed.tag), 'base64')
		if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null
		const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES })
		decipher.setAAD(AAD)
		decipher.setAuthTag(tag)
		return Buffer.concat([
			decipher.update(Buffer.from(String(parsed.data), 'base64')),
			decipher.final(),
		]).toString('utf8')
	} catch {
		return null
	}
}

function parseEntries(text: string): Entry[] | null {
	try {
		const parsed = JSON.parse(text) as { v?: unknown; entries?: unknown }
		if (parsed.v !== DOCUMENT_VERSION || !Array.isArray(parsed.entries)) return null
		const entries: Entry[] = []
		for (const raw of parsed.entries as unknown[]) {
			const item = raw as { kind?: unknown; name?: unknown; value?: unknown }
			if (typeof item.kind !== 'string' || !KINDS.has(item.kind)) continue
			if (item.value === undefined || item.value === null) continue
			entries.push({
				kind: item.kind,
				name: typeof item.name === 'string' ? item.name : null,
				value: item.value,
			})
		}
		return entries
	} catch {
		return null
	}
}

/** The state of the held document: what it holds, and how it is kept. */
type Loaded =
	| { readonly ok: true; readonly entries: Entry[]; readonly key: Buffer | null }
	| { readonly ok: false; readonly reason: 'unreadable' | 'unavailable' }

export function createOsVault(options: OsVaultOptions): OsVault {
	const { driver, mcp } = options
	const random = options.random ?? randomBytes
	const service = options.service ?? osVaultService(options.home)
	const file = options.file ?? osVaultFilePath(options.home)
	const protection = driver.id === 'macos-keychain' ? 'os-keychain' : 'os-secret-service'
	let lastProblem: string | null = null

	const readFile = (): string | null => {
		try {
			const info = lstatSync(file)
			if (!info.isFile() || info.isSymbolicLink()) return null
			return readFileSync(file, 'utf8')
		} catch {
			return null
		}
	}

	const load = (): Loaded => {
		let text: string | null
		try {
			text = driver.read(service, OS_VAULT_ACCOUNT)
		} catch (error) {
			if (error instanceof OsStoreError) {
				lastProblem = error.message
				return { ok: false, reason: 'unavailable' }
			}
			throw error
		}
		lastProblem = null
		if (text === null) return { ok: true, entries: [], key: null }
		let parsed: { overflow?: { key?: unknown } } & Record<string, unknown>
		try {
			parsed = JSON.parse(text)
		} catch {
			return { ok: false, reason: 'unreadable' }
		}
		if (parsed.overflow !== undefined) {
			const key =
				typeof parsed.overflow?.key === 'string' ? Buffer.from(parsed.overflow.key, 'base64') : null
			if (key === null || key.length !== KEY_BYTES) return { ok: false, reason: 'unreadable' }
			const body = readFile()
			if (body === null) return { ok: false, reason: 'unreadable' }
			const plain = decrypt(body, key)
			const entries = plain === null ? null : parseEntries(plain)
			return entries === null ? { ok: false, reason: 'unreadable' } : { ok: true, entries, key }
		}
		const entries = parseEntries(text)
		return entries === null ? { ok: false, reason: 'unreadable' } : { ok: true, entries, key: null }
	}

	const refuse = (what: string, cause: string): never => {
		throw new CredentialStoreError(
			`${what} ${cause} Nothing was stored, and Namzu did not fall back to a plain file because NAMZU_CREDENTIAL_STORE is os. Set it to file to keep sign-ins in a plain file, or to auto for the default.`,
			{ reason: 'os-store-unavailable' },
		)
	}

	const guarded = <T>(operation: () => T): T => {
		try {
			return operation()
		} catch (error) {
			if (error instanceof OsStoreError) {
				lastProblem = error.message
				return refuse('The operating system store could not be used.', `${error.message}`)
			}
			throw error
		}
	}

	/** Keep `entries` (or nothing). Caller holds the store lock. */
	const commit = (entries: readonly Entry[], held: Buffer | null): void => {
		if (entries.length === 0) {
			driver.erase(service, OS_VAULT_ACCOUNT)
			rmSync(file, { force: true })
			return
		}
		const text = asciiJson({ v: DOCUMENT_VERSION, entries })
		let inline = Buffer.byteLength(text, 'utf8') <= driver.maxValueBytes
		if (inline) {
			try {
				driver.write(service, OS_VAULT_ACCOUNT, text)
			} catch (error) {
				if (!(error instanceof OsStoreError) || error.problem !== 'too-large') throw error
				inline = false
			}
		}
		if (inline) {
			verifyItem(text)
			// Only now is the file no longer the one the item points at.
			rmSync(file, { force: true })
			return
		}
		const key = held ?? random(KEY_BYTES)
		const body = encrypt(text, key, random)
		const pointer = asciiJson({
			v: DOCUMENT_VERSION,
			overflow: { key: key.toString('base64'), file: 'os-vault.enc' },
		})
		// The file first (atomic), then the item that points at it: a reader never sees a pointer
		// to a file that is not there yet. The key is kept, so an older file stays readable meanwhile.
		mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
		writeCredentialBodyUnlocked(body, file)
		driver.write(service, OS_VAULT_ACCOUNT, pointer)
		verifyItem(pointer)
		const back = readFile()
		const plain = back === null ? null : decrypt(back, key)
		if (plain !== text) {
			throw new CredentialStoreError(
				'The encrypted credential file did not read back the way it was written, so the sign-in was not trusted as kept.',
				{ reason: 'os-store-unavailable' },
			)
		}
	}

	const verifyItem = (expected: string): void => {
		const back = driver.read(service, OS_VAULT_ACCOUNT)
		if (back !== expected) {
			throw new CredentialStoreError(
				`${driver.label} did not return what was written (the item read back differently), so the sign-in was not trusted as kept. Nothing was stored in a plain file.`,
				{ reason: 'os-store-unavailable' },
			)
		}
	}

	/** Read, change, write back, under the store lock. `change` returns the new entries, or null for no change. */
	const mutate = <T>(change: (entries: Entry[]) => { entries: Entry[] | null; result: T }): T => {
		return guarded(() => {
			mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
			return withCredentialStoreLock(file, () => {
				const loaded = load()
				if (!loaded.ok) {
					if (loaded.reason === 'unavailable') {
						throw new OsStoreError(
							'other',
							lastProblem ?? 'The operating system store is not available.',
						)
					}
					// A document that cannot be read is not silently replaced: that would erase what is in it.
					throw new CredentialStoreError(
						`The sign-ins held in ${driver.label} could not be read (the item or its encrypted file is damaged), so Namzu will not overwrite them. Sign out everywhere with NAMZU_CREDENTIAL_STORE=os namzu auth logout all, or remove the item named ${service}, and sign in again.`,
						{ reason: 'os-store-unavailable' },
					)
				}
				const outcome = change(loaded.entries)
				if (outcome.entries !== null) commit(outcome.entries, loaded.key)
				return outcome.result
			})
		})
	}

	const find = (entries: readonly Entry[], kind: string, name: string | undefined) =>
		entries.find((entry) => slot(entry.kind, entry.name) === slot(kind, name ?? null))

	const without = (entries: readonly Entry[], kind: string, name: string | undefined) =>
		entries.filter((entry) => slot(entry.kind, entry.name) !== slot(kind, name ?? null))

	const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

	const read = (): Entry[] | null => {
		const loaded = load()
		return loaded.ok ? loaded.entries : null
	}

	const get = <K extends VaultKind>(kind: K, name?: string): VaultValues[K] | null => {
		if (kind === 'mcp-oauth') return mcp.get(kind, name)
		if (NAMED.has(kind)) needName(kind, name)
		const entry = find(read() ?? [], kind, name)
		return entry === undefined ? null : (copy(entry.value) as VaultValues[K])
	}

	return {
		backend: 'os',
		problem: () => lastProblem,
		get,
		put(kind, value, name) {
			if (kind === 'mcp-oauth') return mcp.put(kind, value, name)
			if (NAMED.has(kind)) needName(kind, name)
			return mutate((entries) => ({
				entries: [
					...without(entries, kind, name),
					{ kind, name: NAMED.has(kind) ? (name as string) : null, value: copy(value) },
				],
				result: null as string | null,
			}))
		},
		remove(kind, name) {
			if (kind === 'mcp-oauth') return mcp.remove(kind, name)
			if (NAMED.has(kind)) needName(kind, name)
			return mutate((entries) => {
				const had = find(entries, kind, name) !== undefined
				return { entries: had ? without(entries, kind, name) : null, result: had }
			})
		},
		removeIf(kind, expected, name) {
			if (NAMED.has(kind)) needName(kind, name)
			return mutate((entries) => {
				const held = find(entries, kind, name)
				if (held === undefined || held.value !== expected) return { entries: null, result: false }
				return { entries: without(entries, kind, name), result: true }
			})
		},
		removeAll(family) {
			const kinds =
				family === 'sign-ins'
					? new Set(['claude-sign-in', 'chatgpt-sign-in'])
					: new Set(['api-key'])
			mutate((entries) => {
				const kept = entries.filter((entry) => !kinds.has(entry.kind))
				return { entries: kept.length === entries.length ? null : kept, result: undefined }
			})
		},
		replaceIf<K extends SwappableVaultKind>(
			kind: K,
			expected: VaultValues[K],
			replacement: VaultValues[K],
		): VaultSwap<VaultValues[K]> {
			return mutate<VaultSwap<VaultValues[K]>>((entries) => {
				const held = find(entries, kind, undefined)
				const current = held === undefined ? null : (copy(held.value) as VaultValues[K])
				if (!sameSwappable(kind, current, expected)) {
					return { entries: null, result: { replaced: false, current } }
				}
				return {
					entries: [
						...without(entries, kind, undefined),
						{ kind, name: null, value: copy(replacement) },
					],
					result: { replaced: true, current: copy(replacement) },
				}
			})
		},
		// The store is reached and its document read under the lock; nothing is written to it.
		checkWritable: () => mutate(() => ({ entries: null, result: undefined })),
		readAll() {
			const all: Record<string, string> = Object.create(null)
			for (const entry of read() ?? [])
				if (entry.kind === 'api-key' && entry.name !== null) all[entry.name] = entry.value as string
			return all
		},
		list(kind: NamedVaultKind) {
			if (kind === 'mcp-oauth') return mcp.list(kind)
			return (read() ?? [])
				.filter((entry) => entry.kind === kind && entry.name !== null)
				.map((entry) => entry.name as string)
				.sort()
		},
		inspect(kind, name): VaultInspection {
			if (kind === 'mcp-oauth') return mcp.inspect(kind, name)
			const loaded = load()
			if (!loaded.ok) return 'unreadable'
			return find(loaded.entries, kind, name) === undefined ? 'absent' : 'usable'
		},
		where(kind, name): VaultLocation | null {
			if (kind === 'mcp-oauth') return mcp.where(kind, name)
			const loaded = load()
			if (!loaded.ok || find(loaded.entries, kind, name) === undefined) return null
			return {
				backend: 'os',
				protection,
				path: loaded.key === null ? null : file,
				shared: null,
			}
		},
	}
}
