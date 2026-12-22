/**
 * The way in to stored sign-ins and keys.
 *
 * `openCredentialVault` returns the vault the current choice selects (`NAMZU_CREDENTIAL_STORE`, or the
 * `credentialStore` setting): the owner-only files, the operating system's store (`os`), or no storage. The functions below keep the names
 * every caller already used (`readStoredSubscriptionCredential`, `writeStoredApiKey`, ...) and answer
 * through the vault, so there is one place that decides where a sign-in is kept and whether it is kept
 * at all. With the file backend each one does exactly what it did before.
 *
 * Callers import from here. The stores behind the file backend (`credential-store.ts`,
 * `m365/credential.ts`, `mcp/oauth-store.ts`) are its engine and are not imported by anything else;
 * a test (`credentials/entry-points.test.ts`) fails when one is.
 */

import { readAccountKeys, readAccountStartupKey } from '../providers/account-keys.js'
import type {
	ConditionalCodexCredentialWrite,
	ConditionalCredentialWrite,
	StoredCodexCredential,
	StoredCredentialLocation,
} from '../providers/credential-store.js'
import type { AgentOAuthCredential } from '../providers/keychain.js'
import type { ConditionalM365Write, StoredM365Credential } from '../providers/m365/credential.js'
import { createFileVault } from './file-backend.js'
import { credentialBackendId } from './mode.js'
import { createNoStorageVault } from './none-backend.js'
import { openOsVault } from './os-select.js'
import type { CredentialVault, SwappableVaultKind, VaultInspection, VaultValues } from './vault.js'

export { createDpapiFileVault } from './dpapi-file-backend.js'
export { createFileVault } from './file-backend.js'
export { createUnavailableOsVault } from './os-unavailable-backend.js'
export { createMemoryVault } from './memory-backend.js'
export { createNoStorageVault } from './none-backend.js'
export { createOsVault } from './os-backend.js'
export type { OsVault } from './os-backend.js'
export { openOsVault, osStoreLabel } from './os-select.js'
export {
	CREDENTIAL_STORE_CHOICES,
	CREDENTIAL_STORE_ENV,
	STORAGE_OFF_NOTE,
	configureCredentialStore,
	credentialBackendId,
	credentialStoreSelection,
	parseCredentialStoreChoice,
} from './mode.js'
export type { CredentialStoreChoice, CredentialStoreSelection } from './mode.js'
export { OS_STORE_NOTE, PLAIN_FILE_NOTE, storedInSentence } from './vault.js'
export { storedInForSource } from './stored-in.js'
export type * from './vault.js'

let override: CredentialVault | undefined

/** Test seam: answer every vault request with `vault`. Pass `undefined` to go back to the choice. */
export function setCredentialVaultForTests(vault: CredentialVault | undefined): void {
	override = vault
}

/** The vault the current choice selects, for one Namzu home (the default home when omitted). */
export function openCredentialVault(home?: string): CredentialVault {
	if (override !== undefined) return override
	switch (credentialBackendId()) {
		case 'none':
			return createNoStorageVault()
		case 'os':
			return openOsVault(home)
		default:
			return createFileVault(home)
	}
}

/** Whether stored sign-ins and keys are read at all. False when storage is off. */
export function credentialStorageIsOn(): boolean {
	return openCredentialVault().backend !== 'none'
}

/**
 * Prove that a sign-in could be kept now, and change nothing. Throws the `CredentialStoreError` the
 * write would throw: storage is off, the store is locked, the folder cannot be written.
 */
export function checkSignInWritable<K extends SwappableVaultKind>(
	kind: K,
	options: { readonly home?: string; readonly held?: VaultValues[K] } = {},
): void {
	openCredentialVault(options.home).checkWritable(kind, options.held)
}

// --- Claude and ChatGPT subscription sign-ins ---

export function readStoredSubscriptionCredential(home?: string): AgentOAuthCredential | null {
	return openCredentialVault(home).get('claude-sign-in')
}

export function readStoredCodexCredential(home?: string): StoredCodexCredential | null {
	return openCredentialVault(home).get('chatgpt-sign-in')
}

export function locateStoredSubscriptionCredential(home?: string): StoredCredentialLocation | null {
	const where = openCredentialVault(home).where('claude-sign-in')
	return where?.path ? { path: where.path, shared: where.shared } : null
}

export function locateStoredCodexCredential(home?: string): StoredCredentialLocation | null {
	const where = openCredentialVault(home).where('chatgpt-sign-in')
	return where?.path ? { path: where.path, shared: where.shared } : null
}

export function inspectStoredSubscriptionCredential(home?: string): VaultInspection {
	return openCredentialVault(home).inspect('claude-sign-in')
}

export function inspectStoredCodexCredential(home?: string): VaultInspection {
	return openCredentialVault(home).inspect('chatgpt-sign-in')
}

export function writeStoredSubscriptionCredential(
	cred: AgentOAuthCredential,
	home?: string,
): string {
	return openCredentialVault(home).put('claude-sign-in', cred) ?? ''
}

