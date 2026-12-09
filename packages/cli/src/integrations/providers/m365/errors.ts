/**
 * Plain sentences for everything that can go wrong signing in to Microsoft 365 Copilot.
 *
 * Microsoft answers a refusal with a code ("AADSTS...") and a long description. The code is
 * mapped here to one sentence a person can act on; the description is never shown or logged,
 * because it can carry account names and trace identifiers. A token endpoint body is never
 * read beyond its `error` and `error_codes` fields, since a success body is where the token is.
 */

export const M365_PERSONAL_ACCOUNT_TEXT =
	'That is a personal Microsoft account. Microsoft 365 Copilot needs a work or school account.'

export const M365_NO_LICENCE_TEXT =
	'This account does not have Microsoft 365 Copilot. Ask your administrator for a Copilot licence, or sign in with another work or school account.'

export const M365_CANCELLED_TEXT = 'Sign-in was cancelled. Nothing was stored.'

export const M365_EXPIRED_TEXT = 'Your Microsoft sign-in ran out. Sign in again.'

export const M365_BLOCKED_TEXT =
	'Your organisation’s rules do not allow this sign-in from this app or this device. Ask your administrator.'

export const M365_ADMIN_CONSENT_TEXT =
	'Your organisation has not allowed this app yet. Ask your administrator to approve it.'

export const M365_MFA_TEXT = 'Microsoft needs you to finish setting up multi-factor sign-in first.'

export const M365_APP_MISSING_TEXT =
	'Your organisation does not have Microsoft 365 Copilot’s web app available. Ask your administrator.'

export const M365_GENERIC_REFUSAL_TEXT =
	'Microsoft did not accept the sign-in. Nothing was stored. Try again, and if it keeps happening, use a Microsoft 365 proxy instead.'

/** Codes whose meaning is a person problem, and the sentence for each. */
const BY_CODE: ReadonlyMap<number, string> = new Map<number, string>([
	// The sign-in page's own refusals of a personal account for a work-only app.
	[50020, M365_PERSONAL_ACCOUNT_TEXT],
	[50126, 'The user name or password was not accepted. Try again.'],
	[50076, M365_MFA_TEXT],
	[50079, M365_MFA_TEXT],
	// Cancelled or declined.
	[65004, M365_CANCELLED_TEXT],
	// The tenant has no Copilot service principal: no licence or service.
	[500011, M365_APP_MISSING_TEXT],
	[650052, M365_APP_MISSING_TEXT],
	[700016, M365_APP_MISSING_TEXT],
	// Consent has to come from an administrator.
	[65001, M365_ADMIN_CONSENT_TEXT],
	[65002, M365_ADMIN_CONSENT_TEXT],
	[90094, M365_ADMIN_CONSENT_TEXT],
	[90095, M365_ADMIN_CONSENT_TEXT],
	[900144, M365_GENERIC_REFUSAL_TEXT],
	// Policy blocks: conditional access, device, location, app policy.
	[53000, M365_BLOCKED_TEXT],
	[53001, M365_BLOCKED_TEXT],
	[53003, M365_BLOCKED_TEXT],
	[530003, M365_BLOCKED_TEXT],
	[530032, M365_BLOCKED_TEXT],
	[50105, M365_BLOCKED_TEXT],
	[530084, M365_BLOCKED_TEXT],
	// A refresh token that is spent, revoked or past its lifetime.
	[50173, M365_EXPIRED_TEXT],
	[70000, M365_EXPIRED_TEXT],
	[70008, M365_EXPIRED_TEXT],
	[700082, M365_EXPIRED_TEXT],
	[700084, M365_EXPIRED_TEXT],
	// The code was already used or the attempt timed out.
	[54005, 'That sign-in code was already used. Start the sign-in again.'],
	[70002, M365_GENERIC_REFUSAL_TEXT],
	[9002313, 'That address is not a finished Microsoft sign-in. Start the sign-in again.'],
])

/** The numeric codes found as `AADSTS<n>` in a description, then in an `error_codes` array. */
export function aadCodes(description: unknown, codes: unknown): number[] {
	const found: number[] = []
	if (typeof description === 'string') {
		for (const match of description.matchAll(/AADSTS(\d{3,7})/g)) found.push(Number(match[1]))
	}
	if (Array.isArray(codes)) {
		for (const code of codes)
			if (typeof code === 'number' && Number.isInteger(code)) found.push(code)
	}
	return found
}

/**
 * One sentence for a refusal. `error` is the OAuth error name (`access_denied`,
 * `invalid_grant`, ...), `description` and `codes` are Microsoft's, read only to choose a
 * sentence and never repeated.
 */
export function plainRefusal(error: unknown, description: unknown, codes?: unknown): string {
	for (const code of aadCodes(description, codes)) {
		const text = BY_CODE.get(code)
		if (text) return text
	}
	if (error === 'access_denied') return M365_CANCELLED_TEXT
	if (error === 'invalid_grant') return M365_EXPIRED_TEXT
	if (error === 'consent_required' || error === 'interaction_required')
		return M365_ADMIN_CONSENT_TEXT
	return M365_GENERIC_REFUSAL_TEXT
}

/** What a sign-in that came back with a token for the consumer tenant says. */
export const M365_NO_REFRESH_TEXT =
	'Microsoft did not allow Namzu to stay signed in (no refresh token). Nothing was stored.'

export const M365_NOT_A_TOKEN_TEXT =
	'Microsoft answered with something that is not a chat token. Nothing was stored.'
