import type { CustomEndpointCheck } from '../shared/custom-endpoint-protocol.js'
import type { ProviderConnectionView, ProviderTestResult } from '../shared/protocol.js'

/** The Microsoft 365 row: a proxy the person runs on this computer, not a sign-in or an account. */
export const PROXY_ROW_ID = 'm365copilot'

export function isProxyRow(row: Pick<ProviderConnectionView, 'id'>): boolean {
	return row.id === PROXY_ROW_ID
}

/** What a pasted key is called on this row. */
export function keyNoun(row: Pick<ProviderConnectionView, 'id'>): string {
	return isProxyRow(row) ? 'proxy key' : 'API key'
}

/** The row is Namzu's own Microsoft sign-in as well as (or instead of) a proxy. */
export function isSignedInToMicrosoft(
	row: Pick<ProviderConnectionView, 'id' | 'account'>,
): row is Pick<ProviderConnectionView, 'id'> & { account: string } {
	return row.id === PROXY_ROW_ID && typeof row.account === 'string' && row.account.length > 0
}

/** What a person reads under the row before they sign in. */
export const MICROSOFT_SIGN_IN_NOTE =
	'For a work or school account with Microsoft 365 Copilot. Namzu signs in the way Microsoft’s own web app does; Microsoft has not approved this route and your organisation’s rules still apply.'

/** Said under a signed-in row whose messages go straight to Microsoft. */
export const MICROSOFT_SIGNED_IN_NOTE =
	'Messages go to Microsoft 365 Copilot over this sign-in. Pick a model in the model menu.'

/** Said while Namzu holds the sign-in but a proxy the person named answers the messages. */
export const MICROSOFT_PROXY_NOTE =
	'Namzu stays signed in for you. Messages go through the Microsoft 365 proxy you named. Remove its address to use this sign-in.'

/** Found, Not found or Needs its key: the proxy row's whole status, in plain words. */
function proxyStatus(row: ProviderConnectionView): string {
	if (isSignedInToMicrosoft(row)) return `Signed in as ${row.account}`
	if (row.state === 'unknown') return 'Status not known'
	if (row.proxy === 'needs-key') return 'Needs its key'
	if (row.proxy === 'needs-sign-in') return 'Needs you to sign in again'
	return row.state === 'connected' ? 'Found on this computer' : 'Not found'
}

/** What the proxy row tells the person to do, or nothing when it is found and ready. */
export function proxyHint(row: ProviderConnectionView): string | undefined {
	if (!isProxyRow(row)) return undefined
	if (isSignedInToMicrosoft(row))
		return row.route === 'proxy' ? MICROSOFT_PROXY_NOTE : MICROSOFT_SIGNED_IN_NOTE
	if (row.proxy === 'needs-key')
		return 'The proxy asked for its key. Add the key you started it with, then press Check again.'
	if (row.proxy === 'needs-sign-in')
		return 'The proxy needs you to sign in to Microsoft again. Do that in the proxy, not in Namzu, then press Check again.'
	if (row.state === 'not-connected')
		return 'No Microsoft 365 proxy is running on this computer. Start it, then press Check again.'
	return undefined
}

/** What the person is told after Check again on the proxy row. */
export function proxyCheckOutcome(result: ProviderTestResult): {
	text: string
	tone: 'good' | 'bad' | 'quiet'
} {
	if (result === 'ok') return { text: 'The proxy answered.', tone: 'good' }
	if (result === 'rejected')
		return {
			text: 'The proxy did not accept its key. Add the key you started it with.',
			tone: 'bad',
		}
	return {
		text: 'The proxy did not answer. Start it, then check again.',
		tone: 'quiet',
	}
}