export function writeStoredCodexCredential(cred: StoredCodexCredential, home?: string): string {
	return openCredentialVault(home).put('chatgpt-sign-in', cred) ?? ''
}

export function replaceStoredSubscriptionCredential(
	expected: AgentOAuthCredential,
	replacement: AgentOAuthCredential,
	home?: string,
): ConditionalCredentialWrite {
	return openCredentialVault(home).replaceIf('claude-sign-in', expected, replacement)
}

export function replaceStoredCodexCredential(
	expected: StoredCodexCredential,
	replacement: StoredCodexCredential,
	home?: string,
): ConditionalCodexCredentialWrite {
	return openCredentialVault(home).replaceIf('chatgpt-sign-in', expected, replacement)
}

export function clearStoredSubscriptionCredential(home?: string): void {
	openCredentialVault(home).remove('claude-sign-in')
}

export function clearStoredCodexCredential(home?: string): void {
	openCredentialVault(home).remove('chatgpt-sign-in')
}

export function clearAllStoredCredentials(home?: string): void {
	openCredentialVault(home).removeAll('sign-ins')
}

// --- Microsoft 365 Copilot ---

export function readStoredM365Credential(home?: string): StoredM365Credential | null {
	return openCredentialVault(home).get('m365-sign-in')
}

export function writeStoredM365Credential(credential: StoredM365Credential, home?: string): string {
	return openCredentialVault(home).put('m365-sign-in', credential) ?? ''
}

export function replaceStoredM365Credential(
	expected: StoredM365Credential,
	replacement: StoredM365Credential,
	home?: string,
): ConditionalM365Write {
	return openCredentialVault(home).replaceIf('m365-sign-in', expected, replacement)
}

export function clearStoredM365Credential(home?: string): boolean {
	return openCredentialVault(home).remove('m365-sign-in')
}

// --- Typed API keys ---

/** What a key added with `/auth` can still supply: nothing when storage is off. */
function accountKey(provider: string, home: string | undefined): string | null {
	return credentialStorageIsOn() ? readAccountStartupKey(provider, home) : null
}

/** The saved key for one provider id, or `null`. Never throws. */
export function readStoredApiKey(providerId: string, home?: string): string | null {
	return openCredentialVault(home).get('api-key', providerId) ?? accountKey(providerId, home)
}

/** The key in `api-keys.json` alone, without the account fallback. */
export function readOwnStoredApiKey(providerId: string, home?: string): string | null {
	return openCredentialVault(home).get('api-key', providerId)
}

/** Every saved key at once, from one read of the file. Never throws. */
export function readStoredApiKeys(home?: string): Readonly<Record<string, string>> {
	const vault = openCredentialVault(home)
	// No prototype, so an account named like an Object member ("constructor") is not mistaken for a held key.
	const keys: Record<string, string> = Object.assign(Object.create(null), vault.readAll('api-key'))
	if (vault.backend === 'none') return keys
	for (const entry of readAccountKeys(home))
		if (!(entry.provider in keys) && entry.provider !== 'google') keys[entry.provider] = entry.key
	return keys
}

export function listStoredApiKeyProviders(home?: string): string[] {
	return Object.keys(readStoredApiKeys(home))
}

export function writeStoredApiKey(providerId: string, apiKey: string, home?: string): string {
	return openCredentialVault(home).put('api-key', apiKey, providerId) ?? ''
}

export function clearStoredApiKey(providerId: string, home?: string): void {
	openCredentialVault(home).remove('api-key', providerId)
}

export function clearStoredApiKeyIf(providerId: string, expected: string, home?: string): boolean {
	return openCredentialVault(home).removeIf('api-key', expected, providerId)
}

export function clearAllStoredApiKeys(home?: string): void {
	openCredentialVault(home).removeAll('api-keys')
}

// --- The Gemini key ---

/** Namzu's own Gemini key, or the one a Google account added with `/auth` holds. */
export function readStoredGeminiApiKey(home?: string): string | null {
	return openCredentialVault(home).get('gemini-api-key') ?? accountKey('google', home)
}

export function writeStoredGeminiApiKey(apiKey: string, home?: string): string {
	return openCredentialVault(home).put('gemini-api-key', apiKey) ?? ''
}

export function clearStoredGeminiApiKey(home?: string): void {
	openCredentialVault(home).remove('gemini-api-key')
}

export function clearStoredGeminiApiKeyIf(expected: string, home?: string): boolean {
	return openCredentialVault(home).removeIf('gemini-api-key', expected)
}

// --- MCP server sign-ins ---

/** True only for a private, issuer-stamped token belonging to this exact URL. */
export function hasMcpOAuthTokens(endpoint: string, home?: string): boolean {
	const record = openCredentialVault(home).get('mcp-oauth', endpoint)
	return !!(record?.issuer && record.tokens?.issuer === record.issuer)
}

/** Remove only this URL's credentials; another server on the same host survives. */
export function clearMcpOAuthCredentials(endpoint: string, home?: string): boolean {
	return openCredentialVault(home).remove('mcp-oauth', endpoint)
}
