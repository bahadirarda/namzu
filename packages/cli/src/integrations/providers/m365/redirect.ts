/**
 * Reading what the Microsoft sign-in ends on.
 *
 * The sign-in finishes at the "native client" address, with the code in its query string.
 * A person can hand it back four ways: the whole address, its query string alone, the
 * `code#state` pair, or a bare code. Anything else is refused rather than guessed at: sending an
 * arbitrary string to a token endpoint as if it were a code is the failure to avoid.
 *
 * A finished address must be the registered redirect itself. An address from any other page
 * (a phishing look-alike, a search result) is refused before anything is sent anywhere.
 */

export type NativeclientAddress =
	| { readonly kind: 'code'; readonly code: string; readonly state?: string }
	| {
			readonly kind: 'error'
			readonly error: string
			readonly description?: string
	  }
	| { readonly kind: 'invalid'; readonly reason: string }

export const NOT_A_FINISHED_ADDRESS =
	'That is not the address Microsoft finished the sign-in on. Copy the newest address that starts with the sign-in’s native client page, or the code in it.'

function fromParams(params: URLSearchParams): NativeclientAddress {
	const error = params.get('error')
	if (error) {
		return {
			kind: 'error',
			error,
			...(params.get('error_description')
				? { description: params.get('error_description') as string }
				: {}),
		}
	}
	const code = params.get('code')
	// An address or query string that Microsoft produced always carries the `state` this attempt
	// sent. One without it was made by hand or by another page, so it is not trusted as a finish.
	const state = params.get('state')
	if (!code || !state) return { kind: 'invalid', reason: NOT_A_FINISHED_ADDRESS }
	return { kind: 'code', code, state }
}

/** Whether `value` is an address on the registered redirect (origin and path), query aside. */
export function isNativeclientAddress(value: string, redirectUri: string): boolean {
	try {
		const url = new URL(value)
		const expected = new URL(redirectUri)
		return (
			url.origin === expected.origin &&
			url.pathname.replace(/\/+$/, '') === expected.pathname.replace(/\/+$/, '')
		)
	} catch {
		return false
	}
}

export function parseNativeclientAddress(input: string, redirectUri: string): NativeclientAddress {
	const value = input.trim()
	if (value.length === 0 || value.length > 8192) {
		return { kind: 'invalid', reason: NOT_A_FINISHED_ADDRESS }
	}
	if (/^https?:\/\//i.test(value)) {
		if (!isNativeclientAddress(value, redirectUri)) {
			return { kind: 'invalid', reason: NOT_A_FINISHED_ADDRESS }
		}
		return fromParams(new URL(value).searchParams)
	}
	if (value.includes('code=') || value.includes('error=')) {
		return fromParams(new URLSearchParams(value.replace(/^\?/, '')))
	}
	if (value.includes('#')) {
		const [code, state] = value.split('#', 2)
		return code
			? { kind: 'code', code, ...(state ? { state } : {}) }
			: { kind: 'invalid', reason: NOT_A_FINISHED_ADDRESS }
	}
	if (/\s/.test(value)) return { kind: 'invalid', reason: NOT_A_FINISHED_ADDRESS }
	return { kind: 'code', code: value }
}
