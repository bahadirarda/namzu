/**
 * The file backend: today's owner-only files, reached through the vault interface.
 *
 * Nothing about how a sign-in is kept changes here. Each kind is the same file at the same path, under
 * the same lock, proved private the same way, with the same errors, because each method calls the
 * store that already did that work: `credentials.json` (the Claude and ChatGPT sign-ins), `secrets/m365-credential.json`,
 * `api-keys.json`, `gemini-api-key.json` and `mcp-oauth/<hash>.json`. Older builds read the same files.
 */

import {
	clearMcpOAuthCredentials,
	listMcpOAuthEndpoints,
	mcpOAuthPath,
	readMcpOAuthRecord,
	writeMcpOAuthRecord,
} from '../mcp/oauth-store.js'
import { accountsFilePath } from '../providers/account-keys.js'
import {
	CredentialStoreError,
	apiKeysPath,
	checkSubscriptionStoreWritable,
	clearAllStoredApiKeys,
	clearAllStoredCredentials,
	clearStoredApiKey,
	clearStoredApiKeyIf,
	clearStoredCodexCredential,
	clearStoredGeminiApiKey,
	clearStoredGeminiApiKeyIf,
	clearStoredSubscriptionCredential,
	googleApiKeyPath,
	inspectStoredCodexCredential,
	inspectStoredSubscriptionCredential,
	locateStoredCodexCredential,
	locateStoredSubscriptionCredential,
	readOwnGeminiApiKey,
	readOwnStoredApiKey,
	readOwnStoredApiKeys,
	readStoredCodexCredential,
	readStoredSubscriptionCredential,
	replaceStoredCodexCredential,
	replaceStoredSubscriptionCredential,
	writeStoredApiKey,
	writeStoredCodexCredential,
	writeStoredGeminiApiKey,
	writeStoredSubscriptionCredential,
} from '../providers/credential-store.js'
import {
	checkM365StoreWritable,
	clearStoredM365Credential,
	m365CredentialPath,
	readStoredM365Credential,
	replaceStoredM365Credential,
	writeStoredM365Credential,
} from '../providers/m365/credential.js'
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

const ownerOnly = (path: string, shared: 'desktop' | null = null): VaultLocation => ({
	backend: 'file',
	protection: 'owner-only-file',
	path,
	shared,
})

function wrongKind(kind: string): never {
	throw new CredentialStoreError(`the credential vault has no entry kind "${kind}"`)
}

function needName(kind: string, name: string | undefined): string {
	if (name === undefined || name === '') {
		throw new CredentialStoreError(`the credential vault needs a name for "${kind}"`)
	}
	return name
}

