import type { ProviderRegistryEntry } from './registry.js'

/** The retired `public` marker of the removed free path is not an account credential. */
export function hasApiCredential(
	entry: ProviderRegistryEntry,
	apiKey: string | undefined,
): boolean {
	if (entry.id === 'zen' || entry.id === 'zen-go') {
		return Boolean(apiKey?.trim() && apiKey.trim() !== 'public')
	}
	return Boolean(apiKey)
}

export function requiresCredentialForModel(entry: ProviderRegistryEntry, _model: string): boolean {
	return entry.requiresApiKey
}

export function canSelectModel(
	entry: ProviderRegistryEntry,
	apiKey: string | undefined,
	model: string,
): boolean {
	return hasApiCredential(entry, apiKey) || !requiresCredentialForModel(entry, model)
}
