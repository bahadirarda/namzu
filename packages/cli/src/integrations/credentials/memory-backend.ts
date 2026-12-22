/**
 * The memory backend: entries held in this process only, nothing on disk.
 *
 * It exists so the vault's contract can be tested without a file system, and as a place to hold a
 * sign-in that must not be saved. It follows the same rules the file backend does: a put replaces, a
 * remove of nothing is quiet, a swap succeeds only while the entry still holds what the caller
 * started from. Values are copied in and out, so a caller cannot change a held entry in place.
 */

import { sameCredential } from '../providers/credential-store.js'
import { sameCodexCredential } from '../providers/credential-store.js'
import { sameM365Credential } from '../providers/m365/credential.js'
import type {
	CredentialVault,
	NamedVaultKind,
	SwappableVaultKind,
	VaultInspection,
	VaultKind,
	VaultSwap,
	VaultValues,
} from './vault.js'

const NAMED = new Set<string>(['api-key', 'mcp-oauth'])

function slot(kind: VaultKind, name: string | undefined): string {
	if (NAMED.has(kind)) {
		if (name === undefined || name === '') throw new Error(`the vault needs a name for "${kind}"`)
		return `${kind}\u0000${name}`
	}
	return kind
}

const copy = <T>(value: T): T => structuredClone(value)

/** Whether `held` is the entry a refresher started from, by the comparison each kind already uses. */
export function sameSwappable(kind: SwappableVaultKind, held: unknown, expected: unknown): boolean {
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

export function createMemoryVault(): CredentialVault {
	const held = new Map<string, unknown>()
	const get = <K extends VaultKind>(kind: K, name?: string): VaultValues[K] | null => {
		const value = held.get(slot(kind, name))
		return value === undefined ? null : (copy(value) as VaultValues[K])
	}
	return {
		backend: 'memory',
		get,
		put(kind, value, name) {
			held.set(slot(kind, name), copy(value))
			return null
		},
		remove(kind, name) {
			return held.delete(slot(kind, name))
		},
		removeIf(kind, expected, name) {
			const key = slot(kind, name)
			if (held.get(key) !== expected) return false
			held.delete(key)
			return true
		},
		removeAll(family) {
			const kinds = family === 'sign-ins' ? ['claude-sign-in', 'chatgpt-sign-in'] : ['api-key']
			for (const key of [...held.keys()])
				if (kinds.includes(key.split('\u0000')[0] as string)) held.delete(key)
		},
		replaceIf<K extends SwappableVaultKind>(
			kind: K,
			expected: VaultValues[K],
			replacement: VaultValues[K],
		): VaultSwap<VaultValues[K]> {
			const current = get(kind)
			if (!sameSwappable(kind, current, expected)) return { replaced: false, current }
			held.set(kind, copy(replacement))
			return { replaced: true, current: copy(replacement) }
		},
		checkWritable: () => undefined,
		readAll() {
			const all: Record<string, string> = Object.create(null)
			for (const [key, value] of held) {
				const [kind, name] = key.split('\u0000')
				if (kind === 'api-key' && name !== undefined) all[name] = value as string
			}
			return all
		},
		list(kind: NamedVaultKind) {
			return [...held.keys()]
				.map((key) => key.split('\u0000'))
				.filter(([k]) => k === kind)
				.map(([, name]) => name as string)
				.sort()
		},
		inspect(kind, name): VaultInspection {
			return held.has(slot(kind, name)) ? 'usable' : 'absent'
		},
		where(kind, name) {
			return held.has(slot(kind, name))
				? { backend: 'memory', protection: 'process-memory', path: null, shared: null }
				: null
		},
	}
}