/** The vault over today's files. `home` is the Namzu home to use, as every store takes it. */
export function createFileVault(home?: string): CredentialVault {
	const get = <K extends VaultKind>(kind: K, name?: string): VaultValues[K] | null => {
		const value = ((): unknown => {
			switch (kind) {
				case 'claude-sign-in':
					return readStoredSubscriptionCredential(home)
				case 'chatgpt-sign-in':
					return readStoredCodexCredential(home)
				case 'm365-sign-in':
					return readStoredM365Credential(home)
				case 'api-key':
					return readOwnStoredApiKey(needName(kind, name), home)
				case 'gemini-api-key':
					return readOwnGeminiApiKey(home)
				case 'mcp-oauth':
					return readMcpOAuthRecord(needName(kind, name), home)
				default:
					return wrongKind(kind)
			}
		})()
		return (value ?? null) as VaultValues[K] | null
	}

	return {
		backend: 'file',
		get,
		put(kind, value, name) {
			switch (kind) {
				case 'claude-sign-in':
					return writeStoredSubscriptionCredential(value as VaultValues['claude-sign-in'], home)
				case 'chatgpt-sign-in':
					return writeStoredCodexCredential(value as VaultValues['chatgpt-sign-in'], home)
				case 'm365-sign-in':
					return writeStoredM365Credential(value as VaultValues['m365-sign-in'], home)
				case 'api-key':
					return writeStoredApiKey(needName(kind, name), value as string, home)
				case 'gemini-api-key':
					return writeStoredGeminiApiKey(value as string, home)
				case 'mcp-oauth':
					return writeMcpOAuthRecord(needName(kind, name), value as VaultValues['mcp-oauth'], home)
				default:
					return wrongKind(kind)
			}
		},
		remove(kind, name) {
			switch (kind) {
				case 'claude-sign-in':
					clearStoredSubscriptionCredential(home)
					return true
				case 'chatgpt-sign-in':
					clearStoredCodexCredential(home)
					return true
				case 'm365-sign-in':
					return clearStoredM365Credential(home)
				case 'api-key':
					clearStoredApiKey(needName(kind, name), home)
					return true
				case 'gemini-api-key':
					clearStoredGeminiApiKey(home)
					return true
				case 'mcp-oauth':
					return clearMcpOAuthCredentials(needName(kind, name), home)
				default:
					return wrongKind(kind)
			}
		},
		removeIf(kind, expected, name) {
			return kind === 'gemini-api-key'
				? clearStoredGeminiApiKeyIf(expected, home)
				: clearStoredApiKeyIf(needName(kind, name), expected, home)
		},
		removeAll(family) {
			if (family === 'sign-ins') clearAllStoredCredentials(home)
			else clearAllStoredApiKeys(home)
		},
		replaceIf<K extends SwappableVaultKind>(
			kind: K,
			expected: VaultValues[K],
			replacement: VaultValues[K],
		): VaultSwap<VaultValues[K]> {
			switch (kind) {
				case 'claude-sign-in':
					return replaceStoredSubscriptionCredential(
						expected as VaultValues['claude-sign-in'],
						replacement as VaultValues['claude-sign-in'],
						home,
					) as VaultSwap<VaultValues[K]>
				case 'chatgpt-sign-in':
					return replaceStoredCodexCredential(
						expected as VaultValues['chatgpt-sign-in'],
						replacement as VaultValues['chatgpt-sign-in'],
						home,
					) as VaultSwap<VaultValues[K]>
				case 'm365-sign-in':
					return replaceStoredM365Credential(
						expected as VaultValues['m365-sign-in'],
						replacement as VaultValues['m365-sign-in'],
						home,
					) as VaultSwap<VaultValues[K]>
				default:
					return wrongKind(kind)
			}
		},
		checkWritable(kind, held) {
			switch (kind) {
				case 'claude-sign-in':
					return checkSubscriptionStoreWritable(
						home,
						held && { kind: 'claude', credential: held as VaultValues['claude-sign-in'] },
					)
				case 'chatgpt-sign-in':
					return checkSubscriptionStoreWritable(
						home,
						held && { kind: 'chatgpt', credential: held as VaultValues['chatgpt-sign-in'] },
					)
				case 'm365-sign-in':
					return checkM365StoreWritable(home)
				default:
					return wrongKind(kind)
			}
		},
		readAll: () => readOwnStoredApiKeys(home),
		list(kind: NamedVaultKind) {
			return kind === 'api-key'
				? Object.keys(readOwnStoredApiKeys(home)).sort()
				: listMcpOAuthEndpoints(home)
		},
		inspect(kind, name): VaultInspection {
			if (kind === 'claude-sign-in') return inspectStoredSubscriptionCredential(home)
			if (kind === 'chatgpt-sign-in') return inspectStoredCodexCredential(home)
			return get(kind, name) === null ? 'absent' : 'usable'
		},
		where(kind, name) {
			switch (kind) {
				case 'claude-sign-in': {
					const at = locateStoredSubscriptionCredential(home)
					return at === null ? null : ownerOnly(at.path, at.shared)
				}
				case 'chatgpt-sign-in': {
					const at = locateStoredCodexCredential(home)
					return at === null ? null : ownerOnly(at.path, at.shared)
				}
				case 'm365-sign-in':
					return get(kind) === null ? null : ownerOnly(m365CredentialPath(home))
				case 'api-key':
					return get(kind, name) === null ? null : ownerOnly(apiKeysPath(home))
				case 'gemini-api-key':
					return get(kind) === null ? null : ownerOnly(googleApiKeyPath(home))
				case 'mcp-oauth':
					return get(kind, name) === null
						? null
						: ownerOnly(mcpOAuthPath(needName(kind, name), home))
				default:
					return wrongKind(kind)
			}
		},
	}
}

/** The file a key added with `/auth` lives in, for a surface that says where a key came from. */
export function accountKeysFile(home?: string): string {
	return accountsFilePath(home)
}
