/**
 * The failures of three reads that used to be logged as "unclassified" and shown as "That didn't
 * work": the undo status, the message settings and the model and provider setup. Each has one
 * reason the diagnostic log records and one plain sentence the person reads where they are (the
 * undo dialog, the settings row, the model row). Main and the renderer share this table, so a
 * reason in the log and the sentence on screen cannot drift apart. The undo dialog shows only
 * `undo-status-invalid`; an undo status that could not be read leaves the card as it was and is
 * recorded in the log with `undo-status-unavailable`, so that sentence has no place on screen and
 * promises nothing.
 */
export type NamedFailureReason =
	| 'undo-status-invalid'
	| 'undo-status-unavailable'
	| 'settings-unavailable'
	| 'provider-not-configured'
	| 'provider-sign-in-expired'
	| 'provider-sign-in-unreadable'
	| 'provider-setup-unavailable'

export const NAMED_FAILURE_SENTENCES: Record<NamedFailureReason, string> = {
	'undo-status-invalid':
		'Namzu could not tell which files this reply changed. Close this and open the conversation again.',
	'undo-status-unavailable': 'Namzu could not check whether this reply can be undone.',
	'settings-unavailable': 'Saved message settings could not be loaded. Try again.',
	'provider-not-configured':
		'This model is not set up yet. Open the model list to set it up, or choose another model.',
	'provider-sign-in-expired':
		'A sign-in on this computer has expired. Sign in again, or choose another model.',
	'provider-sign-in-unreadable':
		'Your sign-in could not be read right now. Choose Retry setup, or sign in again.',
	'provider-setup-unavailable':
		'The models could not be loaded. Choose Try again, or they load again when Namzu reconnects.',
}

/** Names that match a message of one of these failures, whatever read raised it. */
const BY_MESSAGE: { match: RegExp; reason: NamedFailureReason }[] = [
	{ match: /invalid undo status/i, reason: 'undo-status-invalid' },
	{ match: /sign-in on this computer has expired/i, reason: 'provider-sign-in-expired' },
	{ match: /provider.*not configured/i, reason: 'provider-not-configured' },
	{ match: /sign-in could not be read right now/i, reason: 'provider-sign-in-unreadable' },
]

const UNDO_OPERATIONS = new Set(['undoStatus', 'namzu/turns/undo-status'])
const SETTINGS_OPERATIONS = new Set(['draftSettings', 'saveDraftSettings', 'modelSettings'])
const PROVIDER_OPERATIONS = new Set([
	'providers',
	'models',
	'namzu/providers/status',
	'namzu/providers/models',
	'namzu/providers/settings',
])

/** The account a sign-in sentence of the engine is about. */
export interface FailedAccount {
	provider: 'anthropic' | 'codex'
	label: 'Claude' | 'ChatGPT'
}

// The account names as the engine writes them in its sentences. They are values it sends, so they
// stay in strings and the patterns below are built from them.
const SIGN_IN_OWNER = '(?:Claude|Codex|ChatGPT)'
const SIGN_IN_SERVICE = '(?:Claude|ChatGPT)'
const CODEX_ACCOUNT_NAMES = '(?:codex|chatgpt)'

/** The engine's own sentences for a sign-in that no longer works. */
const SIGN_IN_ENDED = [
	new RegExp(`\\bThe ${SIGN_IN_OWNER} sign-in on this computer has expired\\.`, 'i'),
	new RegExp(`\\bThe ${SIGN_IN_OWNER} sign-in Namzu borrowed is no longer available\\.`, 'i'),
	new RegExp(`\\b${SIGN_IN_SERVICE} did not accept your sign-in\\.`, 'i'),
	new RegExp(`\\bYou are signed out of ${SIGN_IN_SERVICE}\\.`, 'i'),
	/^[^.]{1,80} needs to be signed in again\./i,
]
const NAMES_CODEX_ACCOUNT = new RegExp(`\\b${CODEX_ACCOUNT_NAMES}\\b`, 'i')

/**
 * A sign-in that ended, in the engine's own words and about the account it named. What it says to
 * type in a terminal app (`/login`, `/auth`) is replaced by what can be done here; where another
 * tool owns the sign-in, the sentence still says how to renew it there.
 */
export function signInFailure(
	message: string,
): { text: string; account?: FailedAccount } | undefined {
	if (!SIGN_IN_ENDED.some((match) => match.test(message))) return undefined
	const text = message
		.trim()
		.replace(/\s*Run \/login[^.]*\./i, ' Sign in again, or switch model.')
		.replace(/\s*Choose another account with \/auth\./i, ' Sign in again, or switch model.')
		.replace(/ or choose another provider\./i, ' or switch model.')
		.replace(/`([^`]*)`/g, '“$1”')
	const account: FailedAccount | undefined = /\bclaude\b/i.test(message)
		? { provider: 'anthropic', label: 'Claude' }
		: NAMES_CODEX_ACCOUNT.test(message)
			? { provider: 'codex', label: 'ChatGPT' }
			: undefined
	return { text, ...(account ? { account } : {}) }
}

/**
 * The named reason for a failure of one of these reads, or undefined for any other. A message that
 * says what went wrong wins; a read that failed without saying falls back to the read's own name.
 */
export function namedFailure(message: string, operation?: string): NamedFailureReason | undefined {
	const byMessage = BY_MESSAGE.find((item) => item.match.test(message))
	if (byMessage) return byMessage.reason
	if (!operation) return undefined
	if (UNDO_OPERATIONS.has(operation)) return 'undo-status-unavailable'
	if (SETTINGS_OPERATIONS.has(operation)) return 'settings-unavailable'
	if (PROVIDER_OPERATIONS.has(operation)) return 'provider-setup-unavailable'
	return undefined
}

/** The sentence for the failure of a read, or undefined when it is not one of the named ones. */
export function namedFailureSentence(message: string, operation?: string): string | undefined {
	const signIn = signInFailure(message)
	if (signIn) return signIn.text
	const reason = namedFailure(message, operation)
	return reason ? NAMED_FAILURE_SENTENCES[reason] : undefined
}
