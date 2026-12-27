import { accountForProvider } from '../integrations/accounts/binding.js'
import type { Preferences, ProviderChoice } from '../integrations/providers/index.js'

/** Replace the primary while retaining the operator's remaining configuration. */
export function selectPrimaryProvider(
	previous: Preferences | null,
	selection: ProviderChoice,
): Preferences {
	const pinned = previous?.providers.find((provider) => provider.id === selection.id)
	const model = selection.model ?? pinned?.model
	// Choosing a model or naming the provider again keeps the account it runs under.
	const account =
		selection.account ?? (previous ? accountForProvider(previous, selection.id) : undefined)
	return {
		...(previous ?? { subagents: { active: [] } }),
		version: 3,
		providers: [
			{
				id: selection.id,
				...(model !== undefined ? { model } : {}),
				...(account !== undefined ? { account } : {}),
			},
			...(previous?.providers
				.slice(1)
				.filter((provider) => provider.id !== selection.id || provider.model !== model) ?? []),
		],
	}
}

/** The chain with the accounts of one provider taken off, or only those `drop` picks. */
export function withoutAccounts(
	prefs: Preferences,
	provider: string,
	drop: (account: string) => boolean = () => true,
): Preferences {
	return {
		...prefs,
		providers: prefs.providers.map((member) => {
			if (member.id !== provider || member.account === undefined || !drop(member.account))
				return member
			const { account: _account, ...usual } = member
			return usual
		}),
	}
}

/**
 * The chain to write when a pick is saved. The account a session runs on is its own, so the head
 * is written with the account the saved file already names for its provider, or none.
 */
export function preferencesToSave(picked: Preferences, saved: Preferences | null): Preferences {
	const [head, ...rest] = picked.providers
	if (!head) return picked
	const { account: _session, ...usual } = head
	const account = saved ? accountForProvider(saved, head.id) : undefined
	return {
		...picked,
		providers: [account === undefined ? usual : { ...usual, account }, ...rest],
	}
}
