/** Why a sign-in shows a code where the browser would have come back by itself. */
export const SIGN_IN_CODE_REASONS = ['not-listening', 'no-return', 'no-browser'] as const
export type SignInCodeReason = (typeof SIGN_IN_CODE_REASONS)[number]

/** `code` asks for the code instead of the browser's return. */
export type SignInWay = 'code'

export interface SignInStart {
	attemptId: string
	kind: 'url' | 'device-code'
	url: string
	code?: string
	expiresAt: number
	/** The browser comes back to Namzu by itself; a pasted address finishes it too. */
	returns?: true
	instead?: SignInCodeReason
}

export type SignInStatus =
	// `finishing`: the browser has come back and the sign-in is being completed.
	| { state: 'pending'; finishing?: true }
	| { state: 'connected' }
	| { state: 'expired' | 'cancelled' | 'failed'; reason: string }
