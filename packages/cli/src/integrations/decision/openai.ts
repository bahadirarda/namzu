import { readStoredApiKey } from '../credentials/index.js'

/**
 * The OpenAI Decisions API as a decision service, reached with an OpenAI API key. A ChatGPT plan
 * sign-in cannot call it and is never used here: only a key the person gave Namzu counts.
 */

/** The address a key saved for this connection belongs to. */
export const OPENAI_DECISION_ADDRESS = 'https://api.openai.com/v1/decisions'
export const OPENAI_KEY_ENV = 'OPENAI_API_KEY'
/** The id the key has in the private credential store for the openai provider. */
export const OPENAI_PROVIDER_ID = 'openai'

export type ServiceKeyFound =
	| { readonly source: 'env'; readonly env: string }
	| { readonly source: 'store' }

/**
 * Whether Namzu already has an OpenAI API key: the variable the provider reads, else the key
 * saved for the openai provider. The key itself is not returned, so it is never copied.
 */
export function findOpenAiKey(
	env: NodeJS.ProcessEnv,
	home?: string,
	readStored: (providerId: string, home?: string) => string | null = readStoredApiKey,
): ServiceKeyFound | undefined {
	if (env[OPENAI_KEY_ENV]) return { source: 'env', env: OPENAI_KEY_ENV }
	try {
		if (readStored(OPENAI_PROVIDER_ID, home)) return { source: 'store' }
	} catch {
		// An unreadable store reads as no key; the flow then asks.
	}
	return undefined
}

export function keyReuseNotice(found: ServiceKeyFound): string {
	return found.source === 'env'
		? `Using your OpenAI API key from ${found.env}.`
		: 'Using the OpenAI API key you already saved. It is not copied.'
}
