/**
 * Model lists for a conversation on a named account: asked, and read back from the kept copy, with
 * that account's sign-in. Discovery only knows the usual one, so without this a conversation moved
 * to another account goes on offering the first account's models.
 */

import {
	AccountUnavailableError,
	detectedForAccount,
} from '../integrations/providers/account-detected.js'
import type { DetectedProvider } from '../integrations/providers/discover.js'
import type { CachedModelListing } from '../integrations/providers/model-listing-cache.js'
import { PICKER_LISTING_DEADLINE_MS } from '../integrations/providers/picker-operation.js'
import type { ProviderId } from '../integrations/providers/registry.js'
import { type ModelListing, describeProviderModels, readCachedModelListing } from './agent.js'

export interface AccountModelLists {
	readonly describeModels: (
		id: ProviderId,
		det: DetectedProvider,
		signal?: AbortSignal,
	) => Promise<ModelListing>
	/** The same with the chooser's longer deadline. */
	readonly describeForPicker: AccountModelLists['describeModels']
	readonly readCachedListing: (
		id: ProviderId,
		det: DetectedProvider,
	) => Promise<CachedModelListing | undefined>
}

/** `accountOf` is read at each call: the account the conversation is on at that moment. */
export function accountModelLists(accountOf: () => string | undefined): AccountModelLists {
	const ask = async (
		id: ProviderId,
		det: DetectedProvider,
		signal: AbortSignal | undefined,
		deadlineMs: number | undefined,
	): Promise<ModelListing> => {
		let asked: DetectedProvider
		try {
			asked = await detectedForAccount(det, accountOf(), signal ? { signal } : {})
		} catch (error) {
			if (!(error instanceof AccountUnavailableError)) throw error
			// Never the usual sign-in's list in its place.
			return {
				kind: 'failed',
				reason: error.message,
				failure: 'credential-unavailable',
				cause: 'rejected',
			}
		}
		return describeProviderModels(id, asked, signal, deadlineMs ? { deadlineMs } : {})
	}
	return {
		describeModels: (id, det, signal) => ask(id, det, signal, undefined),
		describeForPicker: (id, det, signal) => ask(id, det, signal, PICKER_LISTING_DEADLINE_MS),
		readCachedListing: async (id, det) => {
			const asked = await detectedForAccount(det, accountOf()).catch(() => undefined)
			return asked ? readCachedModelListing(id, asked) : undefined
		},
	}
}
