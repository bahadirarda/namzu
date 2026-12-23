import { randomUUID } from 'node:crypto'
import { SIGN_IN_WAIT_MS } from '../integrations/providers/loopback-callback.js'
import { SignInNotStartedError } from '../integrations/providers/store-failure.js'
import {
	type ProviderSignInFlow,
	type ProviderSignInWay,
	providerSignInDrivers,
	providerSignOutDrivers,
} from './login.js'

/**
 * Named at `initialize` by a Desktop that owns the Microsoft sign-in window (Desktop 0.8.94 and
 * later). Microsoft's sign-in ends on a blank page only such an app can read the address from, so an
 * app that did not name it is never offered the Microsoft 365 Copilot sign-in: its generic flow
 * would open the system browser and could not finish.
 */
export const MICROSOFT_SIGN_IN_CAPABILITY = 'namzu/microsoft-sign-in'

/**
 * Named at `initialize` by a Desktop that shows a sign-in which returns from the browser by itself.
 * An app that did not name it gets the code flows it knows.
 */
export const BROWSER_SIGN_IN_CAPABILITY = 'namzu/browser-sign-in'

/** The providers whose sign-in needs an app capability, and the capability each needs. */
export const PROVIDER_SIGN_IN_CAPABILITIES: Readonly<Record<string, string>> = {
	m365copilot: MICROSOFT_SIGN_IN_CAPABILITY,
}

/** What the Settings row of Microsoft 365 Copilot says to an app that cannot finish its sign-in. */
export const UPDATE_DESKTOP_FOR_M365 =
	'Update Namzu Desktop to sign in to Microsoft 365 Copilot. Until then, start a Microsoft 365 proxy on this computer or run namzu auth login m365 in a terminal.'

type Status =
	// `finishing`: the browser has come back and the code is being exchanged.
	| { state: 'pending'; finishing?: true }
	| { state: 'connected' }
	| { state: 'expired' | 'cancelled' | 'failed'; reason: string }

interface Attempt {
	id: string
	owner: AbortController
	expiresAt: number
	timer?: ReturnType<typeof setTimeout>
	status: Status
	flow?: ProviderSignInFlow
	completing?: boolean
	/** The provider's own words for a refusal, when its flow declared them safe to show. */
	reason?: string
}

class SignInError extends Error {
	constructor(code: string, message: string) {
		super(message)
		this.data = { code }
	}
	readonly data: { code: string }
}

function fields(params: Record<string, unknown>, ...keys: string[]): string[] {
	if (
		!params ||
		typeof params !== 'object' ||
		Array.isArray(params) ||
		Object.keys(params).length !== keys.length ||
		keys.some((key) => !Object.hasOwn(params, key))
	)
		throw new SignInError('invalid-signin-params', 'Invalid sign-in request.')
	return keys.map((key) => {
		const value = params[key]
		if (typeof value !== 'string' || !value.trim() || value.length > (key === 'code' ? 8192 : 100))
			throw new SignInError('invalid-signin-params', 'Invalid sign-in request.')
		return value.trim()
	})
}

