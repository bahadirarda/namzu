/**
 * Which providers this machine can use, and how, in words an application can show.
 *
 * Read by the desktop's Settings ▸ Models. It reads discovery (the same function
 * a terminal session starts from), so "connected" here means exactly what it
 * means when a turn is sent. Nothing in a view carries a credential.
 *
 * Saving a key goes to Namzu's own private store (`api-keys.json`, or the
 * Gemini file for Google), the one discovery reads back. The environment still
 * takes precedence, so a person who exported a key is never silently overridden.
 */

import {
	clearStoredApiKey,
	clearStoredGeminiApiKey,
	openCredentialVault,
	readStoredApiKey,
	readStoredGeminiApiKey,
	readStoredM365Credential,
	storedInForSource,
	writeStoredApiKey,
	writeStoredGeminiApiKey,
} from '../credentials/index.js'
import { type DetectedProvider, type DiscoverOptions, discoverProviders } from './discover.js'
import { M365_PROVIDER_ID, listProxyModels } from './m365-proxy.js'

import { ALL_PROVIDER_IDS, PROVIDER_REGISTRY, type ProviderId } from './registry.js'
import { sharedWslHomes, wslDistroOfPath } from './wsl-credentials.js'

export type ProviderConnectionHow =
	| 'environment'
	| 'saved-key'
	| 'claude-sign-in'
	| 'codex-sign-in'
	| 'gemini-sign-in'
	| 'namzu-sign-in'
	| 'opencode-key'
	| 'local'

export interface ProviderConnection {
	id: string
	label: string
	state: 'connected' | 'not-connected'
	how?: ProviderConnectionHow
	/** The environment variable that supplied the key; a name, never a value. */
	envName?: string
	/** A person can paste a key for this provider. */
	canSaveKey: boolean
	/** Namzu holds a pasted key that Remove would delete. */
	hasSavedKey: boolean
	/**
	 * Only on a provider with a sign-in of its own (Claude, ChatGPT): whether Namzu holds one that can
	 * be removed here. It can be held while something else, such as a key from the environment, is used.
	 */
	ownSignIn?: boolean
	/** Plain next step for a provider that is signed in rather than keyed. */
	help?: string
	/** The WSL distribution whose Claude Code or Codex sign-in is in use (Windows only). */
	fromWsl?: string
	/**
	 * Only the Microsoft 365 proxy row, and only when a proxy was found: its model list answered
	 * 401, so it wants its key, or its own Microsoft sign-in ran out.
	 */
	proxy?: 'needs-key' | 'needs-sign-in'
	/**
	 * Only the Microsoft 365 Copilot row, and only when Namzu holds its own Microsoft sign-in:
	 * the account it is signed in as ("Ada Lovelace (ada@contoso.com)"). Never a token.
	 */
	account?: string
	/**
	 * Only the Microsoft 365 Copilot row, and only when it is connected: which way messages go,
	 * Namzu's own sign-in or a proxy on this computer.
	 */
	route?: 'sign-in' | 'proxy'
	/**
	 * Only a sign-in or key Namzu stores itself: where it lives, in words ("plain file, owner-only
	 * (<path>)"). Absent when the credential is an environment variable or a session another program
	 * keeps. Never a secret.
	 */
	storedIn?: string
	/** Windows only: stopped WSL distributions that may hold a sign-in; they were not started or read. */
	wslStopped?: string[]
}

const MAX_KEY_LENGTH = 4096

/** The pasted text, trimmed, or a plain-language refusal. */
export function checkPastedKey(value: unknown): string {
	if (typeof value !== 'string') throw new Error('Paste an API key.')
	const key = value.trim()
	if (!key) throw new Error('Paste an API key.')
	if (key.length > MAX_KEY_LENGTH) throw new Error('That is too long to be an API key.')
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
	if (/[\u0000-\u001f\u007f\s]/.test(key))
		throw new Error('An API key has no spaces or line breaks.')
	return key
}

export function typedKeyProvider(id: unknown): ProviderId {
	if (typeof id !== 'string' || !(ALL_PROVIDER_IDS as readonly string[]).includes(id))
		throw new Error('Choose one of the listed providers.')
	const entry = PROVIDER_REGISTRY[id as ProviderId]
	if (!entry.constructible || !entry.acceptsTypedCredential)
		throw new Error(`${entry.label} is signed in rather than keyed. Use its sign-in instead.`)
	return entry.id
}

function howOf(detected: DetectedProvider): {
	how: ProviderConnectionHow
	envName?: string
} {
	const source = detected.source
	switch (source.kind) {
		case 'env':
			return { how: 'environment', envName: source.envName }
		case 'stored-api-key':
		case 'stored-gemini-key':
		case 'helper':
			return { how: 'saved-key' }
		case 'claude-file':
		case 'keychain':
			return { how: 'claude-sign-in' }
		case 'codex-file':
			return { how: 'codex-sign-in' }
		case 'gemini-file':
			return { how: 'gemini-sign-in' }
		case 'stored':
			return { how: 'namzu-sign-in' }
		case 'opencode-file':
			return { how: 'opencode-key' }
		case 'probe':
		case 'session':
			return { how: 'local' }
	}
}

function helpFor(id: ProviderId): string | undefined {
	switch (id) {
		case 'anthropic':
			return 'Or sign in with Claude Code and Namzu will use that sign-in.'
		case 'codex':
			return 'Sign in with Codex and Namzu will use that sign-in.'
		case 'm365copilot':
			return 'Sign in with your work or school account, or start a Microsoft 365 proxy on this computer and press Check again.'
		default:
			return undefined
	}
}

