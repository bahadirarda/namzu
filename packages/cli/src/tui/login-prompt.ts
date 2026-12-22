/**
 * What namzu says while an operator signs in to their subscription.
 *
 * Every decidable thing lives here rather than in the component, for the
 * reason `credential-entry.ts` gives next door: this package has no component
 * tests, and wording that handles a credential is the worst thing to leave
 * unverifiable. What the component does with these strings is print them.
 *
 * The one rule these functions exist to keep: **an outcome is described by
 * what happened, never by quoting what came back.** A refusal from a token
 * endpoint arrives in a document that can contain a token, so no function
 * here ever receives one — `LoginOutcome.reason` is already sanitised at the
 * protocol layer, and the success arm is handed a path, not a credential.
 */

import type { LoginOutcome } from '../integrations/providers/index.js'

/**
 * The screen the operator reads when a sign-in starts.
 *
 * The URL is printed WHATEVER happened with the browser. A launcher that
 * started is not a browser that appeared — no platform reports that — and a
 * message that says "your browser is opening" and nothing else leaves someone
 * on a machine with no browser staring at a line that is simply false.
 */
export function describeLoginStart(start: {
	readonly url: string
	readonly browserOpened: boolean
	/**
	 * How the operator hands the result back HERE, in the surface they are
	 * looking at.
	 *
	 * A parameter because the answer is different in each one — a slash command
	 * in the chat, a keypress at the picker, a line of standard input at a bare
	 * terminal — and this sentence is the one an operator with no browser
	 * follows. Printing the chat's answer on the picker would send them to a
	 * composer that is not on screen, which is the defect that made a shipped
	 * sign-in unreachable.
	 */
	readonly completionHint?: string
}): string {
	const lines = [
		start.browserOpened
			? 'Opening your browser to sign in. If nothing opened, or the browser is on another machine, use this address:'
			: 'Open this address to sign in — on this machine, or on any machine you can reach it from:',
		'',
		start.url,
		'',
	]
	lines.push(
		'Claude will show an authorization code when sign-in finishes. Copy that code, or the finished address, back here:',
	)
	lines.push('', `  ${start.completionHint ?? '/login <the address, or just the code>'}`)
	return lines.join('\n')
}

export function describeCodexDeviceLoginStart(start: {
	readonly url: string
	readonly userCode: string
	readonly browserOpened: boolean
}): string {
	return [
		start.browserOpened
			? 'Opening your browser to sign in with ChatGPT. If nothing opened, use this address:'
			: 'Open this address to sign in with ChatGPT:',
		'',
		start.url,
		'',
		'Enter this one-time code:',
		`  ${start.userCode}`,
		'',
		'Continue only if you started this sign-in in Namzu. The code expires after 15 minutes.',
	].join('\n')
}

/**
 * What the operator reads when the attempt ends, either way.
 *
 * `retryHint` and `removeHint` name the commands as THIS surface spells them,
 * for the same reason `completionHint` exists above. A failed sign-in run from
 * a bare terminal used to end with "Run /login to try again" — a slash command,
 * in a shell, where the thing to type is `namzu auth login`. Instructions that name
 * another surface's spelling are the defect that made the sign-in unreachable
 * from the picker; it is not any better in an error message.
 */
export function describeLoginOutcome(
	outcome: LoginOutcome,
	hints: {
		readonly retry?: string
		readonly remove?: string
		/** A whole sentence, for a screen where no command can be typed. */
		readonly again?: string
	} = {},
): string {
	if (!outcome.ok) {
		return `${outcome.reason}\n\n${hints.again ?? `Run ${hints.retry ?? '/login'} to try again.`}`
	}
	return [
		'Signed in. The credential is stored on this machine, readable only by your account:',
		`  ${outcome.storedAt}`,
		'',
		`Namzu renews it as it expires and uses it before a Claude Code or Codex sign-in on this computer. Run ${hints.remove ?? '/logout'} to remove it and go back to that sign-in.`,
	].join('\n')
}

/** The program whose sign-in Namzu borrows for a provider. */
export function borrowedSignInOwner(provider: 'anthropic' | 'codex'): string {
	return provider === 'anthropic' ? 'Claude Code' : 'Codex'
}

/**
 * The one line a person keeps after signing in: who was signed in, and which model answers now.
 */