export function createProviderSignInMethods(
	drivers: Readonly<
		Record<string, (signal: AbortSignal, way: ProviderSignInWay) => Promise<ProviderSignInFlow>>
	> = providerSignInDrivers,
	signOuts: Readonly<Record<string, () => void>> = providerSignOutDrivers,
	/** Whether the connected app named a capability at `initialize`; absent means it named none. */
	offers: (capability: string) => boolean = () => false,
	needs: Readonly<Record<string, string>> = PROVIDER_SIGN_IN_CAPABILITIES,
) {
	const usable = (provider: string) => {
		const capability = Object.hasOwn(needs, provider) ? needs[provider] : undefined
		return capability === undefined || offers(capability)
	}
	// Only the most recent attempt for each supported provider is retained by this host.
	const attempts = new Map<string, Attempt>()
	const settle = (attempt: Attempt, status: Status) => {
		if (attempt.status.state !== 'pending') return
		attempt.status = status
		clearTimeout(attempt.timer)
		attempt.flow = undefined
		attempt.owner.abort()
	}
	const expire = (attempt: Attempt) =>
		settle(attempt, {
			state: 'expired',
			reason: 'The sign-in expired. Try again for a new request.',
		})
	const owned = (id: string | undefined) => {
		const attempt = [...attempts.values()].find((entry) => entry.id === id)
		if (!attempt)
			throw new SignInError('unknown-signin-attempt', 'This sign-in attempt is unavailable.')
		if (Date.now() >= attempt.expiresAt) expire(attempt)
		return attempt
	}
	const finish = async (
		attempt: Attempt,
		exchange: () => Promise<{ ok: boolean; reason?: string }>,
		plainReasons = false,
	) => {
		attempt.completing = true
		try {
			const result = await exchange()
			if (result.ok) {
				settle(attempt, { state: 'connected' })
				return
			}
			if (plainReasons && typeof result.reason === 'string' && result.reason.length <= 400) {
				settle(attempt, { state: 'failed', reason: result.reason })
				return
			}
		} catch {
			// Provider errors and exchange results may contain credentials. Use local wording.
		}
		settle(attempt, {
			state: 'failed',
			reason: 'The provider could not complete sign-in. Try again.',
		})
	}
	return {
		'namzu/providers/signin/available': (params: Record<string, unknown>) => {
			fields(params)
			return Object.keys(drivers).filter(usable)
		},
		'namzu/providers/signin/start': async (params: Record<string, unknown>) => {
			// `way: 'code'` is the person asking for the code instead of the browser's return.
			const code = params && typeof params === 'object' && Object.hasOwn(params, 'way')
			const [provider, way] = fields(params, 'providerId', ...(code ? ['way'] : []))
			if (code && way !== 'code')
				throw new SignInError('invalid-signin-params', 'Invalid sign-in request.')
			const driver = provider && Object.hasOwn(drivers, provider) ? drivers[provider] : undefined
			if (!provider || !driver || !usable(provider))
				throw new SignInError(
					'unsupported-provider-signin',
					'This provider does not offer sign-in here.',
				)
			if (attempts.get(provider)?.status.state === 'pending')
				throw new SignInError(
					'signin-in-progress',
					'A sign-in is already in progress for this provider.',
				)
			const lifetime = 5 * 60_000
			const attempt: Attempt = {
				id: randomUUID(),
				owner: new AbortController(),
				expiresAt: Date.now() + lifetime,
				status: { state: 'pending' },
			}
			attempts.set(provider, attempt)
			const startup = setTimeout(() => attempt.owner.abort(), 20_000).unref()
			attempt.timer = setTimeout(() => expire(attempt), lifetime).unref()
			let flow: ProviderSignInFlow
			try {
				flow = await driver(attempt.owner.signal, {
					browser: !code && offers(BROWSER_SIGN_IN_CAPABILITY),
				})
				attempt.owner.signal.throwIfAborted()
			} catch (error) {
				// Namzu's own sentence about its store. A provider's error text stays out of here.
				const reason =
					error instanceof SignInNotStartedError
						? error.message
						: 'Could not start sign-in. Try again.'
				settle(attempt, { state: 'failed', reason })
				throw new SignInError('signin-start-failed', reason)
			} finally {
				clearTimeout(startup)
			}
			attempt.flow = flow
			if (flow.kind === 'device-code') void finish(attempt, flow.wait)
			if (flow.kind === 'return') {
				// The browser is given as long here as in the terminal.
				clearTimeout(attempt.timer)
				attempt.expiresAt = Date.now() + SIGN_IN_WAIT_MS
				attempt.timer = setTimeout(() => expire(attempt), SIGN_IN_WAIT_MS).unref()
				void flow.received.then(() => {
					if (attempt.status.state === 'pending')
						attempt.status = { state: 'pending', finishing: true }
				})
				void finish(attempt, flow.wait, true)
			}
			return {
				attemptId: attempt.id,
				kind: flow.kind === 'return' ? 'url' : flow.kind,
				url: flow.url,
				...(flow.kind === 'return' ? { returns: true } : {}),
				...(flow.kind === 'device-code' ? { code: flow.code } : {}),
				...(flow.kind !== 'return' && flow.instead ? { instead: flow.instead } : {}),
				expiresAt: attempt.expiresAt,
			}
		},
		'namzu/providers/signin/status': (params: Record<string, unknown>) =>
			owned(fields(params, 'attemptId')[0]).status,
		'namzu/providers/signin/signout': (params: Record<string, unknown>) => {
			const [provider] = fields(params, 'providerId')
			const signOut = provider && Object.hasOwn(signOuts, provider) ? signOuts[provider] : undefined
			if (!provider || !signOut)
				throw new SignInError(
					'unsupported-provider-signout',
					'This provider has no sign-in to remove here.',
				)
			// A sign-in still waiting for the browser would store a credential after this one is gone.
			const waiting = attempts.get(provider)
			if (waiting) settle(waiting, { state: 'cancelled', reason: 'Sign-in was cancelled.' })
			try {
				signOut()
			} catch {
				throw new SignInError('signout-failed', 'Could not sign out. Try again.')
			}
			return { signedOut: true }
		},
		'namzu/providers/signin/cancel': (params: Record<string, unknown>) => {
			const attempt = owned(fields(params, 'attemptId')[0])
			settle(attempt, { state: 'cancelled', reason: 'Sign-in was cancelled.' })
			return attempt.status
		},
		'namzu/providers/signin/complete': (params: Record<string, unknown>) => {
			const [id, code] = fields(params, 'attemptId', 'code')
			const attempt = owned(id)
			const flow = attempt.flow
			const waiting = () =>
				new SignInError('signin-code-unavailable', 'This sign-in is no longer waiting for a code.')
			if (code && flow?.kind === 'return') {
				if (attempt.status.state !== 'pending') throw waiting()
				// What cannot belong to this sign-in is refused and the wait goes on.
				if (!flow.submit(code))
					throw new SignInError(
						'signin-code-mismatch',
						'That address does not belong to this sign-in.',
					)
				return attempt.status
			}
			if (!code || flow?.kind !== 'url' || attempt.completing) throw waiting()
			void finish(attempt, () => flow.complete(code), flow.plainReasons === true)
			return attempt.status
		},
	}
}
