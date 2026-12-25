import type { ProviderConnectionView, ProviderView } from './protocol.js'

/**
 * Every provider that can answer a message now. The keyless free models of an older engine
 * (`anonymous`) are not connections and do not count: with nothing else, the composer asks the
 * person to connect a model.
 */
export function usableProviders(view: ProviderView): ProviderView['available'] {
	return view.available.filter((row) => row.anonymous !== true && row.via !== 'free')
}

const STATES = new Set(['connected', 'not-connected'])
const HOWS = new Set([
	'environment',
	'saved-key',
	'claude-sign-in',
	'codex-sign-in',
	'gemini-sign-in',
	'namzu-sign-in',
	'opencode-key',
	'local',
])

/**
 * The CLI's provider list, checked and trimmed to known fields. Anything unexpected is
 * dropped rather than forwarded, so a stray field can never carry a credential to the window.
 */
export function readProviderConnections(value: unknown): ProviderConnectionView[] {
	const list = (value as { providers?: unknown } | null)?.providers
	if (!Array.isArray(list) || list.length > 200)
		throw new Error('Namzu returned an invalid provider list.')
	const rows: ProviderConnectionView[] = []
	for (const row of list) {
		const item = row as Record<string, unknown> | null
		// One row this reader cannot use is dropped; the others still show.
		if (
			!item ||
			typeof item.id !== 'string' ||
			item.id.length > 100 ||
			typeof item.label !== 'string' ||
			item.label.length > 200 ||
			typeof item.state !== 'string' ||
			typeof item.canSaveKey !== 'boolean' ||
			typeof item.hasSavedKey !== 'boolean'
		)
			continue
		rows.push({
			id: item.id,
			label: item.label,
			// A state from a newer engine is the explicit `unknown`, never guessed to be connected.
			state: (STATES.has(item.state) ? item.state : 'unknown') as ProviderConnectionView['state'],
			...(typeof item.how === 'string' && HOWS.has(item.how)
				? { how: item.how as NonNullable<ProviderConnectionView['how']> }
				: {}),
			...(typeof item.envName === 'string' && item.envName.length <= 200
				? { envName: item.envName }
				: {}),
			canSaveKey: item.canSaveKey,
			hasSavedKey: item.hasSavedKey,
			...(typeof item.ownSignIn === 'boolean' ? { ownSignIn: item.ownSignIn } : {}),
			...(typeof item.help === 'string' && item.help.length <= 400 ? { help: item.help } : {}),
			...(item.proxy === 'needs-key' || item.proxy === 'needs-sign-in'
				? { proxy: item.proxy }
				: {}),
			...(typeof item.account === 'string' && item.account.length <= 300
				? { account: item.account }
				: {}),
			...(item.route === 'sign-in' || item.route === 'proxy' ? { route: item.route } : {}),
			...(typeof item.storedIn === 'string' && item.storedIn.length <= 600
				? { storedIn: item.storedIn }
				: {}),
			...(typeof item.fromWsl === 'string' && item.fromWsl.length <= 64
				? { fromWsl: item.fromWsl }
				: {}),
			...(Array.isArray(item.wslStopped) &&
			item.wslStopped.length <= 16 &&
			item.wslStopped.every((name) => typeof name === 'string' && name.length <= 64)
				? { wslStopped: item.wslStopped as string[] }
				: {}),
		})
	}
	return rows
}