/** Plain words for how a provider is connected. Never carries a key. */
export function connectionStatus(row: ProviderConnectionView): string {
	if (isProxyRow(row)) return proxyStatus(row)
	if (row.state === 'unknown') return 'Status not known'
	if (row.state === 'not-connected') return 'Not connected'
	switch (row.how) {
		case 'environment':
			return 'Connected with a key from your computer’s settings'
		case 'saved-key':
			return 'Connected with the key you saved'
		case 'claude-sign-in':
			return row.fromWsl
				? `Using Claude Code’s sign-in from WSL (${row.fromWsl})`
				: 'Connected with your Claude sign-in'
		case 'codex-sign-in':
			return row.fromWsl
				? `Using Codex’s sign-in from WSL (${row.fromWsl})`
				: 'Connected with your ChatGPT or Codex sign-in'
		case 'gemini-sign-in':
			return 'Connected with your Google sign-in'
		case 'namzu-sign-in':
			return 'Connected with your Namzu sign-in'
		case 'opencode-key':
			return 'Connected with a key from OpenCode'
		case 'local':
			return 'Running on this computer'
		default:
			return 'Connected'
	}
}

/** Where an environment key comes from, for a tooltip; the status line keeps plain words. */
export function connectionSource(row: ProviderConnectionView): string | undefined {
	return row.how === 'environment' && row.envName
		? `The key comes from the ${row.envName} setting on this computer.`
		: undefined
}

/**
 * Said when a key from the environment and a key saved here both exist: the environment one wins,
 * so the saved one is kept but not used. Never says a key's value.
 */
export function savedKeyIgnoredNote(row: ProviderConnectionView): string | undefined {
	if (row.how !== 'environment' || !row.hasSavedKey) return undefined
	return row.envName
		? `The key from ${row.envName} on this computer is used. The key you saved here is not used while it is set.`
		: 'The key from this computer’s settings is used. The key you saved here is not used while it is set.'
}

/** What an unconnected row tells the person to do. */
export function unconnectedHint(row: ProviderConnectionView): string | undefined {
	if (isProxyRow(row)) return proxyHint(row)
	if (row.state !== 'not-connected') return undefined
	const stopped = wslStoppedHint(row)
	if (stopped) return stopped
	if (row.help) return row.help
	if (row.canSaveKey) return `Add an API key to use ${row.label}.`
	return `Start ${row.label} on this computer and Namzu will find it.`
}

/** The row's status once a check or reply showed the saved key is no good. */
export const REJECTED_KEY_STATUS = 'Key not accepted'

/** The one state word of a provider row; how it is connected is said on hover and in its notes. */
export function stateWord(row: ProviderConnectionView, rejected = false): string {
	if (rejected) return REJECTED_KEY_STATUS
	if (isSignedInToMicrosoft(row)) return 'Connected'
	if (row.state === 'unknown') return 'Status not known'
	if (isProxyRow(row)) {
		if (row.proxy === 'needs-key') return 'Needs key'
		if (row.proxy === 'needs-sign-in') return 'Needs sign-in'
	}
	return row.state === 'connected' ? 'Connected' : 'Not connected'
}

/** What the person is told after a check. */
export function testOutcome(
	result: ProviderTestResult,
	label: string,
	how?: ProviderConnectionView['how'],
): { text: string; tone: 'good' | 'bad' | 'quiet' } {
	switch (result) {
		case 'ok':
			return { text: `${label} accepted the key.`, tone: 'good' }
		case 'rejected':
			return {
				text: `${label} did not accept this key. Check that you copied all of it, then try again.`,
				tone: 'bad',
			}
		case 'missing':
			return { text: `There is no key for ${label} to check.`, tone: 'bad' }
		case 'quota':
			return {
				text: `${label} says this account is out of credit. Add credit with ${label}, then check again.`,
				tone: 'bad',
			}
		case 'busy':
			return {
				text: `${label} is busy right now. Check again in a minute.`,
				tone: 'quiet',
			}
		case 'down':
			return {
				text: `${label} had a problem on its side. Check again in a few minutes.`,
				tone: 'quiet',
			}
		case 'no-answer':
			return {
				text: `${label} didn’t answer. Check your internet connection, then check again.`,
				tone: 'quiet',
			}
		default:
			return how?.endsWith('-sign-in')
				? {
						text: 'Namzu can’t check this sign-in ahead of time. Send a message to try it.',
						tone: 'quiet',
					}
				: {
						text: `Namzu can’t check ${label} keys ahead of time. Send a message to try it.`,
						tone: 'quiet',
					}
	}
}