export function describeSignedIn(signedIn: {
	readonly provider: 'anthropic' | 'codex'
	readonly model: string
	/** Named when the conversation stays on another service than the one signed in to. */
	readonly staysOn?: string
	/** The `/auth` account this conversation stopped using. */
	readonly endedAccount?: string
	/** A helper command's key is used for this provider, ahead of any sign-in. */
	readonly helperWins?: boolean
	/** Another program on this computer is signed in too, so signing out goes back to it. */
	readonly borrowedToo?: boolean
}): string {
	const { provider, model } = signedIn
	const who = provider === 'anthropic' ? 'Claude' : 'ChatGPT'
	const parts = [
		signedIn.staysOn
			? `Signed in to ${who}. This conversation stays on ${model} from ${signedIn.staysOn}; /model switches.`
			: `Signed in to ${who}. Using ${model}.`,
	]
	if (signedIn.endedAccount) {
		parts.push(`The /auth account ${signedIn.endedAccount} is no longer used here.`)
	}
	if (signedIn.helperWins) {
		parts.push('Your apiKeyHelper key is still used instead of this sign-in.')
	}
	if (signedIn.borrowedToo) {
		const word = provider === 'anthropic' ? 'claude' : 'codex'
		parts.push(`/logout ${word} goes back to the ${borrowedSignInOwner(provider)} sign-in.`)
	}
	return parts.join(' ')
}

/** Said after signing out when a borrowed sign-in takes over again. */
export function describeBorrowedAgain(provider: 'anthropic' | 'codex'): string {
	const who = provider === 'anthropic' ? 'Claude' : 'ChatGPT'
	return `Namzu uses the ${borrowedSignInOwner(provider)} sign-in on this computer for ${who} again.`
}

/** What the operator reads after asking namzu to forget the credential. */
export function describeLogout(path: string, removed: boolean): string {
	return removed
		? `Removed the stored credential at ${path}. A reply that is running is not interrupted; a later reply may ask you to sign in again.\n\nSigning out here does not revoke anything at the provider — do that in your account settings if you need to.`
		: 'There was no stored credential to remove. If namzu is using one, it came from your environment or from another tool on this machine, and neither is namzu’s to delete.'
}

/** A provider-specific logout result for a store that may hold two siblings. */
export function describeProviderLogout(
	path: string,
	provider: 'anthropic' | 'codex' | 'google',
	removed: boolean,
): string {
	if (provider === 'google') {
		return removed
			? `Removed Namzu’s saved Gemini API key at ${path} for future launches. A Google sign-in already open in Namzu can still use its key until Namzu exits. Environment variables and Gemini CLI’s sign-in were not changed.`
			: `There was no Namzu-owned Gemini API key to remove at ${path}. Environment variables and Gemini CLI’s sign-in were not changed.`
	}
	const label = provider === 'anthropic' ? 'Claude' : 'Codex'
	return removed
		? `Removed Namzu’s stored ${label} subscription credential at ${path}. Other stored subscriptions were kept. A reply that is running is not interrupted. If ${borrowedSignInOwner(provider)} is signed in on this computer, Namzu uses that sign-in again; if not, a later reply using ${label} asks you to sign in.\n\nSigning out here does not revoke anything at the provider, and credentials owned by other tools on this machine were not changed.`
		: `There was no Namzu-owned ${label} subscription credential to remove. Credentials from the environment or another tool on this machine were not changed.`
}

/** What the person reads after signing out of Microsoft 365 Copilot. */
export function describeM365Logout(path: string, removed: boolean): string {
	return removed
		? `Removed Namzu’s Microsoft 365 Copilot sign-in at ${path}. A reply that is running is not interrupted; a later reply may ask you to sign in again.\n\nSigning out here does not sign you out of Microsoft in your browser.`
		: `There was no Namzu-owned Microsoft 365 Copilot sign-in to remove at ${path}. A Microsoft 365 proxy on this computer was not changed.`
}

/** What the person reads after removing one provider's saved API key. */
export function describeApiKeyLogout(label: string, path: string, removed: boolean): string {
	return removed
		? `Removed Namzu’s saved ${label} API key from ${path} for future launches. A session already open can still use it until Namzu exits. Environment variables and /auth accounts were not changed.`
		: `There was no Namzu-saved ${label} API key to remove at ${path}. Environment variables and /auth accounts were not changed.`
}

/** Result for every Namzu-owned credential file; borrowed credentials remain untouched. */
export function describeAllCredentialsLogout(
	credentialsPath: string,
	googleKeyPath: string,
	removed: boolean,
	apiKeysFile?: string,
): string {
	const keys = apiKeysFile ? `, ${apiKeysFile}` : ''
	return removed
		? `Removed Namzu’s stored credentials from ${credentialsPath}${keys} and ${googleKeyPath} for future launches. A reply that is running is not interrupted; a Google sign-in already open in Namzu can still use its key until Namzu exits. Credentials from the environment or other tools were not changed, and Namzu uses a Claude Code or Codex sign-in on this computer again.`
		: `There were no Namzu-owned credentials to remove from ${credentialsPath}${keys} or ${googleKeyPath}. Credentials from the environment or other tools were not changed.`
}

/**
 * Whether a `/login` argument is an attempt to finish, rather than to start.
 *
 * Bare `/login` starts an attempt; `/login <something>` finishes one. Drawn
 * here rather than in the command so the rule is testable and so the command
 * cannot quietly grow a third meaning.
 */
export function isCompletionArgument(args: readonly string[]): boolean {
	return args.join(' ').trim().length > 0
}