export function connectionsFrom(
	detected: readonly DetectedProvider[],
	home?: string,
): ProviderConnection[] {
	const rows: ProviderConnection[] = []
	for (const id of ALL_PROVIDER_IDS) {
		const entry = PROVIDER_REGISTRY[id]
		if (!entry.constructible) continue
		const found = detected.find((item) => item.entry.id === id)
		const hasSavedKey =
			entry.acceptsTypedCredential &&
			(id === 'google' ? readStoredGeminiApiKey(home) : readStoredApiKey(id, home)) !== null
		const how = found ? howOf(found) : undefined
		const help = helpFor(id)
		const account = id === M365_PROVIDER_ID ? readStoredM365Credential(home)?.account : undefined
		const fromWsl =
			found && (found.source.kind === 'claude-file' || found.source.kind === 'codex-file')
				? wslDistroOfPath(found.source.path)
				: undefined
		const storedIn = found ? storedInForSource(found.source) : undefined
		const kind =
			id === 'anthropic' ? 'claude-sign-in' : id === 'codex' ? 'chatgpt-sign-in' : undefined
		const held = kind ? openCredentialVault(home).where(kind) : null
		rows.push({
			id,
			label: entry.label,
			state: found ? 'connected' : 'not-connected',
			...(how ? how : {}),
			canSaveKey: entry.acceptsTypedCredential,
			hasSavedKey,
			...(kind ? { ownSignIn: held !== null && held.shared === null } : {}),
			...(help ? { help } : {}),
			...(fromWsl ? { fromWsl } : {}),
			...(account ? { account } : {}),
			...(storedIn !== undefined ? { storedIn } : {}),
			...(found?.m365 ? { route: found.m365.mode } : {}),
		})
	}
	// Connected first, then the rest in registry order.
	const rank = (row: ProviderConnection) => (row.state === 'connected' ? 0 : 1)
	return rows
		.map((row, index) => ({ row, index }))
		.sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
		.map(({ row }) => row)
}

/** Asks a found proxy for its model list, so a row that needs its key says so before a turn fails. */
async function withProxyState(
	rows: ProviderConnection[],
	detected: readonly DetectedProvider[],
): Promise<ProviderConnection[]> {
	const found = detected.find((item) => item.entry.id === M365_PROVIDER_ID)
	if (!found?.baseUrl) return rows
	const listed = await listProxyModels(found.baseUrl, {
		...(found.apiKey ? { key: found.apiKey } : {}),
		timeoutMs: 1500,
	})
	if (listed.problem === undefined) return rows
	const proxy = listed.problem === 'sign-in' ? 'needs-sign-in' : 'needs-key'
	return rows.map((row) => (row.id === M365_PROVIDER_ID ? { ...row, proxy } : row))
}

export async function listProviderConnections(
	options: DiscoverOptions = {},
): Promise<ProviderConnection[]> {
	const detected = await discoverProviders(options)
	const rows = await withProxyState(connectionsFrom(detected, options.home), detected)
	// A stopped distribution is never started to look inside it; it only earns a hint when no
	// sign-in was found for the provider.
	const lookup =
		(options.wslLookup ?? (options.home === undefined && process.platform === 'win32'))
			? await (options.wslLookup ?? sharedWslHomes)().catch(() => undefined)
			: undefined
	if (!lookup || lookup.stopped.length === 0) return rows
	return rows.map((row) =>
		row.state === 'not-connected' && (row.id === 'anthropic' || row.id === 'codex')
			? { ...row, wslStopped: [...lookup.stopped] }
			: row,
	)
}

export function saveProviderKey(id: unknown, value: unknown, home?: string): ProviderId {
	const provider = typedKeyProvider(id)
	const key = checkPastedKey(value)
	if (provider === 'google') writeStoredGeminiApiKey(key, home)
	else writeStoredApiKey(provider, key, home)
	return provider
}

export function removeProviderKey(id: unknown, home?: string): ProviderId {
	const provider = typedKeyProvider(id)
	if (provider === 'google') clearStoredGeminiApiKey(home)
	else clearStoredApiKey(provider, home)
	return provider
}

/** What `/logout` and `namzu auth logout` call a saved key; `anthropic-key` because `anthropic` is the subscription. */
export type ApiKeyLogoutTarget = `key:${ProviderId}`

/** The provider whose saved API key a logout word names, or `null`. Gemini keeps its own word. */
export function apiKeyLogoutTarget(word: string): ApiKeyLogoutTarget | null {
	const value = word.trim().toLowerCase()
	const id = value === 'anthropic-key' ? 'anthropic' : value
	if (id === 'google' || (id === 'anthropic' && value !== 'anthropic-key')) return null
	if (!(ALL_PROVIDER_IDS as readonly string[]).includes(id)) return null
	const entry = PROVIDER_REGISTRY[id as ProviderId]
	return entry.constructible && entry.acceptsTypedCredential ? `key:${entry.id}` : null
}

/** Narrows a logout target to a saved-API-key one. */
export function isApiKeyLogoutTarget(target: string): target is ApiKeyLogoutTarget {
	return target.startsWith('key:')
}

/** The word a person types to remove this provider's saved key. */
export function apiKeyLogoutWord(id: ProviderId): string {
	return id === 'anthropic' ? 'anthropic-key' : id === 'google' ? 'gemini' : id
}