/** A first look at pasted text, before it leaves the window. The CLI checks again. */
export function keyProblem(text: string): string | undefined {
	const value = text.trim()
	if (!value) return 'Paste your API key first.'
	if (/\s/.test(value)) return 'An API key has no spaces or line breaks. Paste just the key.'
	if (value.length > 4096) return 'That is too long to be an API key.'
	return undefined
}

/** How many providers can answer a message right now. */
export function connectedCount(rows: readonly ProviderConnectionView[]): number {
	return rows.filter((row) => row.state === 'connected').length
}

export const customEndpointOutcome: Record<CustomEndpointCheck, string> = {
	ok: 'The endpoint answered.',
	'invalid-configuration': 'The endpoint configuration is invalid.',
	'endpoint-unreachable': 'The endpoint could not be reached.',
	'key-rejected': 'The endpoint rejected the credential.',
	'model-unavailable': 'The configured model is unavailable.',
}

/**
 * "Stored in: plain file, owner-only (<path>)" for a sign-in or key Namzu keeps itself. An engine
 * that does not send the field, and a connection that is an environment variable or another
 * program's session, have no such line.
 */
export function storedInLine(row: ProviderConnectionView): string | undefined {
	const where = row.storedIn?.trim()
	return where ? `Stored in: ${where}` : undefined
}

/**
 * Said for a provider with no sign-in when a stopped WSL distribution might hold one. Namzu does
 * not start a distribution to look, so this only points at it.
 */
export function wslStoppedHint(row: ProviderConnectionView): string | undefined {
	const names = row.wslStopped
	if (!names || names.length === 0 || (row.id !== 'anthropic' && row.id !== 'codex'))
		return undefined
	const tool = row.id === 'anthropic' ? 'Claude Code' : 'Codex'
	const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
	return `${tool} in WSL (${list}) may be signed in; start it and press Retry.`
}

/** What a row on another program's sign-in says about it: whose it is, and how to stop using it. */
export function signInSourceNote(row: ProviderConnectionView): string | undefined {
	if (row.state !== 'connected') return undefined
	const owner =
		row.how === 'claude-sign-in'
			? 'Claude Code'
			: row.how === 'codex-sign-in'
				? 'Codex'
				: row.how === 'gemini-sign-in'
					? 'the Gemini command line tool'
					: undefined
	if (owner) {
		const note = `This sign-in belongs to ${owner}. Namzu never removes it: sign out there to stop using it.`
		// A Sign out button stands beside this when Namzu holds a sign-in of its own as well.
		return row.ownSignIn ? `${note} Sign out here removes only Namzu’s own sign-in.` : note
	}
	// Only a newer engine says whose a Namzu sign-in is.
	return row.how === 'namzu-sign-in' && row.ownSignIn === false
		? 'This is the sign-in of Namzu on Windows. Sign out there to remove it.'
		: undefined
}

/** Said after a sign-out, from the row as it was read again: something else may have taken over. */
export function signedOutWords(label: string, now: ProviderConnectionView | undefined): string {
	if (now?.state !== 'connected') return `Signed out of ${label}.`
	const by: Partial<Record<NonNullable<ProviderConnectionView['how']>, string>> = {
		environment: `the key from ${now.envName ?? 'your computer’s settings'}`,
		'saved-key': 'the key you saved',
		'claude-sign-in': 'Claude Code’s sign-in',
		'codex-sign-in': 'Codex’s sign-in',
		'gemini-sign-in': 'the Gemini command line tool’s sign-in',
		'namzu-sign-in': 'the sign-in of Namzu on Windows',
		'opencode-key': 'a key from OpenCode',
	}
	const other = now.how ? by[now.how] : undefined
	return other
		? `Signed out of Namzu’s own sign-in. ${label} now uses ${other}.`
		: `Signed out. ${label} is still connected on this computer.`
}
